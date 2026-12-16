// INT-016 privacy mode + PLAT-030 AI policy — pure logic.
import { describe, it, expect } from 'vitest'
import { Vault } from '@/lib/ai/privacy'
import { policyFromRow, aiRefusal, aiAllows } from '@/lib/ai/policy'

describe('AI policy', () => {
  it('is off with no row, privacy on by default once enabled', () => {
    expect(policyFromRow(null)).toEqual({ enabled: false, privacy: true })
    expect(policyFromRow({ is_enabled: true, config: {} })).toEqual({ enabled: true, privacy: true })
    expect(policyFromRow({ is_enabled: true, config: { privacy_mode: false } })).toEqual({ enabled: true, privacy: false })
    expect(policyFromRow({ is_enabled: false, config: { privacy_mode: false } }).enabled).toBe(false)
  })
  it('refuses everything when off, readers in privacy mode', () => {
    const off = { enabled: false, privacy: false }
    const priv = { enabled: true, privacy: true }
    const open = { enabled: true, privacy: false }
    for (const u of ['assistant', 'summary', 'reader'] as const) expect(aiAllows(off, u)).toBe(false)
    expect(aiAllows(priv, 'assistant')).toBe(true)
    expect(aiAllows(priv, 'summary')).toBe(true)
    expect(aiRefusal(priv, 'reader')).toMatch(/privacy mode/)
    expect(aiAllows(open, 'reader')).toBe(true)
  })
})

describe('Vault', () => {
  const result = {
    customer: { label: 'Patel Builders Pvt Ltd', href: '/customers/0b0e8c1a-1111-4222-8333-944455556666' },
    id: '0b0e8c1a-1111-4222-8333-944455556666',
    status: 'overdue', stage: 'Commissioning', date: '10 Dec 2026', received_at: '2026-12-10T10:00:00+05:30',
    total_text: '₹10,00,000', outstanding_text: '₹2.5 lakh', note: 'Neha said the cheque from Mr. Shah is ready',
    count: 3, days_overdue: 41, total: 5, amount: 125000, lat: 21.17, win_rate_pct: 40,
    rows: [{ invoice: 'INV/26-27/0042', person: 'Neha Joshi', phone: '+919812345678', gstin: '24ABCDE1234F1Z5' }],
  }

  it('hides every name, number and amount it does not know to be harmless', () => {
    const v = new Vault()
    const out = JSON.stringify(v.maskDeep(result))
    for (const secret of ['Patel', 'Neha', 'Shah', '10,00,000', '2.5', 'INV/26-27/0042', '9812345678', '24ABCDE1234F1Z5', '125000', '21.17']) {
      expect(out).not.toContain(secret)
    }
    // harmless things kept
    for (const kept of ['overdue', 'Commissioning', '10 Dec 2026', '2026-12-10T10:00:00+05:30', '"count":3', '"days_overdue":41', '"total":5', '"win_rate_pct":40', '0b0e8c1a-1111-4222-8333-944455556666', '/customers/']) {
      expect(out).toContain(kept)
    }
  })

  it('gives the same value the same placeholder, and amounts parse lakh text', () => {
    const v = new Vault()
    const a = v.maskDeep({ x: 'Patel Builders Pvt Ltd', y: 'patel builders pvt ltd', t: '₹10,00,000', u: '₹10 lakh', amount: 1000000 }) as Record<string, string>
    expect(a.x).toBe(a.y)
    expect(a.t).toBe(a.u)
    expect(a.t).toBe(a.amount)
    expect(a.t).toMatch(/^\[\[A\d+\]\]$/)
  })

  it('masks registered names in a question and puts real values back', () => {
    const v = new Vault()
    v.register(['Patel Builders', 'Neha', 'Pa'])
    const q = v.maskText('Has patel builders paid? Ask Neha. Nehal is someone else.')
    expect(q).not.toMatch(/patel|Neha /i)
    expect(q).toContain('Nehal')
    const masked = v.maskDeep({ total_text: '₹4,50,000' }) as { total_text: string }
    const answer = `Yes — ${q.match(/\[\[N\d+\]\]/)![0]} paid ₹${masked.total_text} on 10 Dec 2026, and [[N99]] is unknown.`
    const real = v.unmaskText(answer)
    expect(real).toBe('Yes — Patel Builders paid ₹4,50,000 on 10 Dec 2026, and (unknown) is unknown.')
  })

  it('unmasks lookup inputs and summary outputs', () => {
    const v = new Vault()
    v.register(['Green Valley Towers'])
    const q = v.maskText('status of Green Valley Towers')
    const tok = q.match(/\[\[N\d+\]\]/)![0]
    expect(v.unmaskDeep({ query: tok, kinds: ['project'] })).toEqual({ query: 'Green Valley Towers', kinds: ['project'] })
    const m = v.maskDeep({ outstanding_text: '₹12,000' }) as { outstanding_text: string }
    expect(v.unmaskOutput({ headline: `${tok} owes ${m.outstanding_text}`, actions: [{ label: `Call ${tok}`, search: tok }] }))
      .toEqual({ headline: 'Green Valley Towers owes ₹12,000', actions: [{ label: 'Call Green Valley Towers', search: 'Green Valley Towers' }] })
  })

  it('keeps placeholders across turns through its saved state', () => {
    const v1 = new Vault()
    const first = v1.maskDeep({ customer: 'Acme Ltd', total_text: '₹5,000' }) as Record<string, string>
    const v2 = new Vault(JSON.parse(JSON.stringify(v1.toState())))
    const again = v2.maskDeep({ customer: 'Acme Ltd', other: 'Beta Co' }) as Record<string, string>
    expect(again.customer).toBe(first.customer)
    expect(again.other).not.toBe(first.customer)
    expect(v2.unmaskText(`${first.total_text} from ${first.customer}`)).toBe('₹5,000 from Acme Ltd')
  })

  it('uses X placeholders for long text and V for unknown numbers', () => {
    const v = new Vault()
    const out = v.maskDeep({ notes: 'x'.repeat(120), lat: 21.17 }) as Record<string, string>
    expect(out.notes).toMatch(/^\[\[X\d+\]\]$/)
    expect(out.lat).toMatch(/^\[\[V\d+\]\]$/)
    expect(v.unmaskText(out.lat)).toBe('21.17')
  })
})
