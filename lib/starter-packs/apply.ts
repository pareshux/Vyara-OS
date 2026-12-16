/**
 * Apply a starter pack to a company — only ever ADDS what is missing.
 * Capability: Platform (configuration) · STAB-11 (R3).
 *
 * Used by scripts/onboard-tenant.ts and by the owner's Starter pack
 * screen. Needs a service-role client (writes several owner-only and
 * server-only tables). Re-running never duplicates:
 *   - a pipeline already there (by key) keeps its own stages;
 *   - list entries (lead sources, loss reasons, payment terms, tax rates,
 *     visit outcomes) are matched by code;
 *   - approval rules are added for a document type only if it has none;
 *   - a warehouse is added only if the company has none;
 *   - units, vehicle types and fuels are matched by code; a km rate is added
 *     only for a vehicle + fuel pair with no current rate (STAB-17b);
 *   - the six standard departments (STAB-13) are added only if the company
 *     has no departments at all — an owner who shaped their own list keeps it;
 *   - a "default" flag is only set where the company has no default yet.
 * dryRun = true reports what would be added and changes nothing.
 *
 * Relative imports only, so tsx can run it from scripts/.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { starterPack, type StarterPack } from './packs'
import { STANDARD_DEPARTMENTS } from '../team/menu'

export type PackLine = { section: string; add: string[]; kept: number }
export type PackResult = { ok: true; report: PackLine[] } | { error: string }

type Db = SupabaseClient

async function codesOf(db: Db, table: string, tenantId: string): Promise<Set<string>> {
  const { data, error } = await db.from(table).select('code').eq('tenant_id', tenantId).is('deleted_at', null)
  if (error) throw new Error(`${table}: ${error.message}`)
  return new Set((data ?? []).map((r) => String(r.code).toLowerCase()))
}

async function hasDefault(db: Db, table: string, tenantId: string): Promise<boolean> {
  const { count } = await db.from(table).select('id', { count: 'exact', head: true })
    .eq('tenant_id', tenantId).eq('is_default', true).eq('is_active', true).is('deleted_at', null)
  return (count ?? 0) > 0
}

async function insert(db: Db, table: string, rows: Record<string, unknown>[]) {
  if (rows.length === 0) return
  const { error } = await db.from(table).insert(rows)
  if (error) throw new Error(`${table}: ${error.message}`)
}

export async function applyStarterPack(
  db: Db,
  tenantId: string,
  packId: string,
  opts: { dryRun?: boolean; actorId?: string | null } = {},
): Promise<PackResult> {
  const pack = starterPack(packId)
  if (!pack) return { error: `Unknown starter pack: ${packId}` }
  const dry = !!opts.dryRun
  const report: PackLine[] = []
  try {
    // Departments first, so stages can default to the Projects department.
    const depts = await departments(db, tenantId, pack, dry)
    report.push(await pipelines(db, tenantId, pack, dry, opts.actorId ?? null))
    report.push(await simpleList(db, tenantId, 'lead_source', 'Lead sources', dry,
      pack.lead_sources.map(([code, label], i) => ({ code, label, sort_order: (i + 1) * 10 }))))
    report.push(await simpleList(db, tenantId, 'lead_loss_reason', 'Reasons a lead is lost', dry,
      pack.loss_reasons.map(([code, label], i) => ({ code, label, sort_order: (i + 1) * 10 }))))
    report.push(await withDefault(db, tenantId, 'payment_term', 'Payment terms', dry,
      pack.payment_terms.map((t, i) => ({ code: t.code, label: t.label, days: t.days, sort_order: (i + 1) * 10, is_default: !!t.default }))))
    report.push(await withDefault(db, tenantId, 'tax_rate', 'GST rates', dry,
      pack.tax_rates.map((t, i) => ({ code: t.code, label: t.label, rate_pct: t.rate, sort_order: (i + 1) * 10, is_default: !!t.default }))))
    report.push(await simpleList(db, tenantId, 'visit_outcome', 'Visit outcomes', dry,
      pack.visit_outcomes.map((o, i) => ({ code: o.code, label: o.label, is_positive: o.positive, requires_followup: o.followup, sort_order: (i + 1) * 10 }))))
    report.push(await approvals(db, tenantId, pack, dry))
    report.push(await warehouse(db, tenantId, pack, dry))
    report.push(await units(db, tenantId, pack, dry))
    report.push(await travel(db, tenantId, pack, dry))
    report.push(depts)
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) }
  }
  return { ok: true, report }
}

async function simpleList(db: Db, tenantId: string, table: string, section: string, dry: boolean,
  rows: Array<Record<string, unknown> & { code: string; label: string }>): Promise<PackLine> {
  const have = await codesOf(db, table, tenantId)
  const missing = rows.filter((r) => !have.has(r.code.toLowerCase()))
  if (!dry) await insert(db, table, missing.map((r) => ({ ...r, tenant_id: tenantId })))
  return { section, add: missing.map((r) => r.label), kept: rows.length - missing.length }
}

async function withDefault(db: Db, tenantId: string, table: string, section: string, dry: boolean,
  rows: Array<Record<string, unknown> & { code: string; label: string; is_default: boolean }>): Promise<PackLine> {
  const have = await codesOf(db, table, tenantId)
  const keepDefault = await hasDefault(db, table, tenantId)
  const missing = rows.filter((r) => !have.has(r.code.toLowerCase()))
    .map((r) => ({ ...r, is_default: r.is_default && !keepDefault }))
  if (!dry) await insert(db, table, missing.map((r) => ({ ...r, tenant_id: tenantId })))
  return { section, add: missing.map((r) => (r.is_default ? `${r.label} (default)` : r.label)), kept: rows.length - missing.length }
}

async function pipelines(db: Db, tenantId: string, pack: StarterPack, dry: boolean, actorId: string | null): Promise<PackLine> {
  const add: string[] = []
  let kept = 0
  const { data: existing, error } = await db.from('pipeline').select('key, sort_order').eq('tenant_id', tenantId)
  if (error) throw new Error(`pipeline: ${error.message}`)
  let sort = Math.max(0, ...(existing ?? []).map((p) => p.sort_order as number))
  const { data: deptRows } = await db.from('department').select('key').eq('tenant_id', tenantId).eq('is_active', true)
  const activeDepts = new Set((deptRows ?? []).map((d) => d.key as string))
  for (const pl of pack.pipelines) {
    const there = (existing ?? []).some((p) => p.key === pl.key)
    const { count: stageCount } = there
      ? await db.from('pipeline_stage').select('id', { count: 'exact', head: true }).eq('tenant_id', tenantId).eq('segment', pl.key)
      : { count: 0 }
    if (there && (stageCount ?? 0) > 0) { kept++; continue }
    const subCount = pl.stages.reduce((n, s) => n + (s.substages?.length ?? 0), 0)
    add.push(`${pl.name}: ${pl.stages.map((s) => s.label).join(' → ')}${subCount ? ` (${subCount} sub-stages)` : ''}`)
    if (dry) continue
    if (!there) {
      sort += 10
      const { error: e } = await db.from('pipeline').insert({ tenant_id: tenantId, key: pl.key, name: pl.name, sort_order: sort, created_by: actorId, updated_by: actorId })
      if (e) throw new Error(`pipeline: ${e.message}`)
    }
    for (const [i, s] of pl.stages.entries()) {
      const works = s.dept && activeDepts.has(s.dept)
        ? { default_mode: 'department', default_department: s.dept } : {}
      const { data: st, error: e } = await db.from('pipeline_stage').insert({
        tenant_id: tenantId, segment: pl.key, stage_key: s.key, label: s.label, order_index: i + 1,
        sla_days: s.sla_days ?? null, is_terminal: !!s.final, starts_won_projects: !!s.won_entry, ...works,
        substages_in_order: !!s.in_order, substage_rule: s.substage_rule ?? 'remind',
      }).select('id').single()
      if (e || !st) throw new Error(`pipeline_stage: ${e?.message ?? 'insert failed'}`)
      await insert(db, 'pipeline_substage', (s.substages ?? []).map((sub, n) => ({
        tenant_id: tenantId, pipeline_stage_id: st.id, substage_key: sub.key, label: sub.label, order_index: n + 1,
        sla_days: sub.sla_days ?? null,
        ...(sub.dept && activeDepts.has(sub.dept) ? { default_mode: 'department', default_department: sub.dept } : { default_mode: 'stage' }),
      })))
      const gates = (s.gates ?? []).map((g, n) => ({
        tenant_id: tenantId, pipeline_stage_id: st.id, is_hard: g.blocking, sort_order: n + 1,
        ...('upload' in g ? { required_document_type: g.key, label: g.upload }
          : 'field' in g ? { required_field_name: g.field, label: g.label }
          : { required_document_type: g.document, label: g.label }),
      }))
      await insert(db, 'gate_requirement', gates)
    }
  }
  return { section: 'Pipelines and stages', add, kept }
}

async function approvals(db: Db, tenantId: string, pack: StarterPack, dry: boolean): Promise<PackLine> {
  const { data, error } = await db.from('approval_policy').select('entity_type').eq('tenant_id', tenantId).eq('active', true)
  if (error) throw new Error(`approval_policy: ${error.message}`)
  const covered = new Set((data ?? []).map((r) => r.entity_type as string))
  const missing = pack.approvals.filter((b) => !covered.has(b.entity_type))
  if (!dry) {
    for (const b of missing) {
      const { data: pol, error: e } = await db.from('approval_policy').insert({
        tenant_id: tenantId, entity_type: b.entity_type, name: b.name, min_amount: b.min, max_amount: b.max,
        mode: 'sequential', active: true, notes: 'Starter pack',
      }).select('id').single()
      if (e || !pol) throw new Error(`approval_policy: ${e?.message ?? 'insert failed'}`)
      await insert(db, 'approval_policy_step', b.steps.map((role, i) => ({
        tenant_id: tenantId, policy_id: pol.id, step_order: i + 1, approver_via: 'role', approver_role: role,
        label: role === 'admin' ? 'Owner' : 'Manager',
      })))
    }
  }
  return { section: 'Approval rules', add: missing.map((b) => b.name), kept: pack.approvals.length - missing.length }
}

async function warehouse(db: Db, tenantId: string, pack: StarterPack, dry: boolean): Promise<PackLine> {
  const { count } = await db.from('warehouse').select('id', { count: 'exact', head: true }).eq('tenant_id', tenantId).is('deleted_at', null)
  if ((count ?? 0) > 0) return { section: 'Warehouse', add: [], kept: 1 }
  if (!dry) {
    const { data: t } = await db.from('tenant').select('settings').eq('id', tenantId).single()
    const company = ((t?.settings as { company?: { state?: string | null; city?: string | null; address?: string | null } } | null)?.company) ?? {}
    await insert(db, 'warehouse', [{
      tenant_id: tenantId, code: pack.warehouse.code, name: pack.warehouse.name, type: 'own_plant',
      ...(company.state ? { state: company.state } : {}), city: company.city ?? null, address: company.address ?? null,
    }])
  }
  return { section: 'Warehouse', add: [pack.warehouse.name], kept: 0 }
}

async function departments(db: Db, tenantId: string, pack: StarterPack, dry: boolean): Promise<PackLine> {
  const { count } = await db.from('department').select('id', { count: 'exact', head: true }).eq('tenant_id', tenantId)
  if ((count ?? 0) > 0) return { section: 'Departments', add: [], kept: count ?? 0 }
  const all = [...STANDARD_DEPARTMENTS, ...(pack.extra_departments ?? [])]
  if (!dry) {
    await insert(db, 'department', all.map((d, i) => ({
      tenant_id: tenantId, key: d.key, name: d.name, menu: d.menu, sort_order: (i + 1) * 10,
      can_bill: 'can_bill' in d ? !!d.can_bill : false,
    })))
  }
  return { section: 'Departments', add: all.map((d) => d.name), kept: 0 }
}

async function units(db: Db, tenantId: string, pack: StarterPack, dry: boolean): Promise<PackLine> {
  const { data, error } = await db.from('product_unit').select('code, sort_order').eq('tenant_id', tenantId)
  if (error) throw new Error(`product_unit: ${error.message}`)
  const have = new Set((data ?? []).map((u) => String(u.code).toLowerCase()))
  const missing = pack.units.filter((u) => !have.has(u.toLowerCase()))
  let sort = Math.max(0, ...(data ?? []).map((u) => Number(u.sort_order) || 0))
  if (!dry) await insert(db, 'product_unit', missing.map((code) => ({ tenant_id: tenantId, code, sort_order: (sort += 10) })))
  return { section: 'Units', add: missing, kept: pack.units.length - missing.length }
}

async function travel(db: Db, tenantId: string, pack: StarterPack, dry: boolean): Promise<PackLine> {
  const add: string[] = []
  const vt = await codesOf(db, 'vehicle_type', tenantId)
  const ft = await codesOf(db, 'fuel_type', tenantId)
  const newVt = pack.travel.vehicle_types.filter(([c]) => !vt.has(c.toLowerCase()))
  const newFt = pack.travel.fuel_types.filter(([c]) => !ft.has(c.toLowerCase()))
  add.push(...newVt.map(([, l]) => l), ...newFt.map(([, l]) => l))
  if (!dry) {
    await insert(db, 'vehicle_type', newVt.map(([code, label], i) => ({ tenant_id: tenantId, code, label, sort_order: (i + 1) * 10 })))
    await insert(db, 'fuel_type', newFt.map(([code, label], i) => ({ tenant_id: tenantId, code, label, sort_order: (i + 1) * 10 })))
  }
  const [{ data: vts }, { data: fts }, { data: rates }] = await Promise.all([
    db.from('vehicle_type').select('id, code').eq('tenant_id', tenantId).is('deleted_at', null),
    db.from('fuel_type').select('id, code').eq('tenant_id', tenantId).is('deleted_at', null),
    db.from('vehicle_reimbursement_rate').select('vehicle_type_id, fuel_type_id').eq('tenant_id', tenantId).is('effective_to', null).is('deleted_at', null),
  ])
  const vId = new Map((vts ?? []).map((v) => [String(v.code).toUpperCase(), v.id as string]))
  const fId = new Map((fts ?? []).map((f) => [String(f.code).toUpperCase(), f.id as string]))
  const has = new Set((rates ?? []).map((r) => `${r.vehicle_type_id}|${r.fuel_type_id}`))
  const vLabel = new Map(pack.travel.vehicle_types); const fLabel = new Map(pack.travel.fuel_types)
  const newRates: Record<string, unknown>[] = []
  for (const r of pack.travel.rates) {
    const v = vId.get(r.vehicle); const f = fId.get(r.fuel)
    if (v && f && has.has(`${v}|${f}`)) continue
    add.push(`${vLabel.get(r.vehicle)} · ${fLabel.get(r.fuel)} ₹${r.per_km}/km`)
    if (!dry && v && f) newRates.push({ tenant_id: tenantId, vehicle_type_id: v, fuel_type_id: f, rate_per_km: r.per_km, notes: 'Starter pack — change in Settings → Km rates' })
  }
  if (!dry) await insert(db, 'vehicle_reimbursement_rate', newRates)
  return { section: 'Field travel (vehicle types, fuels, km rates)', add, kept: 0 }
}
