/**
 * lib/gates.ts — the one place project gates are evaluated.
 * Capability: Platform (pipeline + gates).
 *
 * A gate on a stage is something needed to ENTER that stage ("Order won"
 * needs the order value; "Installation" needs approved drawings). That is
 * how the gates are configured and how Advance enforces them.
 *
 * STAB-07 (FIL-03, FIL-04, PRJ-08): before this, four places evaluated
 * gates four different ways —
 *   - Advance checked the target stage's gates,
 *   - the gate card showed the CURRENT stage's gates (so the drawing gate
 *     blocked Advance but its upload button never appeared — a deadlock),
 *   - the project header ignored uploaded files (said "blocked" while the
 *     card said "satisfied"),
 *   - the projects list used yet another copy.
 * Now all four call this module and show / enforce the same thing: what is
 * needed to move to the next stage (or, when Advance targets a later stage,
 * every stage being crossed).
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { preferOwnStages } from '@/lib/pipelines/stages'

export type GateEvaluation = {
  id: string
  label: string
  is_hard: boolean
  /** Either 'document' (required_document_type set) or 'field' (required_field_name set). */
  kind: 'document' | 'field'
  /** The thing required — document type code OR field name. */
  required: string
  /** Whether this gate's requirement is currently satisfied. */
  satisfied: boolean
  /** False for gates filled in from records (POD, final bill, paid in full). */
  uploadable: boolean
}

export type GateEvaluationResult =
  | { ok: true; data: GateEvaluation[] }
  | { ok: false; error: string }

export type GateRow = {
  id: string
  label: string
  is_hard: boolean
  required_document_type: string | null
  required_field_name: string | null
  pipeline_stage_id?: string
}

export type StageRef = {
  id: string
  stage_key: string
  label: string
  order_index: number
  is_terminal?: boolean
  /** false = retired (STAB-10): never the next stage, never entered. */
  is_active?: boolean | null
  tenant_id?: string | null
}

/** What a project has, for gate checks. */
export type GateFacts = {
  attachedTypes: Set<string>
  fields: Record<string, unknown>
  allDeliveredHavePod: boolean
  finalRaBillIssued: boolean
  paidInFull: boolean
}

// Gates satisfied from records rather than an uploaded file.
const DERIVED_DOCS = new Set(['pod', 'final_ra_bill'])
/**
 * STAB-21: these document checks are also met by the drawing register —
 * at least one drawing, and every drawing's current revision approved
 * (with or without comments). An uploaded file with the type still counts.
 */
export const DRAWING_DOC_TYPES = new Set(['approved_shop_drawings', 'drawing_approval_pack', 'approved_drawings', 'drawings_approved'])
const DERIVED_FIELDS = new Set(['paid_in_full'])

export function evaluateGateRow(r: GateRow, f: GateFacts): GateEvaluation {
  if (r.required_document_type) {
    const t = r.required_document_type
    const satisfied =
      t === 'pod' ? f.allDeliveredHavePod
      : t === 'final_ra_bill' ? f.finalRaBillIssued
      : f.attachedTypes.has(t)
    return {
      id: r.id, label: r.label, is_hard: r.is_hard,
      kind: 'document', required: t, satisfied,
      uploadable: !DERIVED_DOCS.has(t),
    }
  }
  const name = r.required_field_name ?? ''
  let satisfied: boolean
  if (name === 'paid_in_full') {
    satisfied = f.paidInFull
  } else {
    const v = f.fields[name]
    satisfied = v !== undefined && v !== null && v !== '' && !(typeof v === 'number' && v === 0)
  }
  return {
    id: r.id, label: r.label, is_hard: r.is_hard,
    kind: 'field', required: name, satisfied,
    uploadable: false,
  }
}

const EMPTY_FACTS = (): GateFacts => ({
  attachedTypes: new Set(), fields: {}, allDeliveredHavePod: false, finalRaBillIssued: false, paidInFull: false,
})

/**
 * Load the facts gate checks need, for many projects at once. Only the
 * tables the given gates actually need are read.
 */
export async function loadGateFacts(
  supabase: SupabaseClient,
  projectIds: string[],
  gateRows: GateRow[],
  fieldsById: Map<string, Record<string, unknown>>,
): Promise<Map<string, GateFacts>> {
  const out = new Map<string, GateFacts>()
  for (const id of projectIds) out.set(id, { ...EMPTY_FACTS(), fields: fieldsById.get(id) ?? {} })
  if (projectIds.length === 0 || gateRows.length === 0) return out

  const docTypes = gateRows.map((g) => g.required_document_type).filter((t): t is string => !!t)
  const needUploads = docTypes.some((t) => !DERIVED_DOCS.has(t))
  const needPod = docTypes.includes('pod')
  const needInvoices = docTypes.includes('final_ra_bill') || gateRows.some((g) => g.required_field_name && DERIVED_FIELDS.has(g.required_field_name))

  if (needUploads) {
    // Deleted files don't count (soft-deleted rows are skipped).
    const { data: atts } = await supabase
      .from('attachment')
      .select('entity_id, kind, metadata')
      .eq('entity_type', 'project')
      .in('entity_id', projectIds)
      .is('deleted_at', null)
    for (const a of (atts ?? []) as Array<{ entity_id: string; kind: string; metadata: Record<string, unknown> | null }>) {
      const f = out.get(a.entity_id)
      if (!f) continue
      f.attachedTypes.add(a.kind)
      const tk = a.metadata?.type_key
      if (typeof tk === 'string') f.attachedTypes.add(tk)
    }
  }

  if (docTypes.some((t) => DRAWING_DOC_TYPES.has(t))) {
    const { data: drs } = await supabase
      .from('project_drawing')
      .select('project_id, revisions:project_drawing_revision(rev_no, status)')
      .in('project_id', projectIds)
      .is('deleted_at', null)
    const state = new Map<string, boolean>()
    for (const d of (drs ?? []) as Array<{ project_id: string; revisions: Array<{ rev_no: number; status: string }> | null }>) {
      const latest = [...(d.revisions ?? [])].sort((a, b) => b.rev_no - a.rev_no)[0]
      const ok = !!latest && (latest.status === 'approved' || latest.status === 'approved_with_comments')
      state.set(d.project_id, (state.get(d.project_id) ?? true) && ok)
    }
    for (const [pid, ok] of state) {
      const f = out.get(pid)
      if (f && ok) for (const t of DRAWING_DOC_TYPES) f.attachedTypes.add(t)
    }
  }

  if (needPod) {
    const { data: ds } = await supabase
      .from('dispatch')
      .select('project_id, delivered_at, pod_url')
      .in('project_id', projectIds)
      .is('deleted_at', null)
    const byProject = new Map<string, Array<{ delivered_at: string | null; pod_url: string | null }>>()
    for (const d of (ds ?? []) as Array<{ project_id: string; delivered_at: string | null; pod_url: string | null }>) {
      const list = byProject.get(d.project_id) ?? []
      list.push(d)
      byProject.set(d.project_id, list)
    }
    for (const [pid, list] of byProject) {
      const delivered = list.filter((d) => d.delivered_at != null)
      const f = out.get(pid)
      if (f) f.allDeliveredHavePod = delivered.length > 0 && delivered.every((d) => !!d.pod_url)
    }
  }

  if (needInvoices) {
    const { data: invs } = await supabase
      .from('invoice')
      .select('project_id, is_final_bill, status, billed_amount, paid_amount')
      .in('project_id', projectIds)
      .is('deleted_at', null)
    const byProject = new Map<string, Array<{ is_final_bill: boolean | null; status: string; billed_amount: number; paid_amount: number }>>()
    for (const i of (invs ?? []) as Array<{ project_id: string; is_final_bill: boolean | null; status: string; billed_amount: number; paid_amount: number }>) {
      if (i.status === 'cancelled' || i.status === 'draft') continue
      const list = byProject.get(i.project_id) ?? []
      list.push(i)
      byProject.set(i.project_id, list)
    }
    for (const [pid, list] of byProject) {
      const f = out.get(pid)
      if (!f) continue
      f.finalRaBillIssued = list.some((i) => i.is_final_bill === true)
      f.paidInFull = list.length > 0 && list.every((i) => i.status === 'paid' || Number(i.billed_amount) - Number(i.paid_amount) <= 0)
    }
  }

  return out
}

/** Stages of a pipeline in order, without the off-pipeline "lost" stage. */
export function orderedStages<T extends StageRef>(stages: T[]): T[] {
  return [...stages].filter((s) => s.stage_key !== 'lost').sort((a, b) => a.order_index - b.order_index)
}

/** The stage after the current one, or null at the end of the pipeline. */
export function nextStageOf<T extends StageRef>(stages: T[], currentId: string | null): T | null {
  const list = orderedStages(stages)
  const cur = list.find((s) => s.id === currentId)
  if (!cur || cur.is_terminal) return null
  return list.find((s) => s.order_index > cur.order_index && s.is_active !== false) ?? null
}

/** Stages entered when moving from `currentId` to `targetId` (forward only). */
export function stagesCrossed<T extends StageRef>(stages: T[], currentId: string | null, targetId: string): T[] {
  const list = orderedStages(stages)
  const cur = list.find((s) => s.id === currentId)
  const tgt = list.find((s) => s.id === targetId)
  if (!tgt) return []
  const from = cur?.order_index ?? -Infinity
  if (tgt.order_index <= from) return []   // moving back: no gates
  // Retired stages are skipped over, so their gates don't apply.
  return list.filter((s) => s.order_index > from && s.order_index <= tgt.order_index && (s.is_active !== false || s.id === tgt.id))
}

/**
 * Stages of a pipeline: the company's own (system stages only where it has
 * none — STAB-10), falling back to 'generic'. Retired stages are included
 * so a project sitting on one still resolves; nextStageOf skips them.
 */
export async function loadSegmentStages(supabase: SupabaseClient, segment: string | null): Promise<StageRef[]> {
  const sel = 'id, stage_key, label, order_index, is_terminal, segment, tenant_id, is_active'
  if (segment) {
    const { data } = await supabase.from('pipeline_stage').select(sel).eq('segment', segment).order('order_index')
    if (data && data.length > 0) return preferOwnStages(data as (StageRef & { segment: string })[])
  }
  const { data } = await supabase.from('pipeline_stage').select(sel).eq('segment', 'generic').order('order_index')
  return preferOwnStages((data ?? []) as (StageRef & { segment: string })[])
}

export type MoveGates = {
  from: StageRef | null
  to: StageRef | null
  gates: GateEvaluation[]
}

/**
 * What is needed to move a project to `targetStageId` (default: the next
 * stage). Used by Advance (enforcement), the gate card, the project header
 * and the projects list.
 */
export async function evaluateGatesToMove(
  supabase: SupabaseClient,
  projectId: string,
  targetStageId?: string,
): Promise<{ ok: true; data: MoveGates } | { ok: false; error: string }> {
  const { data: project, error: pErr } = await supabase
    .from('project')
    .select('id, segment, current_stage_id, order_value, estimated_value, won_quote_id, custom_fields')
    .eq('id', projectId)
    .single()
  if (pErr || !project) return { ok: false, error: pErr?.message ?? 'project not found' }

  const stages = await loadSegmentStages(supabase, project.segment as string | null)
  const from = stages.find((s) => s.id === project.current_stage_id) ?? null
  const to = targetStageId
    ? (stages.find((s) => s.id === targetStageId) ?? null)
    : nextStageOf(stages, project.current_stage_id as string | null)
  if (!to) return { ok: true, data: { from, to: null, gates: [] } }

  const crossed = stagesCrossed(stages, project.current_stage_id as string | null, to.id)
  if (crossed.length === 0) return { ok: true, data: { from, to, gates: [] } }

  const { data: rows, error: rErr } = await supabase
    .from('gate_requirement')
    .select('id, label, is_hard, required_document_type, required_field_name, pipeline_stage_id, sort_order')
    .in('pipeline_stage_id', crossed.map((s) => s.id))
    .order('sort_order')
  if (rErr) return { ok: false, error: rErr.message }
  const gateRows = (rows ?? []) as GateRow[]
  if (gateRows.length === 0) return { ok: true, data: { from, to, gates: [] } }

  const fields: Record<string, unknown> = {
    order_value: project.order_value,
    estimated_value: project.estimated_value,
    won_quote_id: project.won_quote_id,
    ...((project.custom_fields as Record<string, unknown> | null) ?? {}),
  }
  const facts = await loadGateFacts(supabase, [projectId], gateRows, new Map([[projectId, fields]]))
  const f = facts.get(projectId) ?? EMPTY_FACTS()
  return { ok: true, data: { from, to, gates: gateRows.map((g) => evaluateGateRow(g, f)) } }
}

/**
 * Gates configured on one stage, evaluated for a project. Kept for callers
 * and tests that ask about a specific stage.
 */
export async function evaluateGatesForStage(
  supabase: SupabaseClient,
  stageId: string,
  context: { project_id: string; fields: Record<string, unknown> },
): Promise<GateEvaluationResult> {
  const { data: reqs, error: rErr } = await supabase
    .from('gate_requirement')
    .select('id, label, is_hard, required_document_type, required_field_name')
    .eq('pipeline_stage_id', stageId)
    .order('sort_order')
  if (rErr) return { ok: false, error: rErr.message }
  if (!reqs || reqs.length === 0) return { ok: true, data: [] }
  const gateRows = reqs as GateRow[]
  const facts = await loadGateFacts(supabase, [context.project_id], gateRows, new Map([[context.project_id, context.fields]]))
  const f = facts.get(context.project_id) ?? EMPTY_FACTS()
  return { ok: true, data: gateRows.map((g) => evaluateGateRow(g, f)) }
}

/** What is needed to move the project to its next stage. */
export async function evaluateGatesForProject(
  supabase: SupabaseClient,
  projectId: string,
): Promise<GateEvaluationResult> {
  const r = await evaluateGatesToMove(supabase, projectId)
  return r.ok ? { ok: true, data: r.data.gates } : r
}
