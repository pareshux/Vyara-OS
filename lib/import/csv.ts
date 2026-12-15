/**
 * lib/import/csv.ts — STAB-14: a CSV reader that survives what Excel saves.
 * Capability: Platform (data import). Pure.
 *
 * Handles a byte-order mark, comma / semicolon / tab separators (European
 * Excel saves with semicolons), quoted cells with commas, quotes and line
 * breaks, CRLF, and drops completely blank lines.
 */

export function parseCsv(input: string): string[][] {
  return parseCsvWithLines(input).rows
}

/** Rows plus the file line each starts on (blank lines dropped, numbers kept true). */
export function parseCsvWithLines(input: string): { rows: string[][]; lines: number[] } {
  const text = input.replace(/^﻿/, '')
  const sep = detectSeparator(text)
  const rows: string[][] = []
  const starts: number[] = []
  let line = 1
  let rowStart = 1
  let row: string[] = []
  let cell = ''
  let quoted = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') { cell += '"'; i++ } else quoted = false
      } else {
        if (c === '\n') line++
        cell += c
      }
      continue
    }
    if (c === '"' && cell.trim() === '') { quoted = true; cell = ''; continue }
    if (c === sep) { row.push(cell); cell = ''; continue }
    if (c === '\r' && text[i + 1] === '\n') continue
    if (c === '\n' || c === '\r') { row.push(cell); rows.push(row); starts.push(rowStart); line++; rowStart = line; row = []; cell = ''; continue }
    cell += c
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); starts.push(rowStart) }
  const keep = rows.map((r, i) => [r, starts[i]] as const).filter(([r]) => r.some((c) => c.trim() !== ''))
  return { rows: keep.map(([r]) => r), lines: keep.map(([, n]) => n) }
}

function detectSeparator(text: string): string {
  // Count separators on the first line outside quotes.
  let line = ''
  let q = false
  for (const c of text) {
    if (c === '"') q = !q
    if (!q && (c === '\n' || c === '\r')) break
    if (!q) line += c
  }
  const counts = [',', ';', '\t'].map((s) => [s, line.split(s).length - 1] as const)
  counts.sort((a, b) => b[1] - a[1])
  return counts[0][1] > 0 ? counts[0][0] : ','
}
