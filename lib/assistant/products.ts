/**
 * lib/assistant/products.ts — PLAT-031: Ask Mindbox answers only about the
 * products the company has. Capability: Intelligence. Pure module.
 *
 * null products (companies from before PLAT-031) = everything, as before.
 * A lookup is offered to the model only if the company has one of the
 * products it needs; search_records only searches the kinds of record the
 * company has; parts of a lookup's answer that belong to a product the
 * company doesn't have are removed before the model sees them.
 */
import { PRODUCTS, productLabel, type ProductKey } from '@/lib/products/catalog'

type Need = ProductKey[] | 'all'

/** Lookups and the products that make them useful (any one is enough). */
export const TOOL_PRODUCTS: Record<string, Need> = {
  search_records: 'all',
  customer_overview: ['sales', 'finance', 'service'],
  payments_received: ['finance'],
  receivables: ['finance'],
  bills_to_pay: ['procurement', 'finance'],
  project_status: ['site', 'sales', 'service'],
  projects_overview: ['site', 'sales', 'service'],
  stuck_items: 'all',
  leads_report: ['sales'],
  orders_and_dispatches: ['sales', 'procurement'],
  complaints_report: ['service'],
  approvals_waiting: 'all',
  team_activity: ['site', 'field'],
}

/** search_records kinds. */
export const KIND_PRODUCTS: Record<string, Need> = {
  customer: 'all',
  project: ['site', 'sales', 'service'],
  lead: ['sales'],
  invoice: ['finance'],
  order: ['sales', 'procurement'],
  quote: ['sales'],
  complaint: ['service'],
  dispatch: ['sales', 'procurement'],
  person: 'all',
  vendor: ['procurement', 'finance'],
}

/** Parts of a lookup's answer that need a product. */
const MONEY: ProductKey[] = ['finance']
const RESULT_PARTS: Record<string, Record<string, ProductKey[]>> = {
  customer_overview: {
    money: MONEY,
    open_invoices: MONEY,
    last_payments: MONEY,
    no_payments_recorded: MONEY,
    open_promises_to_pay: MONEY,
    projects: ['site', 'sales', 'service'],
    open_orders: ['sales', 'procurement'],
    open_complaints: ['service'],
    last_visit: ['field', 'sales', 'site', 'service'],
  },
  project_status: {
    billing: ['finance'],
    orders: ['sales', 'procurement'],
    dispatches: ['sales', 'procurement'],
    open_complaints: ['service'],
  },
}

function has(need: Need | undefined, products: ProductKey[] | null): boolean {
  if (!products || need === undefined || need === 'all') return true
  return need.some((p) => products.includes(p))
}

export function toolAllowed(name: string, products: ProductKey[] | null): boolean {
  return has(TOOL_PRODUCTS[name], products)
}

/** The search kinds to use: those asked for (or all), limited to the company's products. */
export function scopeKinds(requested: unknown, all: readonly string[], products: ProductKey[] | null): string[] {
  const asked = Array.isArray(requested) && requested.length > 0 ? (requested as string[]) : [...all]
  return asked.filter((k) => has(KIND_PRODUCTS[k], products))
}

/** Remove the parts of a lookup's answer the company has no product for. */
export function scopeResult<T extends Record<string, unknown>>(tool: string, out: T, products: ProductKey[] | null): T {
  const parts = RESULT_PARTS[tool]
  if (!products || !parts) return out
  const copy: Record<string, unknown> = { ...out }
  for (const [key, need] of Object.entries(parts)) if (!has(need, products)) delete copy[key]
  return copy as T
}

/** One line for the instructions: what this company uses MindboxOS for. */
export function scopeLine(products: ProductKey[] | null): string | null {
  if (!products) return null
  const have = products.map(productLabel).join(', ')
  const missing = PRODUCTS.filter((p) => !products.includes(p.key)).map((p) => p.label.toLowerCase())
  return `This company uses MindboxOS for: ${have}. It doesn't use ${missing.join(', ')}. If asked about those, say in one sentence that they aren't part of this company's MindboxOS, and don't look them up.`
}

const EXAMPLES: { q: string; need: Need }[] = [
  { q: 'How much did customers pay us this month?', need: ['finance'] },
  { q: 'Which customers owe us the most, and how overdue?', need: ['finance'] },
  { q: 'Which projects are blocked, and on whom?', need: ['site', 'sales', 'service'] },
  { q: "What's past its target right now?", need: 'all' },
  { q: 'How many leads came in this week, and how many did we win?', need: ['sales'] },
  { q: 'Who did the field team visit today?', need: ['field'] },
  { q: 'Who checked in today, and where?', need: ['site'] },
  { q: 'Which complaints are still open?', need: ['service'] },
]

/** Up to six example questions that fit the company's products. */
export function exampleQuestions(products: ProductKey[] | null): string[] {
  const out = EXAMPLES.filter((e) => has(e.need, products)).map((e) => e.q)
  return products ? out.slice(0, 6) : EXAMPLES.slice(0, 6).map((e) => e.q)
}
