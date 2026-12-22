// INT-009 — assistant formatting, answer reading, history, settings, tool loop.
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { inr, range, searchText, questionKey, collectLinks, linksInAnswer, dateText } from '@/lib/assistant/format'
import { parseAnswer } from '@/lib/assistant/markdown'
import { trimHistory, costPaise, runAssistant, troubleWith, MAX_ROUNDS } from '@/lib/assistant/agent'
import { modelFor, priceFor } from '@/lib/assistant/models'
import { readAssistantSettings, canUseAssistant, ASSISTANT_DEFAULTS, EXAMPLE_QUESTIONS } from '@/lib/assistant/settings'
import { systemPrompt } from '@/lib/assistant/prompt'
import { TOOLS, entityLink } from '@/lib/assistant/tools'

describe('format', () => {
  it('writes rupees with Indian grouping', () => {
    expect(inr(1000000)).toBe('₹10,00,000')
    expect(inr('4592.5')).toBe('₹4,592.50')
    expect(inr(null)).toBe('₹0')
  })
  it('turns tool dates into a safe range', () => {
    expect(range(undefined, undefined, '2026-12-15')).toEqual({ from: '2026-11-16', to: '2026-12-15' })
    expect(range('2026-12-10', '2026-12-01', '2026-12-15')).toEqual({ from: '2026-12-01', to: '2026-12-10' })
    expect(range('nonsense', '2026-12-15', '2026-12-15', 1)).toEqual({ from: '2026-12-15', to: '2026-12-15' })
    expect(range('2020-01-01', '2026-12-15', '2026-12-15').from).toBe('2025-11-10')
  })
  it('shows dates in India time', () => {
    expect(dateText('2026-12-05')).toBe('5 Dec 2026')
    expect(dateText('2026-12-14T20:00:00Z')).toBe('15 Dec 2026')
  })
  it('cleans search text for PostgREST filters', () => {
    expect(searchText('Sterling, (Pvt) Ltd*')).toBe('Sterling Pvt Ltd')
    expect(searchText('INV/2026-27/0012')).toBe('INV/2026-27/0012')
    expect(searchText('  a  ')).toBe('a')
  })
  it('keys repeated questions the same way', () => {
    expect(questionKey('Who owes us  the MOST?')).toBe(questionKey('who owes us the most'))
  })
  it('collects links and keeps only those named in the answer, once each', () => {
    const links = collectLinks({ a: [{ label: 'Green Valley Builders', href: '/customers/1' }, { label: 'AC/2026/0118', href: '/invoices/2' }],
      b: { label: 'Other', href: '/customers/3' }, c: { label: 'Bad', href: 'https://evil' } })
    expect(links).toHaveLength(3)
    const shown = linksInAnswer('Yes — paid by Green Valley Builders against AC/2026/0118. Green Valley Builders again.', [...links, links[0]])
    expect(shown.map((l) => l.href)).toEqual(['/customers/1', '/invoices/2'])
    const same = linksInAnswer('Visit · Ramesh · 10 Dec', [{ label: 'Visit · Ramesh · 10 Dec', href: '/a' }, { label: 'Visit · Ramesh · 10 Dec', href: '/b' }])
    expect(same).toHaveLength(1)
  })
  it('links entity types to their pages', () => {
    expect(entityLink('project', 'x', 'P')?.href).toBe('/projects/x')
    expect(entityLink('approval_request', 'x', 'A')?.href).toBe('/approvals')
    expect(entityLink('mystery', 'x', 'M')).toBeNull()
  })
})

describe('answer reading', () => {
  it('reads paragraphs, lists, tables and bold', () => {
    const b = parseAnswer('Yes — **₹10,00,000** came in.\n\n- one\n- two\n\n| A | B |\n|---|---|\n| 1 | 2 |\n| 3 | 4 |\n\n1. first\n2. second')
    expect(b.map((x) => x.type)).toEqual(['p', 'ul', 'table', 'ol'])
    expect(b[0].type === 'p' && b[0].inline.find((i) => i.bold)?.text).toBe('₹10,00,000')
    expect(b[2].type === 'table' && b[2].rows.length).toBe(2)
  })
  it('shows unmatched ** and stray markup as text', () => {
    const b = parseAnswer('a ** b <script>x</script>')
    expect(b[0].type === 'p' && b[0].inline[0].text).toBe('a ** b <script>x</script>')
  })
})

describe('history and cost', () => {
  it('keeps the last 4 well-formed pairs, starting with a question', () => {
    const h = [{ role: 'assistant', content: 'stray' }, ...Array.from({ length: 6 }, (_, i) => [{ role: 'user', content: `q${i}` }, { role: 'assistant', content: `a${i}` }]).flat(), { role: 'user', content: 'dangling' }, { role: 'system', content: 'x' }]
    const t = trimHistory(h)
    expect(t).toHaveLength(8)
    expect(t[0]).toEqual({ role: 'user', content: 'q2' })
    expect(t.at(-1)).toEqual({ role: 'assistant', content: 'a5' })
    expect(trimHistory('nope')).toEqual([])
  })
  it('estimates cost in paise', () => {
    expect(costPaise({ input: 1_000_000, output: 0, cacheRead: 0, cacheWrite: 0 }, 'claude-sonnet-4-6')).toBe(25500)
    expect(costPaise({ input: 0, output: 1_000_000, cacheRead: 0, cacheWrite: 0 }, 'claude-haiku-4-5')).toBe(42500)
    expect(costPaise({ input: 1_000_000, output: 1_000_000, cacheRead: 0, cacheWrite: 0 }, 'claude-haiku-5-5')).toBe(5100)
    expect(costPaise({ input: 1_000_000, output: 0, cacheRead: 0, cacheWrite: 0 }, 'claude-sonnet-5-5')).toBe(17000)
    // unknown models are costed like Sonnet 4.6, never zero
    expect(priceFor('some-new-model').input).toBe(3)
  })
  it('picks the fast and strong models', () => {
    expect(modelFor('fast')).toBe('claude-haiku-5-5')
    expect(modelFor('strong')).toBe('claude-sonnet-5-5')
  })
  it('flags answers that need the stronger model', () => {
    const ok = { answer: 'x', tools: [], links: [], usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, model: 'm', rounds: 1, forced: false, empty: false, modelQuestion: 'q', modelAnswer: 'x' }
    expect(troubleWith(ok)).toBeNull()
    expect(troubleWith({ ...ok, forced: true })).toBe('ran out of rounds')
    expect(troubleWith({ ...ok, tools: [{ name: 'x', input: {}, rows: 0, ms: 1, error: 'boom' }] })).toBe('a lookup failed')
    expect(troubleWith({ ...ok, empty: true })).toBe('no answer')
  })
})

describe('settings and access', () => {
  it('defaults on with limits; owner switch and limits respected', () => {
    expect(readAssistantSettings(null)).toEqual(ASSISTANT_DEFAULTS)
    expect(readAssistantSettings({ assistant: { enabled: false, person_daily_limit: 5, company_daily_limit: 'x' } })).toEqual({ enabled: false, model: 'fast', person_daily_limit: 5, company_daily_limit: 300 })
  })
  it('owners and managers only', () => {
    expect(canUseAssistant('admin')).toBe(true)
    expect(canUseAssistant('manager')).toBe(true)
    expect(canUseAssistant('sales_engineer')).toBe(false)
    expect(canUseAssistant('dealer')).toBe(false)
  })
  it('example questions name no company of ours', () => {
    expect(EXAMPLE_QUESTIONS.join(' ')).not.toMatch(/vyara|raj|green valley|city mall|acme/i)
  })
  it('the database accepts exactly the settings the app saves', () => {
    const sql = readFileSync('supabase/migrations/0094_int009_assistant.sql', 'utf8')
    for (const k of Object.keys(ASSISTANT_DEFAULTS)) expect(sql).toContain(k === 'enabled' ? "v_key = 'enabled'" : `'${k}'`)
  })
  it('the prompt carries today, the weekday and the company', () => {
    const p = systemPrompt({ company: 'Acme', today: '2026-12-15', personName: 'Amit', role: 'admin' })
    expect(p).toContain('Tuesday, 2026-12-15')
    expect(p).toContain("Acme's")
    expect(p).toContain('(owner)')
  })
  it('every tool is described and takes an object', () => {
    expect(TOOLS).toHaveLength(13)
    for (const t of TOOLS) {
      expect(t.description.length).toBeGreaterThan(40)
      expect(t.input_schema.type).toBe('object')
    }
    expect(new Set(TOOLS.map((t) => t.name)).size).toBe(13)
  })
})

// A fake model and database for the tool loop.
type Call = { tool_choice?: unknown; messages: unknown[] }
function fakeClient(script: (call: Call, n: number) => unknown) {
  const calls: Call[] = []
  return {
    calls,
    client: { messages: { create: async (body: Call) => { calls.push(JSON.parse(JSON.stringify(body))); return script(body, calls.length) } } },
  }
}
const use = (name: string, input: object, id = 't1') => ({ stop_reason: 'tool_use', content: [{ type: 'tool_use', id, name, input }], usage: { input_tokens: 10, output_tokens: 5 } })
const say = (text: string) => ({ stop_reason: 'end_turn', content: [{ type: 'text', text }], usage: { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 100 } })
// Minimal query builder that returns a fixed escalation row for stuck_items.
function fakeDb(rows: Record<string, unknown[]>) {
  const q = (table: string) => {
    const b: Record<string, unknown> = {}
    const chain = () => b
    for (const m of ['select', 'is', 'gte', 'lte', 'lt', 'eq', 'in', 'order', 'limit', 'contains', 'or', 'ilike', 'neq', 'gt', 'not']) b[m] = chain
    b.then = (res: (v: unknown) => void) => res({ data: rows[table] ?? [], error: null })
    return b
  }
  return { from: q } as never
}
const ctx = { today: '2026-12-15', tenantId: 't', userId: 'u', now: new Date('2026-12-15T12:00:00+05:30') }

describe('tool loop', () => {
  it('runs the tool the model asks for and returns the answer with its links', async () => {
    const db = fakeDb({
      escalation: [{ item_type: 'complaint_fix', title: 'Not fixed yet: AC-CMP-1', entity_type: 'complaint', entity_id: 'c1', holder_ids: ['p1'], target_at: '2026-12-14T12:00:00+05:30', level: 2, manager_id: 'p2' }],
      user_profile: [{ id: 'p1', full_name: 'Vikram Rana' }, { id: 'p2', full_name: 'Kiran Desai' }],
    })
    const { client, calls } = fakeClient((_c, n) => (n === 1 ? use('stuck_items', {}) : say('1 item: Not fixed yet: AC-CMP-1, escalated to Kiran Desai.')))
    const r = await runAssistant({ client: client as never, model: 'claude-sonnet-4-6', system: 's', db, ctx, question: 'what is stuck?' })
    expect(r.answer).toContain('AC-CMP-1')
    expect(r.tools).toEqual([expect.objectContaining({ name: 'stuck_items', rows: 2 })])
    expect(r.links).toEqual([{ label: 'Not fixed yet: AC-CMP-1', href: '/complaints/c1' }])
    const toolResult = JSON.stringify(calls[1].messages.at(-1))
    expect(toolResult).toContain('Kiran Desai')
    expect(r.usage.cacheRead).toBe(100)
  })
  it('tells the model about an unknown tool or a failed lookup', async () => {
    const { client, calls } = fakeClient((_c, n) => (n === 1 ? use('drop_tables', {}) : say('That lookup failed.')))
    const r = await runAssistant({ client: client as never, model: 'm', system: 's', db: fakeDb({}), ctx, question: 'x' })
    expect(r.tools[0].error).toBe('unknown tool')
    expect(JSON.stringify(calls[1].messages.at(-1))).toContain('"is_error":true')
  })
  it('forces a final answer after the last round', async () => {
    const { client, calls } = fakeClient((c) => (c.tool_choice ? say('Final.') : use('approvals_waiting', {}, `t${Math.random()}`)))
    const r = await runAssistant({ client: client as never, model: 'm', system: 's', db: fakeDb({}), ctx, question: 'loop' })
    expect(calls).toHaveLength(MAX_ROUNDS)
    expect(calls.at(-1)?.tool_choice).toEqual({ type: 'none' })
    expect(r.answer).toBe('Final.')
    expect(r.tools).toHaveLength(MAX_ROUNDS - 1)
  })
  it('PLAT-031: offers only the company products\' lookups and refuses the rest', async () => {
    const { client, calls } = fakeClient((_c, n) => (n === 1 ? use('payments_received', {}) : say('Not part of this company.')))
    const r = await runAssistant({ client: client as never, model: 'm', system: 's', db: fakeDb({}), ctx: { ...ctx, products: ['site'] }, question: 'who paid?' })
    const offered = ((calls[0] as unknown as { tools: { name: string }[] }).tools).map((t) => t.name)
    expect(offered).toContain('project_status')
    expect(offered).not.toContain('payments_received')
    expect(offered).not.toContain('leads_report')
    expect(r.tools[0].error).toBe('unknown tool')
  })
  it('sends earlier turns before the question', async () => {
    const { client, calls } = fakeClient(() => say('ok'))
    await runAssistant({ client: client as never, model: 'm', system: 's', db: fakeDb({}), ctx, question: 'and last month?', history: [{ role: 'user', content: 'who paid?' }, { role: 'assistant', content: 'Sterling.' }] })
    expect(calls[0].messages).toEqual([{ role: 'user', content: 'who paid?' }, { role: 'assistant', content: 'Sterling.' }, { role: 'user', content: 'and last month?' }])
  })
})

describe('model test scoring', () => {
  it('reads rupee amounts incl. lakh and crore wording', async () => {
    const { amountsIn } = await import('@/lib/assistant/eval')
    expect(amountsIn('Received ₹10,00,000 and ₹4,592.50')).toEqual([1000000, 4592.5])
    expect(amountsIn('about ₹12.5 lakh, ₹1.2 crore, ₹3 L')).toEqual([1250000, 12000000, 300000])
  })
  it('fills slots and leaves out questions with no data', async () => {
    const { buildQuestions, EVAL_QUESTIONS } = await import('@/lib/assistant/eval')
    expect(EVAL_QUESTIONS.length).toBe(40)
    expect(new Set(EVAL_QUESTIONS.map((q) => q.id)).size).toBe(40)
    const all = buildQuestions({ customer: 'Acme Ltd', project: 'Tower A', person: 'Neha' })
    expect(all.length).toBe(40)
    expect(all.find((q) => q.id === 'm3')!.text).toBe('Has Acme Ltd paid anything in the last 30 days?')
    expect(buildQuestions({}).some((q) => q.text.includes('{'))).toBe(false)
    expect(buildQuestions({}).length).toBe(40 - EVAL_QUESTIONS.filter((q) => /\{/.test(q.text)).length)
    // every expected tool exists
    const names = new Set(TOOLS.map((t) => t.name))
    for (const q of EVAL_QUESTIONS) for (const t of q.expect) expect(names.has(t)).toBe(true)
  })
  it('scores lookups, amounts and clean finishes', async () => {
    const { scoreAnswer, EVAL_QUESTIONS } = await import('@/lib/assistant/eval')
    const q = EVAL_QUESTIONS.find((x) => x.id === 'm1')!
    const base = { tools: [{ name: 'payments_received' }], seen: ['{"total_text":"₹10,00,000"}'], forced: false, empty: false }
    expect(scoreAnswer(q, { ...base, answer: 'You received ₹10,00,000 (₹10 lakh).' }).pass).toBe(true)
    const bad = scoreAnswer(q, { ...base, answer: 'You received ₹12,00,000.' })
    expect(bad.amounts).toBe(false); expect(bad.pass).toBe(false); expect(bad.unmatched[0]).toContain('12,00,000')
    expect(scoreAnswer(q, { ...base, tools: [{ name: 'receivables' }], answer: 'x' }).lookup).toBe(false)
    expect(scoreAnswer(q, { ...base, answer: 'Nothing — ₹0.' }).amounts).toBe(true)
    expect(scoreAnswer(q, { ...base, answer: 'ok', forced: true }).pass).toBe(false)
    const out = EVAL_QUESTIONS.find((x) => x.id === 'n1')!
    expect(scoreAnswer(out, { tools: [], answer: "I don't have weather in the app.", forced: false, empty: false }).pass).toBe(true)
    expect(scoreAnswer(out, { tools: [{ name: 'search_records' }], answer: "I don't have that.", forced: false, empty: false }).pass).toBe(false)
  })
})
