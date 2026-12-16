// Capability: Intelligence (assistant) — STAB-28: plan limits are read from
// tenant.settings.plan (set by Mindbox), with safe defaults.
import { describe, it, expect, afterEach } from 'vitest'
import { readAssistantPlan, monthBounds, isMindboxStaff, PLAN_DEFAULTS } from '@/lib/assistant/settings'

describe('assistant plan', () => {
  afterEach(() => { delete process.env.MINDBOX_STAFF_EMAILS })
  it('falls back to defaults', () => {
    expect(readAssistantPlan({})).toEqual(PLAN_DEFAULTS)
    expect(readAssistantPlan(null)).toEqual(PLAN_DEFAULTS)
  })
  it('reads the plan set by Mindbox', () => {
    expect(readAssistantPlan({ plan: { assistant_monthly_limit: 2500, assistant_company_daily_limit: 120, assistant_model: 'strong' } }))
      .toEqual({ monthly_limit: 2500, company_daily_limit: 120, model: 'strong' })
  })
  it('keeps older company settings as the daily limit and model', () => {
    expect(readAssistantPlan({ assistant: { company_daily_limit: 80, model: 'strong' } }))
      .toMatchObject({ company_daily_limit: 80, model: 'strong' })
  })
  it('works out the month', () => {
    expect(monthBounds('2026-12-16')).toEqual({ start: '2026-12-01', next: '2027-01-01' })
    expect(monthBounds('2027-02-28')).toEqual({ start: '2027-02-01', next: '2027-03-01' })
  })
  it('only listed emails are Mindbox staff', () => {
    expect(isMindboxStaff('a@b.com')).toBe(false)
    process.env.MINDBOX_STAFF_EMAILS = ' Ops@Mindboxtech.agency , x@y.z'
    expect(isMindboxStaff('ops@mindboxtech.agency')).toBe(true)
    expect(isMindboxStaff('owner@company.in')).toBe(false)
    expect(isMindboxStaff(null)).toBe(false)
  })
})
