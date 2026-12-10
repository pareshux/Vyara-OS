'use server'

import { revalidatePath } from 'next/cache'
import { createClient } from '@/lib/supabase/server'

async function getActorContext() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return null

  const { data: profile } = await supabase
    .from('user_profile')
    .select('tenant_id, role')
    .eq('id', user.id)
    .single()

  if (!profile) return null
  return { supabase, userId: user.id, tenantId: profile.tenant_id, role: profile.role }
}

export async function createTask(params: {
  project_id?: string
  title: string
  priority?: string
  due_at?: string
  type?: string
}): Promise<{ id: string } | { error: string }> {
  const ctx = await getActorContext()
  if (!ctx) return { error: 'Not authenticated' }

  const { supabase, userId, tenantId } = ctx

  const { data: task, error } = await supabase
    .from('task')
    .insert({
      tenant_id: tenantId,
      project_id: params.project_id ?? null,
      type: params.type ?? 'manual',
      title: params.title,
      priority: params.priority ?? 'medium',
      due_at: params.due_at ?? null,
      is_done: false,
      assignee_id: userId,
      // STAB-03 (PRJ-14): the column is created_by_id; there is no updated_by
      // column on task. Writing the wrong names made every manual task
      // create fail with PGRST204.
      created_by_id: userId,
    })
    .select('id')
    .single()

  if (error) {
    console.error('createTask error', error)
    return { error: error.message }
  }

  // The timeline entry ('task_created') is written by trg_task_activity.
  if (params.project_id) revalidatePath(`/projects/${params.project_id}`)

  revalidatePath('/tasks')
  revalidatePath('/dashboard')
  return { id: task.id }
}

export async function toggleTask(
  taskId: string
): Promise<{ success: true } | { error: string }> {
  const ctx = await getActorContext()
  if (!ctx) return { error: 'Not authenticated' }

  const { supabase, userId, tenantId } = ctx

  const { data: existing, error: fetchError } = await supabase
    .from('task')
    .select('id, is_done, title, project_id')
    .eq('id', taskId)
    .single()

  if (fetchError || !existing) return { error: 'Task not found' }

  const newDone = !existing.is_done

  const { error: updateError } = await supabase
    .from('task')
    // STAB-03 (PRJ-14): no updated_by column on task; keep done_at in step.
    .update({ is_done: newDone, done_at: newDone ? new Date().toISOString() : null })
    .eq('id', taskId)

  if (updateError) {
    console.error('toggleTask error', updateError)
    return { error: updateError.message }
  }

  // Completion is logged as 'task_done' by trg_task_activity. Reopening has no
  // trigger entry, so log it here as a note ('reopened' is not an activity type).
  if (!newDone) {
    const { error: actErr } = await supabase.from('activity').insert({
      tenant_id: tenantId,
      entity_type: 'task',
      entity_id: taskId,
      project_id: existing.project_id,
      type: 'note',
      actor_id: userId,
      content: { note: `Task reopened: ${existing.title}` },
    })
    if (actErr) console.error('toggleTask reopen activity error', actErr)
  }
  if (existing.project_id) revalidatePath(`/projects/${existing.project_id}`)

  revalidatePath('/tasks')
  revalidatePath('/dashboard')
  return { success: true }
}

export async function createNote(params: {
  project_id: string
  content: string
}): Promise<{ success: true } | { error: string }> {
  const ctx = await getActorContext()
  if (!ctx) return { error: 'Not authenticated' }

  const { supabase, userId, tenantId } = ctx

  const { error } = await supabase.from('activity').insert({
    tenant_id: tenantId,
    entity_type: 'project',
    entity_id: params.project_id,
    project_id: params.project_id,
    type: 'note',
    actor_id: userId,
    content: { note: params.content },
  })

  if (error) {
    console.error('createNote error', error)
    return { error: error.message }
  }

  revalidatePath(`/projects/${params.project_id}`)
  return { success: true }
}
