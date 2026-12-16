'use server'
// Capability: Revenue (projects) — STAB-21 drawing register.
// Every change goes through stab21_drawing_act (server-only database
// function), which checks the person, the project, the file and the step.
import { revalidatePath } from 'next/cache'
import { createClient } from '@/lib/supabase/server'
import { createTrustedClient } from '@/lib/supabase/trusted'

export type DrawingAction = 'add' | 'revise' | 'submit' | 'decide' | 'withdraw' | 'rename' | 'remove'
const ACTIONS: DrawingAction[] = ['add', 'revise', 'submit', 'decide', 'withdraw', 'rename', 'remove']
const FIELDS = ['drawing_id', 'number', 'title', 'discipline', 'rev', 'note', 'attachment_id', 'submitted_to',
  'decision', 'by_name', 'by_org', 'on', 'decision_attachment_id'] as const

export async function actOnDrawing(input: {
  project_id: string
  action: DrawingAction
  args: Partial<Record<(typeof FIELDS)[number], string>>
}): Promise<{ ok: true; drawing_id: string } | { error: string }> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: 'Not signed in' }
  if (!ACTIONS.includes(input.action)) return { error: 'Unknown action' }

  // Read through the login's own rules — another company's project isn't visible.
  const { data: project } = await supabase.from('project').select('id').eq('id', input.project_id).maybeSingle()
  if (!project) return { error: 'Project not found' }

  const args: Record<string, string> = {}
  for (const k of FIELDS) {
    const v = input.args[k]
    if (typeof v === 'string') args[k] = v.slice(0, k === 'note' ? 2000 : 200)
  }

  const { data, error } = await createTrustedClient().rpc('stab21_drawing_act', {
    p_actor: user.id, p_project: project.id, p_action: input.action, p_args: args,
  })
  if (error) return { error: error.message ?? 'Could not save' }
  revalidatePath(`/projects/${project.id}`)
  return { ok: true, drawing_id: (data as { drawing_id: string }).drawing_id }
}
