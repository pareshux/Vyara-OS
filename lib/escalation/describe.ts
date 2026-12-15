/**
 * lib/escalation/describe.ts — STAB-16: one line for an item's escalation,
 * e.g. "Escalated to Kiran, 2 hours ago". Capability: Platform. Pure.
 */
export type EscalationRow = {
  item_id: string
  item_type: string
  level: number
  target_at: string
  holder_ids: string[]
  manager_id: string | null
  holder_notified_at: string | null
  manager_notified_at: string | null
  owner_notified_at: string | null
  last_to: string[]
  last_at: string | null
}

export function ago(iso: string, now = Date.now()): string {
  const min = Math.max(0, Math.round((now - new Date(iso).getTime()) / 60000))
  if (min < 1) return 'just now'
  if (min < 60) return `${min} min ago`
  const h = Math.round(min / 60)
  if (h < 24) return `${h} hour${h === 1 ? '' : 's'} ago`
  const d = Math.round(h / 24)
  return `${d} day${d === 1 ? '' : 's'} ago`
}

const first = (n: string | undefined) => (n ?? 'someone').split(' ')[0]

/** null when nothing to say (not yet past target). */
export function describeEscalation(e: EscalationRow, names: Map<string, string>, now = Date.now()): string | null {
  if (e.level <= 0) {
    return null
  }
  const who = (ids: string[]) => ids.map((id) => first(names.get(id))).join(', ') || 'someone'
  if (!e.last_at) return 'Past its target' // recorded when first seen, nothing sent
  if (e.level >= 3 && e.owner_notified_at && e.last_to.length) return `Escalated to ${who(e.last_to)}, ${ago(e.last_at, now)}`
  if (e.level >= 2 && e.manager_id) return `Escalated to ${who([e.manager_id])}, ${ago(e.manager_notified_at ?? e.last_at, now)}`
  return `Past its target — ${who(e.holder_ids)} reminded ${ago(e.holder_notified_at ?? e.last_at, now)}`
}
