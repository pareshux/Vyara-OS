// Capability: Revenue (projects) + Field Operations + Delivery (read only) — STAB-24/25.
//
// One assembled object per running site for the owner's Sites page and the
// site diary: where the job is, who reported today, people on site, what is
// blocked and on whom, material bought → in store → sent to site → used,
// and billed against the order. Reads only, through the login's own access
// (row security decides what a person sees). The list of running sites comes
// from stab24_running_sites (server only) for the person's own company.
import { requestClient, requestUser } from '@/lib/supabase/request'
import { createTrustedClient } from '@/lib/supabase/trusted'
import { signImages } from '@/lib/attachments/sign'
import { captureError } from '@/lib/observability/capture'
import { addDays, daysBetween, istDate, todayIST } from '@/lib/dates/ist'
import { BLOCK_REASON_LABEL, type BlockReason } from '@/lib/stage-work/rules'

export type SiteMaterialLine = { kind: 'received' | 'used'; item: string; qty: number; unit: string | null; product_id: string | null }

export type SiteReport = {
  id: string
  project_id: string
  report_date: string
  reporter_id: string
  reporter_name: string | null
  work_done: string
  people_on_site: number | null
  tomorrow_plan: string | null
  holdup: string | null
  photos: Array<{ id: string; url: string | null; title: string | null }>
  materials: SiteMaterialLine[]
  updated_at: string
}

export type SiteBlock = {
  label: string
  reason: string
  note: string | null
  waiting_on: string | null
  since: string | null
  days: number
}

export type MaterialRow = {
  key: string
  item: string
  unit: string | null
  product_id: string | null
  /** Customer order (scope) */
  order: number
  /** Bought from vendors (purchase orders) */
  bought: number
  /** Received in store from vendors */
  in_store: number
  /** Sent to site (dispatches that left) */
  sent: number
  /** Reported received at site */
  received_site: number
  /** Reported used on site */
  used: number
  used_on_day: number
  at_site: number
  to_send: number
  due_from_vendor: number
}

export type SiteSummary = {
  id: string
  name: string
  short: string
  city: string | null
  owner: string | null
  stage: { label: string | null; no: number | null; total: number | null }
  reports: SiteReport[]
  people: number | null
  last_report: string | null
  blocks: SiteBlock[]
  material: {
    items: number
    bought_value: number
    due_from_vendor: number
    to_send: number
    used_on_day: number
  }
  /** Billed is before GST (like the order value); received is what came in. */
  money: { order_value: number; billed: number; received: number }
}

const one = <T,>(v: T | T[] | null | undefined): T | null => (Array.isArray(v) ? v[0] ?? null : v ?? null)
const n = (v: unknown) => { const x = Number(v ?? 0); return Number.isFinite(x) ? x : 0 }
const norm = (s: string | null | undefined) => (s ?? '').toLowerCase().replace(/\s+/g, ' ').trim()
const shortName = (name: string) => name.split(' — ')[0].split(', ')[0]
const PO_LIVE = ['approved', 'sent', 'partly_received', 'received', 'closed']

type Ctx = { tenantId: string; day: string }

async function context(dayIn?: string | null): Promise<Ctx | null> {
  const user = await requestUser()
  if (!user) return null
  const supabase = await requestClient()
  const { data: me } = await supabase.from('user_profile').select('tenant_id').eq('id', user.id).maybeSingle()
  if (!me?.tenant_id) return null
  const today = todayIST()
  const day = dayIn && /^\d{4}-\d{2}-\d{2}$/.test(dayIn) && dayIn <= today ? dayIn : today
  return { tenantId: me.tenant_id as string, day }
}

/** Running sites for the company on a day (ids). */
async function runningIds(ctx: Ctx): Promise<string[]> {
  const { data, error } = await createTrustedClient().rpc('stab24_running_sites', { p_tenant: ctx.tenantId, p_day: ctx.day })
  if (error) { captureError(error, { action_name: 'sites.running' }); return [] }
  return ((data ?? []) as Array<string | { stab24_running_sites: string }>).map((r) => (typeof r === 'string' ? r : r.stab24_running_sites))
}

async function assemble(ctx: Ctx, ids: string[], opts: { reportsFrom: string; withMaterialRows: boolean }) {
  const supabase = await requestClient()
  if (ids.length === 0) return { sites: [] as SiteSummary[], reportsBySite: new Map<string, SiteReport[]>(), rows: new Map<string, MaterialRow[]>() }

  const [projQ, stagesQ, worksQ, reportsQ, matQ, poQ, soQ, dispQ, invQ, deptQ] = await Promise.all([
    supabase.from('project').select('id, name, city, segment, current_stage_id, order_value, owner:owner_id(full_name)')
      .in('id', ids).is('deleted_at', null),
    supabase.from('pipeline_stage').select('id, segment, stage_key, label, order_index, is_active').eq('tenant_id', ctx.tenantId),
    supabase.from('project_stage_work')
      .select('id, project_id, pipeline_stage_id, pipeline_substage_id, status, block_reason, block_note, blocked_since, waiting_on_kind, waiting_on_department, waiting_on:waiting_on_user_id(full_name), stage:pipeline_stage_id(label), substage:pipeline_substage_id(label)')
      .in('project_id', ids).eq('status', 'blocked'),
    supabase.from('site_report')
      .select('id, project_id, report_date, reporter_id, reporter_name, work_done, people_on_site, tomorrow_plan, holdup, photo_ids, updated_at')
      .in('project_id', ids).gte('report_date', opts.reportsFrom).lte('report_date', ctx.day)
      .order('report_date', { ascending: false }).order('updated_at', { ascending: false }).limit(1000),
    supabase.from('site_report_material').select('report_id, project_id, report_date, kind, product_id, item, qty, unit, sort_order')
      .in('project_id', ids).lte('report_date', ctx.day).limit(5000),
    supabase.from('purchase_order').select('id, project_id, status, total, lines:purchase_order_line(product_id, description, unit, quantity, qty_received)')
      .in('project_id', ids).is('deleted_at', null).in('status', PO_LIVE),
    supabase.from('sales_order').select('id, project_id, value, lines:sales_order_line(id, product_id, product_name, unit, quantity)')
      .in('project_id', ids).is('deleted_at', null),
    supabase.from('dispatch').select('id, project_id, dispatched_at, stage:current_stage_id(stage_key), lines:dispatch_line(product_name, unit, quantity, sales_order_line_id)')
      .in('project_id', ids).is('deleted_at', null).not('dispatched_at', 'is', null),
    supabase.from('invoice').select('project_id, subtotal, total, paid_amount, status').in('project_id', ids).is('deleted_at', null),
    supabase.from('department').select('key, name').eq('tenant_id', ctx.tenantId),
  ])
  for (const [k, q] of Object.entries({ projQ, worksQ, reportsQ, matQ, poQ, soQ, dispQ, invQ })) {
    if (q.error) captureError(q.error, { action_name: `sites.${k}` })
  }

  const deptName = new Map(((deptQ.data ?? []) as Array<{ key: string; name: string }>).map((d) => [d.key, d.name]))
  const stagesBySeg = new Map<string, Array<{ id: string; label: string }>>()
  for (const s of (stagesQ.data ?? []).filter((x) => x.is_active && x.stage_key !== 'lost').sort((a, b) => a.order_index - b.order_index)) {
    const list = stagesBySeg.get(s.segment as string) ?? []
    list.push({ id: s.id as string, label: s.label as string })
    stagesBySeg.set(s.segment as string, list)
  }

  // Materials reported per report, and per site in total.
  type MatRow = { report_id: string; project_id: string; report_date: string; kind: 'received' | 'used'; product_id: string | null; item: string; qty: number; unit: string | null; sort_order: number }
  const mats = (matQ.data ?? []) as MatRow[]
  const matsByReport = new Map<string, MatRow[]>()
  for (const m of mats) { const l = matsByReport.get(m.report_id) ?? []; l.push(m); matsByReport.set(m.report_id, l) }

  // Reports, with photos signed in one call.
  type RepRow = Omit<SiteReport, 'photos' | 'materials'> & { photo_ids: string[] | null }
  const reps = (reportsQ.data ?? []) as RepRow[]
  const photoIds = Array.from(new Set(reps.filter((r) => r.report_date === ctx.day || opts.withMaterialRows).flatMap((r) => r.photo_ids ?? [])))
  const photoMap = new Map<string, { id: string; url: string | null; title: string | null }>()
  if (photoIds.length) {
    const { data: atts } = await supabase.from('attachment').select('id, storage_path, mime_type, kind, title').in('id', photoIds).is('deleted_at', null)
    const urls = await signImages(supabase, (atts ?? []) as Array<{ id: string; storage_path: string; mime_type: string; kind: string }>)
    for (const a of atts ?? []) photoMap.set(a.id as string, { id: a.id as string, url: urls.get(a.id as string) ?? null, title: (a.title as string | null) ?? null })
  }
  const reportsBySite = new Map<string, SiteReport[]>()
  for (const r of reps) {
    const rep: SiteReport = {
      id: r.id, project_id: r.project_id, report_date: r.report_date, reporter_id: r.reporter_id, reporter_name: r.reporter_name,
      work_done: r.work_done, people_on_site: r.people_on_site, tomorrow_plan: r.tomorrow_plan, holdup: r.holdup, updated_at: r.updated_at,
      photos: (r.photo_ids ?? []).map((id) => photoMap.get(id)).filter((x): x is NonNullable<typeof x> => !!x),
      materials: (matsByReport.get(r.id) ?? []).sort((a, b) => a.sort_order - b.sort_order)
        .map((m) => ({ kind: m.kind, item: m.item, qty: n(m.qty), unit: m.unit, product_id: m.product_id })),
    }
    const l = reportsBySite.get(r.project_id) ?? []; l.push(rep); reportsBySite.set(r.project_id, l)
  }

  // Item-by-item material per site.
  const soLineProduct = new Map<string, string | null>()
  for (const so of soQ.data ?? []) for (const l of (so.lines ?? []) as Array<{ id: string; product_id: string | null }>) soLineProduct.set(l.id, l.product_id)
  const rowsBySite = new Map<string, Map<string, MaterialRow>>()
  const nameToKey = new Map<string, string>() // per site: normalised name → key
  const row = (site: string, productId: string | null, name: string, unit: string | null): MaterialRow => {
    let m = rowsBySite.get(site); if (!m) { m = new Map(); rowsBySite.set(site, m) }
    const byName = `${site}|${norm(name)}`
    const key = productId ? `p:${productId}` : nameToKey.get(byName) ?? `n:${norm(name)}`
    if (productId) nameToKey.set(byName, key)
    let r = m.get(key)
    if (!r) {
      r = { key, item: name || 'Item', unit, product_id: productId, order: 0, bought: 0, in_store: 0, sent: 0, received_site: 0, used: 0, used_on_day: 0, at_site: 0, to_send: 0, due_from_vendor: 0 }
      m.set(key, r)
    }
    if (!r.unit && unit) r.unit = unit
    return r
  }
  // Order lines first so product ids anchor names used later.
  for (const so of soQ.data ?? []) for (const l of (so.lines ?? []) as Array<{ product_id: string | null; product_name: string; unit: string | null; quantity: number }>) {
    row(so.project_id as string, l.product_id, l.product_name, l.unit).order += n(l.quantity)
  }
  for (const po of poQ.data ?? []) for (const l of (po.lines ?? []) as Array<{ product_id: string | null; description: string; unit: string | null; quantity: number; qty_received: number }>) {
    const r = row(po.project_id as string, l.product_id, l.description, l.unit)
    r.bought += n(l.quantity); r.in_store += n(l.qty_received)
  }
  for (const d of dispQ.data ?? []) {
    if (one(d.stage as unknown as { stage_key: string } | null)?.stage_key === 'cancelled') continue
    for (const l of (d.lines ?? []) as Array<{ product_name: string; unit: string | null; quantity: number; sales_order_line_id: string | null }>) {
      row(d.project_id as string, l.sales_order_line_id ? soLineProduct.get(l.sales_order_line_id) ?? null : null, l.product_name, l.unit).sent += n(l.quantity)
    }
  }
  for (const m of mats) {
    const r = row(m.project_id, m.product_id, m.item, m.unit)
    if (m.kind === 'received') r.received_site += n(m.qty)
    else { r.used += n(m.qty); if (m.report_date === ctx.day) r.used_on_day += n(m.qty) }
  }
  const rows = new Map<string, MaterialRow[]>()
  for (const [site, m] of rowsBySite) {
    const list = Array.from(m.values()).map((r) => {
      const atSite = Math.max(r.sent, r.received_site) - r.used
      return { ...r, at_site: Math.round(atSite * 1000) / 1000, to_send: Math.max(0, r.order - r.sent), due_from_vendor: Math.max(0, r.bought - r.in_store) }
    }).sort((a, b) => a.item.localeCompare(b.item))
    rows.set(site, list)
  }

  // Blocks per site (a stage blocked because of its sub-stage shows once, as the sub-stage).
  type WorkRow = { project_id: string; pipeline_stage_id: string; pipeline_substage_id: string | null; block_reason: string | null; block_note: string | null; blocked_since: string | null; waiting_on_kind: string | null; waiting_on_department: string | null; waiting_on: unknown; stage: unknown; substage: unknown }
  const works = (worksQ.data ?? []) as WorkRow[]
  const blocksBySite = new Map<string, SiteBlock[]>()
  for (const w of works) {
    if (!w.pipeline_substage_id && works.some((x) => x.project_id === w.project_id && x.pipeline_stage_id === w.pipeline_stage_id && x.pipeline_substage_id)) continue
    const who = w.waiting_on_kind === 'colleague' ? one(w.waiting_on as { full_name: string } | null)?.full_name ?? null
      : w.waiting_on_kind === 'department' ? deptName.get(w.waiting_on_department ?? '') ?? w.waiting_on_department
      : w.waiting_on_kind === 'customer' ? 'the customer'
      : w.waiting_on_kind === 'supplier' ? 'a supplier' : null
    const since = w.blocked_since ? istDate(w.blocked_since) : null
    const b: SiteBlock = {
      label: one(w.substage as { label: string } | null)?.label ?? one(w.stage as { label: string } | null)?.label ?? 'A stage',
      reason: BLOCK_REASON_LABEL[w.block_reason as BlockReason] ?? 'Blocked',
      note: w.block_note, waiting_on: who, since, days: since ? Math.max(0, daysBetween(since, ctx.day)) : 0,
    }
    const l = blocksBySite.get(w.project_id) ?? []; l.push(b); blocksBySite.set(w.project_id, l)
  }

  const money = new Map<string, { billed: number; received: number }>()
  for (const i of invQ.data ?? []) {
    if (['draft', 'cancelled'].includes(i.status as string)) continue
    const m = money.get(i.project_id as string) ?? { billed: 0, received: 0 }
    m.billed += n(i.subtotal ?? i.total); m.received += n(i.paid_amount); money.set(i.project_id as string, m)
  }
  const soValue = new Map<string, number>()
  for (const so of soQ.data ?? []) soValue.set(so.project_id as string, (soValue.get(so.project_id as string) ?? 0) + n(so.value))
  const poValue = new Map<string, number>()
  for (const po of poQ.data ?? []) poValue.set(po.project_id as string, (poValue.get(po.project_id as string) ?? 0) + n(po.total))

  const sites: SiteSummary[] = (projQ.data ?? []).map((p) => {
    const stages = stagesBySeg.get(p.segment as string) ?? []
    const idx = stages.findIndex((s) => s.id === p.current_stage_id)
    const all = reportsBySite.get(p.id as string) ?? []
    const today = all.filter((r) => r.report_date === ctx.day)
    const people = today.some((r) => r.people_on_site != null) ? today.reduce((s, r) => s + (r.people_on_site ?? 0), 0) : null
    const mrows = rows.get(p.id as string) ?? []
    return {
      id: p.id as string,
      name: p.name as string,
      short: shortName(p.name as string),
      city: (p.city as string | null) ?? null,
      owner: one(p.owner as unknown as { full_name: string } | null)?.full_name ?? null,
      stage: { label: idx >= 0 ? stages[idx].label : null, no: idx >= 0 ? idx + 1 : null, total: stages.length || null },
      reports: today,
      people,
      last_report: all[0]?.report_date ?? null,
      blocks: (blocksBySite.get(p.id as string) ?? []).sort((a, b) => b.days - a.days),
      material: {
        items: mrows.length,
        bought_value: poValue.get(p.id as string) ?? 0,
        due_from_vendor: mrows.filter((r) => r.due_from_vendor > 0).length,
        to_send: mrows.filter((r) => r.to_send > 0).length,
        used_on_day: mrows.filter((r) => r.used_on_day > 0).length,
      },
      money: {
        order_value: n(p.order_value) || soValue.get(p.id as string) || 0,
        billed: money.get(p.id as string)?.billed ?? 0,
        received: money.get(p.id as string)?.received ?? 0,
      },
    }
  })
  return { sites, reportsBySite, rows }
}

/** Every running site on a day — the owner's Sites page. */
export async function getSitesOverview(dayIn?: string | null): Promise<{ day: string; sites: SiteSummary[] } | null> {
  const ctx = await context(dayIn)
  if (!ctx) return null
  const ids = await runningIds(ctx)
  const { sites } = await assemble(ctx, ids, { reportsFrom: addDays(ctx.day, -13), withMaterialRows: false })
  // Sites with no report and something blocked first, then no report, then the rest.
  const rank = (s: SiteSummary) => (s.reports.length === 0 ? 0 : 2) + (s.blocks.length ? 0 : 1)
  sites.sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name))
  return { day: ctx.day, sites }
}

export type SiteDiary = {
  day: string
  site: SiteSummary
  running: boolean
  /** Last 14 days, oldest first: reports and people per day. */
  days: Array<{ date: string; reports: number; people: number | null; names: string[] }>
  /** What was planned for this day in the previous day's reports. */
  planned: Array<{ who: string | null; text: string }>
  /** The 7 days before, newest first (reports only). */
  earlier: SiteReport[]
  materials: MaterialRow[]
}

/** One site's diary for a day. */
export async function getSiteDiary(projectId: string, dayIn?: string | null): Promise<SiteDiary | null> {
  const ctx = await context(dayIn)
  if (!ctx) return null
  const ids = await runningIds(ctx)
  const { sites, reportsBySite, rows } = await assemble(ctx, [projectId], { reportsFrom: addDays(ctx.day, -13), withMaterialRows: true })
  const site = sites[0]
  if (!site) return null
  const all = reportsBySite.get(projectId) ?? []
  const days: SiteDiary['days'] = []
  for (let i = 13; i >= 0; i--) {
    const d = addDays(ctx.day, -i)
    const rs = all.filter((r) => r.report_date === d)
    days.push({
      date: d, reports: rs.length,
      people: rs.some((r) => r.people_on_site != null) ? rs.reduce((s, r) => s + (r.people_on_site ?? 0), 0) : null,
      names: rs.map((r) => r.reporter_name ?? 'Someone'),
    })
  }
  const prev = addDays(ctx.day, -1)
  return {
    day: ctx.day,
    site,
    running: ids.includes(projectId),
    days,
    planned: all.filter((r) => r.report_date === prev && r.tomorrow_plan).map((r) => ({ who: r.reporter_name, text: r.tomorrow_plan as string })),
    earlier: all.filter((r) => r.report_date < ctx.day && r.report_date >= addDays(ctx.day, -7)),
    materials: rows.get(projectId) ?? [],
  }
}

/** The report form: sites to choose from, and today's report if one is saved. */
export async function getReportForm(projectId: string | null, dayIn?: string | null) {
  const ctx = await context(dayIn)
  const user = await requestUser()
  if (!ctx || !user) return null
  const supabase = await requestClient()
  const ids = await runningIds(ctx)
  const [{ data: projects }, { data: mine }] = await Promise.all([
    ids.length ? supabase.from('project').select('id, name').in('id', ids).is('deleted_at', null).order('name') : Promise.resolve({ data: [] as Array<{ id: string; name: string }> }),
    // Sites the person works on: their open stage work, or a report in the last 14 days.
    supabase.from('project_stage_work').select('project_id').eq('responsible_id', user.id).in('status', ['not_started', 'in_progress', 'blocked', 'reopened']),
  ])
  const { data: recent } = await supabase.from('site_report').select('project_id').eq('reporter_id', user.id).gte('report_date', addDays(ctx.day, -14))
  const mineIds = new Set([...(mine ?? []), ...(recent ?? [])].map((r) => r.project_id as string))
  const list = ((projects ?? []) as Array<{ id: string; name: string }>).map((p) => ({ id: p.id, name: p.name, mine: mineIds.has(p.id) }))
    .sort((a, b) => Number(b.mine) - Number(a.mine) || a.name.localeCompare(b.name))
  const pid = projectId && list.some((p) => p.id === projectId) ? projectId : list.find((p) => p.mine)?.id ?? list[0]?.id ?? null
  if (!pid) return { day: ctx.day, sites: list, projectId: null, existing: null, items: [], blocks: [] as SiteBlock[] }

  const { sites, reportsBySite, rows } = await assemble(ctx, [pid], { reportsFrom: ctx.day, withMaterialRows: true })
  const existing = (reportsBySite.get(pid) ?? []).find((r) => r.reporter_id === user.id && r.report_date === ctx.day) ?? null
  const items = (rows.get(pid) ?? []).map((r) => ({ item: r.item, unit: r.unit, product_id: r.product_id }))
  return { day: ctx.day, sites: list, projectId: pid, existing, items, blocks: sites[0]?.blocks ?? [] }
}

/** Dashboard: the person's own running sites and whether today's report is in. */
export async function getMySitesToday(): Promise<Array<{ id: string; name: string; sent: boolean }>> {
  const ctx = await context(null)
  const user = await requestUser()
  if (!ctx || !user) return []
  const supabase = await requestClient()
  const ids = await runningIds(ctx)
  if (!ids.length) return []
  const [{ data: work }, { data: recent }] = await Promise.all([
    supabase.from('project_stage_work').select('project_id').eq('responsible_id', user.id).in('project_id', ids)
      .in('status', ['not_started', 'in_progress', 'blocked', 'reopened']),
    supabase.from('site_report').select('project_id, report_date').eq('reporter_id', user.id).in('project_id', ids).gte('report_date', addDays(ctx.day, -14)),
  ])
  const mine = new Set([...(work ?? []), ...(recent ?? [])].map((r) => r.project_id as string))
  if (!mine.size) return []
  const sentToday = new Set((recent ?? []).filter((r) => r.report_date === ctx.day).map((r) => r.project_id as string))
  const { data: projects } = await supabase.from('project').select('id, name').in('id', [...mine]).is('deleted_at', null).order('name')
  return (projects ?? []).map((p) => ({ id: p.id as string, name: shortName(p.name as string), sent: sentToday.has(p.id as string) }))
}
