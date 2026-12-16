// Capability: Revenue (projects) — STAB-27 projects list.
// One row per project: name with customer and city, where it is in its
// pipeline (stage N of M with a bar), its health with the reason in words,
// owner and value. Status pills (blocked / needs attention / on track / mine)
// on top; search, stage, owner and pipeline below.
import { redirect } from 'next/navigation'
import { requestClient, requestUser } from '@/lib/supabase/request'
import { ProjectsClient, type ProjectRow } from './projects-client'
import { getProjectProgressBatch, type Health } from '@/lib/read-models/project-progress'
import { BLOCK_REASON_LABEL, type BlockReason } from '@/lib/stage-work/rules'
import { daysBetween, istDate, todayIST } from '@/lib/dates/ist'

export const dynamic = 'force-dynamic'

const one = <T,>(v: T | T[] | null | undefined): T | null => (Array.isArray(v) ? v[0] ?? null : v ?? null)
const HEALTH_ORDER: Record<Health, number> = { blocked: 0, needs_attention: 1, on_track: 2 }

export default async function ProjectsPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; stage?: string; owner?: string; segment?: string; mine?: string; work?: string; health?: string }>
}) {
  const user = await requestUser()
  if (!user) redirect('/login')
  const supabase = await requestClient()

  const sp = await searchParams
  const q = (sp.q ?? '').trim()

  const [{ data: allProjectsRaw }, { data: firms }, { data: users }, { data: pipelineRows }, { data: stageRows }] = await Promise.all([
    supabase
      .from('project')
      .select('id, name, segment, city, estimated_value, order_value, current_stage_id, buyer:buyer_firm_id(name), owner:owner_id(id, full_name)')
      .is('deleted_at', null)
      .order('created_at', { ascending: false }),
    supabase.from('firm').select('id, name').is('deleted_at', null).order('name'),
    supabase.from('user_profile').select('id, full_name').eq('is_active', true).order('full_name'),
    // STAB-10: the company's own pipelines (all, for labels; active ones for new projects).
    supabase.from('pipeline').select('key, name, is_active').order('sort_order').order('name'),
    supabase.from('pipeline_stage').select('id, segment, stage_key, label, color, order_index, is_active, is_terminal').order('order_index'),
  ])
  const pipelineNames = new Map((pipelineRows ?? []).map((p) => [p.key as string, p.name as string]))
  const activePipelines = (pipelineRows ?? []).filter((p) => p.is_active).map((p) => ({ key: p.key as string, name: p.name as string }))

  // Stage position: the pipeline's active stages in order, Lost left out.
  type StageRow = { id: string; segment: string; stage_key: string; label: string; color: string; order_index: number; is_active: boolean; is_terminal: boolean }
  const stagesById = new Map(((stageRows ?? []) as StageRow[]).map((s) => [s.id, s]))
  const flowBySegment = new Map<string, StageRow[]>()
  for (const s of (stageRows ?? []) as StageRow[]) {
    if (!s.is_active || s.stage_key === 'lost') continue
    const l = flowBySegment.get(s.segment) ?? []
    l.push(s)
    flowBySegment.set(s.segment, l)
  }

  type Raw = {
    id: string; name: string; segment: string; city: string | null; estimated_value: number | null; order_value: number | null
    current_stage_id: string | null; buyer: unknown; owner: unknown
  }
  const all = (allProjectsRaw ?? []) as Raw[]
  const multiPipeline = new Set(all.map((p) => p.segment)).size > 1
  // Name the pipeline only on rows outside the company's main one (most projects).
  const segCount = new Map<string, number>()
  for (const p of all) segCount.set(p.segment, (segCount.get(p.segment) ?? 0) + 1)
  const mainSegment = [...segCount].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null

  // Filters other than status first, so the status pills count what's shown.
  let base = all
  if (q) {
    const needle = q.toLowerCase()
    base = base.filter((p) => p.name.toLowerCase().includes(needle) || (p.city ?? '').toLowerCase().includes(needle)
      || (one(p.buyer as { name: string } | null)?.name ?? '').toLowerCase().includes(needle))
  }
  if (sp.stage) base = base.filter((p) => p.current_stage_id === sp.stage)
  if (sp.owner) base = base.filter((p) => one(p.owner as { id: string } | null)?.id === sp.owner)
  if (sp.segment) base = base.filter((p) => p.segment === sp.segment)

  const ids = base.map((p) => p.id)
  const noIds = ['00000000-0000-0000-0000-000000000000']
  const [progressMap, { data: works }, { data: helps }, { data: depts }] = await Promise.all([
    getProjectProgressBatch(ids),
    supabase.from('project_stage_work')
      .select('id, project_id, pipeline_stage_id, pipeline_substage_id, status, responsible_id, department, arrived_at, block_reason, blocked_since, waiting_on_kind, waiting_on_department, waiting_on:waiting_on_user_id(full_name), substage:pipeline_substage_id(label), stage:pipeline_stage_id(label, sla_days)')
      .in('project_id', ids.length ? ids : noIds),
    supabase.from('project_stage_helper').select('work_id').eq('user_id', user.id),
    supabase.from('department').select('key, name'),
  ])
  const deptName = new Map((depts ?? []).map((d) => [d.key as string, d.name as string]))
  const helping = new Set((helps ?? []).map((h) => h.work_id as string))

  // STAB-12: "on my stages", the current stage's work status, and the block in words.
  type Work = {
    id: string; project_id: string; pipeline_stage_id: string; pipeline_substage_id: string | null; status: string
    responsible_id: string | null; department: string | null; arrived_at: string | null; block_reason: string | null
    blocked_since: string | null; waiting_on_kind: string | null; waiting_on_department: string | null
    waiting_on: unknown; substage: unknown; stage: unknown
  }
  const byProject = new Map(base.map((p) => [p.id, p]))
  const mineSet = new Set<string>()
  const workKeep = new Set<string>()
  const blockText = new Map<string, string>()
  const today = todayIST()
  for (const w of (works ?? []) as Work[]) {
    const p = byProject.get(w.project_id)
    if (!p || p.current_stage_id !== w.pipeline_stage_id) continue
    const open = ['not_started', 'in_progress', 'blocked', 'reopened'].includes(w.status)
    const owner = one(p.owner as { id: string } | null)
    if (open && (w.responsible_id === user.id || helping.has(w.id) || (!w.responsible_id && !w.department && owner?.id === user.id))) mineSet.add(p.id)
    if (!w.pipeline_substage_id && sp.work) {
      const sla = one(w.stage as { sla_days: number | null } | null)?.sla_days
      const overdue = open && w.status !== 'blocked' && sla != null && w.arrived_at != null
        && Date.now() - new Date(w.arrived_at).getTime() > sla * 86_400_000
      if (sp.work === 'overdue' ? overdue : w.status === sp.work) workKeep.add(p.id)
    }
    if (w.status === 'blocked' && (w.pipeline_substage_id || !blockText.has(p.id))) {
      const label = one(w.substage as { label: string } | null)?.label ?? one(w.stage as { label: string } | null)?.label ?? 'A stage'
      const who = w.waiting_on_kind === 'colleague' ? one(w.waiting_on as { full_name: string } | null)?.full_name ?? null
        : w.waiting_on_kind === 'department' ? deptName.get(w.waiting_on_department ?? '') ?? w.waiting_on_department
        : w.waiting_on_kind === 'customer' ? 'the customer'
        : w.waiting_on_kind === 'supplier' ? 'a supplier' : null
      const days = w.blocked_since ? Math.max(0, daysBetween(istDate(w.blocked_since), today)) : null
      blockText.set(p.id, `${label} — ${who ? `waiting on ${who}` : (BLOCK_REASON_LABEL[w.block_reason as BlockReason] ?? 'blocked').toLowerCase()}${days != null ? `, ${days} day${days === 1 ? '' : 's'}` : ''}`)
    }
  }
  if (sp.mine === '1') base = base.filter((p) => mineSet.has(p.id))
  if (sp.work) base = base.filter((p) => workKeep.has(p.id))

  const rows: ProjectRow[] = base.map((p) => {
    const prog = progressMap.get(p.id)
    const health = (prog?.health ?? 'on_track') as Health
    const stage = p.current_stage_id ? stagesById.get(p.current_stage_id) ?? null : null
    const flow = flowBySegment.get(p.segment) ?? []
    const idx = stage ? flow.findIndex((s) => s.id === stage.id) : -1
    const orderValue = Number(p.order_value ?? 0)
    const owner = one(p.owner as { id: string; full_name: string } | null)
    return {
      id: p.id,
      name: p.name,
      customer: one(p.buyer as { name: string } | null)?.name ?? null,
      city: p.city,
      pipeline: multiPipeline && p.segment !== mainSegment ? pipelineNames.get(p.segment) ?? p.segment : null,
      stage: stage ? { id: stage.id, label: stage.label, color: stage.color, no: idx >= 0 ? idx + 1 : null, total: flow.length || null, final: stage.is_terminal } : null,
      health,
      reason: health === 'blocked' ? blockText.get(p.id) ?? prog?.health_reason ?? 'Blocked' : health === 'needs_attention' ? prog?.health_reason ?? 'Needs attention' : null,
      owner: owner ? { id: owner.id, name: owner.full_name } : null,
      value: orderValue > 0 ? orderValue : Number(p.estimated_value ?? 0) || null,
      valueIsEstimate: !(orderValue > 0),
      mine: mineSet.has(p.id),
    }
  })

  const counts = { blocked: 0, needs_attention: 0, on_track: 0 } as Record<Health, number>
  for (const r of rows) counts[r.health]++
  const health = sp.health && sp.health in HEALTH_ORDER ? (sp.health as Health) : null
  const shown = (health ? rows.filter((r) => r.health === health) : rows)
    .sort((a, b) => HEALTH_ORDER[a.health] - HEALTH_ORDER[b.health] || a.name.localeCompare(b.name))

  // Filter options. Stages with the same name in two pipelines say which.
  const stageOpts = new Map<string, { value: string; label: string; color: string; count: number; segment: string }>()
  for (const p of all) {
    const s = p.current_stage_id ? stagesById.get(p.current_stage_id) : null
    if (!s) continue
    const o = stageOpts.get(s.id) ?? { value: s.id, label: s.label, color: s.color, count: 0, segment: s.segment }
    o.count++
    stageOpts.set(s.id, o)
  }
  const labelCount = new Map<string, number>()
  for (const o of stageOpts.values()) labelCount.set(o.label, (labelCount.get(o.label) ?? 0) + 1)
  const stageOptions = [...stageOpts.values()]
    .sort((a, b) => (stagesById.get(a.value)?.order_index ?? 0) - (stagesById.get(b.value)?.order_index ?? 0))
    .map((o) => ({
      value: o.value, color: o.color,
      label: `${o.label}${(labelCount.get(o.label) ?? 0) > 1 ? ` · ${pipelineNames.get(o.segment) ?? o.segment}` : ''} (${o.count})`,
    }))
  const ownerMap = new Map<string, string>()
  for (const p of all) { const o = one(p.owner as { id: string; full_name: string } | null); if (o) ownerMap.set(o.id, o.full_name) }
  const ownerOptions = [...ownerMap].map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label))
  const pipelineOptions = multiPipeline
    ? [...new Set(all.map((p) => p.segment))].map((s) => ({ value: s, label: pipelineNames.get(s) ?? s }))
    : []

  return (
    <div className="p-4 md:p-6 flex flex-col gap-4 max-w-6xl">
      <ProjectsClient
        rows={shown}
        counts={counts}
        mineCount={mineSet.size}
        firms={(firms ?? []) as { id: string; name: string }[]}
        users={(users ?? []) as { id: string; full_name: string }[]}
        currentUserId={user.id}
        stageOptions={stageOptions}
        ownerOptions={ownerOptions}
        pipelineOptions={pipelineOptions}
        pipelines={activePipelines}
        totalCount={all.length}
        filtered={!!(q || sp.stage || sp.owner || sp.segment || sp.mine || sp.work || health)}
        work={sp.work ?? null}
      />
    </div>
  )
}
