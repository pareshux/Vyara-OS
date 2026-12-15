'use client'
// Capability: Revenue (projects) — STAB-12. Quick actions on "My stages".
// Blocking needs a reason, so it opens the project's stage panel instead.
import { useTransition } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Check, Hand, Play } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { send } from '@/lib/stage-work/queue'
import { STATUS_LABEL, type WorkStatus } from '@/lib/stage-work/rules'
import type { StageAction } from '@/lib/actions/stage-work'

export function RowActions({ workId, version, status, why, projectId, label, canWork }: {
  workId: string; version: number; status: WorkStatus; why: string; projectId: string; label: string; canWork: boolean
}) {
  const router = useRouter()
  const [busy, start] = useTransition()
  const act = (action: StageAction, msg: string) => start(async () => {
    const run = async (expected: number | null, confirmed?: boolean): Promise<void> => {
      const r = await send({ work_id: workId, action, expected_version: expected, label: `${label}: ${msg}`, confirmed })
      if ('queued' in r) { toast.message('No connection — saved on this phone, will send when you’re back online'); return }
      if ('confirm' in r) { if (window.confirm(r.confirm)) return run(expected, true); return }
      if ('stale' in r) {
        if (window.confirm(`${r.message} — it’s now “${STATUS_LABEL[r.status]}”. Still apply your change (${msg})?`)) return run(null, confirmed)
        router.refresh(); return
      }
      if ('error' in r) { toast.error(r.error); return }
      toast.success(`${label}: ${msg}`)
      router.refresh()
    }
    await run(version)
  })

  return (
    <div className="flex flex-wrap gap-2">
      {why === 'to_take' && (
        <Button size="sm" variant="outline" disabled={busy} onClick={() => act('claim', 'taken')}><Hand className="size-3.5" /> Take it</Button>
      )}
      {why !== 'to_take' && canWork && (status === 'not_started' || status === 'reopened') && (
        <Button size="sm" variant="outline" disabled={busy} onClick={() => act('start', 'started')}><Play className="size-3.5" /> Start</Button>
      )}
      {why !== 'to_take' && canWork && status !== 'blocked' && (
        <Button size="sm" disabled={busy} onClick={() => act('done', 'done')}><Check className="size-3.5" /> Done</Button>
      )}
      <Button size="sm" variant="ghost" asChild><Link href={`/projects/${projectId}`}>Open</Link></Button>
    </div>
  )
}
