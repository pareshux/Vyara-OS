/**
 * lib/import/plan.ts — STAB-14: work out what each row of an import will do.
 * Capability: Platform (data import). Server only (reads with the trusted client,
 * always filtered by the company).
 *
 * buildPlan() returns, per row, New / Update / Same / Problem with reasons and
 * the exact field changes, plus the list of database changes (ops) that
 * stab14_apply() executes in one transaction. The same function runs for the
 * preview and again at confirm, so what is written is what was shown (the
 * confirm compares a hash of the ops).
 */
import { createHash } from 'node:crypto'
import { createTrustedClient } from '@/lib/supabase/trusted'
import { gstinProblem, panProblem, stateNameFor, GST_STATES } from '@/lib/gst/states'
import { normaliseIndianMobile } from '@/lib/whatsapp/phone'
import { kindDef, MAX_ROWS, type ImportKind } from './kinds'
import { isClear, nameKey, parseAmount, parseBool, parseDate, parseEmail, parsePercent, text } from './values'

export type RowStatus = 'new' | 'update' | 'same' | 'problem'
export type Change = { field: string; from: string; to: string }
export type PlanRow = {
  n: number
  status: RowStatus
  label: string
  problems: string[]
  warnings: string[]
  changes: Change[]
  cells: string[]
}
export type Op = {
  ref?: string
  row: number
  table: string
  op: 'insert' | 'update'
  id?: string
  match?: Record<string, string>
  values: Record<string, unknown>
  expect?: Record<string, unknown>
  record?: boolean
}
export type Plan = {
  rows: PlanRow[]
  ops: Op[]
  counts: Record<RowStatus, number>
  hash: string
}

type Ctx = { tenantId: string; userId: string }
type Db = ReturnType<typeof createTrustedClient>
type Row = { n: number; cells: string[]; get: (key: string) => string }

/** Values of one record compared with what is saved: only cells that say something. */
function diff(labels: Record<string, string>, existing: Record<string, unknown>, proposed: Record<string, unknown>) {
  const values: Record<string, unknown> = {}
  const expect: Record<string, unknown> = {}
  const changes: Change[] = []
  for (const [k, v] of Object.entries(proposed)) {
    if (v === undefined) continue
    const old = existing[k] ?? null
    const same = old === v || (old !== null && v !== null && typeof v === 'number' && Number(old) === v) ||
      (typeof old === 'string' && typeof v === 'string' && old === v)
    if (same) continue
    values[k] = v
    expect[k] = old
    changes.push({ field: labels[k] ?? k, from: show(old), to: show(v) })
  }
  return { values, expect, changes }
}
function show(v: unknown): string {
  if (v === null || v === undefined || v === '') return '—'
  if (typeof v === 'boolean') return v ? 'Yes' : 'No'
  return String(v)
}

async function all<T>(q: PromiseLike<{ data: T[] | null; error: unknown }>): Promise<T[]> {
  const { data, error } = await q
  if (error) throw new Error('Could not read your existing records. Please try again.')
  return data ?? []
}

export async function buildPlan(
  ctx: Ctx, kind: ImportKind, mapping: (string | null)[], rows: string[][], rowNos: number[],
): Promise<Plan> {
  const def = kindDef(kind)
  if (!def) throw new Error('Unknown list')
  if (rows.length > MAX_ROWS) throw new Error(`This file has ${rows.length.toLocaleString('en-IN')} rows; the limit is ${MAX_ROWS.toLocaleString('en-IN')}. Split the file.`)
  const db = createTrustedClient()
  const col = new Map<string, number>()
  mapping.forEach((k, i) => { if (k && !col.has(k)) col.set(k, i) })
  const input: Row[] = rows.map((cells, i) => ({
    n: rowNos[i] ?? i + 2,
    cells,
    get: (key: string) => { const i2 = col.get(key); return i2 === undefined ? '' : (cells[i2] ?? '').trim() },
  }))

  const out: PlanRow[] = []
  const ops: Op[] = []
  const add = (r: Row, status: RowStatus, label: string, extra: Partial<PlanRow> = {}) =>
    out.push({ n: r.n, status, label, problems: [], warnings: [], changes: [], cells: r.cells, ...extra })
  const required = (r: Row) => def.fields.filter((f) => f.required && !r.get(f.key)).map((f) => `${f.label} is empty`)

  const fn = PLANNERS[kind]
  await fn({ ctx, db, input, add, ops, required })

  const counts: Record<RowStatus, number> = { new: 0, update: 0, same: 0, problem: 0 }
  for (const r of out) counts[r.status]++
  const hash = createHash('sha256').update(JSON.stringify(ops)).digest('hex').slice(0, 32)
  return { rows: out, ops, counts, hash }
}

type P = {
  ctx: Ctx; db: Db; input: Row[]; ops: Op[]
  add: (r: Row, status: RowStatus, label: string, extra?: Partial<PlanRow>) => void
  required: (r: Row) => string[]
}

/** Optional text cell: undefined = leave, null = clear, string = set. */
function opt(v: string, max = 500): string | null | undefined {
  if (!v) return undefined
  if (isClear(v)) return null
  return text(v, max)
}
function phoneValue(v: string): string | null | undefined {
  if (!v) return undefined
  if (isClear(v)) return null
  const p = normaliseIndianMobile(v)
  return p.ok ? `+${p.e164}` : text(v, 40)
}
function dupe<K>(seen: Map<K, number>, key: K | null, n: number): string | null {
  if (key === null || key === undefined || key === '') return null
  const prev = seen.get(key)
  if (prev !== undefined) return `Same record as row ${prev}`
  seen.set(key, n)
  return null
}
function stateFrom(v: string): { name: string } | { problem: string } | null {
  if (!v) return null
  const k = nameKey(v)
  const s = GST_STATES.find((x) => nameKey(x.name) === k || x.code === v.trim())
  return s ? { name: s.name } : { problem: `State "${v}" isn’t an Indian state or territory` }
}

// ─── Firms ────────────────────────────────────────────────────────────────
async function planFirms({ ctx, db, input, add, ops, required }: P) {
  const [firms, types, terms] = await Promise.all([
    all<Record<string, unknown>>(db.from('firm').select('id, name, type, city, state, gstin, phone, email, website, notes, default_payment_term_id').eq('tenant_id', ctx.tenantId).is('deleted_at', null)),
    all<{ code: string; label: string; tenant_id: string | null }>(db.from('relationship_type_master').select('code, label, tenant_id').or(`tenant_id.eq.${ctx.tenantId},tenant_id.is.null`).eq('is_active', true).is('deleted_at', null)),
    all<{ id: string; code: string; label: string }>(db.from('payment_term').select('id, code, label').or(`tenant_id.eq.${ctx.tenantId},tenant_id.is.null`).eq('is_active', true).is('deleted_at', null)),
  ])
  const byGstin = new Map(firms.filter((f) => f.gstin).map((f) => [String(f.gstin).toUpperCase(), f]))
  const byNameCity = new Map<string, Record<string, unknown>[]>()
  const byName = new Map<string, Record<string, unknown>[]>()
  for (const f of firms) {
    const k = `${nameKey(f.name as string)}|${nameKey(f.city as string)}`
    byNameCity.set(k, [...(byNameCity.get(k) ?? []), f])
    byName.set(nameKey(f.name as string), [...(byName.get(nameKey(f.name as string)) ?? []), f])
  }
  const typeOf = (v: string) => {
    const k = nameKey(v)
    return types.find((t) => nameKey(t.code) === k || nameKey(t.label) === k || nameKey(t.label.split('/')[0]) === k)?.code ?? null
  }
  const labels = { name: 'Name', type: 'Type', city: 'City', state: 'State', gstin: 'GSTIN', phone: 'Phone', email: 'Email', website: 'Website', notes: 'Notes', default_payment_term_id: 'Payment terms' }
  const seen = new Map<string, number>()
  for (const r of input) {
    const problems = required(r)
    const name = text(r.get('name'), 200)
    const type = r.get('type') ? typeOf(r.get('type')) : undefined
    if (r.get('type') && !type) problems.push(`Type "${r.get('type')}" isn’t one of your relationship types`)
    const gstin = r.get('gstin') && !isClear(r.get('gstin')) ? r.get('gstin').replace(/\s/g, '').toUpperCase() : r.get('gstin') ? null : undefined
    if (gstin) { const p = gstinProblem(gstin); if (p) problems.push(`GSTIN ${gstin}: ${p}`) }
    let state: string | null | undefined = opt(r.get('state'), 60)
    if (state) { const s = stateFrom(state); if (s && 'problem' in s) problems.push(s.problem); else if (s) state = s.name }
    if (gstin && !gstinProblem(gstin)) {
      const fromGst = stateNameFor(gstin.slice(0, 2))
      if (!state && fromGst) state = fromGst
      else if (state && fromGst && state !== fromGst) problems.push(`GSTIN is from ${fromGst} but State says ${state}`)
    }
    let email: string | null | undefined = undefined
    if (r.get('email')) { if (isClear(r.get('email'))) email = null; else { const e = parseEmail(r.get('email')); if (e.ok) email = e.value; else problems.push(`Email "${r.get('email')}" doesn’t look right`) } }
    let termId: string | null | undefined = undefined
    if (r.get('payment_terms')) {
      if (isClear(r.get('payment_terms'))) termId = null
      else {
        const k = nameKey(r.get('payment_terms'))
        termId = terms.find((t) => nameKey(t.label) === k || nameKey(t.code) === k)?.id
        if (!termId) problems.push(`Payment terms "${r.get('payment_terms')}" isn’t one of yours`)
      }
    }
    const city = opt(r.get('city'), 80)
    // The same firm twice in one file: same GSTIN, or same name and city.
    const d = (gstin ? dupe(seen, `g:${gstin}`, r.n) : null) ?? (name ? dupe(seen, `n:${nameKey(name)}|${nameKey(city ?? '')}`, r.n) : null)
    if (d) problems.push(d)

    const warnings: string[] = []
    let existing = gstin ? byGstin.get(gstin) : undefined
    if (!existing && name) {
      let cands = byNameCity.get(`${nameKey(name)}|${nameKey(city ?? '')}`) ?? []
      const sameName = byName.get(nameKey(name)) ?? []
      // No city in the file: the one firm with this name is the match.
      if (!cands.length && !city && sameName.length === 1) cands = sameName
      if (!cands.length && !city && sameName.length > 1) {
        problems.push(`${sameName.length} firms are called ${name} (${sameName.map((f) => (f.city as string) || 'no city').join(', ')}) — add the city or GSTIN`)
      } else if (cands.length > 1) problems.push(`Two firms called ${name} in ${city ?? 'no city'} — add the GSTIN`)
      else if (cands.length === 1) {
        if (gstin && cands[0].gstin && String(cands[0].gstin).toUpperCase() !== gstin) problems.push(`${name} already exists with GSTIN ${cands[0].gstin}`)
        else existing = cands[0]
      } else if (sameName.length && !gstin) {
        const where = sameName.map((f) => (f.city as string) || 'no city').join(', ')
        warnings.push(`${name} already exists (${where}) — this adds another firm. To change that one, use its city or add its GSTIN.`)
      }
    }
    if (problems.length) { add(r, 'problem', name ?? '(no name)', { problems }); continue }
    const proposed: Record<string, unknown> = {
      name: name!, type: type ?? undefined, city, state, gstin, phone: phoneValue(r.get('phone')), email,
      website: opt(r.get('website'), 200), notes: opt(r.get('notes'), 2000), default_payment_term_id: termId,
    }
    if (existing) {
      const { values, expect, changes } = diff(labels, existing, proposed)
      if (!changes.length) { add(r, 'same', name!); continue }
      ops.push({ row: r.n, table: 'firm', op: 'update', id: existing.id as string, values, expect })
      add(r, 'update', name!, { changes })
    } else {
      if (!type) { add(r, 'problem', name!, { problems: ['Type is empty'] }); continue }
      const values = Object.fromEntries(Object.entries(proposed).filter(([, v]) => v !== undefined && v !== null))
      ops.push({ row: r.n, table: 'firm', op: 'insert', values })
      add(r, 'new', name!, { warnings })
    }
  }
}

// ─── Contacts ─────────────────────────────────────────────────────────────
async function findFirmFactory(db: Db, tenantId: string) {
  const firms = await all<{ id: string; name: string; gstin: string | null }>(db.from('firm').select('id, name, gstin').eq('tenant_id', tenantId).is('deleted_at', null))
  return (v: string): { id: string; name: string } | { problem: string } => {
    const g = v.replace(/\s/g, '').toUpperCase()
    if (/^\d{2}[A-Z0-9]{13}$/.test(g)) {
      const f = firms.find((x) => (x.gstin ?? '').toUpperCase() === g)
      return f ? { id: f.id, name: f.name } : { problem: `No firm with GSTIN ${g} — import or add the firm first` }
    }
    const k = nameKey(v)
    const m = firms.filter((x) => nameKey(x.name) === k)
    if (m.length === 1) return { id: m[0].id, name: m[0].name }
    if (m.length > 1) return { problem: `Two firms are called ${v} — use the GSTIN instead` }
    return { problem: `Firm "${v}" not found — import or add it first` }
  }
}

async function planContacts({ ctx, db, input, add, ops, required }: P) {
  const [findFirm, contacts] = await Promise.all([
    findFirmFactory(db, ctx.tenantId),
    all<Record<string, unknown>>(db.from('contact').select('id, firm_id, full_name, role_title, phone, email, city, notes').eq('tenant_id', ctx.tenantId).is('deleted_at', null)),
  ])
  const byPhone = new Map<string, Record<string, unknown>>()
  const byEmail = new Map<string, Record<string, unknown>>()
  const byNameFirm = new Map<string, Record<string, unknown>>()
  for (const c of contacts) {
    const p = normaliseIndianMobile(c.phone as string)
    if (p.ok) byPhone.set(p.e164, c)
    if (c.email) byEmail.set(String(c.email).toLowerCase(), c)
    byNameFirm.set(`${nameKey(c.full_name as string)}|${c.firm_id ?? ''}`, c)
  }
  const labels = { full_name: 'Name', firm_id: 'Firm', role_title: 'Role', phone: 'Mobile', email: 'Email', city: 'City', notes: 'Notes' }
  const seen = new Map<string, number>()
  for (const r of input) {
    const problems = required(r)
    const name = text(r.get('full_name'), 200)
    let firmId: string | undefined
    if (r.get('firm') && !isClear(r.get('firm'))) { const f = findFirm(r.get('firm')); if ('problem' in f) problems.push(f.problem); else firmId = f.id }
    const mob = normaliseIndianMobile(r.get('phone'))
    let email: string | null | undefined
    if (r.get('email')) { if (isClear(r.get('email'))) email = null; else { const e = parseEmail(r.get('email')); if (e.ok) email = e.value; else problems.push(`Email "${r.get('email')}" doesn’t look right`) } }
    const key = mob.ok ? `p:${mob.e164}` : email ? `e:${email}` : name ? `n:${nameKey(name)}|${firmId ?? ''}` : null
    const d = dupe(seen, key, r.n); if (d) problems.push(d)
    if (problems.length) { add(r, 'problem', name ?? '(no name)', { problems }); continue }
    const existing = (mob.ok && byPhone.get(mob.e164)) || (email && byEmail.get(email)) || byNameFirm.get(`${nameKey(name!)}|${firmId ?? ''}`)
    const proposed: Record<string, unknown> = {
      full_name: name!, firm_id: firmId, role_title: opt(r.get('role_title'), 120), phone: phoneValue(r.get('phone')),
      email, city: opt(r.get('city'), 80), notes: opt(r.get('notes'), 2000),
    }
    if (existing) {
      const { values, expect, changes } = diff(labels, existing, proposed)
      if (!changes.length) { add(r, 'same', name!); continue }
      ops.push({ row: r.n, table: 'contact', op: 'update', id: existing.id as string, values, expect })
      add(r, 'update', name!, { changes })
    } else {
      ops.push({ row: r.n, table: 'contact', op: 'insert', values: Object.fromEntries(Object.entries(proposed).filter(([, v]) => v !== undefined && v !== null)) })
      add(r, 'new', name!)
    }
  }
}

// ─── Products ─────────────────────────────────────────────────────────────
async function planProducts({ ctx, db, input, add, ops, required }: P) {
  const [products, units, rates] = await Promise.all([
    all<Record<string, unknown>>(db.from('product').select('id, sku_code, name, category, unit, base_price, mrp, description, is_active, default_tax_rate_id, hsn_code, is_stocked').eq('tenant_id', ctx.tenantId).is('deleted_at', null)),
    all<{ code: string }>(db.from('product_unit').select('code').eq('tenant_id', ctx.tenantId).eq('is_active', true)),
    all<{ id: string; rate_pct: number }>(db.from('tax_rate').select('id, rate_pct').or(`tenant_id.eq.${ctx.tenantId},tenant_id.is.null`).eq('is_active', true).is('deleted_at', null)),
  ])
  const bySku = new Map(products.map((p) => [String(p.sku_code).toLowerCase(), p]))
  const labels = { name: 'Name', category: 'Category', unit: 'Unit', base_price: 'Base price', mrp: 'MRP', description: 'Description', is_active: 'Active', default_tax_rate_id: 'GST %', sku_code: 'SKU', hsn_code: 'HSN / SAC', is_stocked: 'Kept in stock' }
  const seen = new Map<string, number>()
  for (const r of input) {
    const problems = required(r)
    const warnings: string[] = []
    const sku = r.get('sku_code').slice(0, 60)
    const name = text(r.get('name'), 200)
    let unit: string | null | undefined
    if (r.get('unit')) {
      if (isClear(r.get('unit'))) unit = null
      else {
        unit = units.find((u) => u.code.toLowerCase() === r.get('unit').toLowerCase())?.code
        if (!unit) problems.push(`Unit "${r.get('unit')}" isn’t one of your units (Settings → Units)`)
      }
    }
    const money = (k: string, label: string) => {
      const v = r.get(k); if (!v) return undefined; if (isClear(v)) return null
      const a = parseAmount(v); if (!a.ok || a.value < 0) { problems.push(`${label} "${v}" isn’t a price`); return undefined }
      return a.value
    }
    const base = money('base_price', 'Base price')
    const mrp = money('mrp', 'MRP')
    if (typeof base === 'number' && typeof mrp === 'number' && mrp < base) warnings.push('MRP is below the base price')
    let taxId: string | null | undefined
    if (r.get('gst_rate')) {
      if (isClear(r.get('gst_rate'))) taxId = null
      else {
        const pct = parsePercent(r.get('gst_rate'))
        taxId = pct === null ? undefined : rates.find((t) => Number(t.rate_pct) === pct)?.id
        if (!taxId) problems.push(`GST "${r.get('gst_rate')}" isn’t one of your GST rates`)
      }
    }
    const activeCell = r.get('active')
    const active = activeCell ? parseBool(activeCell) : undefined
    if (activeCell && active === null) problems.push(`Active "${activeCell}" should be Yes or No`)
    const category = opt(r.get('category'), 40)
    let hsn: string | null | undefined
    if (r.get('hsn_code')) {
      if (isClear(r.get('hsn_code'))) hsn = null
      else {
        const h = r.get('hsn_code').replace(/\s+/g, '')
        if (/^[0-9]{4,8}$/.test(h)) hsn = h
        else problems.push(`HSN / SAC "${r.get('hsn_code')}" should be 4 to 8 digits`)
      }
    }
    const stockedCell = r.get('stocked')
    const stocked = stockedCell ? parseBool(stockedCell) : undefined
    if (stockedCell && stocked === null) problems.push(`Kept in stock "${stockedCell}" should be Yes or No`)
    const d = dupe(seen, sku ? sku.toLowerCase() : null, r.n); if (d) problems.push(d)
    const existing = sku ? bySku.get(sku.toLowerCase()) : undefined
    if (existing && existing.is_active === false && active !== true) problems.push(`${existing.sku_code} is retired — put Yes in Active to bring it back`)
    if (problems.length) { add(r, 'problem', sku || name || '(no SKU)', { problems, warnings }); continue }
    const proposed: Record<string, unknown> = {
      name: name!, category, unit, base_price: base, mrp, description: opt(r.get('description'), 2000),
      is_active: active ?? undefined, default_tax_rate_id: taxId,
      hsn_code: hsn, is_stocked: stocked ?? undefined,
    }
    const label = `${sku} · ${name}`
    if (existing) {
      const { values, expect, changes } = diff(labels, existing, proposed)
      if (!changes.length) { add(r, 'same', label, { warnings }); continue }
      ops.push({ row: r.n, table: 'product', op: 'update', id: existing.id as string, values, expect })
      add(r, 'update', label, { changes, warnings })
    } else {
      if (!unit) { add(r, 'problem', label, { problems: ['Unit is empty (needed for a new product)'] }); continue }
      const values = Object.fromEntries(Object.entries({ ...proposed, sku_code: sku, is_active: active ?? true }).filter(([, v]) => v !== undefined && v !== null))
      ops.push({ row: r.n, table: 'product', op: 'insert', values })
      add(r, 'new', label, { warnings })
    }
  }
}

// ─── Vendors ──────────────────────────────────────────────────────────────
const VENDOR_TYPES: Record<string, string> = { supplier: 'supplier', contractor: 'contractor', service: 'service', 'service provider': 'service', other: 'other' }
const MSME: Record<string, string> = { 'not msme': 'not_msme', 'not_msme': 'not_msme', no: 'not_msme', none: 'not_msme', micro: 'micro', small: 'small', medium: 'medium' }

async function planVendors({ ctx, db, input, add, ops, required }: P) {
  const vendors = await all<Record<string, unknown>>(db.from('vendor')
    .select('id, code, name, vendor_type, gstin, gst_state_code, pan, msme_status, msme_udyam_no, contact_name, phone, email, address, payment_terms_days, is_active, notes')
    .eq('tenant_id', ctx.tenantId).is('deleted_at', null))
  const byCode = new Map(vendors.map((v) => [String(v.code).toLowerCase(), v]))
  const byGstin = new Map(vendors.filter((v) => v.gstin).map((v) => [String(v.gstin).toUpperCase(), v]))
  const labels = { name: 'Name', vendor_type: 'Type', gstin: 'GSTIN', gst_state_code: 'GST state', pan: 'PAN', msme_status: 'MSME', msme_udyam_no: 'Udyam no.', contact_name: 'Contact', phone: 'Phone', email: 'Email', address: 'Address', payment_terms_days: 'Payment days', is_active: 'Active', notes: 'Notes' }
  const seen = new Map<string, number>()
  for (const r of input) {
    const problems = required(r)
    const code = r.get('code').slice(0, 40)
    const name = text(r.get('name'), 200)
    let vtype: string | undefined
    if (r.get('vendor_type')) { vtype = VENDOR_TYPES[nameKey(r.get('vendor_type'))]; if (!vtype) problems.push(`Type "${r.get('vendor_type')}" should be Supplier, Contractor, Service or Other`) }
    const gstin = r.get('gstin') && !isClear(r.get('gstin')) ? r.get('gstin').replace(/\s/g, '').toUpperCase() : r.get('gstin') ? null : undefined
    if (gstin) { const p = gstinProblem(gstin); if (p) problems.push(`GSTIN ${gstin}: ${p}`) }
    const pan = r.get('pan') && !isClear(r.get('pan')) ? r.get('pan').replace(/\s/g, '').toUpperCase() : r.get('pan') ? null : undefined
    if (pan) { const p = panProblem(pan); if (p) problems.push(`PAN ${pan}: ${p}`) }
    let msme: string | undefined
    if (r.get('msme_status')) { msme = MSME[nameKey(r.get('msme_status'))]; if (!msme) problems.push(`MSME "${r.get('msme_status')}" should be Not MSME, Micro, Small or Medium`) }
    let days: number | null | undefined
    if (r.get('payment_terms_days')) { if (isClear(r.get('payment_terms_days'))) days = null; else { const a = parseAmount(r.get('payment_terms_days')); if (!a.ok || a.value < 0 || a.value > 365 || !Number.isInteger(a.value)) problems.push(`Payment days "${r.get('payment_terms_days')}" should be a whole number of days`); else days = a.value } }
    let email: string | null | undefined
    if (r.get('email')) { if (isClear(r.get('email'))) email = null; else { const e = parseEmail(r.get('email')); if (e.ok) email = e.value; else problems.push(`Email "${r.get('email')}" doesn’t look right`) } }
    const activeCell = r.get('active'); const active = activeCell ? parseBool(activeCell) : undefined
    if (activeCell && active === null) problems.push(`Active "${activeCell}" should be Yes or No`)
    const d = dupe(seen, code ? code.toLowerCase() : null, r.n); if (d) problems.push(d)
    const existing = (code && byCode.get(code.toLowerCase())) || (gstin ? byGstin.get(gstin) : undefined)
    if (existing && code && String(existing.code).toLowerCase() !== code.toLowerCase()) problems.push(`GSTIN already belongs to vendor ${existing.code}`)
    if (problems.length) { add(r, 'problem', code || name || '(no code)', { problems }); continue }
    const proposed: Record<string, unknown> = {
      name: name!, vendor_type: vtype, gstin, gst_state_code: gstin ? gstin.slice(0, 2) : gstin === null ? null : undefined,
      pan, msme_status: msme, msme_udyam_no: opt(r.get('msme_udyam_no'), 40), contact_name: opt(r.get('contact_name'), 120),
      phone: phoneValue(r.get('phone')), email, address: opt(r.get('address'), 500), payment_terms_days: days,
      is_active: active ?? undefined, notes: opt(r.get('notes'), 2000),
    }
    const label = `${code} · ${name}`
    if (existing) {
      const { values, expect, changes } = diff(labels, existing, proposed)
      if (!changes.length) { add(r, 'same', label); continue }
      ops.push({ row: r.n, table: 'vendor', op: 'update', id: existing.id as string, values, expect })
      add(r, 'update', label, { changes })
    } else {
      const values = Object.fromEntries(Object.entries({ ...proposed, code, vendor_type: vtype ?? 'supplier', is_active: active ?? true }).filter(([, v]) => v !== undefined && v !== null))
      ops.push({ row: r.n, table: 'vendor', op: 'insert', values })
      add(r, 'new', label)
    }
  }
}

// ─── Price list entries ───────────────────────────────────────────────────
async function planPriceEntries({ ctx, db, input, add, ops, required }: P) {
  const [lists, products] = await Promise.all([
    all<{ id: string; code: string; label: string }>(db.from('price_list').select('id, code, label').eq('tenant_id', ctx.tenantId).is('deleted_at', null)),
    all<{ id: string; sku_code: string; name: string }>(db.from('product').select('id, sku_code, name').eq('tenant_id', ctx.tenantId).is('deleted_at', null)),
  ])
  const entries = lists.length ? await all<Record<string, unknown>>(db.from('price_list_entry').select('id, price_list_id, product_id, unit_price, min_qty, valid_from, valid_to').eq('tenant_id', ctx.tenantId)) : []
  const bySku = new Map(products.map((p) => [p.sku_code.toLowerCase(), p]))
  const labels = { unit_price: 'Price', valid_from: 'Valid from', valid_to: 'Valid to' }
  const seen = new Map<string, number>()
  for (const r of input) {
    const problems = required(r)
    const lk = nameKey(r.get('price_list'))
    const list = lists.find((l) => nameKey(l.code) === lk || nameKey(l.label) === lk)
    if (r.get('price_list') && !list) problems.push(`Price list "${r.get('price_list')}" not found`)
    const product = r.get('sku_code') ? bySku.get(r.get('sku_code').toLowerCase()) : undefined
    if (r.get('sku_code') && !product) problems.push(`SKU "${r.get('sku_code')}" not found — import products first`)
    const price = r.get('unit_price') ? parseAmount(r.get('unit_price')) : null
    if (price && (!price.ok || price.value < 0)) problems.push(`Price "${r.get('unit_price')}" isn’t a price`)
    const minQ = r.get('min_qty') ? parseAmount(r.get('min_qty')) : { ok: true as const, value: 0 }
    if (!minQ.ok || minQ.value < 0) problems.push(`Minimum quantity "${r.get('min_qty')}" isn’t a number`)
    const date = (k: string, label: string) => {
      const v = r.get(k); if (!v) return undefined; if (isClear(v)) return null
      const d = parseDate(v); if (!d.ok) { problems.push(`${label} "${v}" isn’t a date (use 31/03/2027)`); return undefined }
      return d.value
    }
    const from = date('valid_from', 'Valid from'); const to = date('valid_to', 'Valid to')
    if (from && to && to < from) problems.push('Valid to is before valid from')
    const mq = minQ.ok ? minQ.value : 0
    const d = dupe(seen, list && product ? `${list.id}|${product.id}|${mq}` : null, r.n); if (d) problems.push(d)
    const label = product ? `${list?.code ?? r.get('price_list')} · ${product.sku_code}${mq ? ` · from ${mq}` : ''}` : r.get('sku_code') || '(no SKU)'
    if (problems.length) { add(r, 'problem', label, { problems }); continue }
    const existing = entries.find((e) => e.price_list_id === list!.id && e.product_id === product!.id && Number(e.min_qty) === mq)
    const proposed = { unit_price: (price as { value: number }).value, valid_from: from, valid_to: to }
    if (existing) {
      const { values, expect, changes } = diff(labels, existing, proposed)
      if (!changes.length) { add(r, 'same', label); continue }
      ops.push({ row: r.n, table: 'price_list_entry', op: 'update', id: existing.id as string, values, expect })
      add(r, 'update', label, { changes })
    } else {
      ops.push({ row: r.n, table: 'price_list_entry', op: 'insert', values: Object.fromEntries(Object.entries({ price_list_id: list!.id, product_id: product!.id, min_qty: mq, ...proposed }).filter(([, v]) => v !== undefined && v !== null)) })
      add(r, 'new', label)
    }
  }
}

// ─── Opening stock ────────────────────────────────────────────────────────
async function planOpeningStock({ ctx, db, input, add, ops, required }: P) {
  const [warehouses, products, stock] = await Promise.all([
    all<{ id: string; code: string; name: string }>(db.from('warehouse').select('id, code, name').eq('tenant_id', ctx.tenantId).is('deleted_at', null).eq('is_active', true)),
    all<{ id: string; sku_code: string; name: string; unit: string | null; is_active: boolean; is_stocked: boolean }>(db.from('product').select('id, sku_code, name, unit, is_active, is_stocked').eq('tenant_id', ctx.tenantId).is('deleted_at', null)),
    all<{ warehouse_id: string; product_id: string; available_qty: number; reserved_qty: number }>(db.from('stock').select('warehouse_id, product_id, available_qty, reserved_qty').eq('tenant_id', ctx.tenantId)),
  ])
  const bySku = new Map(products.map((p) => [p.sku_code.toLowerCase(), p]))
  const seen = new Map<string, number>()
  for (const r of input) {
    const problems = required(r)
    const wk = nameKey(r.get('warehouse'))
    const wh = warehouses.find((w) => nameKey(w.code) === wk || nameKey(w.name) === wk)
    if (r.get('warehouse') && !wh) problems.push(`Warehouse "${r.get('warehouse')}" not found`)
    const product = r.get('sku_code') ? bySku.get(r.get('sku_code').toLowerCase()) : undefined
    if (r.get('sku_code') && !product) problems.push(`SKU "${r.get('sku_code')}" not found — import products first`)
    if (product && !product.is_active) problems.push(`${product.sku_code} is retired`)
    if (product && product.is_stocked === false) problems.push(`${product.sku_code} is a service item and isn’t kept in stock`)
    const q = r.get('quantity') ? parseAmount(r.get('quantity')) : null
    if (q && (!q.ok || q.value <= 0)) problems.push(`Quantity "${r.get('quantity')}" should be more than 0`)
    const lvl = (k: string, label: string) => {
      const v = r.get(k); if (!v) return undefined
      const a = parseAmount(v); if (!a.ok || a.value < 0) { problems.push(`${label} "${v}" isn’t a number`); return undefined }
      return a.value
    }
    const minL = lvl('min_level', 'Minimum level'); const maxL = lvl('max_level', 'Maximum level')
    if (minL !== undefined && maxL !== undefined && maxL < minL) problems.push('Maximum level is below the minimum')
    const d = dupe(seen, wh && product ? `${wh.id}|${product.id}` : null, r.n); if (d) problems.push(d)
    const cur = wh && product ? stock.find((s) => s.warehouse_id === wh.id && s.product_id === product.id) : undefined
    if (cur && (Number(cur.available_qty) > 0 || Number(cur.reserved_qty) > 0)) problems.push(`Already has ${Number(cur.available_qty) + Number(cur.reserved_qty)} in ${wh!.name} — use a stock adjustment`)
    const label = product && wh ? `${product.sku_code} · ${wh.code}` : r.get('sku_code') || '(no SKU)'
    if (problems.length) { add(r, 'problem', label, { problems }); continue }
    const qty = (q as { value: number }).value
    ops.push({ row: r.n, table: 'stock_movement', op: 'insert', values: { warehouse_id: wh!.id, product_id: product!.id, movement_type: 'receipt', quantity: qty, reason_code: 'opening_balance', remark: 'Opening stock (import)' } })
    if (minL !== undefined || maxL !== undefined) {
      ops.push({ row: r.n, table: 'stock', op: 'update', match: { warehouse_id: wh!.id, product_id: product!.id }, values: { ...(minL !== undefined ? { min_level: minL } : {}), ...(maxL !== undefined ? { max_level: maxL } : {}) }, record: false })
    }
    add(r, 'new', `${label} · ${qty.toLocaleString('en-IN')} ${product!.unit ?? ''}`.trim())
  }
}

// ─── Leads ────────────────────────────────────────────────────────────────
async function planLeads({ ctx, db, input, add, ops, required }: P) {
  const [findFirm, sources, staff, stage, open] = await Promise.all([
    findFirmFactory(db, ctx.tenantId),
    all<{ id: string; code: string; label: string }>(db.from('lead_source').select('id, code, label').or(`tenant_id.eq.${ctx.tenantId},tenant_id.is.null`).eq('is_active', true).is('deleted_at', null)),
    all<{ id: string }>(db.from('user_profile').select('id').eq('tenant_id', ctx.tenantId).eq('is_active', true).neq('role', 'dealer')),
    db.from('lead_stage').select('id').is('tenant_id', null).eq('stage_key', 'new').maybeSingle(),
    all<{ lead_number: string; title: string; buyer_firm_id: string | null; contact_phone_raw: string | null; current_stage: unknown }>(
      db.from('lead').select('lead_number, title, buyer_firm_id, contact_phone_raw, current_stage:current_stage_id(is_terminal)').eq('tenant_id', ctx.tenantId).is('deleted_at', null)),
  ])
  if (!stage.data) throw new Error('Lead stages are missing')
  const { data: logins } = staff.length ? await db.rpc('stab13_login_status', { p_ids: staff.map((s) => s.id) }) : { data: [] }
  const byEmail = new Map(((logins ?? []) as { id: string; email: string }[]).map((l) => [l.email.toLowerCase(), l.id]))
  const openLeads = open.filter((l) => {
    const st = (Array.isArray(l.current_stage) ? l.current_stage[0] : l.current_stage) as { is_terminal?: boolean } | null
    return !st?.is_terminal
  })
  const seen = new Map<string, number>()
  for (const r of input) {
    const problems = required(r)
    const warnings: string[] = []
    const title = text(r.get('title'), 200)
    let firmId: string | undefined
    if (r.get('firm')) { const f = findFirm(r.get('firm')); if ('problem' in f) problems.push(f.problem); else firmId = f.id }
    const mob = normaliseIndianMobile(r.get('contact_phone'))
    if (r.get('contact_phone') && !mob.ok) warnings.push('Contact mobile isn’t an Indian mobile; kept as typed')
    let email: string | undefined
    if (r.get('contact_email')) { const e = parseEmail(r.get('contact_email')); if (e.ok) email = e.value; else problems.push(`Email "${r.get('contact_email')}" doesn’t look right`) }
    let sourceId: string | undefined
    if (r.get('source')) { const k = nameKey(r.get('source')); sourceId = sources.find((s) => nameKey(s.label) === k || nameKey(s.code) === k)?.id; if (!sourceId) problems.push(`Source "${r.get('source')}" isn’t one of your lead sources`) }
    let value: number | undefined
    if (r.get('estimated_value')) { const a = parseAmount(r.get('estimated_value')); if (!a.ok || a.value < 0) problems.push(`Estimated value "${r.get('estimated_value')}" isn’t an amount`); else value = a.value }
    let close: string | undefined
    if (r.get('expected_close_at')) { const d = parseDate(r.get('expected_close_at')); if (!d.ok) problems.push(`Expected close "${r.get('expected_close_at')}" isn’t a date`); else close = d.value }
    let owner = ctx.userId
    if (r.get('owner_email')) { const o = byEmail.get(r.get('owner_email').trim().toLowerCase()); if (!o) problems.push(`No active team member with email ${r.get('owner_email')}`); else owner = o }
    if (!firmId && !text(r.get('contact_name')) && !mob.ok) problems.push('Give a firm, or a contact name and mobile')
    const phoneRaw = mob.ok ? `+${mob.e164}` : text(r.get('contact_phone'), 40)
    const key = title ? `${nameKey(title)}|${firmId ?? phoneRaw ?? ''}` : null
    const d = dupe(seen, key, r.n); if (d) problems.push(d)
    const already = title ? openLeads.find((l) => nameKey(l.title) === nameKey(title) && ((firmId && l.buyer_firm_id === firmId) || (phoneRaw && l.contact_phone_raw === phoneRaw))) : undefined
    if (already) problems.push(`Looks like open lead ${already.lead_number} already`)
    if (problems.length) { add(r, 'problem', title ?? '(no title)', { problems, warnings }); continue }
    const ref = `r${r.n}`
    ops.push({ ref, row: r.n, table: 'lead', op: 'insert', values: Object.fromEntries(Object.entries({
      title, segment: 'generic', source_id: sourceId, current_stage_id: stage.data.id, buyer_firm_id: firmId,
      contact_name_raw: text(r.get('contact_name'), 120), contact_phone_raw: phoneRaw, contact_email_raw: email,
      city: text(r.get('city'), 80), estimated_value: value, expected_close_at: close, owner_id: owner, notes: text(r.get('notes'), 2000),
    }).filter(([, v]) => v !== undefined && v !== null)) })
    ops.push({ row: r.n, table: 'lead_stage_history', op: 'insert', values: { lead_id: { $ref: ref }, to_stage_id: stage.data.id, remark: 'Imported' }, record: false })
    add(r, 'new', title!, { warnings })
  }
}

// ─── Opening receivables ──────────────────────────────────────────────────
async function planReceivables({ ctx, db, input, add, ops, required }: P) {
  const [findFirm, invoices, due] = await Promise.all([
    findFirmFactory(db, ctx.tenantId),
    all<{ invoice_number: string; external_invoice_number: string | null }>(db.from('invoice').select('invoice_number, external_invoice_number').eq('tenant_id', ctx.tenantId).is('deleted_at', null)),
    db.from('collection_stage').select('id').is('tenant_id', null).eq('stage_key', 'due').maybeSingle(),
  ])
  if (!due.data) throw new Error('Collection stages are missing')
  const taken = new Set<string>()
  for (const i of invoices) { taken.add(i.invoice_number.toLowerCase()); if (i.external_invoice_number) taken.add(i.external_invoice_number.toLowerCase()) }
  const seen = new Map<string, number>()
  for (const r of input) {
    const problems = required(r)
    let firm: { id: string; name: string } | undefined
    if (r.get('firm')) { const f = findFirm(r.get('firm')); if ('problem' in f) problems.push(f.problem); else firm = f }
    const no = r.get('invoice_no').slice(0, 40)
    if (no && taken.has(no.toLowerCase())) problems.push(`Invoice ${no} is already in the system`)
    const d = dupe(seen, no ? no.toLowerCase() : null, r.n); if (d) problems.push(d)
    const dt = (k: string, label: string) => { const v = r.get(k); if (!v) return undefined; const x = parseDate(v); if (!x.ok) { problems.push(`${label} "${v}" isn’t a date (use 15/12/2026)`); return undefined } return x.value }
    const invDate = dt('invoice_date', 'Invoice date'); const dueDate = dt('due_date', 'Due date')
    if (invDate && dueDate && dueDate < invDate) problems.push('Due date is before the invoice date')
    const amt = r.get('amount') ? parseAmount(r.get('amount')) : null
    if (amt && (!amt.ok || amt.value <= 0)) problems.push(`Amount "${r.get('amount')}" should be more than 0`)
    const rec = r.get('received') ? parseAmount(r.get('received')) : { ok: true as const, value: 0 }
    if (!rec.ok || rec.value < 0) problems.push(`Already received "${r.get('received')}" isn’t an amount`)
    const amount = amt && amt.ok ? amt.value : 0
    const received = rec.ok ? rec.value : 0
    if (amt && amt.ok && rec.ok && received >= amount) problems.push('Nothing is still owed — leave this invoice out')
    const label = `${no || '(no number)'}${firm ? ` · ${firm.name}` : ''}`
    if (problems.length) { add(r, 'problem', label, { problems }); continue }
    const ref = `r${r.n}`
    ops.push({ ref, row: r.n, table: 'invoice', op: 'insert', values: {
      buyer_firm_id: firm!.id, external_invoice_number: no, invoice_date: invDate, due_date: dueDate,
      subtotal: amount, gst_pct: 0, gst_amount: 0, total: amount, retention_pct: 0, retention_amount: 0, billed_amount: amount,
      status: 'sent', source: 'csv', notes: text(r.get('notes'), 2000) ?? 'Opening balance (import)', source_metadata: { opening_balance: true },
    } })
    ops.push({ row: r.n, table: 'collection', op: 'insert', values: { invoice_id: { $ref: ref }, current_stage_id: due.data.id } })
    if (received > 0) {
      ops.push({ row: r.n, table: 'receipt', op: 'insert', values: { invoice_id: { $ref: ref }, amount: received, payment_mode: 'other', received_at: invDate, notes: 'Received before import' } })
    }
    add(r, 'new', `${label} · ₹${(amount - received).toLocaleString('en-IN')} owed`)
  }
}

const PLANNERS: Record<ImportKind, (p: P) => Promise<void>> = {
  firms: planFirms,
  contacts: planContacts,
  products: planProducts,
  vendors: planVendors,
  price_list_entries: planPriceEntries,
  opening_stock: planOpeningStock,
  leads: planLeads,
  opening_receivables: planReceivables,
}
