'use server'

import { revalidatePath } from 'next/cache'
import { createClient } from '@/lib/supabase/server'
import { createTrustedClient } from '@/lib/supabase/trusted'
import { visibleStages } from '@/lib/pipelines/stages'

async function getActorContext() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return null

  const { data: profile } = await supabase
    .from('user_profile')
    .select('tenant_id, role')
    .eq('id', user.id)
    .single()

  if (!profile) return null
  return { supabase, userId: user.id, tenantId: profile.tenant_id, role: profile.role }
}

export async function createProject(params: {
  name: string
  segment: string
  owner_id: string
  buyer_firm_id?: string
  architect_firm_id?: string
  city?: string
  estimated_value?: number
}): Promise<{ id: string } | { error: string }> {
  const ctx = await getActorContext()
  if (!ctx) return { error: 'Not authenticated' }

  const { supabase, userId, tenantId } = ctx

  // STAB-10: the pipeline must be one of the company's active pipelines, and
  // the project starts on its first active stage. No fallback to another
  // pipeline's stage (that used to put projects on a random first stage).
  const segment = params.segment.trim().toLowerCase()
  const { data: pipeline } = await supabase
    .from('pipeline')
    .select('key, name, is_active')
    .eq('tenant_id', tenantId)
    .eq('key', segment)
    .maybeSingle()
  if (!pipeline || !pipeline.is_active) return { error: 'Choose one of the company’s pipelines' }

  const { data: stageRows, error: stageError } = await supabase
    .from('pipeline_stage')
    .select('id, tenant_id, segment, is_active, order_index, stage_key')
    .or(`tenant_id.eq.${tenantId},tenant_id.is.null`)
    .eq('segment', segment)
    .order('order_index', { ascending: true })
  if (stageError) return { error: stageError.message }
  const initialStage = visibleStages(stageRows ?? []).find((st) => st.stage_key !== 'lost')
  if (!initialStage) return { error: `The ${pipeline.name} pipeline has no stages yet — the owner adds them in Settings → Pipelines and stages.` }

  return insertProject(supabase, tenantId, userId, { ...params, segment }, initialStage.id)
}

async function insertProject(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: any,
  tenantId: string,
  userId: string,
  params: {
    name: string
    segment: string
    owner_id: string
    buyer_firm_id?: string
    architect_firm_id?: string
    city?: string
    estimated_value?: number
  },
  stageId: string
): Promise<{ id: string } | { error: string }> {
  const { data: project, error: projectError } = await supabase
    .from('project')
    .insert({
      tenant_id: tenantId,
      name: params.name,
      segment: params.segment,
      current_stage_id: stageId,
      owner_id: params.owner_id,
      buyer_firm_id: params.buyer_firm_id ?? null,
      architect_firm_id: params.architect_firm_id ?? null,
      city: params.city ?? null,
      estimated_value: params.estimated_value ?? null,
    })
    .select('id')
    .single()

  if (projectError) {
    console.error('createProject error', projectError)
    return { error: projectError.message }
  }

  await supabase.from('project_stage_history').insert({
    tenant_id: tenantId,
    project_id: project.id,
    from_stage_id: null,
    to_stage_id: stageId,
    actor_id: userId,
    remark: 'Project created',
  })

  await supabase.from('activity').insert({
    tenant_id: tenantId,
    entity_type: 'project',
    entity_id: project.id,
    project_id: project.id,
    type: 'created',
    actor_id: userId,
    content: { note: 'Project created' },
  })

  revalidatePath('/projects')
  return { id: project.id }
}

export async function addProjectStakeholder(params: {
  project_id: string
  contact_id: string
  role: 'specifier' | 'buyer' | 'influencer' | 'decision_maker' | 'contractor'
  is_primary?: boolean
}): Promise<{ success: true } | { error: string }> {
  const ctx = await getActorContext()
  if (!ctx) return { error: 'Not authenticated' }

  const { supabase, tenantId } = ctx

  const { error } = await supabase.from('project_stakeholder').insert({
    tenant_id: tenantId,
    project_id: params.project_id,
    contact_id: params.contact_id,
    role: params.role,
    is_primary: params.is_primary ?? false,
  })

  if (error) {
    console.error('addProjectStakeholder error', error)
    return { error: error.message }
  }

  revalidatePath(`/projects/${params.project_id}`)
  return { success: true }
}

export async function advanceStage(
  projectId: string,
  toStageId: string,
  remark?: string,
  opts?: { confirmed?: boolean },
): Promise<{ success: true } | { confirm: string } | { error: string }> {
  const ctx = await getActorContext()
  if (!ctx) return { error: 'Not authenticated' }

  const { supabase, userId, tenantId, role } = ctx

  const { data: project, error: fetchError } = await supabase
    .from('project')
    .select('current_stage_id, name, order_value, estimated_value, won_quote_id, custom_fields')
    .eq('id', projectId)
    .single()

  if (fetchError || !project) return { error: 'Project not found' }

  const fromStageId = project.current_stage_id
  if (toStageId === fromStageId) return { error: 'Project is already at that stage' }

  // STAB-04d (PRJ-06): the target stage must be one of this company's own
  // stages (or a system stage) in the same pipeline as the current stage —
  // not another company's stage, not another pipeline's.
  const { data: stages } = await supabase
    .from('pipeline_stage')
    .select('id, tenant_id, segment, is_active, order_index, label, substage_rule')
    .in('id', [toStageId, fromStageId].filter(Boolean) as string[])
  const target = (stages ?? []).find((st) => st.id === toStageId)
  const current = (stages ?? []).find((st) => st.id === fromStageId)
  if (!target || (target.tenant_id !== null && target.tenant_id !== tenantId)) {
    return { error: 'Unknown stage' }
  }
  if (current && current.segment !== target.segment) {
    return { error: 'That stage belongs to a different pipeline' }
  }
  if (target.is_active === false) {
    return { error: 'That stage has been retired — choose another stage' }
  }

  // STAB-12: leaving a stage forwards. Its work should be Done; a manager can
  // move on anyway after confirming; open sub-stages follow the stage's rule.
  // Moving back is never held up.
  if (current && (target.order_index as number) > (current.order_index as number)) {
    const { decideAdvance } = await import('@/lib/stage-work/rules')
    const { data: works } = await supabase.from('project_stage_work')
      .select('status, pipeline_substage_id, pipeline_substage:pipeline_substage_id(label, order_index)')
      .eq('project_id', projectId).eq('pipeline_stage_id', current.id as string)
    const main = (works ?? []).find((w) => !w.pipeline_substage_id)
    const openSubs = (works ?? [])
      .filter((w) => w.pipeline_substage_id && ['not_started', 'in_progress', 'blocked', 'reopened'].includes(w.status as string))
      .map((w) => (Array.isArray(w.pipeline_substage) ? w.pipeline_substage[0] : w.pipeline_substage) as { label: string; order_index: number } | null)
      .filter((x): x is { label: string; order_index: number } => !!x)
      .sort((a, b) => a.order_index - b.order_index)
      .map((x) => x.label)
    const decision = decideAdvance({
      isManager: role === 'admin' || role === 'manager',
      stageLabel: current.label as string,
      stageStatus: (main?.status as import('@/lib/stage-work/rules').WorkStatus | undefined) ?? null,
      substageRule: ((current.substage_rule as string) ?? 'remind') as 'block' | 'remind' | 'none',
      openSubstages: openSubs,
      confirmed: !!opts?.confirmed,
    })
    if (decision.kind === 'refuse') return { error: decision.message }
    if (decision.kind === 'confirm') return { confirm: decision.message }
  }

  // STAB-07 (FIL-03, PRJ-08): gate check through lib/gates — the same
  // evaluation the gate card, header and projects list use. Every stage
  // being entered (the target, and any skipped on the way) must have its
  // hard gates met; moving back has no gates. If the check itself fails,
  // refuse rather than let the project through unchecked.
  const { evaluateGatesToMove } = await import('@/lib/gates')
  const gateResult = await evaluateGatesToMove(supabase, projectId, toStageId)
  if (!gateResult.ok) return { error: `Could not check the stage gates: ${gateResult.error}` }
  const unmet = gateResult.data.gates.filter((g) => g.is_hard && !g.satisfied)
  if (unmet.length > 0) {
    return {
      error: `Cannot advance — missing: ${unmet.map((g) => g.label).join(', ')}`,
    }
  }

  // The stage itself is written by server code only (STAB-04d), so the gate
  // check above can't be skipped by writing to the project directly.
  const trusted = createTrustedClient()
  const { error: updateError } = await trusted
    .from('project')
    .update({ current_stage_id: toStageId, updated_by: userId, updated_at: new Date().toISOString() })
    .eq('id', projectId)
    .eq('tenant_id', tenantId)
    .eq('current_stage_id', fromStageId)

  if (updateError) {
    console.error('advanceStage error', updateError)
    return { error: updateError.message }
  }

  const { data: toStage } = await supabase
    .from('pipeline_stage')
    .select('label, is_paving_stage')
    .eq('id', toStageId)
    .single()

  await trusted.from('project_stage_history').insert({
    tenant_id: tenantId,
    project_id: projectId,
    from_stage_id: fromStageId,
    to_stage_id: toStageId,
    actor_id: userId,
    remark: remark ?? null,
  })

  await supabase.from('activity').insert({
    tenant_id: tenantId,
    entity_type: 'project',
    entity_id: projectId,
    project_id: projectId,
    type: 'stage_changed',
    actor_id: userId,
    content: {
      note: `Stage advanced to ${toStage?.label ?? 'next stage'}`,
      remark: remark ?? null,
    },
  })

  if (toStage?.is_paving_stage) {
    await supabase.from('task').insert({
      tenant_id: tenantId,
      project_id: projectId,
      type: 'paving_followup',
      // STAB-10: the stage's own name (the flag is now set per stage by the owner).
      title: `Follow up: ${project.name} has reached ${toStage?.label ?? 'the next stage'}`,
      priority: 'high',
      is_done: false,
      assignee_id: userId,
    })
  }

  // Emit project.stage_changed so downstream modules (notifications, SLA checks) can react
  try {
    const { inngest } = await import('@/lib/inngest/client')
    await inngest.send({
      name: 'project.stage_changed',
      data: {
        project_id: projectId,
        from_stage: fromStageId ?? '',
        to_stage: toStageId,
        actor_id: userId,
        is_back_flow: false,
      },
    })
  } catch (e) {
    console.warn('inngest.send(project.stage_changed) failed (non-fatal):', e)
  }

  revalidatePath(`/projects/${projectId}`)
  revalidatePath('/projects')
  revalidatePath('/dashboard')
  return { success: true }
}

/**
 * Archive (soft-delete) a project. STAB-04d (PRJ-11): owners/managers only.
 * Written by server code — a login can't set deleted_at on a row its own read
 * rule then hides (R2), which is why archiving used to fail for everyone.
 */
export async function archiveProject(
  projectId: string,
  reason: string
): Promise<{ success: true } | { error: string }> {
  const ctx = await getActorContext()
  if (!ctx) return { error: 'Not authenticated' }
  const { supabase, userId, tenantId, role } = ctx
  if (role !== 'admin' && role !== 'manager') {
    return { error: 'Only admins or managers can archive a project' }
  }
  if (!reason.trim()) return { error: 'Please give a reason for archiving' }

  const { data: project } = await supabase
    .from('project')
    .select('id, name')
    .eq('id', projectId)
    .eq('tenant_id', tenantId)
    .maybeSingle()
  if (!project) return { error: 'Project not found' }

  const trusted = createTrustedClient()
  const nowIso = new Date().toISOString()
  const { error } = await trusted
    .from('project')
    .update({ deleted_at: nowIso, updated_at: nowIso, updated_by: userId })
    .eq('id', projectId)
    .eq('tenant_id', tenantId)
    .is('deleted_at', null)
  if (error) return { error: error.message }

  await trusted.from('audit_log').insert({
    tenant_id: tenantId,
    entity_type: 'project',
    entity_id: projectId,
    action: 'project_archived',
    actor_id: userId,
    actor_role: role,
    new_value: { reason: reason.trim(), name: project.name },
  })

  revalidatePath('/projects')
  revalidatePath('/dashboard')
  return { success: true }
}
