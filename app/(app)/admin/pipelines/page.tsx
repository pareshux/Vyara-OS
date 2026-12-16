// Capability: Platform — STAB-10 (PRJ-01/02/03, PLAT-026): pipelines, stages and gates.
import { redirect } from 'next/navigation'
import Link from 'next/link'
import { ChevronRight, Workflow } from 'lucide-react'
import { createClient } from '@/lib/supabase/server'
import { PipelineEditor, type EditorPipeline, type EditorStage, type EditorPerson } from './pipeline-editor'

export const dynamic = 'force-dynamic'

export default async function PipelinesPage({ searchParams }: { searchParams: Promise<{ p?: string }> }) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')
  const { data: profile } = await supabase.from('user_profile').select('tenant_id, role').eq('id', user.id).single()
  if (profile?.role !== 'admin' && profile?.role !== 'manager') redirect('/dashboard')
  const canEdit = profile.role === 'admin'
  const sp = await searchParams

  const [{ data: pipes }, { data: stages }, { data: gates }, { data: projects }, { data: hist }, { data: subs }, { data: usedSubs }, { data: users }] = await Promise.all([
    supabase.from('pipeline').select('id, key, name, is_active, sort_order').order('sort_order').order('name'),
    supabase.from('pipeline_stage')
      .select('id, segment, stage_key, label, order_index, color, sla_days, is_terminal, is_paving_stage, is_active, substages_in_order, substage_rule, default_mode, default_user_id, default_department, starts_won_projects')
      .eq('tenant_id', profile.tenant_id).order('order_index'),
    supabase.from('gate_requirement')
      .select('id, pipeline_stage_id, label, is_hard, required_document_type, required_field_name, sort_order')
      .not('pipeline_stage_id', 'is', null).order('sort_order'),
    supabase.from('project').select('current_stage_id, segment').is('deleted_at', null),
    supabase.from('project_stage_history').select('from_stage_id, to_stage_id').limit(20000),
    // STAB-12: sub-stages, which have been used, and the people to pick from.
    supabase.from('pipeline_substage')
      .select('id, pipeline_stage_id, substage_key, label, order_index, sla_days, is_active, is_auto, default_mode, default_user_id, default_department')
      .eq('tenant_id', profile.tenant_id).order('order_index'),
    supabase.from('project_stage_work').select('pipeline_substage_id').not('pipeline_substage_id', 'is', null).limit(20000),
    supabase.from('user_profile').select('id, full_name, department, is_active, role').eq('tenant_id', profile.tenant_id).neq('role', 'dealer').order('full_name'),
  ])
  // STAB-13: the company's own department list (Settings → Team and departments).
  const { data: depts } = await supabase.from('department').select('key, name, is_active')
    .eq('tenant_id', profile.tenant_id).order('sort_order').order('name')
  const usedSub = new Set((usedSubs ?? []).map((u) => u.pipeline_substage_id as string))
  const people: EditorPerson[] = (users ?? []).filter((u) => u.is_active).map((u) => ({
    id: u.id as string, name: (u.full_name as string) || 'Unnamed', department: (u.department as string | null) ?? null,
  }))
  const departments = (depts ?? []).filter((d) => d.is_active).map((d) => ({ key: d.key as string, name: d.name as string }))

  const onStage = new Map<string, number>()
  const perPipeline = new Map<string, number>()
  for (const p of projects ?? []) {
    if (p.current_stage_id) onStage.set(p.current_stage_id as string, (onStage.get(p.current_stage_id as string) ?? 0) + 1)
    perPipeline.set(p.segment as string, (perPipeline.get(p.segment as string) ?? 0) + 1)
  }
  const used = new Set<string>()
  for (const h of hist ?? []) { if (h.from_stage_id) used.add(h.from_stage_id as string); if (h.to_stage_id) used.add(h.to_stage_id as string) }
  for (const k of onStage.keys()) used.add(k)

  const pipelines: EditorPipeline[] = (pipes ?? []).map((p) => ({
    id: p.id as string, key: p.key as string, name: p.name as string, is_active: p.is_active as boolean,
    projects: perPipeline.get(p.key as string) ?? 0,
    stages: (stages ?? []).filter((s) => s.segment === p.key).length,
  }))
  const selectedKey = pipelines.find((p) => p.key === sp.p)?.key ?? pipelines[0]?.key ?? null
  const stageList: EditorStage[] = (stages ?? [])
    .filter((s) => s.segment === selectedKey)
    .map((s) => ({
      id: s.id as string, stage_key: s.stage_key as string, label: s.label as string, color: (s.color as string) ?? '#94a3b8',
      sla_days: (s.sla_days as number | null) ?? null, is_terminal: !!s.is_terminal, is_paving_stage: !!s.is_paving_stage,
      starts_won_projects: !!s.starts_won_projects,
      is_active: s.is_active !== false, projects: onStage.get(s.id as string) ?? 0, used: used.has(s.id as string),
      substages_in_order: !!s.substages_in_order, substage_rule: (s.substage_rule as 'block' | 'remind' | 'none') ?? 'remind',
      default_mode: (s.default_mode as EditorStage['default_mode']) ?? 'project_owner',
      default_user_id: (s.default_user_id as string | null) ?? null, default_department: (s.default_department as string | null) ?? null,
      substages: (subs ?? []).filter((x) => x.pipeline_stage_id === s.id).map((x) => ({
        id: x.id as string, label: x.label as string, sla_days: (x.sla_days as number | null) ?? null,
        is_active: x.is_active !== false, is_auto: !!x.is_auto, used: usedSub.has(x.id as string),
        default_mode: (x.default_mode as EditorStage['substages'][number]['default_mode']) ?? 'stage',
        default_user_id: (x.default_user_id as string | null) ?? null, default_department: (x.default_department as string | null) ?? null,
      })),
      gates: (gates ?? []).filter((g) => g.pipeline_stage_id === s.id).map((g) => ({
        id: g.id as string, label: g.label as string, is_hard: !!g.is_hard,
        required_document_type: (g.required_document_type as string | null) ?? null,
        required_field_name: (g.required_field_name as string | null) ?? null,
      })),
    }))

  return (
    <div className="p-4 md:p-6 flex flex-col gap-4 max-w-5xl">
      <div className="flex items-center gap-1.5 text-sm text-muted-foreground">
        <Link href="/admin" className="hover:text-foreground">Settings</Link>
        <ChevronRight className="size-3.5" />
        <span className="text-foreground font-medium">Pipelines and stages</span>
      </div>
      <div className="flex items-center gap-3">
        <div className="flex size-10 items-center justify-center rounded-xl bg-primary/10 text-primary">
          <Workflow className="size-5" />
        </div>
        <div>
          <h1 className="text-lg font-semibold">Pipelines and stages</h1>
          <p className="text-sm text-muted-foreground">
            The steps a project moves through, and what must be in place before it can enter a step. Renaming a stage
            doesn’t change past timeline entries. A stage projects have used can’t be deleted — retire it instead.
            Checks you add apply to moves from now on. Under each stage, choose who works it by default and its
            sub-stages — people can be changed on each project.
          </p>
        </div>
      </div>
      <PipelineEditor canEdit={canEdit} pipelines={pipelines} selectedKey={selectedKey} stages={stageList} people={people} departments={departments} />
    </div>
  )
}
