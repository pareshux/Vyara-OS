/**
 * AI privacy mode (INT-016). Capability: Platform (AI plumbing).
 *
 * Encryption can't help here: a model has to read what it works on. Instead,
 * before anything is sent, names, notes, document numbers and amounts are
 * swapped for placeholders, and the app swaps them back in what the model
 * writes:
 *
 *   [[N4]]  a name or other text  (customer, project, person, invoice no…)
 *   [[X2]]  a longer free text    (notes, block reasons, addresses)
 *   [[A7]]  a rupee amount        (shown back as ₹10,00,000)
 *   [[V3]]  any other number whose meaning isn't known to be harmless
 *
 * Fail-closed: every string is replaced unless its key is on a short list of
 * harmless fields (status, stage, kind, dates…) or it is a date, an id or a
 * link; every number is replaced unless its key is a count, a duration or a
 * percentage. The same value always gets the same placeholder within a
 * conversation (the state is saved with each message), so follow-up
 * questions keep working.
 *
 * Pure — no I/O. Tested in __tests__/int016.
 */
import { inr } from '@/lib/assistant/format'

type Kind = 'N' | 'X' | 'A' | 'V'
export type VaultState = { next: Record<Kind, number>; tokens: Record<string, string | number> }

const TOKEN_RE = /(₹\s?)?\[\[\s*([NXAV])(\d+)\s*\]\]/g

/** Keys whose string values are harmless labels from the company's own lists, or dates. */
const SAFE_STRING_KEY = /^(status|state|stage|stage_label|kind|kinds|type|bucket|severity|priority|unit|role|mode|period|source|category|group|outcome|purpose|channel|direction|tier|level|currency|when|at|date|day|month|time|iso|today|now|from|to|range|due|tool|key|href|id|ids)$|(_at|_on|_date|_status|_stage|_kind|_type|_bucket|_id|_for|_since|_href)$/i
/** Keys whose numbers are counts, durations or percentages — not money or measures of a customer. */
const SAFE_NUMBER_KEY = /(^|_)(count|counts|total|rows|n|shown|visits|calls|km|kms|distance|days|day|hours|minutes|mins|age|qty|quantity|units|pct|percent|rank|position|step|round|rounds|level|year|month|week|sequence|limit|matches|items|leads|orders|invoices|projects|complaints|approvals|dispatches|bills|payments|deliveries|jobs|people|overdue|waiting|blocked|missed|won|lost|sent|new|open|logged|met|scheduled|delivered|finished|assigned|unassigned|urgent|capped)(_|$)/i
/** Keys whose numbers are money (checked before the safe list: "total_outstanding" is money). */
const MONEY_KEY = /amount|amt|value|outstanding|paid|billed|cost|price|rate|balance|received|owed|revenue|expense|claim|gross|net|tds|gst|tax|money|inr/i
const UUID =/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const DATE_TEXT = /^(\d{4}-\d{2}-\d{2}([T ][\d:.]+(Z|[+-]\d{2}:?\d{2})?)?|\d{1,2} (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{4}(,? \d{1,2}:\d{2}( ?[ap]m)?)?|\d{1,2}:\d{2}( ?[ap]m)?)$/i
const AMOUNT_ONLY = /^\s*₹\s?([\d,]+(?:\.\d+)?)\s*(crore|cr|lakhs?|lacs?|l|k)?\s*$/i

function parseAmount(m: RegExpMatchArray): number {
  const n = Number(m[1].replace(/,/g, ''))
  const unit = (m[2] ?? '').toLowerCase()
  const mult = unit.startsWith('cr') ? 1e7 : unit.startsWith('la') || unit === 'l' ? 1e5 : unit === 'k' ? 1e3 : 1
  return n * mult
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

export class Vault {
  private next: Record<Kind, number> = { N: 0, X: 0, A: 0, V: 0 }
  private tokens = new Map<string, string | number>()  // "N4" → value
  private byValue = new Map<string, string>()            // kind + value → "N4"
  private names: string[] = []                          // registered from the question, longest first

  constructor(state?: VaultState | null) {
    if (state?.next && state.tokens) {
      this.next = { N: state.next.N ?? 0, X: state.next.X ?? 0, A: state.next.A ?? 0, V: state.next.V ?? 0 }
      for (const [t, v] of Object.entries(state.tokens)) {
        this.tokens.set(t, v)
        this.byValue.set(this.valueKey(t[0] as Kind, v), t)
      }
    }
  }

  toState(): VaultState {
    return { next: { ...this.next }, tokens: Object.fromEntries(this.tokens) }
  }

  get size(): number { return this.tokens.size }

  private valueKey(kind: Kind, v: string | number): string {
    return kind === 'A' || kind === 'V' ? `${kind}:${Number(v)}` : `S:${String(v).toLowerCase()}`
  }

  private token(kind: Kind, v: string | number): string {
    const key = this.valueKey(kind, v)
    const hit = this.byValue.get(key)
    if (hit) return `[[${hit}]]`
    const t = `${kind}${++this.next[kind]}`
    this.tokens.set(t, v)
    this.byValue.set(key, t)
    return `[[${t}]]`
  }

  textToken(v: string): string {
    return this.token(v.length > 80 || /\n/.test(v) ? 'X' : 'N', v)
  }

  amountToken(n: number): string {
    return this.token('A', n)
  }

  /** Names found in the question (from assistant_names_in) to replace before sending. */
  register(names: string[]): void {
    const seen = new Set(this.names.map((n) => n.toLowerCase()))
    for (const n of names) {
      const v = n.trim()
      if (v.length >= 3 && !seen.has(v.toLowerCase())) { this.names.push(v); seen.add(v.toLowerCase()) }
    }
    this.names.sort((a, b) => b.length - a.length)
  }

  /** Free text the user wrote (a question): registered names → placeholders. */
  maskText(text: string): string {
    let out = text
    for (const name of this.names) {
      const re = new RegExp(`(^|[^\\p{L}\\p{N}])(${escapeRe(name)})(?=$|[^\\p{L}\\p{N}])`, 'giu')
      out = out.replace(re, (_m, pre: string) => pre + this.textToken(name))
    }
    return out
  }

  /** A lookup result or a summary's data: everything not known to be harmless → placeholders. */
  maskDeep(value: unknown, key = ''): unknown {
    if (value === null || value === undefined || typeof value === 'boolean') return value
    if (typeof value === 'number') {
      if (!Number.isFinite(value) || /pct|percent/i.test(key)) return value
      if (MONEY_KEY.test(key)) return this.amountToken(value)
      if (SAFE_NUMBER_KEY.test(key)) return value
      return this.token('V', value)
    }
    if (typeof value === 'string') {
      const s = value.trim()
      if (!s) return value
      if (SAFE_STRING_KEY.test(key) || UUID.test(s) || DATE_TEXT.test(s) || /^\/[\w\-/?=&.%]*$/.test(s)) return value
      const amt = s.match(AMOUNT_ONLY)
      if (amt) return this.amountToken(parseAmount(amt))
      return this.textToken(s)
    }
    if (Array.isArray(value)) return value.map((v) => this.maskDeep(v, key))
    if (typeof value === 'object') {
      const out: Record<string, unknown> = {}
      for (const [k, v] of Object.entries(value as Record<string, unknown>)) out[k] = this.maskDeep(v, k)
      return out
    }
    return value
  }

  /** What the model wrote → real values. Unknown placeholders become "(unknown)". */
  unmaskText(text: string): string {
    return text.replace(TOKEN_RE, (_m, _rupee: string | undefined, kind: Kind, n: string) => {
      const v = this.tokens.get(`${kind}${n}`)
      if (v === undefined) return '(unknown)'
      if (kind === 'A') return inr(Number(v))
      if (kind === 'V') return Number(v).toLocaleString('en-IN')
      return String(v)
    })
  }

  /** A structured result the model produced (a summary) → real values, amounts as ₹ text. */
  unmaskOutput(value: unknown): unknown {
    if (typeof value === 'string') return this.unmaskText(value)
    if (Array.isArray(value)) return value.map((v) => this.unmaskOutput(v))
    if (value && typeof value === 'object') {
      const out: Record<string, unknown> = {}
      for (const [k, v] of Object.entries(value as Record<string, unknown>)) out[k] = this.unmaskOutput(v)
      return out
    }
    return value
  }

  /** Tool inputs from the model → real values (amounts as plain numbers). */
  unmaskDeep(value: unknown): unknown {
    if (typeof value === 'string') {
      return value.replace(TOKEN_RE, (_m, _rupee: string | undefined, kind: Kind, n: string) => {
        const v = this.tokens.get(`${kind}${n}`)
        return v === undefined ? '' : String(v)
      }).trim()
    }
    if (Array.isArray(value)) return value.map((v) => this.unmaskDeep(v))
    if (value && typeof value === 'object') {
      const out: Record<string, unknown> = {}
      for (const [k, v] of Object.entries(value as Record<string, unknown>)) out[k] = this.unmaskDeep(v)
      return out
    }
    return value
  }
}

/** Added to a system prompt when privacy mode is on. */
export const PRIVACY_PROMPT = `PRIVACY MODE. Names, notes, document numbers and amounts reach you as placeholders: [[N4]] a name or short text, [[X2]] a longer text such as a block reason, a hold-up or a note, [[A7]] a rupee amount, [[V3]] a number. You can't know what they stand for and must not guess. Copy them exactly, brackets included, wherever you would use the real value — in your answer and in lookup inputs (e.g. search for "[[N4]]"). The person sees the real words in their place, so a placeholder is as good as the real value to them.
- When the answer needs a reason, note or description, quote its [[X…]] placeholder. Example: "Blocked, waiting on the customer: [[X2]]". Never leave it out because you can't read it.
- Never tell the person that something is masked, hidden, a placeholder, unreadable or unavailable, and never send them to another page for it because of this — they see the real values.
- Don't add ₹ in front of [[A…]] (the app does), and don't do sums or comparisons with placeholders.`
