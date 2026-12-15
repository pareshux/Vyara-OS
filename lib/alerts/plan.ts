/**
 * lib/alerts/plan.ts — STAB-15: decide what happens to each WhatsApp alert.
 * Capability: Platform (notifications). Pure; tested in __tests__/stab15.
 *
 * Order of checks (first match wins):
 *   company WhatsApp off → skipped · event off for WhatsApp → skipped ·
 *   person not active → skipped · not agreed to WhatsApp → skipped ·
 *   no usable mobile → skipped · muted (mutable events only) → skipped ·
 *   no longer needed (fresh check) → skipped · already sent today → skipped ·
 *   outside working hours (not urgent) → held for the morning summary ·
 *   daily cap of 10 (escalations exempt) → skipped (it is in the app) · send.
 * Several alerts for one person in one run (or on top of ones sent in the
 * last 15 minutes) are bundled into a single message when there are more
 * than three.
 */
import { alertEvent } from './events'

export const DAILY_CAP = 10
export const BUNDLE_OVER = 3

export type DeliveryFacts = {
  companyEnabled: boolean
  companyConnected: boolean
  eventOn: boolean
  personActive: boolean
  consent: boolean | null
  phoneOk: boolean
  muted: string[]
  event: string
  urgent: boolean
  escalation: boolean
  stillNeeded: boolean
  sentSameToday: boolean
  workingNow: boolean
  sentToday: number
}

export type Decision =
  | { action: 'send' }
  | { action: 'hold'; reason: string }
  | { action: 'skip'; reason: string }

export function decideDelivery(f: DeliveryFacts): Decision {
  if (!f.companyEnabled) return { action: 'skip', reason: 'WhatsApp alerts are off for the company' }
  if (!f.companyConnected) return { action: 'skip', reason: 'The company WhatsApp account is not connected' }
  if (!f.eventOn) return { action: 'skip', reason: 'This alert is in the app only' }
  if (!f.personActive) return { action: 'skip', reason: 'Person is deactivated' }
  if (f.consent === null) return { action: 'skip', reason: 'Has not answered the WhatsApp question yet' }
  if (!f.consent) return { action: 'skip', reason: 'Said no to WhatsApp alerts' }
  if (!f.phoneOk) return { action: 'skip', reason: 'No usable mobile number on their profile' }
  const ev = alertEvent(f.event)
  if (ev?.mutable && f.muted.includes(f.event)) return { action: 'skip', reason: 'Muted by the person' }
  if (!f.stillNeeded) return { action: 'skip', reason: 'No longer needed — already dealt with' }
  if (f.sentSameToday) return { action: 'skip', reason: 'Already sent on WhatsApp today' }
  if (!f.workingNow && !f.urgent) return { action: 'hold', reason: 'Outside working hours — goes in the morning summary' }
  if (f.sentToday >= DAILY_CAP && !f.escalation && !f.urgent) {
    return { action: 'skip', reason: `Daily limit of ${DAILY_CAP} WhatsApp alerts reached — in the app` }
  }
  return { action: 'send' }
}

export function shouldBundle(pendingForPerson: number, sentLast15Min: number): boolean {
  return pendingForPerson > 1 && pendingForPerson + sentLast15Min > BUNDLE_OVER
}

export type SummaryCounts = {
  my_stages?: number; my_blocked?: number; waiting_on_me?: number; to_take?: number; complaints?: number
  approvals?: number; followups?: number; past_target?: number; promises_today?: number; held?: number
  co_blocked?: number; co_unassigned_complaints?: number; co_approvals?: number; co_past_target?: number
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/** One line of what is on someone's plate. Empty string = nothing to send. */
export function summaryLine(c: SummaryCounts): string {
  const parts: string[] = []
  if (c.my_stages) parts.push(plural(c.my_stages, 'stage', 'stages'))
  if (c.my_blocked) parts.push(`${plural(c.my_blocked, 'blocked stage', 'blocked stages')}`)
  if (c.waiting_on_me) parts.push(`${plural(c.waiting_on_me, 'blocked stage', 'blocked stages')} waiting on you`)
  if (c.to_take) parts.push(`${plural(c.to_take, 'stage', 'stages')} for your team to take`)
  if (c.complaints) parts.push(plural(c.complaints, 'complaint', 'complaints'))
  if (c.approvals) parts.push(plural(c.approvals, 'approval', 'approvals'))
  if (c.followups) parts.push(plural(c.followups, 'lead follow-up', 'lead follow-ups'))
  if (c.past_target) parts.push(`${c.past_target} past target`)
  if (c.promises_today) parts.push(plural(c.promises_today, 'payment promised today', 'payments promised today'))
  if (c.held) parts.push(`${plural(c.held, 'alert', 'alerts')} since yesterday evening`)
  const co: string[] = []
  if (c.co_blocked) co.push(plural(c.co_blocked, 'blocked stage', 'blocked stages'))
  if (c.co_unassigned_complaints) co.push(plural(c.co_unassigned_complaints, 'complaint with no engineer', 'complaints with no engineer'))
  if (c.co_approvals) co.push(plural(c.co_approvals, 'approval pending', 'approvals pending'))
  if (c.co_past_target) co.push(`${c.co_past_target} past target`)
  if (co.length) parts.push(`company: ${co.join(', ')}`)
  return parts.join('; ').slice(0, 900)
}

/** WhatsApp template values can't hold new lines or 4+ spaces in a row. */
export function templateSafe(s: string, max = 300): string {
  return s.replace(/[\r\n\t]+/g, ' ').replace(/ {2,}/g, ' ').trim().slice(0, max)
}

export function firstName(full: string | null | undefined): string {
  const f = (full ?? '').trim().split(/\s+/)[0]
  return f || 'there'
}
