/**
 * lib/tenants/access.ts — PLAT-032: is a company open, on trial, or locked?
 * Capability: Platform (tenancy).
 *
 * A company is locked when Mindbox staff locked it, or when its trial end
 * time has passed — even before the hourly job records it — so a trial stops
 * on time. Locked means nobody in the company can sign in; nothing is deleted.
 *
 * Plain module: the login action, the app layout, the staff console, the
 * trial job and the tests share it.
 */

export type TenantAccessRow = {
  account_type?: string | null
  trial_ends_at?: string | null
  locked_at?: string | null
  lock_reason?: string | null
}

export type TenantAccess =
  | { state: 'open'; trial: false }
  | { state: 'open'; trial: true; endsAt: string; /** India calendar days after today; 0 = today is the last day. */ daysLeft: number }
  | { state: 'locked'; reason: 'trial_ended' | 'manual'; trial: boolean }

const DAY = 24 * 60 * 60 * 1000

export function tenantAccess(row: TenantAccessRow | null | undefined, now: Date = new Date()): TenantAccess {
  if (!row) return { state: 'open', trial: false }
  const trial = row.account_type === 'trial'
  if (row.locked_at) {
    return { state: 'locked', reason: row.lock_reason === 'manual' ? 'manual' : 'trial_ended', trial }
  }
  if (!trial) return { state: 'open', trial: false }
  const ends = row.trial_ends_at ? new Date(row.trial_ends_at) : null
  if (!ends || Number.isNaN(ends.getTime()) || ends.getTime() <= now.getTime()) {
    return { state: 'locked', reason: 'trial_ended', trial: true }
  }
  return { state: 'open', trial: true, endsAt: ends.toISOString(), daysLeft: istDayNumber(ends) - istDayNumber(now) }
}

/** Whole India-time calendar days since 1970 — for "N days left" (0 = last day). */
function istDayNumber(d: Date): number {
  return Math.floor((d.getTime() + 330 * 60 * 1000) / DAY)
}

/** A trial that starts now and runs `days` days, ending at 11:59 pm India time on the last day. */
export function trialEnd(days: number, now: Date = new Date()): Date {
  const d = Math.max(1, Math.min(90, Math.round(days)))
  // India is UTC+5:30 all year. Work out today's date in India, add the days,
  // and end at 23:59:59 India time (18:29:59 UTC).
  const ist = new Date(now.getTime() + 330 * 60 * 1000)
  const y = ist.getUTCFullYear(), m = ist.getUTCMonth(), day = ist.getUTCDate()
  return new Date(Date.UTC(y, m, day + d, 18, 29, 59))
}

/** "Thu, 28 Dec 2026" in India time. */
export function istDate(iso: string): string {
  return new Date(iso).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })
}
