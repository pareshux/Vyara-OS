/**
 * lib/alerts/timing.ts — STAB-15: working hours, holidays, India time.
 * Capability: Platform (notifications). Pure; tested in __tests__/stab15.
 *
 * All times are India time (IST, UTC+05:30, no daylight saving).
 */

export type WorkingHours = {
  /** 'HH:MM', India time */
  start: string
  end: string
  /** ISO weekdays that are working days: 1 = Monday … 7 = Sunday */
  days: number[]
}

export const DEFAULT_HOURS: WorkingHours = { start: '09:00', end: '19:00', days: [1, 2, 3, 4, 5, 6] }

const IST_MS = 330 * 60_000

export function istParts(at: Date): { ymd: string; minutes: number; dow: number } {
  const t = new Date(at.getTime() + IST_MS)
  const ymd = t.toISOString().slice(0, 10)
  const minutes = t.getUTCHours() * 60 + t.getUTCMinutes()
  const d = t.getUTCDay()
  return { ymd, minutes, dow: d === 0 ? 7 : d }
}

export function toMinutes(hhmm: string): number {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim())
  if (!m) return NaN
  return Number(m[1]) * 60 + Number(m[2])
}

export function validHours(h: WorkingHours): string | null {
  const s = toMinutes(h.start), e = toMinutes(h.end)
  if (!Number.isFinite(s) || !Number.isFinite(e) || s < 0 || e > 24 * 60) return 'Times must look like 09:00'
  if (e <= s) return 'Working hours must end after they start'
  if (!h.days.length || h.days.some((d) => !Number.isInteger(d) || d < 1 || d > 7)) return 'Pick at least one working day'
  return null
}

export function isWorkingDay(ymd: string, dow: number, hours: WorkingHours, holidays: Set<string>): boolean {
  return hours.days.includes(dow) && !holidays.has(ymd)
}

export function isWorkingTime(at: Date, hours: WorkingHours, holidays: Set<string>): boolean {
  const p = istParts(at)
  return isWorkingDay(p.ymd, p.dow, hours, holidays) && p.minutes >= toMinutes(hours.start) && p.minutes < toMinutes(hours.end)
}

/** The next moment working hours begin (now, if already inside them). */
export function nextWorkingStart(at: Date, hours: WorkingHours, holidays: Set<string>): Date {
  if (isWorkingTime(at, hours, holidays)) return at
  const startMin = toMinutes(hours.start)
  const p = istParts(at)
  // Midnight India time of the day `at` falls on, as a UTC instant.
  const dayStart = Date.parse(`${p.ymd}T00:00:00Z`) - IST_MS
  for (let i = 0; i <= 31; i++) {
    const candidate = new Date(dayStart + i * 86_400_000 + startMin * 60_000)
    if (candidate.getTime() < at.getTime()) continue
    const q = istParts(candidate)
    if (isWorkingDay(q.ymd, q.dow, hours, holidays)) return candidate
  }
  return new Date(at.getTime() + 86_400_000)
}

/** Is it summary time: a working day, at or after the start, before the end. */
export function isSummaryTime(at: Date, hours: WorkingHours, holidays: Set<string>): boolean {
  return isWorkingTime(at, hours, holidays)
}

/**
 * STAB-26: is it time for the owner's evening site summary — a working day,
 * from half an hour before working hours end until midnight (so it still goes
 * if the scheduler was late).
 */
export function isEveningSummaryTime(at: Date, hours: WorkingHours, holidays: Set<string>): boolean {
  const p = istParts(at)
  if (!isWorkingDay(p.ymd, p.dow, hours, holidays)) return false
  const from = Math.max(toMinutes(hours.start), toMinutes(hours.end) - 30)
  return p.minutes >= from
}
