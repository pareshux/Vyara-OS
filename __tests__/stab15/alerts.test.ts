// STAB-15 — alert rules: working hours, holidays, decisions, bundling, summary text, settings.
import { describe, expect, it } from 'vitest'
import { DEFAULT_HOURS, isWorkingTime, nextWorkingStart, istParts, validHours } from '@/lib/alerts/timing'
import { decideDelivery, shouldBundle, summaryLine, templateSafe, firstName, type DeliveryFacts } from '@/lib/alerts/plan'
import { readAlertSettings, whatsappFor } from '@/lib/alerts/settings'
import { ALERT_EVENTS, alertPath, MUTABLE_EVENTS } from '@/lib/alerts/events'

const ist = (s: string) => new Date(`${s}+05:30`)
const none = new Set<string>()

describe('working hours (India time)', () => {
  it('reads India date, minutes and weekday from a UTC instant', () => {
    // 2026-12-14 is a Monday. 03:45 UTC = 09:15 IST.
    expect(istParts(new Date('2026-12-14T03:45:00Z'))).toEqual({ ymd: '2026-12-14', minutes: 555, dow: 1 })
    // 20:00 UTC Sunday = 01:30 IST Monday.
    expect(istParts(new Date('2026-12-13T20:00:00Z')).dow).toBe(1)
  })
  it('is working Mon–Sat 09:00–19:00, not Sunday, not a holiday', () => {
    expect(isWorkingTime(ist('2026-12-14T09:00:00'), DEFAULT_HOURS, none)).toBe(true)
    expect(isWorkingTime(ist('2026-12-14T08:59:00'), DEFAULT_HOURS, none)).toBe(false)
    expect(isWorkingTime(ist('2026-12-14T19:00:00'), DEFAULT_HOURS, none)).toBe(false)
    expect(isWorkingTime(ist('2026-12-19T12:00:00'), DEFAULT_HOURS, none)).toBe(true) // Saturday
    expect(isWorkingTime(ist('2026-12-20T12:00:00'), DEFAULT_HOURS, none)).toBe(false) // Sunday
    expect(isWorkingTime(ist('2026-12-14T12:00:00'), DEFAULT_HOURS, new Set(['2026-12-14']))).toBe(false)
  })
  it('next start skips the evening, Sunday and holidays', () => {
    // Saturday 20:00 → Monday 09:00
    expect(nextWorkingStart(ist('2026-12-19T20:00:00'), DEFAULT_HOURS, none).toISOString()).toBe(ist('2026-12-21T09:00:00').toISOString())
    // Monday 07:00 → Monday 09:00
    expect(nextWorkingStart(ist('2026-12-21T07:00:00'), DEFAULT_HOURS, none).toISOString()).toBe(ist('2026-12-21T09:00:00').toISOString())
    // Saturday 20:00 with Monday a holiday → Tuesday 09:00
    expect(nextWorkingStart(ist('2026-12-19T20:00:00'), DEFAULT_HOURS, new Set(['2026-12-21'])).toISOString())
      .toBe(ist('2026-12-22T09:00:00').toISOString())
    // already inside hours → now
    const now = ist('2026-12-21T11:00:00')
    expect(nextWorkingStart(now, DEFAULT_HOURS, none)).toBe(now)
  })
  it('refuses bad hours', () => {
    expect(validHours({ start: '19:00', end: '09:00', days: [1] })).toMatch(/end after/)
    expect(validHours({ start: '9am', end: '19:00', days: [1] })).toMatch(/09:00/)
    expect(validHours({ start: '09:00', end: '19:00', days: [] })).toMatch(/working day/)
    expect(validHours(DEFAULT_HOURS)).toBeNull()
  })
})

const base: DeliveryFacts = {
  companyEnabled: true, companyConnected: true, eventOn: true, personActive: true, consent: true, phoneOk: true,
  muted: [], event: 'stage_assigned', urgent: false, escalation: false, stillNeeded: true, sentSameToday: false,
  workingNow: true, sentToday: 0,
}

describe('what happens to a WhatsApp alert', () => {
  it('sends when everything is in place', () => {
    expect(decideDelivery(base)).toEqual({ action: 'send' })
  })
  it.each([
    [{ companyEnabled: false }, /off for the company/],
    [{ companyConnected: false }, /not connected/],
    [{ eventOn: false }, /app only/],
    [{ personActive: false }, /deactivated/],
    [{ consent: null }, /not answered/],
    [{ consent: false }, /Said no/],
    [{ phoneOk: false }, /mobile/],
    [{ stillNeeded: false }, /No longer needed/],
    [{ sentSameToday: true }, /Already sent/],
  ])('skips when %o', (patch, why) => {
    const d = decideDelivery({ ...base, ...patch })
    expect(d.action).toBe('skip')
    if (d.action !== 'send') expect(d.reason).toMatch(why)
  })
  it('mute works only on events that can be muted', () => {
    expect(decideDelivery({ ...base, event: 'payment_received', muted: ['payment_received'] }).action).toBe('skip')
    expect(decideDelivery({ ...base, event: 'stage_assigned', muted: ['stage_assigned'] }).action).toBe('send')
  })
  it('holds outside working hours unless urgent', () => {
    expect(decideDelivery({ ...base, workingNow: false }).action).toBe('hold')
    expect(decideDelivery({ ...base, workingNow: false, urgent: true }).action).toBe('send')
  })
  it('caps at 10 a day except escalations and urgent', () => {
    expect(decideDelivery({ ...base, sentToday: 10 }).action).toBe('skip')
    expect(decideDelivery({ ...base, sentToday: 10, escalation: true }).action).toBe('send')
    expect(decideDelivery({ ...base, sentToday: 10, urgent: true }).action).toBe('send')
    expect(decideDelivery({ ...base, sentToday: 9 }).action).toBe('send')
  })
  it('bundles more than three within 15 minutes', () => {
    expect(shouldBundle(1, 0)).toBe(false)
    expect(shouldBundle(3, 0)).toBe(false)
    expect(shouldBundle(4, 0)).toBe(true)
    expect(shouldBundle(2, 2)).toBe(true)
    expect(shouldBundle(1, 5)).toBe(false) // a single one still goes on its own
  })
})

describe('morning summary text', () => {
  it('lists only what is there, with company totals for owners', () => {
    expect(summaryLine({})).toBe('')
    expect(summaryLine({ my_stages: 1, complaints: 2, approvals: 0 })).toBe('1 stage; 2 complaints')
    expect(summaryLine({ to_take: 3, held: 1, co_blocked: 2, co_approvals: 1 }))
      .toBe('3 stages for your team to take; 1 alert since yesterday evening; company: 2 blocked stages, 1 approval pending')
  })
  it('template values have no new lines or long runs of spaces', () => {
    expect(templateSafe('a\n\nb     c\t d')).toBe('a b c d')
    expect(firstName('  Kiran  Desai ')).toBe('Kiran')
    expect(firstName(null)).toBe('there')
  })
})

describe('company alert settings', () => {
  it('defaults: off, 9–7 Mon–Sat, each event at its default', () => {
    const s = readAlertSettings(undefined)
    expect(s.enabled).toBe(false)
    expect(s.hours).toEqual(DEFAULT_HOURS)
    expect(whatsappFor(s, 'stage_assigned')).toBe(true)
    expect(whatsappFor(s, 'payment_received')).toBe(false)
    expect(whatsappFor(s, 'not_an_event')).toBe(false)
  })
  it('owner choices override defaults; bad hours fall back', () => {
    const s = readAlertSettings({ enabled: true, hours: { start: '20:00', end: '08:00', days: [1] },
      events: { payment_received: { whatsapp: true, campaign: 'my_pay' } } })
    expect(s.enabled).toBe(true)
    expect(s.hours).toEqual(DEFAULT_HOURS)
    expect(s.events.payment_received).toEqual({ whatsapp: true, campaign: 'my_pay' })
  })
  it('every event has a template with the four values and fixed words at both ends', () => {
    for (const e of ALERT_EVENTS) {
      for (const n of [1, 2, 3, 4]) expect(e.template).toContain(`{{${n}}}`)
      expect(e.template.startsWith('{{')).toBe(false)
      expect(e.template.trim().endsWith('}}')).toBe(false)
      expect(e.campaign).toMatch(/^mos_[a-z_]+$/)
    }
    expect(new Set(ALERT_EVENTS.map((e) => e.code)).size).toBe(ALERT_EVENTS.length)
    // assignments can't be muted
    for (const c of ['stage_assigned', 'complaint_assigned', 'approval_waiting', 'lead_assigned']) expect(MUTABLE_EVENTS).not.toContain(c)
  })
  it('alerts open the right page', () => {
    expect(alertPath('project', 'p1')).toBe('/projects/p1')
    expect(alertPath('complaint', 'c1')).toBe('/complaints/c1')
    expect(alertPath('approval_request', 'a1', 'approval_waiting')).toBe('/approvals')
    expect(alertPath(null, null)).toBe('/notifications')
  })
})
