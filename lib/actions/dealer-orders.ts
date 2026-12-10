'use server'

import { revalidatePath } from 'next/cache'
import { createClient } from '@/lib/supabase/server'
import { inngest } from '@/lib/inngest/client'
import { attemptReserveOrderLines } from './reservations'

import { createTrustedClient } from '@/lib/supabase/trusted'
import { getDealerContext, type DealerContext } from '@/lib/dealer/context'

// STAB-05 (DLR-12/13): portal orders are written by server code only. The
// dealer's login can no longer insert orders or lines directly; this action
// checks the dealer is active, the products belong to the dealer's company
// and the quantities are sane, prices every line from the catalogue itself,
// then writes with the trusted client, always filtered by company.

const MAX_LINES = 100
const MAX_QTY = 1_000_000

/**
 * Ensure the dealer has a default project ("Dealer orders — {firm}"). Reuses an
 * existing one for the same firm before creating a new one, so repeated orders
 * never pile up duplicate projects.
 */
async function ensureDealerProject(
  dealer: DealerContext
): Promise<{ projectId: string; ownerId: string } | { error: string }> {
  const trusted = createTrustedClient()

  if (dealer.defaultProjectId) {
    const { data: p } = await trusted
      .from('project')
      .select('id, owner_id')
      .eq('id', dealer.defaultProjectId)
      .eq('tenant_id', dealer.tenantId)
      .is('deleted_at', null)
      .maybeSingle()
    if (p) return { projectId: p.id, ownerId: p.owner_id }
  }

  const { data: stage } = await trusted
    .from('pipeline_stage')
    .select('id')
    .eq('segment', 'dealer')
    .eq('stage_key', 'active')
    .or(`tenant_id.eq.${dealer.tenantId},tenant_id.is.null`)
    .order('tenant_id', { ascending: false, nullsFirst: false })
    .limit(1)
    .maybeSingle()
  if (!stage) return { error: 'Dealer ordering is not set up for this company yet. Please contact the sales team.' }

  // An earlier order may already have created the project without saving it on the dealer
  const { data: existing } = await trusted
    .from('project')
    .select('id, owner_id')
    .eq('tenant_id', dealer.tenantId)
    .eq('segment', 'dealer')
    .eq('buyer_firm_id', dealer.firmId)
    .is('deleted_at', null)
    .order('created_at')
    .limit(1)
    .maybeSingle()

  let projectId: string
  let ownerId: string
  if (existing) {
    projectId = existing.id
    ownerId = existing.owner_id
  } else {
    const { data: owner } = await trusted
      .from('user_profile')
      .select('id')
      .eq('tenant_id', dealer.tenantId)
      .in('role', ['admin', 'manager'])
      .eq('is_active', true)
      .order('created_at')
      .limit(1)
      .maybeSingle()
    if (!owner) return { error: 'No sales owner is set up for dealer orders yet. Please contact the sales team.' }
    const { data: project, error: pErr } = await trusted
      .from('project')
      .insert({
        tenant_id: dealer.tenantId,
        name: `Dealer orders — ${dealer.firmName}`,
        segment: 'dealer',
        current_stage_id: stage.id,
        buyer_firm_id: dealer.firmId,
        owner_id: owner.id,
        estimated_value: 0,
      })
      .select('id, owner_id')
      .single()
    if (pErr || !project) return { error: 'Could not set up your order book. Please try again.' }
    projectId = project.id
    ownerId = project.owner_id
  }

  await trusted
    .from('dealer')
    .update({ default_project_id: projectId })
    .eq('id', dealer.dealerId)
    .eq('tenant_id', dealer.tenantId)

  return { projectId, ownerId }
}

// ─── placeDealerOrder ────────────────────────────────────────────────────────

export async function placeDealerOrder(params: {
  expected_delivery_at?: string  // ISO date
  site_ref?: string              // dealer's optional PO / site reference; goes into notes
  notes?: string
  lines: Array<{ product_id: string; quantity: number }>
}): Promise<{ id: string; order_number: string } | { error: string }> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: 'Not authenticated' }
  const dealer = await getDealerContext(supabase, user.id)
  if (!dealer) return { error: 'Your dealer account is not active. Please contact the sales team.' }

  const lines = params.lines ?? []
  if (!lines.length) return { error: 'Add at least one product' }
  if (lines.length > MAX_LINES) return { error: `An order can have at most ${MAX_LINES} lines` }
  for (const l of lines) {
    if (!l.product_id || typeof l.quantity !== 'number' || !Number.isFinite(l.quantity) || l.quantity <= 0 || l.quantity > MAX_QTY) {
      return { error: 'Each line needs a product and a quantity greater than zero' }
    }
  }
  if (params.expected_delivery_at && Number.isNaN(Date.parse(params.expected_delivery_at))) {
    return { error: 'The delivery date is not valid' }
  }

  const trusted = createTrustedClient()

  // Products must belong to the dealer's company and be active; price comes from the catalogue
  const productIds = Array.from(new Set(lines.map((l) => l.product_id)))
  const { data: products } = await trusted
    .from('product')
    .select('id, sku_code, name, unit, mrp')
    .eq('tenant_id', dealer.tenantId)
    .in('id', productIds)
    .eq('is_active', true)
    .is('deleted_at', null)
  const byId = Object.fromEntries((products ?? []).map((p) => [p.id, p as { id: string; sku_code: string; name: string; unit: string; mrp: number | null }]))
  for (const l of lines) {
    if (!byId[l.product_id]) return { error: 'One of the products is no longer available. Please refresh and try again.' }
  }

  const projRes = await ensureDealerProject(dealer)
  if ('error' in projRes) return projRes

  const { data: stage } = await trusted
    .from('order_stage')
    .select('id')
    .is('tenant_id', null)
    .eq('stage_key', 'confirmed')
    .single()
  if (!stage) return { error: 'Order stages are not set up. Please contact the sales team.' }

  const combinedNotes = [
    params.site_ref ? `Site / PO ref: ${params.site_ref.trim().slice(0, 200)}` : '',
    params.notes?.trim().slice(0, 2000) ?? '',
  ].filter(Boolean).join('\n\n') || null

  // Price at the catalogue selling price (dealer-specific pricing is DLR-06, later)
  const priced = lines.map((l, i) => {
    const p = byId[l.product_id]
    const unitPrice = p.mrp ? Number(p.mrp) : 0
    return { l, p, i, unitPrice, lineTotal: Math.round(l.quantity * unitPrice * 100) / 100 }
  })
  const totalValue = priced.reduce((sum, x) => sum + x.lineTotal, 0)

  const { data: order, error: oErr } = await trusted
    .from('sales_order')
    .insert({
      tenant_id: dealer.tenantId,
      project_id: projRes.projectId,
      quote_id: null,
      buyer_firm_id: dealer.firmId,
      current_stage_id: stage.id,
      expected_delivery_at: params.expected_delivery_at ?? null,
      value: totalValue,
      notes: combinedNotes,
      owner_id: projRes.ownerId,
      created_by: user.id,
      updated_by: user.id,
      created_via: 'dealer_portal',
    })
    .select('id, order_number')
    .single()
  if (oErr || !order) return { error: 'Could not place the order. Please try again.' }

  const { error: lErr } = await trusted.from('sales_order_line').insert(
    priced.map(({ l, p, i, unitPrice, lineTotal }) => ({
      tenant_id: dealer.tenantId,
      sales_order_id: order.id,
      product_id: l.product_id,
      product_name: p.name,
      sku_code: p.sku_code,
      unit: p.unit,
      quantity: l.quantity,
      unit_price: unitPrice,
      line_total: lineTotal,
      sort_order: i,
    }))
  )
  if (lErr) {
    // Don't leave a header without lines behind
    await trusted.from('sales_order').update({ deleted_at: new Date().toISOString() }).eq('id', order.id).eq('tenant_id', dealer.tenantId)
    return { error: 'Could not place the order. Please try again.' }
  }

  await trusted.from('sales_order_stage_history').insert({
    tenant_id: dealer.tenantId,
    sales_order_id: order.id,
    from_stage_id: null,
    to_stage_id: stage.id,
    actor_id: user.id,
    remark: 'Order placed via dealer portal',
  })

  try {
    await inngest.send({
      name: 'order.created',
      data: { order_id: order.id, quote_id: '' },
    })
  } catch (e) { console.warn('inngest.send(order.created/dealer) failed (non-fatal):', e) }

  try {
    await attemptReserveOrderLines(order.id)
  } catch (e) { console.warn('attemptReserveOrderLines failed (non-fatal):', e) }

  revalidatePath('/dealer-portal/orders')
  revalidatePath('/dealer-portal/dashboard')
  revalidatePath('/orders')  // internal team should see the new order too
  return { id: order.id, order_number: order.order_number as string }
}
