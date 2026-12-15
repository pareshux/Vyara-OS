'use server'
// Capability: Revenue (projects) + Platform (tasks, pipelines) — STAB-12.
//
// Every change to a stage's status, people, helpers, notes and corrections
// goes through stab12_act() in the database (migration 0089), called here
// with the service key after the login is known. The database checks the
// permission again (who's on the stage, managers, the project still being
// on that stage, the version the screen was showing) — this file adds the
// stage checks ("gates") before Done, which the database can't evaluate.

import { revalidatePath } from 'next/cache'
import { createClient } from '@/lib/supabase/server'
import { createTrustedClient } from '@/lib/supabase/trusted'
import { evaluateGateRow, evaluateGatesToMove, loadGateFacts, type GateRow } from '@/lib/gates'
import { isOpen, type WorkStatus } from '@/lib/stage-work/rules'
import { kickAlerts } from '@/lib/alerts/kick'

export type StageAction =
  | 'start' | 'block' | 'unblock' | 'done' | 'undo_done' | 'skip' | 'note'
  | 'assign' | 'claim' | 'helper_add' | 'helper_remove' | 'correct'

const ACTIONS: StageAction[] = ['start', 'block', 'unblock', 'done', 'undo_done', 'skip', 'note', 'assign', 'claim', 'helper_add', 'helper_remove', 'correct']

export type StageActResult =
  | { ok: true; status: WorkStatus; version: number; repeat?: boolean }
  | { stale: true; status: WorkStatus; message: string }
  | { confirm: string }
  | { error: string }

export async function actOnStageWork(input: {
  work_id: string
  action: StageAction
  args?: Record<string, string | undefined>
  expected_version?: number | null
  /** Set by the phone's retry queue; the same action is applied once. */
  client_ref?: string
  /** When the action happened on the phone (offline). Never later than now. */
  occurred_at?: string
  /** "Remind" sub-stage rule: the person has seen the open sub-stages. */
  confirmed?: boolean
}): Promise<StageActResult> {
  kickAlerts()
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: 'Not signed in' }
  if (!ACTIONS.includes(input.action)) return { error: 'Unknown action' }

  // Read through the login's own rules — another company's work isn't visible.
  const { data: w } = await supabase.from('project_stage_work')
    .select('id, project_id, pipeline_stage_id, pipeline_substage_id, status')
    .eq('id', input.work_id).maybeSingle()
  if (!w) return { error: 'Stage not found' }

  const args: Record<string, string> = {}
  for (const [k, v] of Object.entries(input.args ?? {})) if (typeof v === 'string') args[k] = v.slice(0, 2000)
  if (input.client_ref) args.client_ref = input.client_ref.slice(0, 80)
  if (input.occurred_at && !Number.isNaN(Date.parse(input.occurred_at))) args.occurred_at = input.occurred_at

  if (input.action === 'done') {
    const check = await checksForDone(supabase, w as WorkRow)
    if ('error' in check) return check
    if (check.missing.length > 0) return { error: `Can’t mark Done — still needed: ${check.missing.join(', ')}` }
    if (check.remind.length > 0 && !input.confirmed) {
      return { confirm: `Sub-stages still open: ${check.remind.join(', ')}. Mark the stage Done anyway?` }
    }
    args.checks_ok = 'true'
  }

  const trusted = createTrustedClient()
  const { data, error } = await trusted.rpc('stab12_act', {
    p_actor: user.id,
    p_work: w.id,
    p_action: input.action,
    p_args: args,
    p_expected_version: input.expected_version ?? null,
  })
  if (error) {
    const msg = error.message ?? 'Could not save'
    if (msg.startsWith('STALE:')) {
      const status = msg.slice(6) as WorkStatus
      return { stale: true, status, message: 'Someone changed this stage a moment ago' }
    }
    return { error: msg }
  }
  revalidatePath(`/projects/${w.project_id}`)
  revalidatePath('/my-stages')
  const r = data as { status: WorkStatus; version: number; repeat?: boolean }
  return { ok: true, status: r.status, version: r.version, repeat: r.repeat }
}

type WorkRow = { id: string; project_id: string; pipeline_stage_id: string; pipeline_substage_id: string | null; status: WorkStatus }
type Supa = Awaited<ReturnType<typeof createClient>>

/**
 * What must be in place before Done:
 *  - a stage: the blocking checks to enter the next stage (so Done means
 *    "ready to move on"), plus the open sub-stages under the stage's rule;
 *  - a sub-stage: the checks configured on that sub-stage.
 */
async function checksForDone(supabase: Supa, w: WorkRow): Promise<{ missing: string[]; remind: string[] } | { error: string }> {
  if (w.pipeline_substage_id) {
    const { data: rows, error } = await supabase.from('gate_requirement')
      .select('id, label, is_hard, required_document_type, required_field_name')
      .eq('pipeline_substage_id', w.pipeline_substage_id)
    if (error) return { error: `Could not check the sub-stage: ${error.message}` }
    const hard = ((rows ?? []) as GateRow[]).filter((g) => g.is_hard)
    if (hard.length === 0) return { missing: [], remind: [] }
    const { data: p } = await supabase.from('project')
      .select('order_value, estimated_value, won_quote_id, custom_fields').eq('id', w.project_id).single()
    const fields = { order_value: p?.order_value, estimated_value: p?.estimated_value, won_quote_id: p?.won_quote_id, ...((p?.custom_fields as Record<string, unknown>) ?? {}) }
    const facts = (await loadGateFacts(supabase, [w.project_id], hard, new Map([[w.project_id, fields]]))).get(w.project_id)
    return { missing: facts ? hard.filter((g) => !evaluateGateRow(g, facts).satisfied).map((g) => g.label) : hard.map((g) => g.label), remind: [] }
  }

  const gates = await evaluateGatesToMove(supabase, w.project_id)
  if (!gates.ok) return { error: `Could not check the stage: ${gates.error}` }
  const missing = gates.data.gates.filter((g) => g.is_hard && !g.satisfied).map((g) => g.label)

  const [{ data: stage }, { data: subs }] = await Promise.all([
    supabase.from('pipeline_stage').select('substage_rule').eq('id', w.pipeline_stage_id).single(),
    supabase.from('project_stage_work')
      .select('status, pipeline_substage:pipeline_substage_id(label, order_index)')
      .eq('project_id', w.project_id).eq('pipeline_stage_id', w.pipeline_stage_id).not('pipeline_substage_id', 'is', null),
  ])
  const open = (subs ?? [])
    .filter((x) => isOpen(x.status as WorkStatus))
    .map((x) => one(x.pipeline_substage as unknown) as { label: string; order_index: number } | null)
    .filter((x): x is { label: string; order_index: number } => !!x)
    .sort((a, b) => a.order_index - b.order_index)
    .map((x) => x.label)
  // 'block' is enforced again in the database; 'remind' asks once here.
  return { missing, remind: stage?.substage_rule === 'remind' ? open : [] }
}

function one<T>(v: T | T[] | null): T | null {
  return Array.isArray(v) ? (v[0] ?? null) : v
}
