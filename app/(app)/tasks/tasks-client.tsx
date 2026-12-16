'use client'

import { useTransition, useState } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetFooter,
} from '@/components/ui/sheet'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import Link from 'next/link'
import { CheckSquare, Plus } from 'lucide-react'
import { toggleTask, createTask } from '@/lib/actions/tasks'

export interface Task {
  id: string
  title: string
  type: string | null
  priority: string | null
  is_done: boolean
  due_at: string | null
  done_at: string | null
  assignee_id: string | null
  assignee_name: string | null
  project: { id: string; name: string } | null
}

const tz = 'Asia/Kolkata'
const dayKey = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(d)
const fmtDay = new Intl.DateTimeFormat('en-IN', { timeZone: tz, day: 'numeric', month: 'short' })

/** Task titles end with " — <project name>"; the project is shown under it. */
function shortTitle(t: Task) {
  return t.project ? t.title.replace(` — ${t.project.name}`, '') : t.title
}

type Group = 'overdue' | 'today' | 'week' | 'later' | 'none'
const GROUP_LABEL: Record<Group, string> = {
  overdue: 'Overdue', today: 'Today', week: 'Next 7 days', later: 'Later', none: 'No due date',
}
function groupOf(t: Task, today: string, weekEnd: string): Group {
  if (!t.due_at) return 'none'
  const d = dayKey(new Date(t.due_at))
  if (d < today) return 'overdue'
  if (d === today) return 'today'
  if (d <= weekEnd) return 'week'
  return 'later'
}

const PRIORITY_STYLES: Record<string, string> = {
  high: 'bg-red-50 text-red-700',
  medium: 'bg-amber-50 text-amber-700',
  low: 'bg-muted text-muted-foreground',
}

function TaskItem({ task, showAssignee }: { task: Task; showAssignee: boolean }) {
  const [pending, startTransition] = useTransition()
  const [done, setDone] = useState(task.is_done)

  function handleToggle() {
    startTransition(async () => {
      setDone((prev) => !prev)
      await toggleTask(task.id)
    })
  }

  const overdue = !done && task.due_at && dayKey(new Date(task.due_at)) < dayKey(new Date())
  return (
    <li className="flex items-center gap-3 px-3 py-2.5">
      <button
        onClick={handleToggle}
        disabled={pending}
        aria-label={done ? 'Mark not done' : 'Mark done'}
        className={`size-5 sm:size-4 rounded border-2 shrink-0 flex items-center justify-center transition-colors ${
          done ? 'border-primary bg-primary' : 'border-border hover:border-primary/60'
        } disabled:opacity-50`}
      >
        {done && (
          <svg className="size-2.5 text-primary-foreground" viewBox="0 0 12 10">
            <path d="M1 5l3.5 3.5L11 1" stroke="currentColor" strokeWidth="2" fill="none" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        )}
      </button>
      <div className="flex flex-col flex-1 min-w-0">
        <p className={`text-sm truncate ${done ? 'line-through text-muted-foreground' : 'text-foreground'}`}>{shortTitle(task)}</p>
        <p className="flex items-center gap-x-2 text-xs text-muted-foreground min-w-0">
          {task.project && <Link href={`/projects/${task.project.id}`} className="truncate hover:text-primary">{task.project.name}</Link>}
          {showAssignee && task.assignee_name && <span className="shrink-0">· {task.assignee_name}</span>}
        </p>
      </div>
      <div className="flex items-center gap-2 shrink-0 text-xs tabular-nums">
        {(task.priority === 'high' || task.priority === 'urgent') && !done && (
          <span className={`rounded px-1.5 py-0.5 capitalize ${PRIORITY_STYLES.high}`}>{task.priority}</span>
        )}
        {task.due_at && (
          <span className={overdue ? 'text-destructive font-medium' : 'text-muted-foreground'} suppressHydrationWarning>
            {fmtDay.format(new Date(task.due_at))}
          </span>
        )}
      </div>
    </li>
  )
}

function CreateTaskSheet({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
}) {
  const [pending, startTransition] = useTransition()
  const [title, setTitle] = useState('')
  const [priority, setPriority] = useState('medium')
  const [dueAt, setDueAt] = useState('')
  const [error, setError] = useState<string | null>(null)

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!title.trim()) return

    setError(null)
    startTransition(async () => {
      const result = await createTask({
        title: title.trim(),
        priority,
        due_at: dueAt || undefined,
      })
      if ('error' in result) {
        setError(result.error)
      } else {
        setTitle('')
        setPriority('medium')
        setDueAt('')
        onOpenChange(false)
      }
    })
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="overflow-y-auto">
        <SheetHeader>
          <SheetTitle>New task</SheetTitle>
        </SheetHeader>
        <form onSubmit={handleSubmit} className="flex flex-col gap-4 px-4">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="task-title">Title</Label>
            <Input
              id="task-title"
              placeholder="What needs to be done?"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              required
              autoFocus
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="task-priority">Priority</Label>
            <Select value={priority} onValueChange={setPriority}>
              <SelectTrigger id="task-priority">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="high">High</SelectItem>
                <SelectItem value="medium">Medium</SelectItem>
                <SelectItem value="low">Low</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="task-due">Due date (optional)</Label>
            <Input
              id="task-due"
              type="date"
              value={dueAt}
              onChange={(e) => setDueAt(e.target.value)}
            />
          </div>
          {error && <p className="text-sm text-destructive">{error}</p>}
          <SheetFooter>
            <Button type="submit" disabled={pending || !title.trim()} className="w-full">
              {pending ? 'Creating…' : 'Create task'}
            </Button>
          </SheetFooter>
        </form>
      </SheetContent>
    </Sheet>
  )
}

export function TasksClient({ open, done, me }: { open: Task[]; done: Task[]; me: string | null }) {
  const [sheetOpen, setSheetOpen] = useState(false)
  const mineCount = open.filter((t) => t.assignee_id === me).length
  const [who, setWho] = useState<'mine' | 'all'>(mineCount > 0 ? 'mine' : 'all')
  const [showDone, setShowDone] = useState(false)

  const list = who === 'mine' ? open.filter((t) => t.assignee_id === me) : open
  const today = dayKey(new Date())
  const weekEnd = dayKey(new Date(Date.now() + 7 * 86_400_000))
  const groups = (['overdue', 'today', 'week', 'later', 'none'] as Group[])
    .map((g) => ({ g, rows: list.filter((t) => groupOf(t, today, weekEnd) === g) }))
    .filter((x) => x.rows.length > 0)
  const doneList = who === 'mine' ? done.filter((t) => t.assignee_id === me) : done

  return (
    <>
      <div className="p-4 md:p-6 flex flex-col gap-4 max-w-4xl">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h1 className="text-lg font-semibold text-foreground">Tasks</h1>
            <p className="text-sm text-muted-foreground tabular-nums" suppressHydrationWarning>
              {list.length} open{groups[0]?.g === 'overdue' ? ` · ${groups[0].rows.length} overdue` : ''}
            </p>
          </div>
          <Button onClick={() => setSheetOpen(true)} size="sm">
            <Plus className="size-4" />
            New task
          </Button>
        </div>

        <div className="inline-flex self-start rounded-lg border p-0.5" role="radiogroup" aria-label="Whose tasks">
          {([['mine', `Mine (${mineCount})`], ['all', `Everyone (${open.length})`]] as const).map(([v, label]) => (
            <button key={v} type="button" role="radio" aria-checked={who === v} onClick={() => setWho(v)}
              className={`h-8 rounded-md px-3 text-xs ${who === v ? 'bg-muted font-medium text-foreground' : 'text-muted-foreground'}`}>
              {label}
            </button>
          ))}
        </div>

        {groups.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-border bg-card py-12 text-center">
            <CheckSquare className="size-8 mb-3 text-muted-foreground/50" />
            <p className="text-sm font-medium text-foreground">Nothing open</p>
            <p className="mt-1 text-sm text-muted-foreground">Tasks are created as work moves along, or add one yourself.</p>
          </div>
        ) : (
          <div className="flex flex-col gap-5">
            {groups.map(({ g, rows }) => (
              <section key={g} className="flex flex-col gap-2">
                <h2 className={`text-xs font-medium ${g === 'overdue' ? 'text-destructive' : 'text-muted-foreground'}`}>
                  {GROUP_LABEL[g]} <span className="tabular-nums">· {rows.length}</span>
                </h2>
                <ul className="flex flex-col divide-y rounded-xl border bg-card">
                  {rows.map((task) => <TaskItem key={task.id} task={task} showAssignee={who === 'all'} />)}
                </ul>
              </section>
            ))}
          </div>
        )}

        {doneList.length > 0 && (
          <section className="flex flex-col gap-2">
            <button type="button" onClick={() => setShowDone((v) => !v)} className="self-start text-xs text-muted-foreground hover:text-foreground">
              {showDone ? 'Hide' : 'Show'} recently done ({doneList.length})
            </button>
            {showDone && (
              <ul className="flex flex-col divide-y rounded-xl border bg-card">
                {doneList.map((task) => <TaskItem key={task.id} task={task} showAssignee={who === 'all'} />)}
              </ul>
            )}
          </section>
        )}
      </div>

      <CreateTaskSheet open={sheetOpen} onOpenChange={setSheetOpen} />
    </>
  )
}
