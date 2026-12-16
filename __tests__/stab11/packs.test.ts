import { describe, it, expect } from 'vitest'
import { STARTER_PACKS, starterPack } from '@/lib/starter-packs/packs'
import { GATE_CHOICES } from '@/lib/pipelines/editor'
import { STANDARD_DEPARTMENTS } from '@/lib/team/menu'

const KEY = /^[a-z][a-z0-9_]{1,39}$/

describe.each(STARTER_PACKS.map((p) => [p.id, p] as const))('starter pack %s', (_id, pack) => {
  it('pipeline and stage keys are valid and unique', () => {
    for (const pl of pack.pipelines) {
      expect(pl.key).toMatch(KEY)
      const keys = pl.stages.map((s) => s.key)
      for (const k of keys) expect(k).toMatch(KEY)
      expect(new Set(keys).size).toBe(keys.length)
      expect(pl.stages.some((s) => !s.final)).toBe(true)
      expect(pl.stages.some((s) => s.final && s.key !== 'lost')).toBe(true)
    }
  })

  it('sub-stages have valid unique keys and departments that the pack creates', () => {
    const depts = new Set([...STANDARD_DEPARTMENTS, ...(pack.extra_departments ?? [])].map((d) => d.key))
    for (const pl of pack.pipelines) {
      expect(pl.stages.filter((s) => s.won_entry).length).toBeLessThanOrEqual(1)
      for (const s of pl.stages) {
        if (s.dept) expect(depts.has(s.dept)).toBe(true)
        const keys = (s.substages ?? []).map((x) => x.key)
        for (const k of keys) expect(k).toMatch(KEY)
        expect(new Set(keys).size).toBe(keys.length)
        for (const sub of s.substages ?? []) if (sub.dept) expect(depts.has(sub.dept)).toBe(true)
        if (s.final) expect(s.substages ?? []).toHaveLength(0)
      }
    }
    for (const d of pack.extra_departments ?? []) {
      expect(d.key).toMatch(KEY)
      expect(STANDARD_DEPARTMENTS.some((x) => x.key === d.key)).toBe(false)
    }
  })

  it('stage checks use things the gate checker understands', () => {
    const fields = new Set(GATE_CHOICES.map((c) => c.field).filter(Boolean))
    const docs = new Set(GATE_CHOICES.map((c) => c.document).filter(Boolean))
    for (const s of pack.pipelines.flatMap((p) => p.stages)) {
      for (const g of s.gates ?? []) {
        if ('field' in g) expect(fields.has(g.field)).toBe(true)
        else if ('document' in g) expect(docs.has(g.document)).toBe(true)
        else expect(g.key).toMatch(KEY)
      }
    }
  })

  it('one default payment term and one default GST rate', () => {
    expect(pack.payment_terms.filter((t) => t.default)).toHaveLength(1)
    expect(pack.tax_rates.filter((t) => t.default)).toHaveLength(1)
  })

  it('GST rates are the slabs in force since 22 Sep 2025', () => {
    expect(pack.tax_rates.map((t) => t.rate).sort((a, b) => a - b)).toEqual([0, 5, 18, 40])
  })

  it('codes are unique within each list', () => {
    for (const list of [pack.lead_sources.map((x) => x[0]), pack.loss_reasons.map((x) => x[0]),
      pack.payment_terms.map((x) => x.code), pack.tax_rates.map((x) => x.code), pack.visit_outcomes.map((x) => x.code)]) {
      expect(new Set(list.map((c) => c.toLowerCase())).size).toBe(list.length)
    }
  })

  it('approval bands per document type don’t overlap and end open-ended', () => {
    const byType = new Map<string, typeof pack.approvals>()
    for (const b of pack.approvals) byType.set(b.entity_type, [...(byType.get(b.entity_type) ?? []), b])
    for (const bands of byType.values()) {
      const sorted = [...bands].sort((a, b) => (a.min ?? 0) - (b.min ?? 0))
      for (let i = 1; i < sorted.length; i++) {
        expect(sorted[i].min ?? 0).toBeGreaterThan(sorted[i - 1].max ?? Infinity)
      }
      expect(sorted.at(-1)!.max).toBeNull()
      for (const b of bands) expect(b.steps.length).toBeGreaterThan(0)
    }
  })
})

it('unknown pack id', () => {
  expect(starterPack('nope')).toBeNull()
})
