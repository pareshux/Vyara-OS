'use server'

/**
 * lib/actions/units.ts — STAB-14: each company's own units (Settings → Units).
 * Capability: Platform (configuration). Owners edit; everyone reads.
 * A unit's code is what products store, so a used unit can't be renamed or
 * deleted (the database refuses) — it can be retired.
 */
import { revalidatePath } from 'next/cache'
import { createClient } from '@/lib/supabase/server'
import { createTrustedClient } from '@/lib/supabase/trusted'

async function owner() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return null
  const { data: p } = await supabase.from('user_profile').select('tenant_id, role').eq('id', user.id).single()
  if (!p) return null
  return { supabase, userId: user.id, tenantId: p.tenant_id as string, role: p.role as string }
}

export type Unit = { id: string; code: string; is_active: boolean; sort_order: number; products: number }

export async function listUnits(): Promise<{ units: Unit[]; canEdit: boolean } | { error: string }> {
  const ctx = await owner()
  if (!ctx) return { error: 'Not signed in' }
  const [{ data: units }, { data: prods }] = await Promise.all([
    ctx.supabase.from('product_unit').select('id, code, is_active, sort_order').eq('tenant_id', ctx.tenantId).order('sort_order').order('code'),
    ctx.supabase.from('product').select('unit').eq('tenant_id', ctx.tenantId).is('deleted_at', null),
  ])
  const count = new Map<string, number>()
  for (const p of prods ?? []) if (p.unit) count.set(p.unit, (count.get(p.unit) ?? 0) + 1)
  return {
    canEdit: ctx.role === 'admin',
    units: (units ?? []).map((u) => ({ ...u, products: count.get(u.code) ?? 0 })),
  }
}

async function audit(ctx: NonNullable<Awaited<ReturnType<typeof owner>>>, id: string, action: string, value: unknown) {
  await createTrustedClient().from('audit_log').insert({
    tenant_id: ctx.tenantId, entity_type: 'product_unit', entity_id: id, action, actor_id: ctx.userId, actor_role: ctx.role, new_value: value,
  })
}

export async function addUnit(code: string): Promise<{ success: true } | { error: string }> {
  const ctx = await owner()
  if (!ctx || ctx.role !== 'admin') return { error: 'Only an owner can change units' }
  const c = code.trim().replace(/\s+/g, ' ')
  if (!c || c.length > 20) return { error: 'Use 1 to 20 characters, e.g. bag, set, ltr' }
  const { data: dup } = await ctx.supabase.from('product_unit').select('id, is_active').eq('tenant_id', ctx.tenantId).ilike('code', c).maybeSingle()
  if (dup) return { error: dup.is_active ? 'You already have that unit' : 'That unit is retired — bring it back instead' }
  const { data: last } = await ctx.supabase.from('product_unit').select('sort_order').eq('tenant_id', ctx.tenantId).order('sort_order', { ascending: false }).limit(1).maybeSingle()
  const { data, error } = await ctx.supabase.from('product_unit')
    .insert({ tenant_id: ctx.tenantId, code: c, sort_order: (last?.sort_order ?? 0) + 10, created_by: ctx.userId }).select('id').single()
  if (error || !data) return { error: 'Could not add the unit. Please try again.' }
  await audit(ctx, data.id, 'unit_added', { code: c })
  revalidatePath('/admin/units')
  return { success: true }
}

export async function setUnitActive(id: string, active: boolean): Promise<{ success: true } | { error: string }> {
  const ctx = await owner()
  if (!ctx || ctx.role !== 'admin') return { error: 'Only an owner can change units' }
  const { error } = await ctx.supabase.from('product_unit').update({ is_active: active }).eq('id', id).eq('tenant_id', ctx.tenantId)
  if (error) return { error: 'Could not save. Please try again.' }
  await audit(ctx, id, active ? 'unit_restored' : 'unit_retired', { is_active: active })
  revalidatePath('/admin/units')
  return { success: true }
}

export async function deleteUnit(id: string): Promise<{ success: true } | { error: string }> {
  const ctx = await owner()
  if (!ctx || ctx.role !== 'admin') return { error: 'Only an owner can change units' }
  const { error } = await ctx.supabase.from('product_unit').delete().eq('id', id).eq('tenant_id', ctx.tenantId)
  if (error) return { error: /use/.test(error.message) ? error.message : 'Could not delete. Please try again.' }
  await audit(ctx, id, 'unit_deleted', null)
  revalidatePath('/admin/units')
  return { success: true }
}
