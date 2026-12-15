// Capability: Platform — STAB-10 (PRJ-01/02/03, PLAT-026): pipelines, stages and gates.
import { redirect } from 'next/navigation'
import Link from 'next/link'
import { ChevronRight, Workflow } from 'lucide-react'
import { createClient } from '@/lib/supabase/server'
import { PipelineEditor, type EditorPipeline, type EditorStage } from './pipeline-editor'

export const dynamic = 'force-dynamic'

export default async function PipelinesPage({ searchParams }: { searchParams: Promise<{ p?: string }> }) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')
  const { data: profile } = await supabase.from('user_profile').select('tenant_id, role').eq('id', user.id).single()
  if (profile?.role !== 'admin' && profile?.role !== 'manager') redirect('/dashboard')
  const canEdit = profile.role === 'admin'
  const sp = await searchParams

  const [{ data: pipes }, { data: stages }, { data: gates }, { data: projects }, { data: hist }] = await Promise.all([
    supabase.from('pipeline').select('id, key, name, is_active, sort_order').order('sort_order').order('name'),
    supabase.from('pipeline_stage')
      .select('id, segment, stage_key, label, order_index, color, sla_days, is_terminal, is_paving_stage, is_active')
      .eq('tenant_id', profile.tenant_id).order('order_index'),
    supabase.from('gate_requirement')
      .select('id, pipeline_stage_id, label, is_hard, required_document_type, required_field_name, sort_order')
      .not('pipeline_stage_id', 'is', null).order('sort_order'),
    supabase.from('project').select('current_stage_id, segment').is('deleted_at', null),
    supabase.from('project_stage_history').select('from_stage_id, to_stage_id').limit(20000),
  ])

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
      is_active: s.is_active !== false, projects: onStage.get(s.id as string) ?? 0, used: used.has(s.id as string),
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
            Checks you add apply to moves from now on.
          </p>
        </div>
      </div>
      <PipelineEditor canEdit={canEdit} pipelines={pipelines} selectedKey={selectedKey} stages={stageList} />
    </div>
  )
}
