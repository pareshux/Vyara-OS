/**
 * Formatting and small helpers for the assistant (INT-009).
 * Capability: Intelligence. Pure — safe to import anywhere.
 */
import { addDays, type IsoDate } from '@/lib/dates/ist'

/** ₹3,20,000 (Indian grouping, no paise unless there are some). */
export function inr(amount: number | string | null | undefined): string {
  const n = Number(amount ?? 0)
  if (!Number.isFinite(n)) return '₹0'
  const hasPaise = Math.round(n * 100) % 100 !== 0
  return '₹' + n.toLocaleString('en-IN', { minimumFractionDigits: hasPaise ? 2 : 0, maximumFractionDigits: 2 })
}

export function num(v: unknown): number {
  const n = Number(v ?? 0)
  return Number.isFinite(n) ? n : 0
}

/** Round to 2 decimals so sums of money don't drift. */
export function money(n: number): number {
  return Math.round(n * 100) / 100
}

/** 15 Dec 2026 */
export function dateText(d: string | null | undefined): string | null {
  if (!d) return null
  const iso = d.length > 10 ? new Date(new Date(d).getTime() + 330 * 60_000).toISOString().slice(0, 10) : d
  const [y, m, day] = iso.split('-').map(Number)
  if (!y || !m || !day) return null
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
  return `${day} ${months[m - 1]} ${y}`
}

const ISO_RE = /^\d{4}-\d{2}-\d{2}$/

/**
 * A date range from tool input. Missing dates default to the last `defaultDays`
 * days ending today; from after to is swapped; ranges are capped at 400 days.
 */
export function range(from: unknown, to: unknown, today: IsoDate, defaultDays = 30): { from: IsoDate; to: IsoDate } {
  let t = typeof to === 'string' && ISO_RE.test(to) ? to : today
  let f = typeof from === 'string' && ISO_RE.test(from) ? from : addDays(t, -(defaultDays - 1))
  if (f > t) [f, t] = [t, f]
  if (addDays(f, 400) < t) f = addDays(t, -400)
  return { from: f, to: t }
}

/** Start of an IST day as an ISO instant, and the start of the day after. */
export function istBounds(r: { from: IsoDate; to: IsoDate }): { start: string; end: string } {
  const start = new Date(`${r.from}T00:00:00+05:30`).toISOString()
  const end = new Date(`${addDays(r.to, 1)}T00:00:00+05:30`).toISOString()
  return { start, end }
}

/**
 * Text safe to put inside a PostgREST `or=(...)` ilike filter: keeps letters,
 * digits, spaces and - / . _ ; everything else becomes a space.
 */
export function searchText(q: unknown): string {
  return String(q ?? '')
    .replace(/[^\p{L}\p{N}\s\-/._]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60)
}

/** Lower-case, collapsed spaces, trailing punctuation dropped — the cache key. */
export function questionKey(q: string): string {
  return q.toLowerCase().replace(/[\s]+/g, ' ').replace(/[?.!\s]+$/g, '').trim()
}

export type Link = { label: string; href: string }

/** Collect every {label, href} object in a tool result. */
export function collectLinks(value: unknown, out: Link[] = [], depth = 0): Link[] {
  if (depth > 6 || value == null) return out
  if (Array.isArray(value)) {
    for (const v of value) collectLinks(v, out, depth + 1)
    return out
  }
  if (typeof value === 'object') {
    const o = value as Record<string, unknown>
    if (typeof o.href === 'string' && typeof o.label === 'string' && o.href.startsWith('/')) {
      out.push({ label: o.label, href: o.href })
    }
    for (const [k, v] of Object.entries(o)) if (k !== 'href') collectLinks(v, out, depth + 1)
  }
  return out
}

/**
 * The record chips under an answer: links whose label (or its leading code,
 * e.g. "INV/2026-27/0012") appears in the answer text. Deduped, at most 8.
 */
export function linksInAnswer(answer: string, links: Link[]): Link[] {
  const text = answer.toLowerCase()
  const seen = new Set<string>()
  const out: Link[] = []
  for (const l of links) {
    if (seen.has(l.href) || seen.has(`label:${l.label.toLowerCase()}`)) continue
    const label = l.label.toLowerCase().trim()
    const code = label.split(' · ')[0].trim()
    if (label.length >= 3 && (text.includes(label) || (code.length >= 3 && text.includes(code)))) {
      seen.add(l.href)
      seen.add(`label:${l.label.toLowerCase()}`)
      out.push(l)
      if (out.length >= 8) break
    }
  }
  return out
}
