'use client'
// Capability: Revenue (projects) — STAB-12 / STAB-18. One way to change stage
// work from the browser: sends through lib/stage-work/queue (kept on the phone
// when offline), asks when the screen was out of date, refreshes after.
// Used by the project page's Now card and its Activity tab.

import { useCallback, useEffect, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { STATUS_LABEL } from '@/lib/stage-work/rules'
import { flush, queued, send } from '@/lib/stage-work/queue'
import type { StageAction } from '@/lib/actions/stage-work'
import type { StageWork } from '@/lib/read-models/stage-work'

export type Act = (w: StageWork, action: StageAction, label: string, args?: Record<string, string | undefined>) => void

/**
 * @param workIds stage work shown on this screen (for the "waiting to send" count)
 * @param listen  send queued changes when the phone comes back online. Only one
 *                component on a page should listen.
 */
export function useStageAct(workIds: string[], listen = false) {
  const router = useRouter()
  const [busy, start] = useTransition()
  const [waiting, setWaiting] = useState(0)
  const key = workIds.join(',')

  const refreshWaiting = useCallback(() => setWaiting(queued(key ? key.split(',') : []).length), [key])

  useEffect(() => {
    refreshWaiting()
    if (!listen) return
    const onOnline = async () => {
      if (queued().length === 0) return
      const r = await flush()
      if (r.sent) toast.success(`${r.sent} stage change${r.sent === 1 ? '' : 's'} sent`)
      for (const d of r.dropped) toast.error(d)
      refreshWaiting()
      router.refresh()
    }
    window.addEventListener('online', onOnline)
    if (navigator.onLine) void onOnline()
    return () => window.removeEventListener('online', onOnline)
  }, [refreshWaiting, router, listen])

  const act: Act = (w, action, label, args) => {
    start(async () => {
      const run = async (expected: number | null, confirmed?: boolean): Promise<void> => {
        const r = await send({ work_id: w.id, action, args, expected_version: expected, label, confirmed })
        if ('queued' in r) {
          toast.message('No connection — saved on this phone, will send when you’re back online')
          refreshWaiting()
          return
        }
        if ('confirm' in r) {
          if (window.confirm(r.confirm)) return run(expected, true)
          return
        }
        if ('stale' in r) {
          const go = window.confirm(`${r.message} — it’s now “${STATUS_LABEL[r.status]}”. Still apply your change (${label.toLowerCase()})?`)
          if (go) return run(null, confirmed)
          router.refresh()
          return
        }
        if ('error' in r) { toast.error(r.error); return }
        toast.success(r.repeat ? 'Already saved' : label)
        router.refresh()
      }
      await run(w.version)
    })
  }

  return { act, busy, waiting }
}
