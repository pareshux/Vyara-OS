'use server'

/**
 * lib/actions/products.ts — STAB-17a: Settings → Products.
 * Capability: Revenue (catalog). Owners and managers add and edit products
 * one at a time (bulk changes still go through Import data). Everyone reads.
 *
 * A product is either kept in stock (goods — reserved, dispatched, counted)
 * or not (services such as installation, commissioning, AMC visits — sold on
 * quotes, orders and invoices, never reserved or dispatched). The database
 * refuses turning an item with stock into a service.
 */
import { revalidatePath } from 'next/cache'
import { createClient } from '@/lib/supabase/server'
import { createTrustedClient } from '@/lib/supabase/trusted'

async function actor() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return null
  const { data: p } = await supabase.from('user_profile').select('tenant_id, role, is_active').eq('id', user.id).single()
  if (!p || !p.is_active) return null
  return { supabase, userId: user.id, tenantId: p.tenant_id as string, role: p.role as string }
}

export type ProductRow = {
  id: string
  sku_code: string
  name: string
  category: string | null
  unit: string
  hsn_code: string | null
  base_price: number | null
  mrp: number | null
  default_tax_rate_id: string | null
  gst_pct: number | null
  is_stocked: boolean
  is_active: boolean
  description: string | null
  in_stock: number
}

export type ProductMasters = {
  units: string[]
  taxRates: Array<{ id: string; label: string; rate_pct: number; is_default: boolean }>
}

export async function listProducts(): Promise<{ products: ProductRow[]; masters: ProductMasters; canEdit: boolean } | { error: string }> {
  const ctx = await actor()
  if (!ctx) return { error: 'Not signed in' }
  const [{ data: rows }, { data: units }, { data: rates }, { data: stock }] = await Promise.all([
    ctx.supabase.from('product')
      .select('id, sku_code, name, category, unit, hsn_code, base_price, mrp, default_tax_rate_id, is_stocked, is_active, description')
      .eq('tenant_id', ctx.tenantId).is('deleted_at', null).order('name'),
    ctx.supabase.from('product_unit').select('code').eq('tenant_id', ctx.tenantId).eq('is_active', true).order('sort_order').order('code'),
    ctx.supabase.from('tax_rate').select('id, label, rate_pct, is_default')
      .or(`tenant_id.eq.${ctx.tenantId},tenant_id.is.null`).eq('is_active', true).is('deleted_at', null).order('rate_pct'),
    ctx.supabase.from('stock').select('product_id, available_qty, reserved_qty').eq('tenant_id', ctx.tenantId),
  ])
  const rateById = new Map((rates ?? []).map((r) => [r.id as string, Number(r.rate_pct)]))
  const qty = new Map<string, number>()
  for (const s of stock ?? []) qty.set(s.product_id as string, (qty.get(s.product_id as string) ?? 0) + Number(s.available_qty) + Number(s.reserved_qty))
  return {
    canEdit: ctx.role === 'admin' || ctx.role === 'manager',
    masters: {
      units: (units ?? []).map((u) => u.code as string),
      taxRates: (rates ?? []).map((r) => ({ id: r.id as string, label: (r.label as string) ?? `${r.rate_pct}%`, rate_pct: Number(r.rate_pct), is_default: !!r.is_default })),
    },
    products: (rows ?? []).map((p) => ({
      ...(p as Omit<ProductRow, 'gst_pct' | 'in_stock'>),
      base_price: p.base_price == null ? null : Number(p.base_price),
      mrp: p.mrp == null ? null : Number(p.mrp),
      gst_pct: p.default_tax_rate_id ? rateById.get(p.default_tax_rate_id as string) ?? null : null,
      in_stock: qty.get(p.id as string) ?? 0,
    })),
  }
}

export type ProductInput = {
  sku_code: string
  name: string
  category?: string | null
  unit: string
  hsn_code?: string | null
  base_price?: number | null
  mrp?: number | null
  default_tax_rate_id?: string | null
  is_stocked: boolean
  is_active?: boolean
  description?: string | null
}

function clean(input: ProductInput): { values: Record<string, unknown> } | { error: string } {
  const sku = input.sku_code.trim()
  const name = input.name.trim().replace(/\s+/g, ' ')
  if (!sku || sku.length > 60) return { error: 'SKU code is needed (up to 60 characters)' }
  if (!name || name.length > 200) return { error: 'Name is needed (up to 200 characters)' }
  const category = input.category?.trim() || 'General'
  if (category && category.length > 40) return { error: 'Category can be up to 40 characters' }
  const hsn = input.hsn_code?.replace(/\s+/g, '') || null
  if (hsn && !/^[0-9]{4,8}$/.test(hsn)) return { error: 'HSN / SAC should be 4 to 8 digits' }
  for (const [k, v] of [['Base price', input.base_price], ['MRP', input.mrp]] as const) {
    if (v != null && (!Number.isFinite(v) || v < 0 || v > 99_999_999)) return { error: `${k} isn’t a valid amount` }
  }
  if (!input.unit) return { error: 'Pick a unit' }
  return {
    values: {
      sku_code: sku, name, category, unit: input.unit, hsn_code: hsn,
      base_price: input.base_price ?? null, mrp: input.mrp ?? null,
      default_tax_rate_id: input.default_tax_rate_id || null,
      is_stocked: input.is_stocked, description: input.description?.trim() || null,
      ...(input.is_active === undefined ? {} : { is_active: input.is_active }),
    },
  }
}

function friendly(message: string): string {
  if (/duplicate key|product_tenant_id_sku_code_key/i.test(message)) return 'Another product already has that SKU code'
  if (/still has stock/i.test(message)) return message.replace(/^.*?ERROR:\s*/, '')
  if (/unit/i.test(message) && /not one of|isn.t one of|active unit/i.test(message)) return 'That unit isn’t one of your units (Settings → Units)'
  return 'Could not save the product. Please try again.'
}

async function audit(ctx: NonNullable<Awaited<ReturnType<typeof actor>>>, id: string, action: string, value: unknown) {
  await createTrustedClient().from('audit_log').insert({
    tenant_id: ctx.tenantId, entity_type: 'product', entity_id: id, action, actor_id: ctx.userId, actor_role: ctx.role, new_value: value,
  })
}

export async function createProduct(input: ProductInput): Promise<{ id: string } | { error: string }> {
  const ctx = await actor()
  if (!ctx || !['admin', 'manager'].includes(ctx.role)) return { error: 'Only owners and managers can add products' }
  const c = clean(input)
  if ('error' in c) return c
  const { data, error } = await ctx.supabase.from('product')
    .insert({ tenant_id: ctx.tenantId, ...c.values, is_active: input.is_active ?? true })
    .select('id').single()
  if (error || !data) return { error: friendly(error?.message ?? '') }
  await audit(ctx, data.id, 'product_created', c.values)
  revalidatePath('/admin/products')
  return { id: data.id as string }
}

export async function updateProduct(id: string, input: ProductInput): Promise<{ success: true } | { error: string }> {
  const ctx = await actor()
  if (!ctx || !['admin', 'manager'].includes(ctx.role)) return { error: 'Only owners and managers can change products' }
  const c = clean(input)
  if ('error' in c) return c
  const { data: before } = await ctx.supabase.from('product').select('*').eq('id', id).eq('tenant_id', ctx.tenantId).maybeSingle()
  if (!before) return { error: 'Product not found' }
  const { error } = await ctx.supabase.from('product').update({ ...c.values, updated_at: new Date().toISOString() }).eq('id', id).eq('tenant_id', ctx.tenantId)
  if (error) return { error: friendly(error.message) }
  const changed = Object.fromEntries(Object.entries(c.values).filter(([k, v]) => (before as Record<string, unknown>)[k] !== v))
  if (Object.keys(changed).length) await audit(ctx, id, 'product_updated', changed)
  revalidatePath('/admin/products')
  return { success: true }
}
