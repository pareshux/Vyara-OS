import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { ProjectsClient } from './projects-client'
import { getProjectProgressBatch, type Health } from '@/lib/read-models/project-progress'

export const dynamic = 'force-dynamic'

const SEG_LABELS: Record<string, string> = {
  architect: 'Architect',
  dealer: 'Dealer',
  tender: 'Tender',
  retail: 'Retail',
  government: 'Government',
  corporate: 'Corporate',
  generic: 'Generic',
}

export default async function ProjectsPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; stage?: string; owner?: string; segment?: string; mine?: string; work?: string }>
}) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')

  const sp = await searchParams
  const q = (sp.q ?? '').trim()
  const stageFilter = sp.stage ?? null
  const ownerFilter = sp.owner ?? null
  const segmentFilter = sp.segment ?? null

  const [{ data: allProjectsRaw }, { data: firms }, { data: users }, { data: pipelineRows }] = await Promise.all([
    supabase
      .from('project')
      .select(
        'id, name, segment, city, estimated_value, current_stage:current_stage_id(id, label, color), owner:owner_id(id, full_name)'
      )
      .is('deleted_at', null)
      .order('created_at', { ascending: false }),
    supabase.from('firm').select('id, name').is('deleted_at', null).order('name'),
    supabase.from('user_profile').select('id, full_name').eq('is_active', true).order('full_name'),
    // STAB-10: the company's own pipelines (all, for labels; active ones for new projects).
    supabase.from('pipeline').select('key, name, is_active').order('sort_order').order('name'),
  ])
  const pipelineNames = new Map((pipelineRows ?? []).map((p) => [p.key as string, p.name as string]))
  const activePipelines = (pipelineRows ?? []).filter((p) => p.is_active).map((p) => ({ key: p.key as string, name: p.name as string }))

  type ProjectBase = {
    id: string
    name: string
    segment: string
    city: string | null
    estimated_value: number | null
    current_stage: { id: string; label: string; color: string } | null
    owner: { id: string; full_name: string } | null
  }

  const allProjects = (allProjectsRaw ?? []) as unknown as ProjectBase[]

  // Stage count distribution from the FULL set (always shows true totals)
  const stageCounts = allProjects.reduce<Record<string, { id: string; label: string; color: string; count: number }>>(
    (acc, p) => {
      if (!p.current_stage) return acc
      const key = p.current_stage.id
      if (!acc[key]) acc[key] = { id: key, label: p.current_stage.label, color: p.current_stage.color, count: 0 }
      acc[key].count++
      return acc
    },
    {}
  )

  // Unique filter options derived from data
  const stageOptionsMap = new Map<string, { id: string; label: string; color: string }>()
  const ownerOptionsMap = new Map<string, { id: string; label: string }>()
  for (const p of allProjects) {
    if (p.current_stage) stageOptionsMap.set(p.current_stage.id, { id: p.current_stage.id, label: p.current_stage.label, color: p.current_stage.color })
    if (p.owner) ownerOptionsMap.set(p.owner.id, { id: p.owner.id, label: p.owner.full_name })
  }
  const stageOptions = [...stageOptionsMap.values()]
  const ownerOptions = [...ownerOptionsMap.values()]

  const segmentOptions = [
    ...new Set(allProjects.map((p) => p.segment).filter(Boolean)),
  ].map((s) => ({ value: s, label: pipelineNames.get(s) ?? SEG_LABELS[s] ?? s }))

  // Apply filters in-memory (avoids a second DB round-trip; project list is bounded)
  let filtered = allProjects
  if (q) {
    const needle = q.toLowerCase()
    filtered = filtered.filter(
      (p) =>
        p.name.toLowerCase().includes(needle) ||
        (p.city ?? '').toLowerCase().includes(needle)
    )
  }
  if (stageFilter) filtered = filtered.filter((p) => p.current_stage?.id === stageFilter)
  if (ownerFilter) filtered = filtered.filter((p) => p.owner?.id === ownerFilter)
  if (segmentFilter) filtered = filtered.filter((p) => p.segment === segmentFilter)

  // STAB-12: "on my stages" and the current stage's work status.
  if (sp.mine === '1' || sp.work) {
    const ids = filtered.map((p) => p.id)
    const [{ data: works }, { data: helps }] = await Promise.all([
      supabase.from('project_stage_work')
        .select('id, project_id, pipeline_stage_id, pipeline_substage_id, status, responsible_id, department, arrived_at, stage:pipeline_stage_id(sla_days)')
        .in('project_id', ids.length ? ids : ['00000000-0000-0000-0000-000000000000']),
      supabase.from('project_stage_helper').select('work_id').eq('user_id', user.id),
    ])
    const helping = new Set((helps ?? []).map((h) => h.work_id as string))
    const byId = new Map(filtered.map((p) => [p.id, p]))
    const keep = new Set<string>()
    const mineSet = new Set<string>()
    for (const w of works ?? []) {
      const p = byId.get(w.project_id as string)
      if (!p || p.current_stage?.id !== w.pipeline_stage_id) continue
      const open = ['not_started', 'in_progress', 'blocked', 'reopened'].includes(w.status as string)
      const mine = w.responsible_id === user.id || helping.has(w.id as string) || (!w.responsible_id && !w.department && p.owner?.id === user.id)
      if (open && mine) mineSet.add(p.id)
      if (!w.pipeline_substage_id && sp.work) {
        const sla = (Array.isArray(w.stage) ? w.stage[0] : w.stage) as { sla_days: number | null } | null
        const overdue = open && w.status !== 'blocked' && sla?.sla_days != null &&
          Date.now() - new Date(w.arrived_at as string).getTime() > sla.sla_days * 86_400_000
        if (sp.work === 'overdue' ? overdue : w.status === sp.work) keep.add(p.id)
      }
    }
    if (sp.mine === '1') filtered = filtered.filter((p) => mineSet.has(p.id))
    if (sp.work) filtered = filtered.filter((p) => keep.has(p.id))
  }

  // Health dots for the filtered set only
  const progressMap = await getProjectProgressBatch(filtered.map((p) => p.id))
  const projectList = filtered.map((p) => ({
    ...p,
    health: (progressMap.get(p.id)?.health ?? 'on_track') as Health,
    health_reason: progressMap.get(p.id)?.health_reason ?? 'On track',
  }))

  return (
    <div className="p-4 md:p-6 flex flex-col gap-4 max-w-6xl">
      <ProjectsClient
        projects={projectList}
        firms={(firms ?? []) as { id: string; name: string }[]}
        users={(users ?? []) as { id: string; full_name: string }[]}
        currentUserId={user.id}
        stageCounts={Object.values(stageCounts)}
        stageOptions={stageOptions}
        ownerOptions={ownerOptions}
        segmentOptions={segmentOptions}
        pipelines={activePipelines}
        totalCount={allProjects.length}
        filteredCount={filtered.length}
      />
    </div>
  )
}
