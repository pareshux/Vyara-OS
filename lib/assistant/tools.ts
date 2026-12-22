/**
 * Assistant tools (INT-009). Capability: Intelligence.
 *
 * Every tool is a bounded, read-only lookup that runs with the signed-in
 * person's own Supabase client, so row-level security decides what they can
 * see — the assistant never sees more than the screens would show them.
 * Tools do their own totals (the model is told not to add numbers itself),
 * return at most ~20 rows, label things from the company's own masters, and
 * attach {label, href} links so the answer can point at the real records.
 *
 * Plain module (no 'use server'): imported by the API route and by tests.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import type { IsoDate } from '@/lib/dates/ist'
import { dateText, inr, istBounds, money, num, range, searchText, type Link } from './format'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Db = SupabaseClient<any, any, any>
import type { ProductKey } from '@/lib/products/catalog'
export type ToolCtx = { today: IsoDate; tenantId: string; userId: string; now?: Date; /** PLAT-031: the company's products; null = all. */ products?: ProductKey[] | null }
type Args = Record<string, unknown>
type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any

export type ToolDef = {
  name: string
  description: string
  input_schema: { type: 'object'; properties: Record<string, unknown>; required?: string[] }
  run: (db: Db, args: Args, ctx: ToolCtx) => Promise<Record<string, unknown>>
}

const LIST = 20

// ─── small helpers ────────────────────────────────────────────────────

function uuid(v: unknown): string | null {
  return typeof v === 'string' && /^[0-9a-f-]{36}$/i.test(v) ? v : null
}

function bool(v: unknown): boolean {
  return v === true || v === 'true'
}

function fail(error: { message?: string } | null, what: string): void {
  if (error) throw new Error(`Couldn't read ${what}: ${error.message ?? 'unknown error'}`)
}

async function names(db: Db, table: string, ids: (string | null | undefined)[], col = 'name'): Promise<Map<string, string>> {
  const list = [...new Set(ids.filter((x): x is string => !!x))]
  const out = new Map<string, string>()
  if (!list.length) return out
  for (let i = 0; i < list.length; i += 200) {
    const { data, error } = await db.from(table).select(`id, ${col}`).in('id', list.slice(i, i + 200))
    fail(error, table)
    for (const r of (data ?? []) as Row[]) out.set(r.id, String(r[col] ?? ''))
  }
  return out
}

const people = (db: Db, ids: (string | null | undefined)[]) => names(db, 'user_profile', ids, 'full_name')

function pattern(q: string): string {
  return `*${q.replace(/\s+/g, '*')}*`
}

function hoursAgo(iso: string | null | undefined, now: Date): string | null {
  if (!iso) return null
  const h = (now.getTime() - new Date(iso).getTime()) / 3_600_000
  if (h < 1) return 'less than an hour'
  if (h < 48) return `${Math.round(h)} hours`
  return `${Math.round(h / 24)} days`
}

export function entityLink(type: string | null | undefined, id: string | null | undefined, label: string): Link | null {
  if (!id || !type) return null
  const map: Record<string, string> = {
    project: '/projects/', complaint: '/complaints/', lead: '/leads/', invoice: '/invoices/',
    firm: '/customers/', sales_order: '/orders/', order: '/orders/', dispatch: '/dispatches/',
    quotation: '/quotes/', vendor_bill: '/procurement/bills/', purchase_order: '/procurement/orders/',
    purchase_requisition: '/procurement/requisitions/', field_visit: '/field/visits/',
  }
  if (type === 'approval_request' || type === 'expense') return { label, href: '/approvals' }
  const base = map[type]
  return base ? { label, href: base + id } : null
}

// ─── 1. search_records ───────────────────────────────────────────────

export const KINDS = ['customer', 'project', 'lead', 'invoice', 'order', 'quote', 'complaint', 'dispatch', 'person', 'vendor'] as const

const search_records: ToolDef = {
  name: 'search_records',
  description:
    'Find records by name or number: customers/firms (name, GSTIN, city), projects/sites, leads, invoices, sales orders, quotes, complaints, dispatches, team members and vendors. Use this first to turn a name the user mentions ("Sterling", "site B", "INV/2026-27/0012", "Kiran") into ids for the other tools. Returns up to 5 matches per kind.',
  input_schema: {
    type: 'object',
    properties: {
      query: { type: 'string', description: 'Name, number or part of it.' },
      kinds: { type: 'array', items: { type: 'string', enum: [...KINDS] }, description: 'Limit to these kinds. Omit to search all.' },
    },
    required: ['query'],
  },
  async run(db, args) {
    const q = searchText(args.query)
    if (q.length < 2) return { note: 'Give at least 2 letters or digits to search for.', matches: [] }
    const p = pattern(q)
    const want = new Set(Array.isArray(args.kinds) && args.kinds.length ? (args.kinds as string[]) : KINDS)
    const jobs: Promise<Row[]>[] = []
    const add = (kind: string, fn: () => Promise<Row[]>) => { if (want.has(kind)) jobs.push(fn()) }

    add('customer', async () => {
      const { data, error } = await db.from('firm').select('id, name, city, gstin, type').is('deleted_at', null)
        .or(`name.ilike.${p},gstin.ilike.${p}`).limit(5)
      fail(error, 'firms')
      return (data ?? []).map((r: Row) => ({ kind: 'customer', id: r.id, label: r.name, detail: [r.type, r.city].filter(Boolean).join(' · '), href: `/customers/${r.id}` }))
    })
    add('project', async () => {
      const { data, error } = await db.from('project').select('id, name, city, current_stage_id').is('deleted_at', null).ilike('name', p.replace(/\*/g, '%')).limit(5)
      fail(error, 'projects')
      const st = await names(db, 'pipeline_stage', (data ?? []).map((r: Row) => r.current_stage_id), 'label')
      return (data ?? []).map((r: Row) => ({ kind: 'project', id: r.id, label: r.name, detail: [st.get(r.current_stage_id), r.city].filter(Boolean).join(' · '), href: `/projects/${r.id}` }))
    })
    add('lead', async () => {
      const { data, error } = await db.from('lead').select('id, lead_number, title, city, won_at, lost_at').is('deleted_at', null)
        .or(`title.ilike.${p},lead_number.ilike.${p},contact_name_raw.ilike.${p}`).limit(5)
      fail(error, 'leads')
      return (data ?? []).map((r: Row) => ({ kind: 'lead', id: r.id, label: [r.lead_number, r.title].filter(Boolean).join(' · '), detail: r.won_at ? 'won' : r.lost_at ? 'lost' : 'open', href: `/leads/${r.id}` }))
    })
    add('invoice', async () => {
      const { data, error } = await db.from('invoice').select('id, invoice_number, external_invoice_number, buyer_firm_id, total, status').is('deleted_at', null)
        .or(`invoice_number.ilike.${p},external_invoice_number.ilike.${p}`).limit(5)
      fail(error, 'invoices')
      const f = await names(db, 'firm', (data ?? []).map((r: Row) => r.buyer_firm_id))
      return (data ?? []).map((r: Row) => ({ kind: 'invoice', id: r.id, label: r.invoice_number ?? r.external_invoice_number, detail: [f.get(r.buyer_firm_id), inr(r.total), r.status].filter(Boolean).join(' · '), href: `/invoices/${r.id}` }))
    })
    add('order', async () => {
      const { data, error } = await db.from('sales_order').select('id, order_number, buyer_firm_id, value').is('deleted_at', null).ilike('order_number', p.replace(/\*/g, '%')).limit(5)
      fail(error, 'orders')
      const f = await names(db, 'firm', (data ?? []).map((r: Row) => r.buyer_firm_id))
      return (data ?? []).map((r: Row) => ({ kind: 'order', id: r.id, label: r.order_number, detail: [f.get(r.buyer_firm_id), inr(r.value)].filter(Boolean).join(' · '), href: `/orders/${r.id}` }))
    })
    add('quote', async () => {
      const { data, error } = await db.from('quotation').select('id, quotation_number, status, total').is('deleted_at', null).ilike('quotation_number', p.replace(/\*/g, '%')).limit(5)
      fail(error, 'quotes')
      return (data ?? []).map((r: Row) => ({ kind: 'quote', id: r.id, label: r.quotation_number, detail: [r.status, inr(r.total)].join(' · '), href: `/quotes/${r.id}` }))
    })
    add('complaint', async () => {
      const { data, error } = await db.from('complaint').select('id, complaint_number, title').is('deleted_at', null)
        .or(`title.ilike.${p},complaint_number.ilike.${p}`).limit(5)
      fail(error, 'complaints')
      return (data ?? []).map((r: Row) => ({ kind: 'complaint', id: r.id, label: [r.complaint_number, r.title].filter(Boolean).join(' · '), href: `/complaints/${r.id}` }))
    })
    add('dispatch', async () => {
      const { data, error } = await db.from('dispatch').select('id, dispatch_number, vehicle_number').is('deleted_at', null)
        .or(`dispatch_number.ilike.${p},vehicle_number.ilike.${p},lr_number.ilike.${p}`).limit(5)
      fail(error, 'dispatches')
      return (data ?? []).map((r: Row) => ({ kind: 'dispatch', id: r.id, label: r.dispatch_number, detail: r.vehicle_number ?? undefined, href: `/dispatches/${r.id}` }))
    })
    add('person', async () => {
      const { data, error } = await db.from('user_profile').select('id, full_name, job_title, department, role, is_active').ilike('full_name', p.replace(/\*/g, '%')).neq('role', 'dealer').limit(5)
      fail(error, 'team')
      return (data ?? []).map((r: Row) => ({ kind: 'person', id: r.id, label: r.full_name, detail: [r.job_title, r.is_active ? null : 'deactivated'].filter(Boolean).join(' · ') || undefined, href: `/field/team/${r.id}` }))
    })
    add('vendor', async () => {
      const { data, error } = await db.from('vendor').select('id, name, code').is('deleted_at', null).or(`name.ilike.${p},code.ilike.${p},gstin.ilike.${p}`).limit(5)
      fail(error, 'vendors')
      return (data ?? []).map((r: Row) => ({ kind: 'vendor', id: r.id, label: r.name, detail: r.code ?? undefined }))
    })

    const matches = (await Promise.all(jobs)).flat()
    return matches.length ? { matches } : { note: `Nothing found for "${q}".`, matches: [] }
  },
}

// ─── 2. customer_overview ────────────────────────────────────────────

const customer_overview: ToolDef = {
  name: 'customer_overview',
  description:
    "One customer/firm at a glance: what they owe (outstanding and overdue), their last payments, open invoices, projects and their stages, open orders, open complaints, open promises to pay and the last field visit. Needs the firm id from search_records.",
  input_schema: { type: 'object', properties: { firm_id: { type: 'string' } }, required: ['firm_id'] },
  async run(db, args, ctx) {
    const id = uuid(args.firm_id)
    if (!id) return { note: 'Find the customer with search_records first.' }
    const { data: firm, error } = await db.from('firm').select('id, name, city, gstin, phone, type').eq('id', id).is('deleted_at', null).maybeSingle()
    fail(error, 'firm')
    if (!firm) return { note: 'No such customer (or you cannot see it).' }

    const [inv, allInv, projects, orders, complaints, visit] = await Promise.all([
      db.from('invoice_ageing_v').select('id, invoice_number, invoice_date, due_date, total, outstanding, days_overdue, ageing_bucket').eq('buyer_firm_id', id).gt('outstanding', 0).order('days_overdue', { ascending: false }).limit(200),
      db.from('invoice').select('id').eq('buyer_firm_id', id).is('deleted_at', null).limit(1000),
      db.from('project').select('id, name, current_stage_id, city').is('deleted_at', null).or(`buyer_firm_id.eq.${id},architect_firm_id.eq.${id}`).order('updated_at', { ascending: false }).limit(10),
      db.from('sales_order').select('id, order_number, value, order_date, current_stage_id').eq('buyer_firm_id', id).is('deleted_at', null).order('order_date', { ascending: false }).limit(20),
      db.from('complaint').select('id, complaint_number, title, current_stage_id, logged_at').eq('firm_id', id).is('deleted_at', null).order('logged_at', { ascending: false }).limit(20),
      db.from('field_visit').select('id, visited_at, started_at, user_id, notes_text, state').eq('firm_id', id).is('deleted_at', null).order('started_at', { ascending: false, nullsFirst: false }).limit(1),
    ])
    for (const [r, w] of [[inv, 'invoices'], [allInv, 'invoices'], [projects, 'projects'], [orders, 'orders'], [complaints, 'complaints'], [visit, 'visits']] as const) fail(r.error, w)

    const invIds = (allInv.data ?? []).map((r: Row) => r.id)
    let receipts: Row[] = []
    let promises: Row[] = []
    if (invIds.length) {
      const [rc, pt] = await Promise.all([
        db.from('receipt').select('id, invoice_id, amount, payment_mode, received_at').in('invoice_id', invIds.slice(0, 500)).is('deleted_at', null).order('received_at', { ascending: false }).limit(5),
        db.from('promise_to_pay').select('invoice_id, amount, promise_date, is_honoured').in('invoice_id', invIds.slice(0, 500)).is('is_honoured', null).order('promise_date').limit(5),
      ])
      fail(rc.error, 'payments'); fail(pt.error, 'promises')
      receipts = rc.data ?? []; promises = pt.data ?? []
    }
    const invNo = await names(db, 'invoice', [...receipts.map((r) => r.invoice_id), ...promises.map((r) => r.invoice_id)], 'invoice_number')
    const pStages = await names(db, 'pipeline_stage', (projects.data ?? []).map((r: Row) => r.current_stage_id), 'label')
    const oStages = await db.from('order_stage').select('id, label, is_terminal').in('id', [...new Set((orders.data ?? []).map((r: Row) => r.current_stage_id).filter(Boolean))])
    const oMap = new Map((oStages.data ?? []).map((s: Row) => [s.id, s]))
    const cStages = await db.from('complaint_stage').select('id, label, stage_key').in('id', [...new Set((complaints.data ?? []).map((r: Row) => r.current_stage_id).filter(Boolean))])
    const cMap = new Map((cStages.data ?? []).map((s: Row) => [s.id, s]))
    const v = (visit.data ?? [])[0]
    const vName = v ? (await people(db, [v.user_id])).get(v.user_id) : null

    const open = (inv.data ?? []) as Row[]
    const outstanding = money(open.reduce((s, r) => s + num(r.outstanding), 0))
    const overdueRows = open.filter((r) => num(r.days_overdue) > 0)
    const overdue = money(overdueRows.reduce((s, r) => s + num(r.outstanding), 0))
    const openOrders = (orders.data ?? []).filter((o: Row) => !oMap.get(o.current_stage_id)?.is_terminal)
    const openComplaints = (complaints.data ?? []).filter((c: Row) => !['closed', 'rejected'].includes(cMap.get(c.current_stage_id)?.stage_key))

    return {
      customer: { label: firm.name, href: `/customers/${firm.id}`, type: firm.type, city: firm.city, gstin: firm.gstin, phone: firm.phone },
      money: {
        outstanding_text: inr(outstanding), overdue_text: inr(overdue),
        open_invoices: open.length, overdue_invoices: overdueRows.length,
        oldest_overdue_days: overdueRows.length ? Math.max(...overdueRows.map((r) => num(r.days_overdue))) : 0,
      },
      open_invoices: open.slice(0, 10).map((r) => ({
        label: r.invoice_number, href: `/invoices/${r.id}`, date: dateText(r.invoice_date), due: dateText(r.due_date),
        outstanding_text: inr(r.outstanding), days_overdue: num(r.days_overdue),
      })),
      last_payments: receipts.map((r) => ({ amount_text: inr(r.amount), date: dateText(r.received_at), mode: r.payment_mode, invoice: invNo.get(r.invoice_id) ? { label: invNo.get(r.invoice_id)!, href: `/invoices/${r.invoice_id}` } : null })),
      no_payments_recorded: receipts.length === 0,
      open_promises_to_pay: promises.map((r) => ({ amount_text: inr(r.amount), promised_for: dateText(r.promise_date), missed: r.promise_date < ctx.today, invoice: invNo.get(r.invoice_id) ?? null })),
      projects: (projects.data ?? []).map((r: Row) => ({ label: r.name, href: `/projects/${r.id}`, stage: pStages.get(r.current_stage_id) ?? null, city: r.city })),
      open_orders: openOrders.slice(0, 10).map((r: Row) => ({ label: r.order_number, href: `/orders/${r.id}`, value_text: inr(r.value), stage: oMap.get(r.current_stage_id)?.label ?? null, date: dateText(r.order_date) })),
      open_complaints: openComplaints.slice(0, 10).map((r: Row) => ({ label: [r.complaint_number, r.title].filter(Boolean).join(' · '), href: `/complaints/${r.id}`, stage: cMap.get(r.current_stage_id)?.label ?? null, logged: dateText(r.logged_at) })),
      last_visit: v ? { by: vName, date: dateText(v.started_at ?? v.visited_at), state: v.state, notes: (v.notes_text ?? '').slice(0, 200) || null, href: `/field/visits/${v.id}`, label: `Visit · ${vName ?? 'site'} · ${dateText(v.started_at ?? v.visited_at)}` } : null,
    }
  },
}

// ─── 3. payments_received ────────────────────────────────────────────

async function firmInvoiceIds(db: Db, firmId: string): Promise<string[]> {
  const { data, error } = await db.from('invoice').select('id').eq('buyer_firm_id', firmId).is('deleted_at', null).limit(2000)
  fail(error, 'invoices')
  return (data ?? []).map((r: Row) => r.id)
}

const payments_received: ToolDef = {
  name: 'payments_received',
  description:
    'Payments received from customers (receipts) in a date range, optionally for one customer. Returns the total, count, split by payment mode and the latest payments. Use for "did we get paid by X", "how much came in this month". Dates are YYYY-MM-DD; default is the last 30 days.',
  input_schema: {
    type: 'object',
    properties: {
      from: { type: 'string', description: 'YYYY-MM-DD' },
      to: { type: 'string', description: 'YYYY-MM-DD' },
      firm_id: { type: 'string', description: 'Only this customer (id from search_records).' },
    },
  },
  async run(db, args, ctx) {
    const r = range(args.from, args.to, ctx.today)
    let q = db.from('receipt').select('id, invoice_id, amount, payment_mode, payment_reference, received_at').is('deleted_at', null)
      .gte('received_at', r.from).lte('received_at', r.to).order('received_at', { ascending: false }).limit(1000)
    const firmId = uuid(args.firm_id)
    let firmName: string | null = null
    if (firmId) {
      const ids = await firmInvoiceIds(db, firmId)
      firmName = (await names(db, 'firm', [firmId])).get(firmId) ?? null
      if (!ids.length) return { range: r, customer: firmName, total_text: inr(0), count: 0, note: 'This customer has no invoices, so no payments are recorded against them.' }
      q = q.in('invoice_id', ids.slice(0, 1000))
    }
    const { data, error } = await q
    fail(error, 'payments')
    const rows = (data ?? []) as Row[]
    const inv = await db.from('invoice').select('id, invoice_number, buyer_firm_id').in('id', [...new Set(rows.slice(0, LIST).map((x) => x.invoice_id))])
    fail(inv.error, 'invoices')
    const invMap = new Map((inv.data ?? []).map((x: Row) => [x.id, x]))
    const firms = await names(db, 'firm', (inv.data ?? []).map((x: Row) => x.buyer_firm_id))
    const byMode = new Map<string, number>()
    for (const x of rows) byMode.set(x.payment_mode ?? 'other', (byMode.get(x.payment_mode ?? 'other') ?? 0) + num(x.amount))
    const total = money(rows.reduce((s, x) => s + num(x.amount), 0))
    return {
      range: { from: dateText(r.from), to: dateText(r.to) },
      customer: firmId ? { label: firmName, href: `/customers/${firmId}` } : null,
      total_text: inr(total), count: rows.length, capped: rows.length >= 1000,
      by_mode: [...byMode.entries()].map(([mode, amt]) => ({ mode, amount_text: inr(money(amt)) })),
      payments: rows.slice(0, LIST).map((x) => {
        const i = invMap.get(x.invoice_id) as Row | undefined
        return {
          date: dateText(x.received_at), amount_text: inr(x.amount), mode: x.payment_mode, reference: x.payment_reference ?? null,
          customer: i ? firms.get(i.buyer_firm_id) ?? null : null,
          invoice: i ? { label: i.invoice_number, href: `/invoices/${i.id}` } : null,
        }
      }),
      shown: Math.min(rows.length, LIST),
    }
  },
}

// ─── 4. receivables ──────────────────────────────────────────────────

const BUCKETS = ['current', '1-30', '31-60', '60+'] as const

const receivables: ToolDef = {
  name: 'receivables',
  description:
    'Money customers owe us: total outstanding and overdue, split by ageing bucket (not yet due, 1-30, 31-60, 60+ days overdue), the biggest debtors and the invoices. Optionally one customer, only overdue, or at least N days overdue.',
  input_schema: {
    type: 'object',
    properties: {
      firm_id: { type: 'string' },
      overdue_only: { type: 'boolean' },
      min_days_overdue: { type: 'number' },
    },
  },
  async run(db, args) {
    let q = db.from('invoice_ageing_v').select('id, invoice_number, buyer_firm_id, project_id, invoice_date, due_date, total, outstanding, days_overdue, ageing_bucket').gt('outstanding', 0).limit(2000)
    const firmId = uuid(args.firm_id)
    if (firmId) q = q.eq('buyer_firm_id', firmId)
    const minDays = Math.max(bool(args.overdue_only) ? 1 : 0, Math.floor(num(args.min_days_overdue)))
    if (minDays > 0) q = q.gte('days_overdue', minDays)
    const { data, error } = await q
    fail(error, 'receivables')
    const rows = (data ?? []) as Row[]
    const firms = await names(db, 'firm', rows.map((r) => r.buyer_firm_id))
    const total = money(rows.reduce((s, r) => s + num(r.outstanding), 0))
    const overdue = money(rows.filter((r) => num(r.days_overdue) > 0).reduce((s, r) => s + num(r.outstanding), 0))
    const buckets = BUCKETS.map((b) => {
      const rs = rows.filter((r) => r.ageing_bucket === b)
      return { bucket: b === 'current' ? 'not yet due' : `${b} days overdue`, count: rs.length, amount_text: inr(money(rs.reduce((s, r) => s + num(r.outstanding), 0))) }
    })
    const byFirm = new Map<string, { amt: number; n: number; worst: number }>()
    for (const r of rows) {
      const k = r.buyer_firm_id ?? 'none'
      const e = byFirm.get(k) ?? { amt: 0, n: 0, worst: 0 }
      e.amt += num(r.outstanding); e.n += 1; e.worst = Math.max(e.worst, num(r.days_overdue))
      byFirm.set(k, e)
    }
    const debtors = [...byFirm.entries()].sort((a, b) => b[1].amt - a[1].amt).slice(0, 10).map(([k, e]) => ({
      customer: k === 'none' ? { label: 'No customer on the invoice', href: '/collections' } : { label: firms.get(k) ?? 'Unknown', href: `/customers/${k}` },
      outstanding_text: inr(money(e.amt)), invoices: e.n, oldest_days_overdue: e.worst,
    }))
    const list = [...rows].sort((a, b) => num(b.days_overdue) - num(a.days_overdue) || num(b.outstanding) - num(a.outstanding)).slice(0, LIST)
    return {
      filter: { customer: firmId ? firms.get(firmId) ?? null : null, min_days_overdue: minDays || null },
      total_outstanding_text: inr(total), overdue_text: inr(overdue), invoice_count: rows.length,
      buckets, top_debtors: firmId ? undefined : debtors,
      invoices: list.map((r) => ({
        label: r.invoice_number, href: `/invoices/${r.id}`, customer: firms.get(r.buyer_firm_id) ?? null,
        due: dateText(r.due_date), days_overdue: num(r.days_overdue), outstanding_text: inr(r.outstanding),
      })),
      shown: list.length,
    }
  },
}

// ─── 5. bills_to_pay ─────────────────────────────────────────────────

const bills_to_pay: ToolDef = {
  name: 'bills_to_pay',
  description:
    'Money we owe vendors (approved vendor bills not fully paid): total outstanding, overdue, MSME bills past or near the 45-day legal limit, and the bills. Optionally one vendor (id from search_records) or only overdue.',
  input_schema: { type: 'object', properties: { vendor_id: { type: 'string' }, overdue_only: { type: 'boolean' } } },
  async run(db, args) {
    let q = db.from('vendor_bill_ageing_v').select('id, bill_number, vendor_invoice_no, vendor_id, vendor_name, due_date, total, amount_outstanding, days_overdue, days_since_receipt, msme_flag').gt('amount_outstanding', 0).limit(1000)
    const vid = uuid(args.vendor_id)
    if (vid) q = q.eq('vendor_id', vid)
    if (bool(args.overdue_only)) q = q.gt('days_overdue', 0)
    const { data, error } = await q
    fail(error, 'vendor bills')
    const rows = (data ?? []) as Row[]
    const sum = (rs: Row[]) => inr(money(rs.reduce((s, r) => s + num(r.amount_outstanding), 0)))
    const breach = rows.filter((r) => r.msme_flag === 'breach')
    const warn = rows.filter((r) => r.msme_flag === 'warning')
    const list = [...rows].sort((a, b) => num(b.days_overdue) - num(a.days_overdue)).slice(0, LIST)
    return {
      total_outstanding_text: sum(rows), overdue_text: sum(rows.filter((r) => num(r.days_overdue) > 0)), bill_count: rows.length,
      msme_past_45_days: { count: breach.length, amount_text: sum(breach) },
      msme_nearing_45_days: { count: warn.length, amount_text: sum(warn) },
      bills: list.map((r) => ({
        label: r.bill_number, href: `/procurement/bills/${r.id}`, vendor: r.vendor_name, vendor_invoice: r.vendor_invoice_no,
        due: dateText(r.due_date), days_overdue: num(r.days_overdue), outstanding_text: inr(r.amount_outstanding),
        msme: r.msme_flag === 'breach' ? `past 45 days (${r.days_since_receipt} days since goods came in)` : r.msme_flag === 'warning' ? `${45 - num(r.days_since_receipt)} days to the 45-day limit` : null,
      })),
      shown: list.length,
    }
  },
}

// ─── 6. project_status ───────────────────────────────────────────────

const project_status: ToolDef = {
  name: 'project_status',
  description:
    "Where one project/site stands: its stage (and position in its pipeline), who is working the stage, whether it's blocked and on whom, whether it's past its response target, recent stage updates, recent site visits, billing (invoiced, received, outstanding), orders and dispatches, open complaints. Needs the project id from search_records.",
  input_schema: { type: 'object', properties: { project_id: { type: 'string' } }, required: ['project_id'] },
  async run(db, args, ctx) {
    const id = uuid(args.project_id)
    if (!id) return { note: 'Find the project with search_records first.' }
    const now = ctx.now ?? new Date()
    const { data: p, error } = await db.from('project').select('id, name, segment, current_stage_id, buyer_firm_id, architect_firm_id, owner_id, city, estimated_value, order_value, updated_at').eq('id', id).is('deleted_at', null).maybeSingle()
    fail(error, 'project')
    if (!p) return { note: 'No such project (or you cannot see it).' }

    const [stages, work, events, visits, billing, orders, complaints, esc] = await Promise.all([
      db.from('pipeline_stage').select('id, label, order_index, is_terminal, is_active, segment').eq('segment', p.segment).order('order_index'),
      db.from('project_stage_work').select('id, pipeline_stage_id, pipeline_substage_id, status, responsible_id, department, block_reason, block_note, blocked_since, waiting_on_kind, waiting_on_user_id, waiting_on_department, arrived_at, started_at').eq('project_id', id).eq('pipeline_stage_id', p.current_stage_id),
      db.from('project_stage_event').select('kind, stage_label, substage_label, to_status, block_reason, waiting_on, note, actor_name, occurred_at, to_user_name').eq('project_id', id).order('occurred_at', { ascending: false }).limit(6),
      db.from('field_visit').select('id, user_id, started_at, visited_at, state, notes_text, location_label').eq('project_id', id).is('deleted_at', null).order('started_at', { ascending: false, nullsFirst: false }).limit(5),
      db.from('invoice_ageing_v').select('billed_amount, paid_amount, outstanding, days_overdue, status').eq('project_id', id).limit(500),
      db.from('sales_order').select('id, order_number, value, current_stage_id').eq('project_id', id).is('deleted_at', null).limit(20),
      db.from('complaint').select('id, current_stage_id').eq('project_id', id).is('deleted_at', null).limit(100),
      db.from('escalation').select('title, level, holder_ids, target_at, manager_id, holder_notified_at, manager_notified_at, owner_notified_at').eq('entity_type', 'project').eq('entity_id', id).is('closed_at', null),
    ])
    for (const [r, w] of [[stages, 'stages'], [work, 'stage work'], [events, 'stage history'], [visits, 'visits'], [billing, 'billing'], [orders, 'orders'], [complaints, 'complaints'], [esc, 'targets']] as const) fail(r.error, w)

    const stageRows = ((stages.data ?? []) as Row[]).filter((s) => s.is_active !== false || s.id === p.current_stage_id)
    const pos = stageRows.findIndex((s) => s.id === p.current_stage_id)
    const subIds = (work.data ?? []).map((w: Row) => w.pipeline_substage_id)
    const subs = await names(db, 'pipeline_substage', subIds, 'label')
    const ppl = await people(db, [
      p.owner_id, ...(work.data ?? []).flatMap((w: Row) => [w.responsible_id, w.waiting_on_user_id]),
      ...(visits.data ?? []).map((v: Row) => v.user_id), ...(esc.data ?? []).flatMap((e: Row) => [...(e.holder_ids ?? []), e.manager_id]),
    ])
    const firms = await names(db, 'firm', [p.buyer_firm_id, p.architect_firm_id])
    const ordIds = (orders.data ?? []).map((o: Row) => o.id)
    const disp = ordIds.length ? await db.from('dispatch').select('id, dispatch_number, current_stage_id, scheduled_at, delivered_at').in('sales_order_id', ordIds).is('deleted_at', null).limit(50) : { data: [], error: null }
    fail(disp.error, 'dispatches')
    const dStages = await names(db, 'dispatch_stage', (disp.data ?? []).map((d: Row) => d.current_stage_id), 'label')
    const oStages = await names(db, 'order_stage', (orders.data ?? []).map((o: Row) => o.current_stage_id), 'label')
    const cSt = await db.from('complaint_stage').select('id, stage_key').in('id', [...new Set((complaints.data ?? []).map((c: Row) => c.current_stage_id))])
    const cMap = new Map((cSt.data ?? []).map((s: Row) => [s.id, s.stage_key]))
    const openComplaints = (complaints.data ?? []).filter((c: Row) => !['closed', 'rejected', 'resolved'].includes(cMap.get(c.current_stage_id))).length

    const bill = (billing.data ?? []) as Row[]
    const live = bill.filter((b) => !['draft', 'cancelled', 'written_off'].includes(b.status))
    const billed = money(live.reduce((s, b) => s + num(b.billed_amount), 0))
    const paid = money(live.reduce((s, b) => s + num(b.paid_amount), 0))
    const out = money(live.reduce((s, b) => s + num(b.outstanding), 0))
    const overdue = money(live.filter((b) => num(b.days_overdue) > 0).reduce((s, b) => s + num(b.outstanding), 0))

    const waitingText = (w: Row): string | null => {
      if (w.status !== 'blocked') return null
      if (w.waiting_on_kind === 'colleague') return ppl.get(w.waiting_on_user_id) ?? 'a colleague'
      if (w.waiting_on_kind === 'department') return `the ${w.waiting_on_department} department`
      if (w.waiting_on_kind) return `the ${w.waiting_on_kind}`
      return null
    }

    return {
      project: { label: p.name, href: `/projects/${p.id}`, city: p.city, owner: ppl.get(p.owner_id) ?? null,
        customer: firms.get(p.buyer_firm_id) ?? null, architect: firms.get(p.architect_firm_id) ?? null,
        estimated_value_text: p.estimated_value ? inr(p.estimated_value) : null, order_value_text: p.order_value ? inr(p.order_value) : null },
      stage: {
        current: stageRows[pos]?.label ?? null, position: pos >= 0 ? `${pos + 1} of ${stageRows.length}` : null,
        next: pos >= 0 ? stageRows[pos + 1]?.label ?? null : null, finished: !!stageRows[pos]?.is_terminal,
      },
      stage_work: (work.data ?? []).map((w: Row) => ({
        part: w.pipeline_substage_id ? subs.get(w.pipeline_substage_id) ?? 'sub-stage' : 'stage',
        status: w.status, responsible: w.responsible_id ? ppl.get(w.responsible_id) ?? null : w.department ? `${w.department} department (not taken yet)` : null,
        blocked_reason: w.status === 'blocked' ? [w.block_reason, w.block_note].filter(Boolean).join(' — ') : null,
        waiting_on: waitingText(w), blocked_for: w.status === 'blocked' ? hoursAgo(w.blocked_since, now) : null,
        on_this_stage_for: hoursAgo(w.started_at ?? w.arrived_at, now),
      })),
      past_target: (esc.data ?? []).filter((e: Row) => e.level >= 1).map((e: Row) => ({
        item: e.title, past_target_by: hoursAgo(e.target_at, now),
        escalated_to: e.level >= 3 && e.owner_notified_at ? 'the owner' : e.level >= 2 && e.manager_id ? ppl.get(e.manager_id) ?? 'their manager' : null,
        holders: (e.holder_ids ?? []).map((h: string) => ppl.get(h)).filter(Boolean),
      })),
      recent_updates: (events.data ?? []).map((e: Row) => ({
        when: dateText(e.occurred_at), by: e.actor_name, what: [e.kind, e.to_status, e.stage_label, e.substage_label].filter(Boolean).join(' · '),
        note: [e.block_reason, e.waiting_on ? `waiting on ${e.waiting_on}` : null, e.note].filter(Boolean).join(' — ').slice(0, 200) || null,
      })),
      recent_site_visits: (visits.data ?? []).map((v: Row) => ({
        label: `Visit · ${ppl.get(v.user_id) ?? 'site'} · ${dateText(v.started_at ?? v.visited_at)}`, href: `/field/visits/${v.id}`, by: ppl.get(v.user_id) ?? null,
        state: v.state, place: v.location_label, notes: (v.notes_text ?? '').slice(0, 200) || null,
      })),
      billing: { invoiced_text: inr(billed), received_text: inr(paid), outstanding_text: inr(out), overdue_text: inr(overdue), invoices: live.length },
      orders: (orders.data ?? []).map((o: Row) => ({ label: o.order_number, href: `/orders/${o.id}`, value_text: inr(o.value), stage: oStages.get(o.current_stage_id) ?? null })),
      dispatches: (disp.data ?? []).slice(0, 10).map((d: Row) => ({ label: d.dispatch_number, href: `/dispatches/${d.id}`, stage: dStages.get(d.current_stage_id) ?? null, delivered: dateText(d.delivered_at), scheduled: dateText(d.scheduled_at) })),
      open_complaints: openComplaints,
    }
  },
}

// ─── 7. projects_overview ────────────────────────────────────────────

const projects_overview: ToolDef = {
  name: 'projects_overview',
  description:
    'All live projects: how many are at each stage, which are blocked (and on whom) and which are past their response target. Optionally filter to one stage name, only blocked, only past target, or one owner (person id).',
  input_schema: {
    type: 'object',
    properties: {
      stage: { type: 'string', description: 'Stage name, e.g. "Installation".' },
      only_blocked: { type: 'boolean' },
      only_past_target: { type: 'boolean' },
      owner_id: { type: 'string' },
    },
  },
  async run(db, args) {
    let q = db.from('project').select('id, name, city, current_stage_id, owner_id, estimated_value, order_value').is('deleted_at', null).limit(1000)
    const owner = uuid(args.owner_id)
    if (owner) q = q.eq('owner_id', owner)
    const { data, error } = await q
    fail(error, 'projects')
    let rows = (data ?? []) as Row[]
    const st = await db.from('pipeline_stage').select('id, label, order_index, is_terminal').in('id', [...new Set(rows.map((r) => r.current_stage_id).filter(Boolean))])
    fail(st.error, 'stages')
    const sMap = new Map((st.data ?? []).map((s: Row) => [s.id, s]))
    rows = rows.filter((r) => !sMap.get(r.current_stage_id)?.is_terminal)
    const ids = rows.map((r) => r.id)
    const [blk, esc] = await Promise.all([
      ids.length ? db.from('project_stage_work').select('project_id, block_reason, block_note, waiting_on_kind, waiting_on_user_id, waiting_on_department').eq('status', 'blocked').in('project_id', ids.slice(0, 1000)) : Promise.resolve({ data: [], error: null }),
      db.from('escalation').select('entity_id, title, level').eq('entity_type', 'project').is('closed_at', null).gte('level', 1).limit(1000),
    ])
    fail(blk.error, 'blocked stages'); fail(esc.error, 'targets')
    const ppl = await people(db, [...rows.map((r) => r.owner_id), ...(blk.data ?? []).map((b: Row) => b.waiting_on_user_id)])
    const blocked = new Map<string, string>()
    for (const b of (blk.data ?? []) as Row[]) {
      const who = b.waiting_on_kind === 'colleague' ? ppl.get(b.waiting_on_user_id) : b.waiting_on_kind === 'department' ? `${b.waiting_on_department} dept` : b.waiting_on_kind
      const line = [b.block_reason, who ? `waiting on ${who}` : null, b.block_note ? String(b.block_note).slice(0, 160) : null].filter(Boolean).join(', ')
      // A project can have several blocked stages or sub-stages; keep each reason once.
      const prev = blocked.get(b.project_id)
      blocked.set(b.project_id, prev && !prev.includes(line) ? `${prev}; ${line}` : (prev ?? line))
    }
    const late = new Set((esc.data ?? []).map((e: Row) => e.entity_id))

    const byStage = new Map<string, { label: string; order: number; n: number }>()
    for (const r of rows) {
      const s = sMap.get(r.current_stage_id) as Row | undefined
      const k = s?.label ?? 'No stage'
      const e = byStage.get(k) ?? { label: k, order: s?.order_index ?? 999, n: 0 }
      e.n += 1; byStage.set(k, e)
    }
    let list = rows
    const stageQ = typeof args.stage === 'string' ? args.stage.trim().toLowerCase() : ''
    if (stageQ) list = list.filter((r) => (sMap.get(r.current_stage_id)?.label ?? '').toLowerCase().includes(stageQ))
    if (bool(args.only_blocked)) list = list.filter((r) => blocked.has(r.id))
    if (bool(args.only_past_target)) list = list.filter((r) => late.has(r.id))
    return {
      live_projects: rows.length, blocked: rows.filter((r) => blocked.has(r.id)).length, past_target: rows.filter((r) => late.has(r.id)).length,
      by_stage: [...byStage.values()].sort((a, b) => a.order - b.order).map((s) => ({ stage: s.label, projects: s.n })),
      matching: list.length,
      projects: list.slice(0, LIST).map((r) => ({
        label: r.name, href: `/projects/${r.id}`, stage: sMap.get(r.current_stage_id)?.label ?? null, city: r.city,
        owner: ppl.get(r.owner_id) ?? null, blocked: blocked.get(r.id) ?? null, past_target: late.has(r.id),
        value_text: r.order_value ? inr(r.order_value) : r.estimated_value ? `${inr(r.estimated_value)} (estimated)` : null,
      })),
      shown: Math.min(list.length, LIST),
    }
  },
}

// ─── 8. stuck_items ──────────────────────────────────────────────────

const ITEM_LABEL: Record<string, string> = {
  stage_take: 'stage waiting to be taken', stage_progress: 'stage past its days', stage_blocked: 'blocked stage',
  complaint_response: 'complaint not started', complaint_fix: 'complaint not fixed', approval: 'approval waiting',
  lead_contact: 'lead not contacted', lead_followup: 'lead follow-up due', ptp: 'missed promise to pay',
}

const stuck_items: ToolDef = {
  name: 'stuck_items',
  description:
    "Everything past its response target right now (the company's escalation list): stages not taken or past their days, blocked stages, complaints not started or not fixed, approvals waiting, leads not contacted or follow-ups due, missed promises to pay. Shows who holds each, how late it is and who it was escalated to. Optionally one kind or one person (holder).",
  input_schema: {
    type: 'object',
    properties: {
      kind: { type: 'string', enum: ['stages', 'complaints', 'approvals', 'leads', 'payments'] },
      person_id: { type: 'string', description: 'Only items this person holds.' },
    },
  },
  async run(db, args, ctx) {
    const now = ctx.now ?? new Date()
    let q = db.from('escalation').select('item_type, title, entity_type, entity_id, holder_ids, target_at, level, manager_id, owner_notified_at, urgent').is('closed_at', null).gte('level', 1).order('target_at').limit(500)
    const kinds: Record<string, string[]> = {
      stages: ['stage_take', 'stage_progress', 'stage_blocked'], complaints: ['complaint_response', 'complaint_fix'],
      approvals: ['approval'], leads: ['lead_contact', 'lead_followup'], payments: ['ptp'],
    }
    if (typeof args.kind === 'string' && kinds[args.kind]) q = q.in('item_type', kinds[args.kind])
    const pid = uuid(args.person_id)
    if (pid) q = q.contains('holder_ids', [pid])
    const { data, error } = await q
    fail(error, 'escalations')
    const rows = (data ?? []) as Row[]
    const ppl = await people(db, rows.flatMap((r) => [...(r.holder_ids ?? []), r.manager_id]))
    const counts = new Map<string, number>()
    for (const r of rows) counts.set(ITEM_LABEL[r.item_type] ?? r.item_type, (counts.get(ITEM_LABEL[r.item_type] ?? r.item_type) ?? 0) + 1)
    return {
      total: rows.length,
      by_kind: [...counts.entries()].map(([kind, n]) => ({ kind, count: n })),
      items: rows.slice(0, 25).map((r) => {
        const link = entityLink(r.entity_type, r.entity_id, r.title)
        return {
          what: r.title, kind: ITEM_LABEL[r.item_type] ?? r.item_type, urgent: !!r.urgent,
          held_by: (r.holder_ids ?? []).map((h: string) => ppl.get(h)).filter(Boolean),
          past_target_by: hoursAgo(r.target_at, now),
          escalated_to: r.level >= 3 && r.owner_notified_at ? 'the owner' : r.level >= 2 && r.manager_id ? ppl.get(r.manager_id) ?? 'their manager' : 'not yet (holder reminded)',
          ...(link ?? {}),
        }
      }),
      shown: Math.min(rows.length, 25),
      note: rows.length ? undefined : 'Nothing is past its response target.',
    }
  },
}

// ─── 9. leads_report ─────────────────────────────────────────────────

const leads_report: ToolDef = {
  name: 'leads_report',
  description:
    'Leads in a date range: how many came in (and their value), how many were won and lost (with lost reasons), the open pipeline by stage now, leads not contacted and follow-ups due. Optionally one owner (person id) or one source. Default range: last 30 days.',
  input_schema: {
    type: 'object',
    properties: { from: { type: 'string' }, to: { type: 'string' }, owner_id: { type: 'string' } },
  },
  async run(db, args, ctx) {
    const r = range(args.from, args.to, ctx.today)
    const b = istBounds(r)
    const owner = uuid(args.owner_id)
    const base = () => {
      let q = db.from('lead').select('id, lead_number, title, owner_id, estimated_value, created_at, won_at, lost_at, lost_reason_id, current_stage_id, source_id, last_activity_at, assigned_at, next_follow_up_on').is('deleted_at', null)
      if (owner) q = q.eq('owner_id', owner)
      return q
    }
    const [created, won, lost, open] = await Promise.all([
      base().gte('created_at', b.start).lt('created_at', b.end).order('created_at', { ascending: false }).limit(1000),
      base().gte('won_at', b.start).lt('won_at', b.end).limit(1000),
      base().gte('lost_at', b.start).lt('lost_at', b.end).limit(1000),
      base().is('won_at', null).is('lost_at', null).limit(2000),
    ])
    for (const [x, w] of [[created, 'new leads'], [won, 'won leads'], [lost, 'lost leads'], [open, 'open leads']] as const) fail(x.error, w)
    const all = [...(created.data ?? []), ...(won.data ?? []), ...(lost.data ?? []), ...(open.data ?? [])] as Row[]
    const [stages, reasons, sources, ppl] = await Promise.all([
      db.from('lead_stage').select('id, label, order_index').in('id', [...new Set(all.map((l) => l.current_stage_id).filter(Boolean))]),
      names(db, 'lead_loss_reason', (lost.data ?? []).map((l: Row) => l.lost_reason_id), 'label'),
      names(db, 'lead_source', (created.data ?? []).map((l: Row) => l.source_id), 'label'),
      people(db, all.map((l) => l.owner_id)),
    ])
    const sMap = new Map((stages.data ?? []).map((s: Row) => [s.id, s]))
    const val = (rs: Row[]) => inr(money(rs.reduce((s, l) => s + num(l.estimated_value), 0)))
    const group = <T,>(rs: Row[], key: (l: Row) => T) => { const m = new Map<T, Row[]>(); for (const l of rs) { const k = key(l); m.set(k, [...(m.get(k) ?? []), l]) } return m }
    const openRows = (open.data ?? []) as Row[]
    const notContacted = openRows.filter((l) => l.assigned_at && l.last_activity_at && new Date(l.last_activity_at).getTime() <= new Date(l.assigned_at).getTime() + 120_000)
    const followDue = openRows.filter((l) => l.next_follow_up_on && l.next_follow_up_on <= ctx.today && (!l.last_activity_at || new Date(l.last_activity_at) < new Date(`${l.next_follow_up_on}T00:00:00+05:30`)))
    const lnk = (l: Row) => ({ label: [l.lead_number, l.title].filter(Boolean).join(' · '), href: `/leads/${l.id}` })
    return {
      range: { from: dateText(r.from), to: dateText(r.to) }, owner: owner ? ppl.get(owner) ?? null : null,
      new_leads: { count: (created.data ?? []).length, value_text: val(created.data ?? []) },
      won: { count: (won.data ?? []).length, value_text: val(won.data ?? []) },
      lost: { count: (lost.data ?? []).length, value_text: val(lost.data ?? []),
        reasons: [...group((lost.data ?? []) as Row[], (l) => reasons.get(l.lost_reason_id) ?? 'no reason given').entries()].map(([reason, ls]) => ({ reason, count: ls.length })) },
      new_by_source: [...group((created.data ?? []) as Row[], (l) => sources.get(l.source_id) ?? 'not recorded').entries()].map(([source, ls]) => ({ source, count: ls.length })),
      open_pipeline_now: { count: openRows.length, value_text: val(openRows),
        by_stage: [...group(openRows, (l) => (sMap.get(l.current_stage_id) as Row | undefined)?.label ?? 'No stage').entries()].map(([stage, ls]) => ({ stage, count: ls.length, value_text: val(ls) })) },
      not_contacted_yet: { count: notContacted.length, leads: notContacted.slice(0, 10).map((l) => ({ ...lnk(l), owner: ppl.get(l.owner_id) ?? null, assigned: dateText(l.assigned_at) })) },
      follow_ups_due: { count: followDue.length, leads: followDue.slice(0, 10).map((l) => ({ ...lnk(l), owner: ppl.get(l.owner_id) ?? null, due: dateText(l.next_follow_up_on) })) },
      latest_new_leads: ((created.data ?? []) as Row[]).slice(0, 10).map((l) => ({ ...lnk(l), owner: ppl.get(l.owner_id) ?? null, created: dateText(l.created_at), value_text: l.estimated_value ? inr(l.estimated_value) : null })),
      won_leads: ((won.data ?? []) as Row[]).slice(0, 10).map((l) => ({ ...lnk(l), owner: ppl.get(l.owner_id) ?? null, won: dateText(l.won_at), value_text: l.estimated_value ? inr(l.estimated_value) : null })),
    }
  },
}

// ─── 10. orders_and_dispatches ───────────────────────────────────────

const orders_and_dispatches: ToolDef = {
  name: 'orders_and_dispatches',
  description:
    'Sales orders and deliveries: orders booked in a date range (count, value, by stage), all open orders now, dispatches scheduled / sent / delivered in the range and trucks in transit now. Optionally one customer. Default range: last 30 days.',
  input_schema: { type: 'object', properties: { from: { type: 'string' }, to: { type: 'string' }, firm_id: { type: 'string' } } },
  async run(db, args, ctx) {
    const r = range(args.from, args.to, ctx.today)
    const b = istBounds(r)
    const firmId = uuid(args.firm_id)
    const ord = () => { let q = db.from('sales_order').select('id, order_number, buyer_firm_id, value, order_date, expected_delivery_at, current_stage_id').is('deleted_at', null); if (firmId) q = q.eq('buyer_firm_id', firmId); return q }
    const [booked, all, stages, dStages] = await Promise.all([
      ord().gte('order_date', r.from).lte('order_date', r.to).order('order_date', { ascending: false }).limit(1000),
      ord().limit(2000),
      db.from('order_stage').select('id, label, is_terminal, order_index'),
      db.from('dispatch_stage').select('id, label, stage_key, is_terminal'),
    ])
    for (const [x, w] of [[booked, 'orders'], [all, 'orders'], [stages, 'order stages'], [dStages, 'dispatch stages']] as const) fail(x.error, w)
    const sMap = new Map((stages.data ?? []).map((s: Row) => [s.id, s]))
    const dMap = new Map((dStages.data ?? []).map((s: Row) => [s.id, s]))
    const openOrders = ((all.data ?? []) as Row[]).filter((o) => !sMap.get(o.current_stage_id)?.is_terminal)
    const orderIds = firmId ? ((all.data ?? []) as Row[]).map((o) => o.id) : null
    const disp = () => { let q = db.from('dispatch').select('id, dispatch_number, sales_order_id, current_stage_id, scheduled_at, dispatched_at, delivered_at, vehicle_number').is('deleted_at', null); if (orderIds) q = q.in('sales_order_id', orderIds.length ? orderIds.slice(0, 1000) : ['00000000-0000-0000-0000-000000000000']); return q }
    const [sched, sent, deliv, transit] = await Promise.all([
      disp().gte('scheduled_at', b.start).lt('scheduled_at', b.end).limit(1000),
      disp().gte('dispatched_at', b.start).lt('dispatched_at', b.end).limit(1000),
      disp().gte('delivered_at', b.start).lt('delivered_at', b.end).order('delivered_at', { ascending: false }).limit(1000),
      disp().not('dispatched_at', 'is', null).is('delivered_at', null).limit(1000),
    ])
    for (const [x, w] of [[sched, 'dispatches'], [sent, 'dispatches'], [deliv, 'dispatches'], [transit, 'dispatches']] as const) fail(x.error, w)
    const inTransit = ((transit.data ?? []) as Row[]).filter((d) => !dMap.get(d.current_stage_id)?.is_terminal && dMap.get(d.current_stage_id)?.stage_key !== 'cancelled')
    const firms = await names(db, 'firm', [...((booked.data ?? []) as Row[]), ...openOrders].map((o) => o.buyer_firm_id))
    const val = (rs: Row[]) => inr(money(rs.reduce((s, o) => s + num(o.value), 0)))
    const byStage = new Map<string, Row[]>()
    for (const o of openOrders) { const k = sMap.get(o.current_stage_id)?.label ?? 'No stage'; byStage.set(k, [...(byStage.get(k) ?? []), o]) }
    const ordLink = (o: Row) => ({ label: o.order_number, href: `/orders/${o.id}`, customer: firms.get(o.buyer_firm_id) ?? null, value_text: inr(o.value), stage: sMap.get(o.current_stage_id)?.label ?? null, date: dateText(o.order_date) })
    const dLink = (d: Row) => ({ label: d.dispatch_number, href: `/dispatches/${d.id}`, stage: dMap.get(d.current_stage_id)?.label ?? null, scheduled: dateText(d.scheduled_at), sent: dateText(d.dispatched_at), delivered: dateText(d.delivered_at), vehicle: d.vehicle_number ?? null })
    const lateOrders = openOrders.filter((o) => o.expected_delivery_at && String(o.expected_delivery_at).slice(0, 10) < ctx.today)
    return {
      range: { from: dateText(r.from), to: dateText(r.to) }, customer: firmId ? firms.get(firmId) ?? null : null,
      booked_in_range: { count: (booked.data ?? []).length, value_text: val(booked.data ?? []), orders: ((booked.data ?? []) as Row[]).slice(0, 10).map(ordLink) },
      open_orders_now: { count: openOrders.length, value_text: val(openOrders), by_stage: [...byStage.entries()].map(([stage, os]) => ({ stage, count: os.length, value_text: val(os) })),
        past_expected_delivery: { count: lateOrders.length, orders: lateOrders.slice(0, 10).map((o) => ({ ...ordLink(o), expected: dateText(o.expected_delivery_at) })) } },
      dispatches_in_range: { scheduled: (sched.data ?? []).length, sent: (sent.data ?? []).length, delivered: (deliv.data ?? []).length, latest_delivered: ((deliv.data ?? []) as Row[]).slice(0, 10).map(dLink) },
      in_transit_now: { count: inTransit.length, dispatches: inTransit.slice(0, 10).map(dLink) },
    }
  },
}

// ─── 11. complaints_report ───────────────────────────────────────────

const complaints_report: ToolDef = {
  name: 'complaints_report',
  description:
    'Customer complaints / service: open complaints by stage and severity, which are past their response or fix target, and the list. Optionally only those logged in a date range, one customer, one engineer (assignee id) or one severity. status: open (default), closed or all.',
  input_schema: {
    type: 'object',
    properties: {
      status: { type: 'string', enum: ['open', 'closed', 'all'] },
      from: { type: 'string' }, to: { type: 'string' },
      firm_id: { type: 'string' }, assignee_id: { type: 'string' },
      severity: { type: 'string', description: 'e.g. critical, high' },
    },
  },
  async run(db, args, ctx) {
    const now = ctx.now ?? new Date()
    const [stages, sevs] = await Promise.all([
      db.from('complaint_stage').select('id, label, stage_key, order_index'),
      db.from('severity_master').select('id, label, code, rank'),
    ])
    fail(stages.error, 'complaint stages'); fail(sevs.error, 'severities')
    const sMap = new Map((stages.data ?? []).map((s: Row) => [s.id, s]))
    const vMap = new Map((sevs.data ?? []).map((s: Row) => [s.id, s]))
    let q = db.from('complaint').select('id, complaint_number, title, firm_id, project_id, assignee_id, severity_id, current_stage_id, logged_at, resolved_at, closed_at, on_hold_reason').is('deleted_at', null).order('logged_at', { ascending: false }).limit(1000)
    if (args.from || args.to) { const r = range(args.from, args.to, ctx.today); const b = istBounds(r); q = q.gte('logged_at', b.start).lt('logged_at', b.end) }
    const firmId = uuid(args.firm_id); if (firmId) q = q.eq('firm_id', firmId)
    const aid = uuid(args.assignee_id); if (aid) q = q.eq('assignee_id', aid)
    const { data, error } = await q
    fail(error, 'complaints')
    const status = typeof args.status === 'string' ? args.status : 'open'
    const isOpen = (c: Row) => !['closed', 'rejected'].includes(sMap.get(c.current_stage_id)?.stage_key)
    let rows = ((data ?? []) as Row[]).filter((c) => status === 'all' || (status === 'open' ? isOpen(c) : !isOpen(c)))
    const sevQ = typeof args.severity === 'string' ? args.severity.toLowerCase() : ''
    if (sevQ) rows = rows.filter((c) => { const v = vMap.get(c.severity_id) as Row | undefined; return v && (v.code?.toLowerCase() === sevQ || v.label?.toLowerCase().includes(sevQ)) })
    const esc = await db.from('escalation').select('entity_id, item_type, level, target_at').eq('entity_type', 'complaint').is('closed_at', null).gte('level', 1).limit(1000)
    fail(esc.error, 'targets')
    const late = new Map<string, Row>(); for (const e of (esc.data ?? []) as Row[]) late.set(e.entity_id, e)
    const [firms, ppl] = await Promise.all([names(db, 'firm', rows.map((c) => c.firm_id)), people(db, rows.map((c) => c.assignee_id))])
    const count = (key: (c: Row) => string) => { const m = new Map<string, number>(); for (const c of rows) m.set(key(c), (m.get(key(c)) ?? 0) + 1); return [...m.entries()].map(([k, n]) => ({ name: k, count: n })) }
    const sorted = [...rows].sort((a, b) => (num((vMap.get(b.severity_id) as Row | undefined)?.rank) - num((vMap.get(a.severity_id) as Row | undefined)?.rank)) || String(a.logged_at).localeCompare(String(b.logged_at)))
    return {
      status, total: rows.length, unassigned: rows.filter((c) => !c.assignee_id && isOpen(c)).length,
      past_target: rows.filter((c) => late.has(c.id)).length,
      by_stage: count((c) => sMap.get(c.current_stage_id)?.label ?? 'unknown'),
      by_severity: count((c) => (vMap.get(c.severity_id) as Row | undefined)?.label ?? 'not set'),
      complaints: sorted.slice(0, LIST).map((c) => {
        const e = late.get(c.id)
        return {
          label: [c.complaint_number, c.title].filter(Boolean).join(' · '), href: `/complaints/${c.id}`,
          customer: firms.get(c.firm_id) ?? null, engineer: c.assignee_id ? ppl.get(c.assignee_id) ?? null : 'not assigned',
          severity: (vMap.get(c.severity_id) as Row | undefined)?.label ?? null, stage: sMap.get(c.current_stage_id)?.label ?? null,
          logged: dateText(c.logged_at), open_for: isOpen(c) ? hoursAgo(c.logged_at, now) : null,
          on_hold_because: c.on_hold_reason ?? null,
          past_target: e ? `${e.item_type === 'complaint_response' ? 'not started' : 'not fixed'}, ${hoursAgo(e.target_at, now)} past target` : null,
        }
      }),
      shown: Math.min(rows.length, LIST),
    }
  },
}

// ─── 12. approvals_waiting ───────────────────────────────────────────

const ENTITY_LABEL: Record<string, string> = {
  expense: 'Expense claim', purchase_order: 'Purchase order', vendor_bill: 'Vendor bill', purchase_requisition: 'Purchase requisition',
}

const approvals_waiting: ToolDef = {
  name: 'approvals_waiting',
  description: 'Approvals waiting for a decision: what, how much, who asked, who has to approve the current step and how long it has waited.',
  input_schema: { type: 'object', properties: {} },
  async run(db, _args, ctx) {
    const now = ctx.now ?? new Date()
    const { data, error } = await db.from('approval_request').select('id, policy_id, entity_type, entity_id, amount, subject_user_id, current_step_order, created_at').eq('status', 'pending').is('deleted_at', null).order('created_at').limit(200)
    fail(error, 'approvals')
    const rows = (data ?? []) as Row[]
    const steps = rows.length ? await db.from('approval_policy_step').select('policy_id, step_order, approver_via, approver_role, approver_user_id, label').in('policy_id', [...new Set(rows.map((r) => r.policy_id))]) : { data: [], error: null }
    fail(steps.error, 'approval steps')
    const acts = rows.length ? await db.from('approval_step_action').select('request_id, acted_at').in('request_id', rows.map((r) => r.id)) : { data: [], error: null }
    const lastAct = new Map<string, string>(); for (const a of (acts.data ?? []) as Row[]) if (!lastAct.get(a.request_id) || a.acted_at > lastAct.get(a.request_id)!) lastAct.set(a.request_id, a.acted_at)
    const ppl = await people(db, [...rows.map((r) => r.subject_user_id), ...(steps.data ?? []).map((s: Row) => s.approver_user_id)])
    const roleName: Record<string, string> = { admin: 'the owner', manager: 'a manager' }
    const total = money(rows.reduce((s, r) => s + num(r.amount), 0))
    return {
      waiting: rows.length, total_amount_text: inr(total),
      approvals: rows.slice(0, LIST).map((r) => {
        const st = ((steps.data ?? []) as Row[]).filter((s) => s.policy_id === r.policy_id && s.step_order === r.current_step_order)
        const who = st.map((s) => s.approver_via === 'specific_user' ? ppl.get(s.approver_user_id) : roleName[s.approver_role] ?? s.approver_role).filter(Boolean)
        const what = `${ENTITY_LABEL[r.entity_type] ?? r.entity_type.replace(/_/g, ' ')}${r.amount ? ` ${inr(r.amount)}` : ''}`
        return {
          what, ...(entityLink(r.entity_type, r.entity_id, what) ?? { label: what, href: '/approvals' }),
          asked_by: ppl.get(r.subject_user_id) ?? null, step: r.current_step_order, waiting_on: who.length ? who : null,
          waiting_for: hoursAgo(lastAct.get(r.id) ?? r.created_at, now),
        }
      }),
      shown: Math.min(rows.length, LIST),
    }
  },
}

// ─── 13. team_activity ───────────────────────────────────────────────

const team_activity: ToolDef = {
  name: 'team_activity',
  description:
    "What the field team did: per person, days on duty, check-in and check-out times and places, km travelled, visits (where, with whom, outcome notes) and calls. For one person (person id from search_records) or everyone. Default: today only. Use for \"who did Neha meet today\", \"where is the team\", \"how many visits this week\".",
  input_schema: { type: 'object', properties: { person_id: { type: 'string' }, from: { type: 'string' }, to: { type: 'string' } } },
  async run(db, args, ctx) {
    const r = range(args.from, args.to, ctx.today, 1)
    const b = istBounds(r)
    const pid = uuid(args.person_id)
    const att = () => { let q = db.from('field_attendance').select('user_id, attendance_date, status_for_day, check_in_at, check_out_at, check_in_location_label, check_out_location_label, total_km').is('deleted_at', null).gte('attendance_date', r.from).lte('attendance_date', r.to).limit(2000); if (pid) q = q.eq('user_id', pid); return q }
    const vis = () => { let q = db.from('field_visit').select('id, user_id, started_at, visited_at, state, firm_id, project_id, lead_id, contact_name_raw, location_label, notes_text, visit_outcome_id').is('deleted_at', null).gte('started_at', b.start).lt('started_at', b.end).order('started_at', { ascending: false }).limit(1000); if (pid) q = q.eq('user_id', pid); return q }
    const cal = () => { let q = db.from('field_call').select('user_id').is('deleted_at', null).gte('called_at', b.start).lt('called_at', b.end).limit(2000); if (pid) q = q.eq('user_id', pid); return q }
    const [a, v, c] = await Promise.all([att(), vis(), cal()])
    fail(a.error, 'attendance'); fail(v.error, 'visits'); fail(c.error, 'calls')
    const visits = (v.data ?? []) as Row[]
    const [ppl, firms, projects, leads, outcomes] = await Promise.all([
      people(db, [pid, ...(a.data ?? []).map((x: Row) => x.user_id), ...visits.map((x) => x.user_id)]),
      names(db, 'firm', visits.map((x) => x.firm_id)), names(db, 'project', visits.map((x) => x.project_id)),
      names(db, 'lead', visits.map((x) => x.lead_id), 'title'), names(db, 'visit_outcome', visits.map((x) => x.visit_outcome_id), 'label'),
    ])
    const per = new Map<string, { days: number; visits: number; calls: number; km: number; day?: Row }>()
    const get = (u: string) => { const e = per.get(u) ?? { days: 0, visits: 0, calls: 0, km: 0 }; per.set(u, e); return e }
    for (const x of (a.data ?? []) as Row[]) { const e = get(x.user_id); if (x.status_for_day === 'on_duty' || x.check_in_at) e.days += 1; e.km += num(x.total_km); if (r.from === r.to) e.day = x }
    for (const x of visits) get(x.user_id).visits += 1
    for (const x of (c.data ?? []) as Row[]) get(x.user_id).calls += 1
    const time = (iso: string | null) => iso ? new Date(new Date(iso).getTime() + 330 * 60_000).toISOString().slice(11, 16) : null
    return {
      range: { from: dateText(r.from), to: dateText(r.to) }, person: pid ? ppl.get(pid) ?? null : null,
      totals: { visits: visits.length, calls: (c.data ?? []).length, km: Math.round([...per.values()].reduce((s, e) => s + e.km, 0)) },
      people: [...per.entries()].map(([u, e]) => ({
        person: ppl.get(u) ?? 'Unknown', href: `/field/team/${u}`, label: ppl.get(u) ?? 'Unknown',
        days_on_duty: e.days, visits: e.visits, calls: e.calls, km: Math.round(e.km),
        today: e.day ? { status: e.day.status_for_day, checked_in: time(e.day.check_in_at), at: e.day.check_in_location_label, checked_out: time(e.day.check_out_at), out_at: e.day.check_out_location_label } : undefined,
      })).sort((x, y) => y.visits - x.visits).slice(0, 30),
      visits: visits.slice(0, LIST).map((x) => ({
        label: `Visit · ${projects.get(x.project_id) ?? firms.get(x.firm_id) ?? leads.get(x.lead_id) ?? x.location_label ?? ppl.get(x.user_id) ?? 'site'} · ${dateText(x.started_at ?? x.visited_at)}`,
        href: `/field/visits/${x.id}`, by: ppl.get(x.user_id) ?? null, time: time(x.started_at ?? x.visited_at), state: x.state,
        customer: firms.get(x.firm_id) ?? null, project: projects.get(x.project_id) ?? null, lead: leads.get(x.lead_id) ?? null,
        met: x.contact_name_raw ?? null, place: x.location_label ?? null, outcome: outcomes.get(x.visit_outcome_id) ?? null,
        notes: (x.notes_text ?? '').slice(0, 160) || null,
      })),
      shown_visits: Math.min(visits.length, LIST),
      note: !visits.length && !(a.data ?? []).length ? 'No attendance or visits recorded for this range.' : undefined,
    }
  },
}

export const TOOLS: ToolDef[] = [
  search_records, customer_overview, payments_received, receivables, bills_to_pay, project_status,
  projects_overview, stuck_items, leads_report, orders_and_dispatches, complaints_report, approvals_waiting, team_activity,
]

export const TOOL_TITLES: Record<string, string> = {
  search_records: 'Search', customer_overview: 'Customer overview', payments_received: 'Payments received',
  receivables: 'Receivables', bills_to_pay: 'Bills to pay', project_status: 'Project status', projects_overview: 'Projects',
  stuck_items: 'Past target', leads_report: 'Leads', orders_and_dispatches: 'Orders and dispatches',
  complaints_report: 'Complaints', approvals_waiting: 'Approvals', team_activity: 'Team activity',
}

export function findTool(name: string): ToolDef | undefined {
  return TOOLS.find((t) => t.name === name)
}

/** Rough row count of a tool result, for the log. */
export function rowCount(result: Record<string, unknown>): number {
  let n = 0
  for (const v of Object.values(result)) if (Array.isArray(v)) n += v.length
  return n
}

