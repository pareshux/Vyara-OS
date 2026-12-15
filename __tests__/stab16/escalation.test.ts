// STAB-16 — escalation lines, targets, summary text.
import { describe, expect, it } from 'vitest'
import { describeEscalation, ago, type EscalationRow } from '@/lib/escalation/describe'
import { readTargets, validTarget, TARGET_DEFAULTS, TARGET_GROUPS } from '@/lib/escalation/targets'
import { summaryLine } from '@/lib/alerts/plan'
import { ALERT_EVENTS, MUTABLE_EVENTS } from '@/lib/alerts/events'
import { readFileSync } from 'node:fs'

const now = Date.parse('2026-12-16T12:00:00+05:30')
const h = (n: number) => new Date(now - n * 3_600_000).toISOString()
const names = new Map([['r', 'Ramesh Patel'], ['k', 'Kiran Desai'], ['a', 'Amit Shah']])
const base: EscalationRow = {
  item_id: 'w', item_type: 'stage_progress', level: 0, target_at: h(1), holder_ids: ['r'], manager_id: null,
  holder_notified_at: null, manager_notified_at: null, owner_notified_at: null, last_to: [], last_at: null,
}

describe('escalation line', () => {
  it('says nothing before the target', () => {
    expect(describeEscalation(base, names, now)).toBeNull()
  })
  it('holder reminded', () => {
    expect(describeEscalation({ ...base, level: 1, holder_notified_at: h(3), last_to: ['r'], last_at: h(3) }, names, now))
      .toBe('Past its target — Ramesh reminded 3 hours ago')
  })
  it('escalated to the manager, then the owner', () => {
    const m = { ...base, level: 2, holder_notified_at: h(30), manager_id: 'k', manager_notified_at: h(2), last_to: ['k'], last_at: h(2) }
    expect(describeEscalation(m, names, now)).toBe('Escalated to Kiran, 2 hours ago')
    expect(describeEscalation({ ...m, level: 3, owner_notified_at: h(0.5), last_to: ['a'], last_at: h(0.5) }, names, now))
      .toBe('Escalated to Amit, 30 min ago')
  })
  it('backlog seen past every step shows as past target without a send', () => {
    expect(describeEscalation({ ...base, level: 3 }, names, now)).toBe('Past its target')
  })
  it('ago', () => {
    expect(ago(h(0), now)).toBe('just now')
    expect(ago(h(49), now)).toBe('2 days ago')
  })
})

describe('targets', () => {
  it('defaults match the database', () => {
    const sql = readFileSync('supabase/migrations/0093_stab16_escalation.sql', 'utf8')
    const json = sql.slice(sql.indexOf("SELECT '{", sql.indexOf('stab16_target_defaults')) + 8, sql.indexOf("}'::jsonb") + 1)
    expect(JSON.parse(json)).toEqual(TARGET_DEFAULTS)
  })
  it('every target is on the settings page once', () => {
    const keys = TARGET_GROUPS.flatMap((g) => g.rows.map((r) => r.key))
    expect(new Set(keys).size).toBe(keys.length)
    expect(keys.sort()).toEqual(Object.keys(TARGET_DEFAULTS).sort())
  })
  it('owner values override; junk ignored', () => {
    const t = readTargets({ approval_days: 2, stage_take_days: 'x', blocked_days_customer: -1, lead_contact_days: 0.5 })
    expect(t.approval_days).toBe(2)
    expect(t.stage_take_days).toBe(1)
    expect(t.blocked_days_customer).toBe(3)
    expect(t.lead_contact_days).toBe(0.5)
  })
  it('whole or half numbers only', () => {
    expect(validTarget(0)).toBe(true)
    expect(validTarget(1.5)).toBe(true)
    expect(validTarget(1.25)).toBe(false)
    expect(validTarget(366)).toBe(false)
  })
})

describe('summary and events', () => {
  it('summary adds waiting on you, follow-ups, past target, promises', () => {
    expect(summaryLine({ waiting_on_me: 1, followups: 2, past_target: 3, promises_today: 1, co_past_target: 4 }))
      .toBe('1 blocked stage waiting on you; 2 lead follow-ups; 3 past target; 1 payment promised today; company: 4 past target')
  })
  it('escalations and being waited on can’t be muted', () => {
    for (const c of ['escalation', 'due_reminder', 'stage_waiting_on_you']) {
      expect(ALERT_EVENTS.some((e) => e.code === c)).toBe(true)
      expect(MUTABLE_EVENTS).not.toContain(c)
    }
  })
})
