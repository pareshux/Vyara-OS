/**
 * lib/dates/ist.ts — one shared idea of "today" and of day counts, in
 * India time (Asia/Kolkata, UTC+05:30, no daylight saving).
 * Capability: Platform.
 *
 * STAB-07 (rule R6): screens and jobs computed "today" in UTC, so anything
 * entered between midnight and 05:30 landed on the wrong day, the owner's
 * "Today" missed today, and days-overdue were off by one. Use these helpers
 * instead of `new Date().toISOString().slice(0, 10)`.
 *
 * Plain functions (no 'use server'), safe to import anywhere.
 */

const IST_OFFSET_MS = 330 * 60 * 1000

/** A YYYY-MM-DD date string. */
export type IsoDate = string

/** The calendar date in India for an instant (default: now). */
export function istDate(at: Date | string | number = new Date()): IsoDate {
  const t = at instanceof Date ? at.getTime() : new Date(at).getTime()
  return new Date(t + IST_OFFSET_MS).toISOString().slice(0, 10)
}

/** Today's date in India. */
export function todayIST(now: Date = new Date()): IsoDate {
  return istDate(now)
}

/** Add (or subtract) whole days to a YYYY-MM-DD date. */
export function addDays(date: IsoDate, days: number): IsoDate {
  const t = Date.UTC(+date.slice(0, 4), +date.slice(5, 7) - 1, +date.slice(8, 10)) + days * 86_400_000
  return new Date(t).toISOString().slice(0, 10)
}

/** Whole days from `from` to `to` (both YYYY-MM-DD); negative if `to` is earlier. */
export function daysBetween(from: IsoDate, to: IsoDate): number {
  const a = Date.UTC(+from.slice(0, 4), +from.slice(5, 7) - 1, +from.slice(8, 10))
  const b = Date.UTC(+to.slice(0, 4), +to.slice(5, 7) - 1, +to.slice(8, 10))
  return Math.round((b - a) / 86_400_000)
}

/**
 * Days past due, counted in India calendar days: due today → 0, due
 * yesterday → 1. Never negative.
 */
export function daysOverdue(dueDate: IsoDate | null | undefined, today: IsoDate = todayIST()): number {
  if (!dueDate) return 0
  return Math.max(0, daysBetween(dueDate.slice(0, 10), today))
}

/** The instant India's day `date` starts, as an ISO timestamp (UTC). */
export function istDayStartISO(date: IsoDate): string {
  return new Date(`${date}T00:00:00+05:30`).toISOString()
}

/**
 * A window of whole India days ending today (inclusive): `days` = 1 is just
 * today. Dates are inclusive-start / exclusive-end so they work with
 * `.gte(start).lt(end)` on both date and timestamp columns (use the *_at
 * pair for timestamps).
 */
export function istDayWindow(days: number, endDate: IsoDate = todayIST()): {
  start_date: IsoDate
  end_date: IsoDate      // exclusive: the day after the last day
  start_at: string
  end_at: string         // exclusive
} {
  const start = addDays(endDate, -(days - 1))
  const endExclusive = addDays(endDate, 1)
  return {
    start_date: start,
    end_date: endExclusive,
    start_at: istDayStartISO(start),
    end_at: istDayStartISO(endExclusive),
  }
}

/** True on Sundays in India (no automated customer messages on Sundays). */
export function isSundayIST(at: Date = new Date()): boolean {
  return new Date(at.getTime() + IST_OFFSET_MS).getUTCDay() === 0
}
