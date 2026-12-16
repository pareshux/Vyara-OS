/**
 * lib/read-models/stage-work.ts — STAB-12 read side.
 * Capability: Revenue (projects) + Platform (tasks, people).
 *
 * One assembler for the project page's stage panel and one for "My stages".
 * Reads through the login's own rules (whole company can read stage work;
 * dealers can't).
 */
import { createClient } from '@/lib/supabase/server'
import { requestClient, requestGatesToMove, requestUser } from '@/lib/supabase/request'
import { isOpen, type BlockReason, type WorkStatus } from '@/lib/stage-work/rules'
import { escalationLines } from '@/lib/read-models/escalation'

export type Person = { id: string; name: string; department: string | null; is_active: boolean }

export type StageWork = {
  id: string
  stage_id: string
  stage_label: string
  stage_order: number
  substage_id: string | null
  substage_label: string | null
  substage_order: number | null
  status: WorkStatus
  responsible_id: string | null
  responsible_name: string | null
  responsible_inactive: boolean
  department: string | null
  /** The department's display name (STAB-13: company's own list). */
  department_name: string | null
  helpers: { id: string; name: string }[]
  block_reason: BlockReason | null
  block_note: string | null
  blocked_since: string | null
  blocked_until: string | null
  blocked_minutes: number
  arrived_at: string
  started_at: string | null
  done_at: string | null
  done_by_name: string | null
  before_tracking: boolean
  before_rework: boolean
  version: number
  sla_days: number | null
  overdue: boolean
  /** STAB-16: who a blocked stage is waiting on, as text ("Mehul", "Procurement", "the customer"). */
  waiting_on: string | null
  waiting_on_kind: 'colleague' | 'department' | 'customer' | 'supplier' | null
  waiting_on_user_id: string | null
  waiting_on_department: string | null
  /** STAB-16: "Escalated to Kiran, 2 hours ago" — only when past its target. */
  escalation: string | null
}

export type StageEvent = {
  id: string
  work_id: string | null
  stage_label: string | null
  substage_label: string | null
  kind: string
  from_status: string | null
  to_status: string | null
  from_user_name: string | null
  to_user_name: string | null
  block_reason: string | null
  waiting_on: string | null
  note: string | null
  attachment_id: string | null
  field_visit_id: string | null
  corrects_event_id: string | null
  actor_id: string | null
  actor_name: string | null
  occurred_at: string
  created_at: string
}

export type ProjectStageWork = {
  me: { id: string; role: string; department: string | null; department_name: string | null; is_manager: boolean }
  tenant_id: string
  project_id: string
  project_owner_id: string | null
  project_closed: boolean
  current_stage_id: string | null
  substages_in_order: boolean
  substage_rule: 'block' | 'remind' | 'none'
  /** Main stage work for every stage the project has touched, in pipeline order. */
  stages: StageWork[]
  /** Sub-stage work of the current stage, in order. */
  current_substages: StageWork[]
  /** Blocking checks to move on from the current stage (what Done needs). */
  done_needs: string[]
  events: StageEvent[]
  people: Person[]
  departments: { key: string; name: string }[]
}

const WORK_SELECT = `id, pipeline_stage_id, pipeline_substage_id, status, responsible_id, department, block_reason, block_note,
  blocked_since, blocked_until, blocked_minutes, arrived_at, started_at, done_at, done_by, before_tracking, before_rework, version,
  waiting_on_kind, waiting_on_user_id, waiting_on_department,
  stage:pipeline_stage_id(label, order_index, sla_days),
  sub:pipeline_substage_id(label, order_index, sla_days)`

type RawWork = Record<string, unknown> & {
  stage: unknown; sub: unknown
}

function one<T>(v: unknown): T | null {
  return (Array.isArray(v) ? (v[0] ?? null) : (v ?? null)) as T | null
}

function shape(w: RawWork, names: Map<string, Person>, helpers: Map<string, { id: string; name: string }[]>, depts: Map<string, string> = new Map()): StageWork {
  const stage = one<{ label: string; order_index: number; sla_days: number | null }>(w.stage)
  const sub = one<{ label: string; order_index: number; sla_days: number | null }>(w.sub)
  const resp = w.responsible_id ? names.get(w.responsible_id as string) : null
  const sla = (sub ? sub.sla_days : null) ?? stage?.sla_days ?? null
  const status = w.status as WorkStatus
  const overdue = sla != null && ['not_started', 'in_progress', 'reopened'].includes(status) &&
    Date.now() - new Date(w.arrived_at as string).getTime() > sla * 86_400_000
  return {
    id: w.id as string,
    stage_id: w.pipeline_stage_id as string,
    stage_label: stage?.label ?? '—',
    stage_order: stage?.order_index ?? 0,
    substage_id: (w.pipeline_substage_id as string | null) ?? null,
    substage_label: sub?.label ?? null,
    substage_order: sub?.order_index ?? null,
    status,
    responsible_id: (w.responsible_id as string | null) ?? null,
    responsible_name: resp?.name ?? null,
    responsible_inactive: !!resp && !resp.is_active,
    department: (w.department as string | null) ?? null,
    department_name: w.department ? depts.get(w.department as string) ?? (w.department as string) : null,
    helpers: helpers.get(w.id as string) ?? [],
    block_reason: (w.block_reason as BlockReason | null) ?? null,
    block_note: (w.block_note as string | null) ?? null,
    blocked_since: (w.blocked_since as string | null) ?? null,
    blocked_until: (w.blocked_until as string | null) ?? null,
    blocked_minutes: (w.blocked_minutes as number) ?? 0,
    arrived_at: w.arrived_at as string,
    started_at: (w.started_at as string | null) ?? null,
    done_at: (w.done_at as string | null) ?? null,
    done_by_name: w.done_by ? (names.get(w.done_by as string)?.name ?? null) : null,
    before_tracking: !!w.before_tracking,
    before_rework: !!w.before_rework,
    version: w.version as number,
    sla_days: sla,
    overdue,
    waiting_on_kind: (w.waiting_on_kind as StageWork['waiting_on_kind']) ?? null,
    waiting_on_user_id: (w.waiting_on_user_id as string | null) ?? null,
    waiting_on_department: (w.waiting_on_department as string | null) ?? null,
    waiting_on: w.status !== 'blocked' ? null
      : w.waiting_on_kind === 'colleague' ? (names.get(w.waiting_on_user_id as string)?.name ?? 'a colleague')
      : w.waiting_on_kind === 'department' ? (depts.get(w.waiting_on_department as string) ?? (w.waiting_on_department as string))
      : w.waiting_on_kind ? `the ${w.waiting_on_kind}` : null,
    escalation: null,
  }
}

async function me(supabase: Awaited<ReturnType<typeof createClient>>) {
  const user = await requestUser()
  if (!user) return null
  const { data: p } = await supabase.from('user_profile').select('id, tenant_id, role, department').eq('id', user.id).single()
  if (!p) return null
  return {
    id: p.id as string, tenant_id: p.tenant_id as string, role: p.role as string,
    department: (p.department as string | null) ?? null, is_manager: p.role === 'admin' || p.role === 'manager',
  }
}

/** key → name for the company's departments (all, retired included). */
async function loadDepartments(supabase: Awaited<ReturnType<typeof createClient>>, tenantId: string) {
  const { data } = await supabase.from('department').select('key, name, is_active, sort_order')
    .eq('tenant_id', tenantId).order('sort_order').order('name')
  const rows = (data ?? []) as { key: string; name: string; is_active: boolean }[]
  return { names: new Map(rows.map((d) => [d.key, d.name])), active: rows.filter((d) => d.is_active).map((d) => ({ key: d.key, name: d.name })) }
}

async function loadPeople(supabase: Awaited<ReturnType<typeof createClient>>, tenantId: string): Promise<Person[]> {
  const { data } = await supabase.from('user_profile')
    .select('id, full_name, department, is_active, role').eq('tenant_id', tenantId).neq('role', 'dealer').order('full_name')
  return (data ?? []).map((u) => ({
    id: u.id as string, name: (u.full_name as string) || 'Unnamed', department: (u.department as string | null) ?? null, is_active: !!u.is_active,
  }))
}

export async function getProjectStageWork(projectId: string): Promise<ProjectStageWork | null> {
  const supabase = await requestClient()
  const user = await me(supabase)
  if (!user) return null

  // STAB-18: one round for everything that only needs the project and the
  // company; what's needed to move on starts now too (shared, see request.ts).
  const gatesP = requestGatesToMove(projectId).catch(() => null)
  const [{ data: project }, { data: works }, { data: events }, people, depts] = await Promise.all([
    supabase.from('project').select('id, tenant_id, owner_id, current_stage_id, deleted_at, current:current_stage_id(is_terminal, substages_in_order, substage_rule)')
      .eq('id', projectId).maybeSingle(),
    supabase.from('project_stage_work').select(WORK_SELECT).eq('project_id', projectId),
    supabase.from('project_stage_event')
      .select('id, work_id, stage_label, substage_label, kind, from_status, to_status, from_user_name, to_user_name, block_reason, waiting_on, note, attachment_id, field_visit_id, corrects_event_id, actor_id, actor_name, occurred_at, created_at')
      .eq('project_id', projectId).order('created_at', { ascending: false }).limit(300),
    loadPeople(supabase, user.tenant_id),
    loadDepartments(supabase, user.tenant_id),
  ])
  if (!project) return null

  const workIds = (works ?? []).map((w) => w.id as string)
  const [{ data: helperRows }, esc] = await Promise.all([
    workIds.length
      ? supabase.from('project_stage_helper').select('work_id, user_id').in('work_id', workIds)
      : Promise.resolve({ data: [] as { work_id: string; user_id: string }[] }),
    escalationLines(supabase, workIds),
  ])

  const names = new Map(people.map((p) => [p.id, p]))
  const helpers = new Map<string, { id: string; name: string }[]>()
  for (const h of helperRows ?? []) {
    const list = helpers.get(h.work_id as string) ?? []
    list.push({ id: h.user_id as string, name: names.get(h.user_id as string)?.name ?? 'Someone' })
    helpers.set(h.work_id as string, list)
  }

  const shaped = ((works ?? []) as RawWork[]).map((w) => ({ ...shape(w, names, helpers, depts.names), escalation: esc.get(w.id as string) ?? null }))
  const stages = shaped.filter((w) => !w.substage_id).sort((a, b) => a.stage_order - b.stage_order)
  const current = one<{ is_terminal: boolean; substages_in_order: boolean; substage_rule: 'block' | 'remind' | 'none' }>(project.current)
  const currentSubs = shaped
    .filter((w) => w.substage_id && w.stage_id === project.current_stage_id)
    .sort((a, b) => (a.substage_order ?? 0) - (b.substage_order ?? 0))

  const closed = !!project.deleted_at || !!current?.is_terminal
  let doneNeeds: string[] = []
  const currentMain = stages.find((s) => s.stage_id === project.current_stage_id)
  if (!closed && currentMain && isOpen(currentMain.status)) {
    const g = await gatesP
    if (g?.ok) doneNeeds = g.data.gates.filter((x) => x.is_hard && !x.satisfied).map((x) => x.label)
  }

  return {
    me: { id: user.id, role: user.role, department: user.department, department_name: user.department ? depts.names.get(user.department) ?? user.department : null, is_manager: user.is_manager },
    tenant_id: project.tenant_id as string,
    project_id: projectId,
    project_owner_id: (project.owner_id as string | null) ?? null,
    project_closed: closed,
    current_stage_id: (project.current_stage_id as string | null) ?? null,
    substages_in_order: !!current?.substages_in_order,
    substage_rule: current?.substage_rule ?? 'remind',
    stages,
    current_substages: currentSubs,
    done_needs: doneNeeds,
    events: (events ?? []) as StageEvent[],
    people: people.filter((p) => p.is_active),
    departments: depts.active,
  }
}

// ─── My stages ──────────────────────────────────────────────────────

export type MyStageRow = StageWork & {
  project_id: string
  project_name: string
  why: 'mine' | 'helping' | 'to_take' | 'attention' | 'waiting_on_me'
  attention?: string
}

export type MyStages = {
  me: ProjectStageWork['me']
  mine: MyStageRow[]
  to_take: MyStageRow[]
  /** STAB-16: blocked stages waiting on me or my department. */
  waiting_on_me: MyStageRow[]
  attention: MyStageRow[]
}

/**
 * Open stage work on projects' current stages:
 *  - mine: I'm responsible, or helping;
 *  - to take: waiting for someone in my department;
 *  - needs attention (managers): blocked, overdue, nobody responsible, or
 *    the responsible person has been deactivated.
 */
export async function getMyStages(): Promise<MyStages | null> {
  const supabase = await createClient()
  const user = await me(supabase)
  if (!user) return null
  const [people, depts] = await Promise.all([loadPeople(supabase, user.tenant_id), loadDepartments(supabase, user.tenant_id)])
  const names = new Map(people.map((p) => [p.id, p]))

  const { data: rows } = await supabase.from('project_stage_work')
    .select(`${WORK_SELECT}, project:project_id(id, name, current_stage_id, deleted_at, owner_id)`)
    .in('status', ['not_started', 'in_progress', 'blocked', 'reopened'])
    .order('arrived_at', { ascending: true })
    .limit(2000)

  const live = ((rows ?? []) as (RawWork & { project: unknown })[]).filter((r) => {
    const p = one<{ current_stage_id: string; deleted_at: string | null }>(r.project)
    return p && !p.deleted_at && p.current_stage_id === r.pipeline_stage_id
  })
  const ids = live.map((r) => r.id as string)
  const { data: helperRows } = ids.length
    ? await supabase.from('project_stage_helper').select('work_id, user_id').in('work_id', ids)
    : { data: [] as { work_id: string; user_id: string }[] }
  const helpers = new Map<string, { id: string; name: string }[]>()
  for (const h of helperRows ?? []) {
    const list = helpers.get(h.work_id as string) ?? []
    list.push({ id: h.user_id as string, name: names.get(h.user_id as string)?.name ?? 'Someone' })
    helpers.set(h.work_id as string, list)
  }

  const esc = await escalationLines(supabase, ids)
  const out: MyStages = { me: { id: user.id, role: user.role, department: user.department, department_name: user.department ? depts.names.get(user.department) ?? user.department : null, is_manager: user.is_manager }, mine: [], to_take: [], waiting_on_me: [], attention: [] }
  for (const r of live) {
    const p = one<{ id: string; name: string; owner_id: string | null }>(r.project)!
    const w = { ...shape(r, names, helpers, depts.names), escalation: esc.get(r.id as string) ?? null }
    const base = { ...w, project_id: p.id, project_name: p.name }
    const effective = w.responsible_id && !w.responsible_inactive ? w.responsible_id : (w.department ? null : p.owner_id)
    if (effective === user.id) out.mine.push({ ...base, why: 'mine' })
    else if (w.helpers.some((h) => h.id === user.id)) out.mine.push({ ...base, why: 'helping' })
    else if (w.department && !w.responsible_id && (w.department === user.department)) out.to_take.push({ ...base, why: 'to_take' })
    if (w.status === 'blocked' && (w.waiting_on_user_id === user.id
        || (w.waiting_on_kind === 'department' && user.department && w.waiting_on_department === user.department))) {
      out.waiting_on_me.push({ ...base, why: 'waiting_on_me' })
    }

    if (user.is_manager) {
      // STAB-16: "past its target" comes from the same targets as the ladder.
      const reason =
        w.status === 'blocked' ? `Blocked${w.waiting_on ? ` — waiting on ${w.waiting_on}` : ''}`
        : w.responsible_inactive ? `${w.responsible_name} is no longer active`
        : w.escalation && !w.responsible_id && w.department ? `Nobody in ${w.department_name} has taken it`
        : w.escalation ? 'Past its target'
        : w.overdue ? 'Overdue'
        : null
      if (reason) out.attention.push({ ...base, why: 'attention', attention: reason })
    }
  }
  return out
}
