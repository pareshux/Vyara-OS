// STAB-17c: invoice line maths, GST split, place of supply, amount in words.
import { describe, it, expect } from 'vitest'
import { splitLines, placeOfSupply, isIntraState, rupeesInWords } from '@/lib/billing/gst'

describe('splitLines', () => {
  it('splits CGST + SGST within the state and adds up exactly', () => {
    const { lines, totals } = splitLines([
      { quantity: 3, unit_price: 485000, gst_pct: 18 },
      { quantity: 1, unit_price: 90000, gst_pct: 18 },
      { quantity: 3, unit_price: 33.33, gst_pct: 5 },
    ], true)
    expect(lines[0]).toMatchObject({ taxable: 1455000, gst: 261900, cgst: 130950, sgst: 130950, igst: 0 })
    expect(lines[2].taxable).toBe(99.99)
    expect(lines[2].cgst + lines[2].sgst).toBeCloseTo(lines[2].gst, 10)
    expect(totals.cgst + totals.sgst).toBeCloseTo(totals.gst, 10)
    expect(totals.total).toBeCloseTo(totals.subtotal + totals.gst, 10)
    expect(totals.rates).toEqual([5, 18])
  })
  it('uses IGST for another state', () => {
    const { totals } = splitLines([{ quantity: 1, unit_price: 1000, gst_pct: 18 }], false)
    expect(totals).toMatchObject({ igst: 180, cgst: 0, sgst: 0, total: 1180, intraState: false })
  })
  it('odd paisa: SGST takes the remainder', () => {
    const { lines } = splitLines([{ quantity: 1, unit_price: 0.55, gst_pct: 18 }], true)
    expect(lines[0].gst).toBe(0.1)
    expect(lines[0].cgst + lines[0].sgst).toBeCloseTo(0.1, 10)
  })
})

describe('place of supply', () => {
  it('reads the state from the buyer GSTIN first', () => {
    expect(placeOfSupply('27AABCS1234F1Z5', '24')).toBe('27')
    expect(placeOfSupply(null, '24')).toBe('24')
    expect(placeOfSupply('', null)).toBeNull()
  })
  it('same state or unknown → intra-state', () => {
    expect(isIntraState('24', '24')).toBe(true)
    expect(isIntraState('24', '27')).toBe(false)
    expect(isIntraState(null, '27')).toBe(true)
    expect(isIntraState('24', null)).toBe(true)
  })
})

describe('rupeesInWords', () => {
  it('uses lakh and crore', () => {
    expect(rupeesInWords(3037320)).toBe('Rupees Thirty Lakh Thirty Seven Thousand Three Hundred Twenty Only')
    expect(rupeesInWords(125000000)).toBe('Rupees Twelve Crore Fifty Lakh Only')
    expect(rupeesInWords(1180.5)).toBe('Rupees One Thousand One Hundred Eighty and Fifty Paise Only')
    expect(rupeesInWords(0)).toBe('Rupees Zero Only')
  })
})
