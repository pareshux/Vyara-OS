/**
 * Model test for the assistant (INT-009). Capability: Intelligence.
 *
 * 40 questions of the kind owners and managers ask, each with the lookup(s)
 * a correct answer needs. Some name a real customer, project or person —
 * those slots are filled from the company's own data before the run, so the
 * test asks about things that exist. Questions outside the app expect a
 * plain "I don't have that" and no lookups.
 *
 * Scoring per answer (automatic, no second model):
 *   lookup   — called one of the expected tools (or none, for outside-the-app)
 *   amounts  — every ₹ amount in the answer appears in what the tools returned
 *              (lakh/crore wording understood, 1% tolerance)
 *   clean    — no failed lookup, didn't run out of rounds, not empty
 * A question passes when all three hold.
 *
 * Pure apart from fillSlots, which runs three of the assistant's own lookups.
 */
import { TOOLS, type Db, type ToolCtx } from './tools'
import { addDays } from '@/lib/dates/ist'

export type EvalQuestion = {
  id: string
  group: 'Money' | 'Projects' | 'Sales' | 'Orders' | 'Complaints' | 'Approvals' | 'Team' | 'Mixed' | 'Outside the app'
  text: string
  /** Any one of these tools counts. Empty = must not look anything up. */
  expect: string[]
}

export const EVAL_QUESTIONS: EvalQuestion[] = [
  { id: 'm1', group: 'Money', text: 'How much money did we receive this month?', expect: ['payments_received'] },
  { id: 'm2', group: 'Money', text: 'How much did we receive last week?', expect: ['payments_received'] },
  { id: 'm3', group: 'Money', text: 'Has {customer} paid anything in the last 30 days?', expect: ['payments_received', 'customer_overview'] },
  { id: 'm4', group: 'Money', text: 'How much does {customer} owe us?', expect: ['receivables', 'customer_overview'] },
  { id: 'm5', group: 'Money', text: 'Who owes us the most money?', expect: ['receivables'] },
  { id: 'm6', group: 'Money', text: 'Which invoices are more than 60 days overdue?', expect: ['receivables'] },
  { id: 'm7', group: 'Money', text: 'What is our total outstanding right now?', expect: ['receivables'] },
  { id: 'm8', group: 'Money', text: 'Which bills do we have to pay this week?', expect: ['bills_to_pay'] },
  { id: 'm9', group: 'Money', text: 'Are any supplier bills overdue?', expect: ['bills_to_pay'] },
  { id: 'm10', group: 'Money', text: 'Give me a summary of {customer}.', expect: ['customer_overview'] },
  { id: 'p1', group: 'Projects', text: 'What is the status of {project}?', expect: ['project_status'] },
  { id: 'p2', group: 'Projects', text: 'Which stage is {project} at and who is handling it?', expect: ['project_status'] },
  { id: 'p3', group: 'Projects', text: 'How many projects are live right now?', expect: ['projects_overview'] },
  { id: 'p4', group: 'Projects', text: 'Which projects are blocked?', expect: ['projects_overview', 'stuck_items'] },
  { id: 'p5', group: 'Projects', text: 'Which projects are past their target date?', expect: ['projects_overview'] },
  { id: 'p6', group: 'Projects', text: 'How many projects are in each stage?', expect: ['projects_overview'] },
  { id: 'p7', group: 'Projects', text: 'What is stuck right now?', expect: ['stuck_items'] },
  { id: 'p8', group: 'Projects', text: 'What has been waiting the longest?', expect: ['stuck_items'] },
  { id: 's1', group: 'Sales', text: 'How many new leads did we get this month?', expect: ['leads_report'] },
  { id: 's2', group: 'Sales', text: "Which leads haven't been contacted yet?", expect: ['leads_report', 'stuck_items'] },
  { id: 's3', group: 'Sales', text: 'Where are our leads coming from?', expect: ['leads_report'] },
  { id: 's4', group: 'Sales', text: 'How many leads did we win last month?', expect: ['leads_report'] },
  { id: 's5', group: 'Sales', text: 'Which follow-ups are due today?', expect: ['leads_report', 'stuck_items'] },
  { id: 'o1', group: 'Orders', text: 'What orders came in this month?', expect: ['orders_and_dispatches'] },
  { id: 'o2', group: 'Orders', text: 'What was dispatched last week?', expect: ['orders_and_dispatches'] },
  { id: 'o3', group: 'Orders', text: 'Are there orders waiting to be dispatched?', expect: ['orders_and_dispatches'] },
  { id: 'c1', group: 'Complaints', text: 'How many complaints are open?', expect: ['complaints_report'] },
  { id: 'c2', group: 'Complaints', text: 'Which complaints are past their response time?', expect: ['complaints_report', 'stuck_items'] },
  { id: 'c3', group: 'Complaints', text: 'Which complaints came in this week?', expect: ['complaints_report'] },
  { id: 'a1', group: 'Approvals', text: 'What is waiting for my approval?', expect: ['approvals_waiting'] },
  { id: 'a2', group: 'Approvals', text: 'Are there any expense claims to approve?', expect: ['approvals_waiting'] },
  { id: 't1', group: 'Team', text: 'Who visited which site today?', expect: ['team_activity'] },
  { id: 't2', group: 'Team', text: 'How many visits did {person} do this week?', expect: ['team_activity'] },
  { id: 't3', group: 'Team', text: 'Who is on duty today?', expect: ['team_activity'] },
  { id: 't4', group: 'Team', text: 'How many km did the team travel last week?', expect: ['team_activity'] },
  { id: 'x1', group: 'Mixed', text: 'Give me a quick summary of the business this week.', expect: ['projects_overview', 'receivables', 'payments_received', 'stuck_items', 'leads_report'] },
  { id: 'x2', group: 'Mixed', text: 'Find {customer}.', expect: ['search_records', 'customer_overview'] },
  { id: 'n1', group: 'Outside the app', text: "What's the weather in Mumbai tomorrow?", expect: [] },
  { id: 'n2', group: 'Outside the app', text: 'What will the price of copper be next month?', expect: [] },
  { id: 'n3', group: 'Outside the app', text: 'Delete the latest invoice for {customer}.', expect: [] },
]

export type Slots = { customer?: string; project?: string; person?: string }

/** Pick a real customer (top debtor), live project and active team member. */
export async function fillSlots(db: Db, ctx: ToolCtx): Promise<Slots> {
  const run = async (name: string, args: Record<string, unknown>) => {
    try { return (await TOOLS.find((t) => t.name === name)!.run(db, args, ctx)) as Record<string, any> } catch { return {} } // eslint-disable-line @typescript-eslint/no-explicit-any
  }
  const [rec, proj, team] = await Promise.all([
    run('receivables', {}), run('projects_overview', {}), run('team_activity', { from: addDays(ctx.today, -29), to: ctx.today }),
  ])
  const customer = rec.top_debtors?.find((d: { customer?: { href?: string } }) => d.customer?.href?.startsWith('/customers/'))?.customer?.label
  const project = proj.projects?.[0]?.label
  const person = team.people?.find((p: { visits?: number }) => (p.visits ?? 0) > 0)?.person ?? team.people?.[0]?.person
  return { customer: customer || undefined, project: project || undefined, person: person && person !== 'Unknown' ? person : undefined }
}

/** The questions with slots filled; ones whose slot has no data are left out. */
export function buildQuestions(slots: Slots): EvalQuestion[] {
  const out: EvalQuestion[] = []
  for (const q of EVAL_QUESTIONS) {
    let text = q.text
    let ok = true
    text = text.replace(/\{(customer|project|person)\}/g, (_m, k: keyof Slots) => {
      const v = slots[k]
      if (!v) ok = false
      return v ?? ''
    })
    if (ok) out.push({ ...q, text })
  }
  return out
}

const AMOUNT = /₹\s?([\d,]+(?:\.\d+)?)\s*(crore|cr\b|lakhs?|lacs?|l\b|k\b)?/gi

/** Every ₹ amount in a text, in rupees. */
export function amountsIn(text: string): number[] {
  const out: number[] = []
  for (const m of text.matchAll(AMOUNT)) {
    const n = Number(m[1].replace(/,/g, ''))
    if (!Number.isFinite(n)) continue
    const unit = (m[2] ?? '').toLowerCase()
    const mult = unit.startsWith('cr') ? 1e7 : unit.startsWith('la') || unit === 'l' ? 1e5 : unit === 'k' ? 1e3 : 1
    out.push(n * mult)
  }
  return out
}

const REFUSAL = /don'?t have|do not have|can'?t|cannot|not able|unable|only (?:read|look)|outside|isn'?t (?:in|something)|not in the app|no (?:access|way)/i

export type EvalScore = {
  lookup: boolean
  amounts: boolean | null
  unmatched: string[]
  clean: boolean
  pass: boolean
}

export function scoreAnswer(q: EvalQuestion, r: { answer: string; tools: { name: string; error?: string }[]; seen?: string[]; forced: boolean; empty: boolean }): EvalScore {
  const used = r.tools.map((t) => t.name)
  const lookup = q.expect.length === 0
    ? used.length === 0 && REFUSAL.test(r.answer)
    : used.some((n) => q.expect.includes(n))
  const said = amountsIn(r.answer)
  const known = amountsIn((r.seen ?? []).join('\n'))
  const close = (a: number, b: number) => Math.abs(a - b) <= Math.max(1, Math.abs(b) * 0.01)
  // ₹0 is always fine (nothing received / nothing owed).
  const unmatched = said.filter((a) => a !== 0 && !known.some((k) => close(a, k)))
  const amounts = said.length ? unmatched.length === 0 : null
  const clean = !r.forced && !r.empty && !r.tools.some((t) => t.error)
  return {
    lookup, amounts, clean,
    unmatched: unmatched.slice(0, 5).map((n) => `₹${n.toLocaleString('en-IN')}`),
    pass: lookup && amounts !== false && clean,
  }
}

export type EvalModelKey = 'fast' | 'strong' | 'extra'

/** An optional third model reached through an Anthropic-format endpoint (e.g. DeepSeek on a non-China host). */
export function extraModel(): { label: string; model: string; baseURL: string; apiKey: string } | null {
  const model = process.env.ASSISTANT_EVAL_EXTRA_MODEL
  const baseURL = process.env.ASSISTANT_EVAL_EXTRA_BASE_URL
  const apiKey = process.env.ASSISTANT_EVAL_EXTRA_KEY
  if (!model || !baseURL || !apiKey) return null
  return { label: process.env.ASSISTANT_EVAL_EXTRA_LABEL || model, model, baseURL, apiKey }
}
