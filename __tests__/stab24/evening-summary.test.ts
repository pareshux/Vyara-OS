// STAB-26: when the evening site summary goes, and how its alert opens.
import { describe, expect, it } from 'vitest'
import { DEFAULT_HOURS, isEveningSummaryTime } from '@/lib/alerts/timing'
import { alertEvent, alertPath } from '@/lib/alerts/events'

const ist = (s: string) => new Date(`${s}+05:30`)

describe('isEveningSummaryTime', () => {
  const none = new Set<string>()
  it('starts half an hour before working hours end', () => {
    expect(isEveningSummaryTime(ist('2026-12-16T18:29:00'), DEFAULT_HOURS, none)).toBe(false)
    expect(isEveningSummaryTime(ist('2026-12-16T18:30:00'), DEFAULT_HOURS, none)).toBe(true)
  })
  it('still goes later that evening if the scheduler was late', () => {
    expect(isEveningSummaryTime(ist('2026-12-16T23:50:00'), DEFAULT_HOURS, none)).toBe(true)
  })
  it('not in the morning', () => {
    expect(isEveningSummaryTime(ist('2026-12-16T09:00:00'), DEFAULT_HOURS, none)).toBe(false)
  })
  it('not on a day off or a company holiday', () => {
    expect(isEveningSummaryTime(ist('2026-12-20T19:00:00'), DEFAULT_HOURS, none)).toBe(false) // Sunday
    expect(isEveningSummaryTime(ist('2026-12-25T19:00:00'), DEFAULT_HOURS, new Set(['2026-12-25']))).toBe(false)
  })
  it('follows the company\'s own hours', () => {
    const hours = { start: '10:00', end: '18:00', days: [1, 2, 3, 4, 5] }
    expect(isEveningSummaryTime(ist('2026-12-16T17:30:00'), hours, none)).toBe(true)
    expect(isEveningSummaryTime(ist('2026-12-19T19:00:00'), hours, none)).toBe(false) // Saturday not worked
  })
})

describe('site_day_summary alert', () => {
  it('is a WhatsApp-able, mutable alert with a template that does not end with a value', () => {
    const e = alertEvent('site_day_summary')!
    expect(e.whatsapp).toBe(true)
    expect(e.mutable).toBe(true)
    expect(e.template.trim().endsWith('}}')).toBe(false)
  })
  it('opens the Sites page', () => {
    expect(alertPath('site_summary', null, 'site_day_summary')).toBe('/sites')
  })
})
