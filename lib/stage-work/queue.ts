'use client'
/**
 * lib/stage-work/queue.ts — STAB-12 retry queue for stage actions.
 * Capability: Field Operations (offline tolerance) + Revenue (projects).
 *
 * A site engineer marks a stage blocked in a basement with no signal: the
 * action is kept on the phone (localStorage) and sent when the connection
 * comes back. Each action carries a client_ref, so a send that reached the
 * server but lost its reply isn't applied twice (the database checks it),
 * and the time it happened on the phone (occurred_at).
 *
 * If, when it's finally sent, the stage changed in the meantime, the queued
 * action is dropped and the person is told — it isn't forced through.
 */
import { actOnStageWork, type StageAction, type StageActResult } from '@/lib/actions/stage-work'

const KEY = 'stab12-stage-queue-v1'

export type QueuedAction = {
  work_id: string
  action: StageAction
  args?: Record<string, string | undefined>
  expected_version: number | null
  client_ref: string
  occurred_at: string
  label: string
}

function read(): QueuedAction[] {
  try { return JSON.parse(localStorage.getItem(KEY) ?? '[]') as QueuedAction[] } catch { return [] }
}
function write(list: QueuedAction[]) {
  try { localStorage.setItem(KEY, JSON.stringify(list)) } catch { /* storage full or blocked: nothing to do */ }
}

export function queued(workIds?: string[]): QueuedAction[] {
  const all = read()
  return workIds ? all.filter((q) => workIds.includes(q.work_id)) : all
}

export function newRef(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`
}

export type SendOutcome = StageActResult | { queued: true }

/** Send now; if the network is down, keep it for later. */
export async function send(item: Omit<QueuedAction, 'client_ref' | 'occurred_at'> & { confirmed?: boolean }): Promise<SendOutcome> {
  const full: QueuedAction = { ...item, client_ref: newRef(), occurred_at: new Date().toISOString() }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    write([...read(), full])
    return { queued: true }
  }
  try {
    return await actOnStageWork({ ...full, confirmed: item.confirmed })
  } catch {
    // The request never got an answer — keep it; the client_ref makes the retry safe.
    write([...read(), full])
    return { queued: true }
  }
}

/** Send what's waiting, oldest first. Returns messages for the person. */
export async function flush(): Promise<{ sent: number; dropped: string[]; waiting: number }> {
  const list = read()
  const dropped: string[] = []
  let sent = 0
  const keep: QueuedAction[] = []
  // Two actions queued on the same stage: the second was made on top of the
  // first, so it expects the version the first one produces.
  const after = new Map<string, number>()
  for (const q of list) {
    if (keep.some((k) => k.work_id === q.work_id)) { keep.push(q); continue }
    const expected = after.get(q.work_id) ?? q.expected_version
    try {
      const r = await actOnStageWork({ ...q, expected_version: expected })
      if ('ok' in r) { sent++; after.set(q.work_id, r.version) }
      else if ('stale' in r) dropped.push(`${q.label}: not applied — the stage was changed meanwhile`)
      else if ('error' in r) dropped.push(`${q.label}: ${r.error}`)
      else if ('confirm' in r) dropped.push(`${q.label}: needs you to confirm — please do it again`)
    } catch {
      keep.push(q)
    }
  }
  write(keep)
  return { sent, dropped, waiting: keep.length }
}
