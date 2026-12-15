/**
 * lib/import/values.ts — STAB-14: turning spreadsheet cells into clean values.
 * Capability: Platform (data import). Pure; shared by the server and tests.
 */

/** A cell typed as "-" or "–" means "clear this value". Blank means "leave it". */
export function isClear(v: string): boolean {
  return /^\s*[-–—]\s*$/.test(v)
}

export function text(v: string | undefined, max = 500): string | null {
  const t = (v ?? '').replace(/\s+/g, ' ').trim()
  if (!t || isClear(t)) return null
  return t.slice(0, max)
}

/** Header text → comparison key ("Mobile No." → "mobile", "GST IN" → "gstin"). */
export function headerKey(h: string): string {
  return h
    .toLowerCase()
    .replace(/\(.*?\)/g, ' ')
    .replace(/\b(no|number|nos|num)\b\.?/g, ' ')
    .replace(/[^a-z0-9]+/g, '')
}

/** Name for matching ("Shah  Builders " → "shah builders"). */
export function nameKey(v: string | null | undefined): string {
  return (v ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
}

const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12,
}

function iso(y: number, m: number, d: number): string | null {
  if (y < 100) y += 2000
  if (y < 1990 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return null
  const dt = new Date(Date.UTC(y, m - 1, d))
  if (dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
}

/**
 * Indian date order only: 15/12/2026, 15-12-26, 15.12.2026, 15 Dec 2026,
 * 15-Dec-26, and 2026-12-15 (as Excel and the reader produce). Never month-first.
 */
export function parseDate(v: string): { ok: true; value: string } | { ok: false } {
  const s = v.trim()
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ].*)?$/)
  if (m) { const r = iso(+m[1], +m[2], +m[3]); return r ? { ok: true, value: r } : { ok: false } }
  m = s.match(/^(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{2}|\d{4})$/)
  if (m) { const r = iso(+m[3], +m[2], +m[1]); return r ? { ok: true, value: r } : { ok: false } }
  m = s.match(/^(\d{1,2})[\s\-/]*([A-Za-z]{3,9})[\s\-/,]*(\d{2}|\d{4})$/)
  if (m) {
    const mon = MONTHS[m[2].toLowerCase().slice(0, m[2].toLowerCase().startsWith('sept') ? 4 : 3)]
    const r = mon ? iso(+m[3], mon, +m[1]) : null
    return r ? { ok: true, value: r } : { ok: false }
  }
  return { ok: false }
}

/** ₹1,25,000.50 / 125000 / "1.5 lakh" is NOT accepted (ambiguous) — plain numbers only. */
export function parseAmount(v: string): { ok: true; value: number } | { ok: false } {
  const s = v.replace(/[₹,\s]|rs\.?|inr/gi, '')
  if (!/^-?\d+(\.\d+)?$/.test(s)) return { ok: false }
  const n = Number(s)
  return Number.isFinite(n) ? { ok: true, value: Math.round(n * 100) / 100 } : { ok: false }
}

export function parseBool(v: string): boolean | null {
  const s = v.trim().toLowerCase()
  if (['yes', 'y', 'true', '1', 'active', 'on'].includes(s)) return true
  if (['no', 'n', 'false', '0', 'inactive', 'retired', 'off'].includes(s)) return false
  return null
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
export function parseEmail(v: string): { ok: true; value: string } | { ok: false } {
  const s = v.trim().toLowerCase()
  return EMAIL_RE.test(s) ? { ok: true, value: s } : { ok: false }
}

/** "%" or plain: "18%", "18", "0.18" (treated as 18 only when the company has no 0.18 rate — caller decides). */
export function parsePercent(v: string): number | null {
  const s = v.replace(/%/g, '').trim()
  if (!/^\d+(\.\d+)?$/.test(s)) return null
  return Number(s)
}

/** A value about to be written to a spreadsheet: never let it run as a formula. */
export function safeCell(v: string): string {
  return /^[=+\-@\t\r]/.test(v) ? `'${v}` : v
}

export function csvLine(cells: string[]): string {
  return cells.map((c) => {
    const s = safeCell(c ?? '')
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
  }).join(',')
}
