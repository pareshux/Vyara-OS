import { requestClient, requestUser } from '@/lib/supabase/request'
import { TasksClient, type Task } from './tasks-client'

// STAB-18: open tasks grouped by when they're due; done tasks are a short,
// collapsed list (all 100 used to show as tall cards, ~10,000 px).
export default async function TasksPage() {
  const supabase = await requestClient()
  const user = await requestUser()
  const select = 'id, title, type, priority, is_done, due_at, done_at, assignee_id, project:project_id(id, name), assignee:assignee_id(full_name)'

  const [{ data: open }, { data: done }] = await Promise.all([
    supabase.from('task').select(select).is('deleted_at', null).eq('is_done', false)
      .order('due_at', { ascending: true, nullsFirst: false }).limit(300),
    supabase.from('task').select(select).is('deleted_at', null).eq('is_done', true)
      .order('done_at', { ascending: false, nullsFirst: false }).limit(30),
  ])

  const shape = (rows: unknown[] | null) => ((rows ?? []) as Array<Record<string, unknown>>).map((t): Task => {
    const project = (Array.isArray(t.project) ? t.project[0] : t.project) as { id: string; name: string } | null
    const assignee = (Array.isArray(t.assignee) ? t.assignee[0] : t.assignee) as { full_name: string } | null
    return {
      id: t.id as string,
      title: t.title as string,
      type: (t.type as string | null) ?? null,
      priority: (t.priority as string | null) ?? null,
      is_done: !!t.is_done,
      due_at: (t.due_at as string | null) ?? null,
      done_at: (t.done_at as string | null) ?? null,
      assignee_id: (t.assignee_id as string | null) ?? null,
      assignee_name: assignee?.full_name ?? null,
      project: project ?? null,
    }
  })

  return <TasksClient open={shape(open)} done={shape(done)} me={user?.id ?? null} />
}
