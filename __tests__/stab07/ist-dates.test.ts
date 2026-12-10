import { describe, it, expect } from 'vitest'
import { istDate, todayIST, addDays, daysBetween, daysOverdue, istDayWindow, isSundayIST } from '@/lib/dates/ist'
import { pickWorkDate } from '@/lib/field/work-date'
import { resolvePeriod } from '@/lib/read-models/owner-overview'
import { isLiveInvoice, NOT_LIVE_INVOICE_FILTER } from '@/lib/billing/live'

// 10 Dec 2026, 00:30 India time = 9 Dec 2026, 19:00 UTC.
const AFTER_MIDNIGHT_IST = new Date('2026-12-09T19:00:00Z')
// 10 Dec 2026, 10:00 India time (the collections job).
const TEN_AM_IST = new Date('2026-12-10T04:30:00Z')

describe('India dates (STAB-07, R6)', () => {
  it('today after midnight in India is the new day, though UTC is still yesterday', () => {
    expect(AFTER_MIDNIGHT_IST.toISOString().slice(0, 10)).toBe('2026-12-09')
    expect(todayIST(AFTER_MIDNIGHT_IST)).toBe('2026-12-10')
    expect(istDate('2026-12-10T18:29:59Z')).toBe('2026-12-10')
    expect(istDate('2026-12-10T18:30:00Z')).toBe('2026-12-11')
  })

  it('adds and counts whole days across month and year ends', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01')
    expect(addDays('2027-03-01', -1)).toBe('2027-02-28')
    expect(daysBetween('2026-12-01', '2026-12-10')).toBe(9)
    expect(daysBetween('2026-12-10', '2026-12-01')).toBe(-9)
  })

  it('days overdue: due today is 0, due yesterday is 1, never negative (WA-18/BIL-22)', () => {
    const today = todayIST(TEN_AM_IST)
    expect(daysOverdue('2026-12-10', today)).toBe(0)
    expect(daysOverdue('2026-12-09', today)).toBe(1)
    expect(daysOverdue('2026-12-20', today)).toBe(0)
    expect(daysOverdue(null, today)).toBe(0)
    // The old formula counted "due today" as 1 day overdue at the 10:00 run.
    const old = Math.floor((new Date('2026-12-10').getTime() - TEN_AM_IST.getTime()) / 86_400_000)
    expect(old).toBe(-1)
  })

  it('a day window includes today and starts at India midnight', () => {
    const w = istDayWindow(1, '2026-12-10')
    expect(w).toEqual({
      start_date: '2026-12-10',
      end_date: '2026-12-11',
      start_at: '2026-12-09T18:30:00.000Z',
      end_at: '2026-12-10T18:30:00.000Z',
    })
    expect(istDayWindow(7, '2026-12-10').start_date).toBe('2026-12-04')
  })

  it('Sunday is worked out in India time', () => {
    // Sat 12 Dec 2026, 20:00 UTC = Sun 13 Dec, 01:30 India time.
    expect(isSundayIST(new Date('2026-12-12T20:00:00Z'))).toBe(true)
    expect(isSundayIST(TEN_AM_IST)).toBe(false)
  })
})

describe('owner page periods include today (OWN-04, DLY-06)', () => {
  it('"Today" is today in India, even just after midnight', () => {
    const { current, previous } = resolvePeriod('today', AFTER_MIDNIGHT_IST)
    expect(current.start_date).toBe('2026-12-10')
    expect(current.end_date).toBe('2026-12-11')
    expect(previous.start_date).toBe('2026-12-09')
    expect(previous.end_date).toBe('2026-12-10')
  })

  it('"Week" is 7 India days ending today, previous week right before it', () => {
    const { current, previous } = resolvePeriod('week', TEN_AM_IST)
    expect(current.start_date).toBe('2026-12-04')
    expect(current.end_date).toBe('2026-12-11')
    expect(previous.start_date).toBe('2026-11-27')
    expect(previous.end_date).toBe('2026-12-04')
    expect(current.start_at).toBe('2026-12-03T18:30:00.000Z')
  })
})

describe('field work date (DLY-15)', () => {
  const now = AFTER_MIDNIGHT_IST // 00:30 on 10 Dec
  it('an open shift from last night keeps yesterday as the work date', () => {
    expect(pickWorkDate([
      { attendance_date: '2026-12-09', check_in_at: '2026-12-09T15:30:00Z', check_out_at: null },
    ], now)).toBe('2026-12-09')
  })
  it('a closed shift, or none, means today', () => {
    expect(pickWorkDate([
      { attendance_date: '2026-12-09', check_in_at: '2026-12-09T15:30:00Z', check_out_at: '2026-12-09T18:00:00Z' },
    ], now)).toBe('2026-12-10')
    expect(pickWorkDate([], now)).toBe('2026-12-10')
  })
  it('a shift open for more than 20 hours is a forgotten check-out, not a night shift', () => {
    expect(pickWorkDate([
      { attendance_date: '2026-12-09', check_in_at: '2026-12-08T22:00:00Z', check_out_at: null },
    ], now)).toBe('2026-12-10')
  })
  it('a row already started today wins', () => {
    expect(pickWorkDate([
      { attendance_date: '2026-12-09', check_in_at: '2026-12-09T15:30:00Z', check_out_at: null },
      { attendance_date: '2026-12-10', check_in_at: null, check_out_at: null },
    ], now)).toBe('2026-12-10')
  })
})

describe('live invoices (OWN-03)', () => {
  it('drafts and cancelled invoices are not revenue; written-off ones were billed', () => {
    expect(isLiveInvoice('draft')).toBe(false)
    expect(isLiveInvoice('cancelled')).toBe(false)
    expect(isLiveInvoice('sent')).toBe(true)
    expect(isLiveInvoice('written_off')).toBe(true)
    expect(NOT_LIVE_INVOICE_FILTER).toBe('(draft,cancelled)')
  })
})
