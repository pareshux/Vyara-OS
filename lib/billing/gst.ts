/**
 * lib/billing/gst.ts — STAB-17c: invoice line maths and the GST split.
 * Capability: Finance. Pure functions (used by the invoice form, the server
 * action that saves it and the printed invoice).
 *
 * Intra-state supply (company state = place of supply): CGST + SGST, half
 * each. Otherwise IGST. Amounts are rounded per line to the paisa; the
 * CGST/SGST halves of each line are rounded, and SGST takes the remainder
 * so CGST + SGST always equals the line's GST.
 */

export type GstLineInput = { quantity: number; unit_price: number; gst_pct: number }
export type GstLine = GstLineInput & { taxable: number; gst: number; cgst: number; sgst: number; igst: number }
export type GstTotals = { subtotal: number; gst: number; cgst: number; sgst: number; igst: number; total: number; intraState: boolean; rates: number[] }

const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100

export function splitLines(lines: GstLineInput[], intraState: boolean): { lines: GstLine[]; totals: GstTotals } {
  const out = lines.map((l) => {
    const taxable = r2(l.quantity * l.unit_price)
    const gst = r2((taxable * l.gst_pct) / 100)
    const cgst = intraState ? r2(gst / 2) : 0
    const sgst = intraState ? r2(gst - cgst) : 0
    const igst = intraState ? 0 : gst
    return { ...l, taxable, gst, cgst, sgst, igst }
  })
  const sum = (k: 'taxable' | 'gst' | 'cgst' | 'sgst' | 'igst') => r2(out.reduce((s, l) => s + l[k], 0))
  const subtotal = sum('taxable'); const gst = sum('gst')
  return {
    lines: out,
    totals: {
      subtotal, gst, cgst: sum('cgst'), sgst: sum('sgst'), igst: sum('igst'), total: r2(subtotal + gst), intraState,
      rates: Array.from(new Set(out.map((l) => l.gst_pct))).sort((a, b) => a - b),
    },
  }
}

/** Place of supply = the buyer's GST state: from the GSTIN if it has one, else the state code given. */
export function placeOfSupply(buyerGstin: string | null | undefined, buyerStateCode: string | null | undefined): string | null {
  const g = (buyerGstin ?? '').trim()
  if (/^[0-9]{2}/.test(g)) return g.slice(0, 2)
  return buyerStateCode && /^[0-9]{2}$/.test(buyerStateCode) ? buyerStateCode : null
}

/** Same state (or either unknown) → CGST + SGST. */
export function isIntraState(companyStateCode: string | null | undefined, pos: string | null | undefined): boolean {
  if (!companyStateCode || !pos) return true
  return companyStateCode === pos
}

const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen']
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety']

function upTo99(n: number): string {
  if (n < 20) return ONES[n]
  return `${TENS[Math.floor(n / 10)]}${n % 10 ? ' ' + ONES[n % 10] : ''}`
}
function upTo999(n: number): string {
  const h = Math.floor(n / 100); const rest = n % 100
  return [h ? `${ONES[h]} Hundred` : '', rest ? upTo99(rest) : ''].filter(Boolean).join(' ')
}

/** Indian numbering: 30,37,320.50 → "Rupees Thirty Lakh Thirty-Seven Thousand Three Hundred Twenty and Fifty Paise Only". */
export function rupeesInWords(amount: number): string {
  const rupees = Math.floor(Math.abs(amount) + 1e-9)
  const paise = Math.round((Math.abs(amount) - rupees) * 100)
  const parts: string[] = []
  let n = rupees
  const crore = Math.floor(n / 10000000); n %= 10000000
  const lakh = Math.floor(n / 100000); n %= 100000
  const thousand = Math.floor(n / 1000); n %= 1000
  if (crore) parts.push(`${crore >= 100 ? upTo999(crore) : upTo99(crore)} Crore`)
  if (lakh) parts.push(`${upTo99(lakh)} Lakh`)
  if (thousand) parts.push(`${upTo99(thousand)} Thousand`)
  if (n) parts.push(upTo999(n))
  const words = parts.length ? parts.join(' ') : 'Zero'
  return `Rupees ${words}${paise ? ` and ${upTo99(paise)} Paise` : ''} Only`
}
