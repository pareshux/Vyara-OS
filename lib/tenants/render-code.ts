/**
 * Code template renderer — app-side mirror of `render_doc_number()`
 * (migration 0087). Used for previews on the Company settings screen;
 * the database allocates and renders the real numbers.
 *
 * Tokens:
 *   {fy}     financial year, April–March: 2026-27
 *   {fyy}    short financial year: 26-27
 *   {yyyy}   4-digit year
 *   {yy}     2-digit year
 *   {mm}     2-digit month
 *   {nnnnn} / {nnnn} / {nnn}  zero-padded running number
 *
 * Dates are India calendar dates.
 */

function istParts(date: Date): { yyyy: number; mm: number } {
  const iso = date.toLocaleDateString('sv-SE', { timeZone: 'Asia/Kolkata' })
  const [y, m] = iso.split('-').map(Number)
  return { yyyy: y, mm: m }
}

const pad = (n: number, w: number) => String(n).padStart(w, '0')

/**
 * Render a template. Example:
 *   renderCode('INV/{fy}/{nnnn}', 7, new Date('2026-12-15')) → 'INV/2026-27/0007'
 */
export function renderCode(template: string, sequenceNumber: number, date: Date = new Date()): string {
  const { yyyy, mm } = istParts(date)
  const fyStart = mm >= 4 ? yyyy : yyyy - 1
  const fyEnd2 = pad((fyStart + 1) % 100, 2)
  return template
    .replace(/\{fy\}/g, `${fyStart}-${fyEnd2}`)
    .replace(/\{fyy\}/g, `${pad(fyStart % 100, 2)}-${fyEnd2}`)
    .replace(/\{yyyy\}/g, String(yyyy))
    .replace(/\{yy\}/g, pad(yyyy % 100, 2))
    .replace(/\{mm\}/g, pad(mm, 2))
    .replace(/\{nnnnn\}/g, pad(sequenceNumber, 5))
    .replace(/\{nnnn\}/g, pad(sequenceNumber, 4))
    .replace(/\{nnn\}/g, pad(sequenceNumber, 3))
}
