// ─── Project progress read-model ─────────────────────────────────────────────
// One assembled view of "what state is this project in" — used by the project
// header, list-view status dot, dashboard, and mobile Today.
//
// REVIEW-RULE (see docs/adr/0001-project-progress-read-model.md):
// All cross-module reads — sales_order, sales_order_line, dispatch,
// dispatch_line, invoice, invoice_line, stock_reservation — go ONLY through
// this assembler. No other component or module reads cross-module on the
// project's behalf. Code reviews should reject new direct reads of those
// tables inside `components/projects/*` or any project-progress consumer.

import { createClient } from '@/lib/supabase/server'
import { evaluateGatesToMove, loadGateFacts, evaluateGateRow, nextStageOf, type GateRow, type StageRef } from '@/lib/gates'
import { preferOwnStages, visibleStages } from '@/lib/pipelines/stages'

export type Health = 'on_track' | 'needs_attention' | 'blocked'

export type GateState = {
  id: string
  label: string
  is_hard: boolean
  is_satisfied: boolean
  kind: 'document' | 'field'
  required_document_type: string | null
  required_field_name: string | null
}

export type MiniBar = {
  done: number
  total: number
  formatted_done: string
  formatted_total: string
  pct: number
} | null

export type SubstageSignal = {
  // Primary metric shown beneath the substage label
  primary: string
  // Optional muted secondary (e.g. value for Order, breakdown for Quote)
  secondary?: string
  // Coarse status: 'empty' (no activity yet), 'active' (work happening),
  // 'done' (everything we can measure is complete).
  status: 'empty' | 'active' | 'done'
}

export type Substage = {
  id: string
  substage_key: string
  label: string
  order_index: number
  color: string
  is_watch_stage: boolean
  sla_days: number | null
  signal: SubstageSignal | null
}

export type MacroStage = {
  id: string
  stage_key: string
  label: string
  order_index: number
  color: string
  is_terminal: boolean
  sla_days: number | null
}

export type NextAction = {
  task_id: string
  title: string
  due_at: string | null
  assignee_name: string | null
} | null

export type ProjectProgress = {
  project: {
    id: string
    name: string
    segment: string
    current_stage_id: string
    last_stage_change_at: string | null
  }
  macro_stages: MacroStage[]
  current_stage: MacroStage | null
  // Substages of the CURRENT stage, if any (e.g. Paving → 6 substages).
  current_substages: Substage[]
  // What is needed to move to the next stage (STAB-07: same evaluation as
  // Advance and the gate card, via lib/gates).
  gates: GateState[]
  next_stage_label: string | null
  dispatch: MiniBar
  billing: MiniBar
  reservation: MiniBar
  health: Health
  health_reason: string
  next_action: NextAction
}

// A sub-stage's own work status (STAB-12) as a signal, for sub-stages that
// have no automatic count.
function workSignal(status: string | undefined): SubstageSignal | null {
  switch (status) {
    case 'done': return { primary: 'Done', status: 'done' }
    case 'skipped': return { primary: 'Skipped', status: 'done' }
    case 'in_progress': return { primary: 'In progress', status: 'active' }
    case 'reopened': return { primary: 'Reopened', status: 'active' }
    case 'blocked': return { primary: 'Blocked', status: 'active' }
    case 'not_started': return { primary: 'Not started', status: 'empty' }
    default: return null
  }
}

// Per-substage signal evaluator. Dispatches on substage_key — adding a new
// sub-stage to a tenant template only requires adding a case here if you want
// it to surface a count. Unknown keys return null (renders as a plain dot).
function buildSubstageSignal(params: {
  key: string
  isWatch: boolean
  quoteCounts: { total: number; draft: number; sent: number; won: number; dead: number }
  orderCount: number
  orderValue: number
  ordersReady: number
  totalLines: number
  reservedLinesCount: number
  totalDispatches: number
  deliveredDispatches: number
}): SubstageSignal | null {
  // Watch-stages are informational only — no signal, no count chip.
  if (params.isWatch) return null

  switch (params.key) {
    case 'quote': {
      const q = params.quoteCounts
      if (q.total === 0) return { primary: 'No quotes yet', status: 'empty' }
      const parts: string[] = []
      if (q.draft > 0) parts.push(`${q.draft} draft`)
      if (q.sent > 0) parts.push(`${q.sent} sent`)
      if (q.won > 0) parts.push(`${q.won} won`)
      if (q.dead > 0) parts.push(`${q.dead} lost`)
      return {
        primary: `${q.total} quote${q.total === 1 ? '' : 's'}`,
        secondary: parts.join(' · '),
        status: q.won > 0 ? 'done' : 'active',
      }
    }
    case 'order': {
      if (params.orderCount === 0) return { primary: 'No orders yet', status: 'empty' }
      return {
        primary: `${params.orderCount} order${params.orderCount === 1 ? '' : 's'}`,
        secondary: params.orderValue > 0 ? formatINRCompact(params.orderValue) : undefined,
        status: 'active',
      }
    }
    case 'reserve_stock': {
      if (params.totalLines === 0) return { primary: 'No lines to reserve', status: 'empty' }
      const allReserved = params.reservedLinesCount >= params.totalLines
      return {
        primary: `${params.reservedLinesCount} of ${params.totalLines}`,
        secondary: allReserved ? 'all reserved' : `${params.totalLines - params.reservedLinesCount} unreserved`,
        status: allReserved ? 'done' : 'active',
      }
    }
    case 'ready': {
      if (params.orderCount === 0) return { primary: '—', status: 'empty' }
      if (params.ordersReady === 0) return { primary: '0 ready', status: 'active' }
      return {
        primary: `${params.ordersReady} ready`,
        secondary: 'awaiting dispatch',
        status: 'active',
      }
    }
    case 'dispatch': {
      if (params.totalDispatches === 0) return { primary: 'No tranches yet', status: 'empty' }
      const allDelivered = params.deliveredDispatches >= params.totalDispatches
      return {
        primary: `${params.deliveredDispatches}/${params.totalDispatches} tranches`,
        secondary: allDelivered
          ? 'all delivered'
          : `${params.totalDispatches - params.deliveredDispatches} in flight`,
        status: allDelivered ? 'done' : 'active',
      }
    }
    default:
      return null
  }
}

function formatINRCompact(n: number): string {
  if (n >= 1_00_00_000) return `₹${(n / 1_00_00_000).toFixed(1)}Cr`
  if (n >= 1_00_000) return `₹${(n / 1_00_000).toFixed(1)}L`
  if (n >= 1_000) return `₹${(n / 1_000).toFixed(1)}K`
  return `₹${n.toFixed(0)}`
}

export async function getProjectProgress(projectId: string): Promise<ProjectProgress | null> {
  const supabase = await createClient()

  // 1) Project + current stage
  const { data: project } = await supabase
    .from('project')
    .select('id, name, segment, current_stage_id, order_value, estimated_value')
    .eq('id', projectId)
    .is('deleted_at', null)
    .maybeSingle()
  if (!project) return null

  // 2) Macro stages for the project's pipeline: the company's own (STAB-10),
  //    retired ones left out unless the project is sitting on one.
  const { data: stagesRaw } = await supabase
    .from('pipeline_stage')
    .select('id, stage_key, label, order_index, color, is_terminal, sla_days, segment, tenant_id, is_active')
    .eq('segment', project.segment)
    .order('order_index')
  const macroStages: MacroStage[] = visibleStages(stagesRaw ?? [], [project.current_stage_id as string | null])
    .filter((s) => s.stage_key !== 'lost') // Lost is off-pipeline terminal
    .map((s) => ({
      id: s.id,
      stage_key: s.stage_key,
      label: s.label,
      order_index: s.order_index,
      color: s.color,
      is_terminal: s.is_terminal,
      sla_days: s.sla_days ?? null,
    }))

  const currentStage = macroStages.find((s) => s.id === project.current_stage_id) ?? null

  // 3) Last stage change — for stalled-too-long check
  const { data: lastChange } = await supabase
    .from('project_stage_history')
    .select('created_at')
    .eq('project_id', projectId)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  const lastStageChangeAt: string | null = lastChange?.created_at ?? null

  // 4) Substages of the current stage (only fetched if current stage has any)
  let currentSubstages: Substage[] = []
  if (currentStage) {
    const { data: subs } = await supabase
      .from('pipeline_substage')
      .select('id, substage_key, label, order_index, color, is_watch_stage, sla_days')
      .eq('pipeline_stage_id', currentStage.id)
      .order('order_index')
    currentSubstages = (subs ?? []).map((s) => ({
      id: s.id,
      substage_key: s.substage_key,
      label: s.label,
      order_index: s.order_index,
      color: s.color,
      is_watch_stage: s.is_watch_stage,
      sla_days: s.sla_days ?? null,
      signal: null,
    }))
  }

  // 5) Gates to move to the next stage — STAB-07 (FIL-04, PRJ-08): one
  //    evaluation shared with Advance, the gate card and the projects list.
  //    Before, this copy looked at the current stage and ignored uploaded
  //    files, so it said "blocked" while the card said "satisfied".
  const gates: GateState[] = []
  let nextStageLabel: string | null = null
  if (currentStage) {
    const moveGates = await evaluateGatesToMove(supabase, projectId)
    if (moveGates.ok) {
      nextStageLabel = moveGates.data.to?.label ?? null
      for (const g of moveGates.data.gates) {
        gates.push({
          id: g.id,
          label: g.label,
          is_hard: g.is_hard,
          is_satisfied: g.satisfied,
          kind: g.kind,
          required_document_type: g.kind === 'document' ? g.required : null,
          required_field_name: g.kind === 'field' ? g.required : null,
        })
      }
    }
  }

  // 6) Mini-bars — phased work computed from CHILD records, not flags.
  //    Reservation: lines-reserved vs lines-ordered (read from reservation table if exists)
  //    Dispatch: delivered tranches vs scheduled tranches
  //    Billing: sum(invoiced) vs order_value (or estimated_value as fallback)
  let dispatchBar: MiniBar = null
  let billingBar: MiniBar = null
  let reservationBar: MiniBar = null

  // Load orders + quotations together — both feed the mini-bars AND the
  // per-substage signals (Quote, Order, Ready substages all derive from these).
  const [{ data: ordersForBars }, { data: quotationsForProject }] = await Promise.all([
    supabase
      .from('sales_order')
      .select('id, value, current_stage:current_stage_id(stage_key)')
      .eq('project_id', projectId)
      .is('deleted_at', null),
    supabase
      .from('quotation')
      .select('id, status, total')
      .eq('project_id', projectId)
      .is('deleted_at', null),
  ])
  const orderIds = (ordersForBars ?? []).map((o) => o.id)
  const totalOrderValue = (ordersForBars ?? []).reduce((s, o) => s + Number(o.value ?? 0), 0)
  const fallbackTotal = totalOrderValue > 0
    ? totalOrderValue
    : Number(project.order_value ?? project.estimated_value ?? 0)
  // Orders that have reached the "ready" order_stage — i.e. produced and
  // waiting to dispatch. Used by the Ready substage signal.
  const ordersReady = (ordersForBars ?? []).filter((o) => {
    const s = Array.isArray(o.current_stage) ? o.current_stage[0] : o.current_stage
    return (s as { stage_key?: string } | null)?.stage_key === 'ready'
  }).length

  // These numbers are hoisted because per-substage signals reuse them.
  let totalDispatches = 0
  let deliveredDispatches = 0
  let totalLines = 0
  let reservedLinesCount = 0

  if (orderIds.length > 0) {
    // Dispatch mini-bar: count(delivered dispatches) vs count(all dispatches for these orders)
    const { data: dispatchesForOrders } = await supabase
      .from('dispatch')
      .select('id, delivered_at, sales_order_id')
      .in('sales_order_id', orderIds)
      .is('deleted_at', null)
    totalDispatches = (dispatchesForOrders ?? []).length
    deliveredDispatches = (dispatchesForOrders ?? []).filter((d) => d.delivered_at != null).length
    if (totalDispatches > 0) {
      dispatchBar = {
        done: deliveredDispatches,
        total: totalDispatches,
        formatted_done: String(deliveredDispatches),
        formatted_total: String(totalDispatches),
        pct: Math.round((deliveredDispatches / totalDispatches) * 100),
      }
    }

    // Reservation mini-bar: lines reserved vs lines ordered.
    // stock_reservation is polymorphic (related_entity_type + related_entity_id),
    // so we get the line IDs first, then look up reservations by line ID.
    // STAB-17a: services (installation, commissioning…) are never reserved,
    // so only stocked lines count.
    const { data: lineRowsRaw } = await supabase
      .from('sales_order_line')
      .select('id, sales_order_id, product:product_id(is_stocked)')
      .in('sales_order_id', orderIds)
    const lineCountRaw = (lineRowsRaw ?? []).filter((l) => {
      const pr = (Array.isArray(l.product) ? l.product[0] : l.product) as { is_stocked: boolean } | null
      return pr?.is_stocked !== false
    })
    totalLines = lineCountRaw.length

    const lineIds = lineCountRaw.map((l) => l.id as string)
    const { data: reservationsRaw } = lineIds.length > 0
      ? await supabase
          .from('stock_reservation')
          .select('id, related_entity_id, status')
          .eq('related_entity_type', 'sales_order_line')
          .in('related_entity_id', lineIds)
      : { data: [] as Array<{ id: string; related_entity_id: string; status: string }> }

    const reservedLineIds = new Set(
      (reservationsRaw ?? [])
        .filter((r) => r.status === 'active' || r.status === 'consumed')
        .map((r) => r.related_entity_id)
    )
    reservedLinesCount = reservedLineIds.size
    if (totalLines > 0) {
      reservationBar = {
        done: reservedLineIds.size,
        total: totalLines,
        formatted_done: String(reservedLineIds.size),
        formatted_total: String(totalLines),
        pct: Math.round((reservedLineIds.size / totalLines) * 100),
      }
    }
  }

  // Billing mini-bar: invoiced value before GST vs the order value (also
  // before GST) — comparing amounts with GST to an order value without it
  // showed "₹30.4L of ₹25.7L".
  const { data: invoicesForBilling } = await supabase
    .from('invoice')
    .select('id, subtotal, billed_amount, status')
    .eq('project_id', projectId)
    .is('deleted_at', null)
  const sumBilled = (invoicesForBilling ?? [])
    .filter((i) => i.status !== 'cancelled' && i.status !== 'written_off' && i.status !== 'draft')
    .reduce((s, i) => s + Number(i.subtotal ?? i.billed_amount ?? 0), 0)
  if (fallbackTotal > 0) {
    billingBar = {
      done: sumBilled,
      total: fallbackTotal,
      formatted_done: formatINRCompact(sumBilled),
      formatted_total: formatINRCompact(fallbackTotal),
      pct: Math.min(100, Math.round((sumBilled / fallbackTotal) * 100)),
    }
  }

  // 6b) Per-substage signals — each sub-stage's own count/status, derived
  //     from the cross-module data we just loaded. Sub-stages don't form a
  //     serial position; they run in parallel. The signal makes that visible
  //     (Quote can be "2 sent, 1 won" at the same time as Dispatch is "3/5").
  //     Dispatch keyed by `substage_key` so customer-#2 templates with
  //     different sub-stage labels still work — just don't use unknown keys
  //     here without adding an evaluator.
  if (currentSubstages.length > 0) {
    const quoteCounts = (quotationsForProject ?? []).reduce(
      (acc, q) => {
        acc.total++
        const s = String(q.status)
        if (s === 'accepted') acc.won++
        else if (s === 'rejected' || s === 'expired') acc.dead++
        else if (s === 'sent' || s === 'revised') acc.sent++
        else acc.draft++
        return acc
      },
      { total: 0, draft: 0, sent: 0, won: 0, dead: 0 }
    )
    const orderCount = (ordersForBars ?? []).length

    // ARCH-008: sub-stages without an automatic signal show the status people
    // set on them (STAB-12 stage work) instead of a blank dot.
    const { data: subWork } = await supabase
      .from('project_stage_work')
      .select('pipeline_substage_id, status')
      .eq('project_id', projectId)
      .eq('pipeline_stage_id', project.current_stage_id)
      .not('pipeline_substage_id', 'is', null)
    const subStatus = new Map((subWork ?? []).map((w) => [w.pipeline_substage_id as string, w.status as string]))

    currentSubstages = currentSubstages.map((sub): Substage => {
      const signal = buildSubstageSignal({
        key: sub.substage_key,
        isWatch: sub.is_watch_stage,
        quoteCounts,
        orderCount,
        orderValue: totalOrderValue,
        ordersReady,
        totalLines,
        reservedLinesCount,
        totalDispatches,
        deliveredDispatches,
      }) ?? workSignal(subStatus.get(sub.id))
      return { ...sub, signal }
    })
  }

  // 7) Next action — earliest open task on the project
  const { data: nextTask } = await supabase
    .from('task')
    .select('id, title, due_at, assignee:assignee_id(full_name)')
    .eq('project_id', projectId)
    .eq('is_done', false)
    .is('deleted_at', null)
    .order('due_at', { ascending: true, nullsFirst: false })
    .limit(1)
    .maybeSingle()
  const assignee = nextTask?.assignee
    ? (Array.isArray(nextTask.assignee) ? nextTask.assignee[0] : nextTask.assignee)
    : null
  const nextAction: NextAction = nextTask
    ? {
        task_id: nextTask.id,
        title: nextTask.title,
        due_at: nextTask.due_at ?? null,
        assignee_name: (assignee as { full_name?: string } | null)?.full_name ?? null,
      }
    : null

  // 8) Health rule — one rule, computed here, used everywhere.
  //
  //   blocked         : project is past the current stage's SLA AND a HARD
  //                     gate for the next stage is unmet (it should move on
  //                     and can't)
  //   needs_attention : open task overdue, OR past SLA without unsatisfied
  //                     hard gates (just stalled)
  //   on_track        : else
  //
  // A mid-stage project with end-of-stage gates that are naturally
  // unsatisfied (e.g. final RA bill before the project is done paving)
  // is NOT blocked — those gates show as red chips, but the pill stays
  // green until the stage stalls past its SLA.
  let health: Health = 'on_track'
  let healthReason = 'On track'
  // STAB-12: someone marked the current stage Blocked → red, with the reason.
  const { data: blockedWork } = await supabase
    .from('project_stage_work')
    .select('block_reason, block_note, pipeline_substage_id')
    .eq('project_id', projectId)
    .eq('pipeline_stage_id', project.current_stage_id)
    .eq('status', 'blocked')
    .limit(1)
    .maybeSingle()
  const now = Date.now()
  const daysInStage = (currentStage?.sla_days != null && lastStageChangeAt != null)
    ? (now - new Date(lastStageChangeAt).getTime()) / 86_400_000
    : null
  const pastSla = currentStage?.sla_days != null && daysInStage != null && daysInStage > currentStage.sla_days
  const blockedGate = gates.find((g) => g.is_hard && !g.is_satisfied)
  const taskOverdue = nextAction?.due_at && new Date(nextAction.due_at).getTime() < now
  if (blockedWork) {
    const { BLOCK_REASON_LABEL } = await import('@/lib/stage-work/rules')
    health = 'blocked'
    // STAB-18: name the sub-stage that is blocked, so the header says where.
    const subLabel = blockedWork.pipeline_substage_id
      ? currentSubstages.find((s) => s.id === blockedWork.pipeline_substage_id)?.label ?? null
      : null
    const reasonText = BLOCK_REASON_LABEL[blockedWork.block_reason as keyof typeof BLOCK_REASON_LABEL] ?? 'Waiting'
    healthReason = `${subLabel ? `${subLabel} — ${reasonText.charAt(0).toLowerCase()}${reasonText.slice(1)}` : reasonText}${blockedWork.block_note ? `: ${blockedWork.block_note}` : ''}`
  } else if (pastSla && blockedGate) {
    health = 'blocked'
    healthReason = `Past ${currentStage!.label} SLA (${Math.floor(daysInStage!)}d / ${currentStage!.sla_days}d) — to move on: ${blockedGate.label}`
  } else if (taskOverdue) {
    health = 'needs_attention'
    healthReason = `Overdue task: ${nextAction!.title}`
  } else if (pastSla) {
    health = 'needs_attention'
    healthReason = `Stalled in ${currentStage!.label} for ${Math.floor(daysInStage!)}d (SLA ${currentStage!.sla_days}d)`
  }

  return {
    project: {
      id: project.id,
      name: project.name,
      segment: project.segment,
      current_stage_id: project.current_stage_id,
      last_stage_change_at: lastStageChangeAt,
    },
    macro_stages: macroStages,
    current_stage: currentStage,
    current_substages: currentSubstages,
    gates,
    next_stage_label: nextStageLabel,
    dispatch: dispatchBar,
    billing: billingBar,
    reservation: reservationBar,
    health,
    health_reason: healthReason,
    next_action: nextAction,
  }
}

// Batch variant for the projects list — returns only the slim subset needed
// for the status dot + tooltip. Pulls a single SQL query per concern instead
// of per-project to keep the list page fast.
export type ProjectProgressSummary = {
  project_id: string
  health: Health
  health_reason: string
  current_stage_label: string | null
  current_stage_color: string | null
}

export async function getProjectProgressBatch(
  projectIds: string[]
): Promise<Map<string, ProjectProgressSummary>> {
  const map = new Map<string, ProjectProgressSummary>()
  if (projectIds.length === 0) return map

  const supabase = await createClient()

  const [
    { data: projects },
    { data: allStages },
    { data: histories },
    { data: tasks },
    { data: gates },
  ] = await Promise.all([
    supabase
      .from('project')
      .select('id, segment, current_stage_id, order_value, estimated_value, won_quote_id, custom_fields')
      .in('id', projectIds)
      .is('deleted_at', null),
    supabase
      .from('pipeline_stage')
      .select('id, stage_key, label, color, sla_days, segment, order_index, is_terminal, tenant_id, is_active'),
    supabase
      .from('project_stage_history')
      .select('project_id, created_at')
      .in('project_id', projectIds)
      .order('created_at', { ascending: false }),
    supabase
      .from('task')
      .select('project_id, due_at, is_done')
      .in('project_id', projectIds)
      .eq('is_done', false)
      .is('deleted_at', null),
    supabase
      .from('gate_requirement')
      .select('id, pipeline_stage_id, is_hard, required_document_type, required_field_name, label'),
  ])
  // STAB-12: stage work marked Blocked on the project's current stage → red.
  const { data: blockedRows } = await supabase
    .from('project_stage_work')
    .select('project_id, pipeline_stage_id, block_reason')
    .in('project_id', projectIds)
    .eq('status', 'blocked')
  const { BLOCK_REASON_LABEL } = await import('@/lib/stage-work/rules')

  type StageRow = StageRef & { color: string; sla_days: number | null; segment: string }
  // STAB-10: the company's own stages win over shared ones for a pipeline.
  const stageRows = preferOwnStages((allStages ?? []) as StageRow[])
  const stagesById = new Map(stageRows.map((s) => [s.id, s]))
  const stagesBySegment = new Map<string, StageRow[]>()
  for (const st of stageRows) {
    const list = stagesBySegment.get(st.segment) ?? []
    list.push(st)
    stagesBySegment.set(st.segment, list)
  }

  // STAB-07 (FIL-04, PRJ-08): the list dot uses the same gate evaluation as
  // Advance, the gate card and the header — hard gates to enter the NEXT
  // stage, with uploaded files counted (lib/gates).
  const nextHardGates = new Map<string, GateRow[]>()
  for (const p of projects ?? []) {
    const segStages = stagesBySegment.get(p.segment as string) ?? stagesBySegment.get('generic') ?? []
    const next = nextStageOf(segStages, p.current_stage_id as string)
    if (!next) continue
    const rows = ((gates ?? []) as GateRow[]).filter((g) => g.pipeline_stage_id === next.id && g.is_hard)
    if (rows.length > 0) nextHardGates.set(p.id as string, rows)
  }
  const factsByProject = await loadGateFacts(
    supabase,
    Array.from(nextHardGates.keys()),
    Array.from(nextHardGates.values()).flat(),
    new Map((projects ?? []).map((p) => [p.id as string, {
      order_value: p.order_value,
      estimated_value: p.estimated_value,
      won_quote_id: p.won_quote_id,
      ...((p.custom_fields as Record<string, unknown> | null) ?? {}),
    }])),
  )

  // Last change per project
  const lastChangeByProject: Record<string, string> = {}
  for (const h of histories ?? []) {
    if (!lastChangeByProject[h.project_id]) lastChangeByProject[h.project_id] = h.created_at
  }

  // Overdue tasks per project
  const now = Date.now()
  const overdueByProject = new Set<string>()
  for (const t of tasks ?? []) {
    if (t.due_at && new Date(t.due_at).getTime() < now) overdueByProject.add(t.project_id)
  }

  for (const p of projects ?? []) {
    const stage = stagesById.get(p.current_stage_id as string)
    const facts = factsByProject.get(p.id as string)
    let blockedGate: { label: string } | null = null
    for (const g of nextHardGates.get(p.id as string) ?? []) {
      if (facts && !evaluateGateRow(g, facts).satisfied) { blockedGate = { label: g.label }; break }
    }

    // Health rule (same as the single-project assembler): blocked only when
    // past the stage SLA AND a hard gate for the next stage is unmet.
    const daysIn = stage?.sla_days && lastChangeByProject[p.id]
      ? (now - new Date(lastChangeByProject[p.id]).getTime()) / 86_400_000
      : null
    const pastSla = stage?.sla_days != null && daysIn != null && daysIn > stage.sla_days

    let health: Health = 'on_track'
    let reason = 'On track'
    const blockedWork = (blockedRows ?? []).find((b) => b.project_id === p.id && b.pipeline_stage_id === p.current_stage_id)
    if (blockedWork) {
      health = 'blocked'
      reason = `${BLOCK_REASON_LABEL[blockedWork.block_reason as keyof typeof BLOCK_REASON_LABEL] ?? 'waiting'}`
    } else if (pastSla && blockedGate) {
      health = 'blocked'
      reason = `Past ${stage!.label} SLA (${Math.floor(daysIn!)}d) — to move on: ${blockedGate.label}`
    } else if (overdueByProject.has(p.id)) {
      health = 'needs_attention'
      reason = 'Overdue task'
    } else if (pastSla) {
      health = 'needs_attention'
      reason = `Stalled (${Math.floor(daysIn!)}d in ${stage!.label})`
    }

    map.set(p.id, {
      project_id: p.id,
      health,
      health_reason: reason,
      current_stage_label: stage?.label ?? null,
      current_stage_color: stage?.color ?? null,
    })
  }

  return map
}
