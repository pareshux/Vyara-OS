'use server'

import { revalidatePath } from 'next/cache'
import { createClient } from '@/lib/supabase/server'
import { createTrustedClient } from '@/lib/supabase/trusted'

async function getActorContext() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return null
  const { data: profile } = await supabase
    .from('user_profile')
    .select('tenant_id, role')
    .eq('id', user.id)
    .single()
  if (!profile) return null
  return { supabase, userId: user.id, tenantId: profile.tenant_id, role: profile.role }
}

export type AdjustmentType = 'damage' | 'count_diff' | 'correction' | 'opening_balance' | 'other'

export async function requestAdjustment(params: {
  warehouse_id: string
  product_id: string
  adjustment_type: AdjustmentType
  quantity_delta: number   // signed: positive = add, negative = remove
  reason: string
  estimated_value?: number  // ₹ value for threshold check
}): Promise<{ id: string; status: string } | { error: string }> {
  const ctx = await getActorContext()
  if (!ctx) return { error: 'Not authenticated' }
  const { supabase, userId, tenantId, role } = ctx

  if (params.quantity_delta === 0) return { error: 'Quantity delta cannot be zero' }
  if (!params.reason?.trim()) return { error: 'Reason is required' }

  // STAB-04c (STK-12): a manager's own adjustment applies straight away; anyone
  // else's always waits for a manager. (Before, a rep could skip approval by
  // leaving the ₹ value empty or low — the value comes from the browser.)
  const isManager = role === 'manager' || role === 'admin'
  const nowIso = new Date().toISOString()
  let adj: { id: string; status: string }

  if (isManager) {
    // Approval fields and the stock movement are written by server code only.
    const trusted = createTrustedClient()
    const { data, error } = await trusted
      .from('stock_adjustment')
      .insert({
        tenant_id: tenantId,
        warehouse_id: params.warehouse_id,
        product_id: params.product_id,
        adjustment_type: params.adjustment_type,
        quantity_delta: params.quantity_delta,
        estimated_value: params.estimated_value ?? null,
        reason: params.reason.trim(),
        status: 'auto_approved',
        requested_by: userId,
        approved_by: userId,
        approved_at: nowIso,
      })
      .select('id, status')
      .single()
    if (error || !data) return { error: error?.message ?? 'Could not save the adjustment' }
    adj = data
    const movErr = await applyAdjustmentMovement(adj.id, tenantId, userId, params)
    if (movErr) {
      await trusted.from('stock_adjustment').delete().eq('id', adj.id).eq('tenant_id', tenantId)
      return { error: movErr }
    }
  } else {
    const { data, error } = await supabase
      .from('stock_adjustment')
      .insert({
        tenant_id: tenantId,
        warehouse_id: params.warehouse_id,
        product_id: params.product_id,
        adjustment_type: params.adjustment_type,
        quantity_delta: params.quantity_delta,
        estimated_value: params.estimated_value ?? null,
        reason: params.reason.trim(),
        status: 'pending',
        requested_by: userId,
      })
      .select('id, status')
      .single()
    if (error || !data) return { error: error?.message ?? 'Could not save the adjustment' }
    adj = data
    // Create approval task for manager
    await supabase.from('task').insert({
      tenant_id: tenantId,
      type: 'stock_adjustment_approval',
      title: `Approve stock adjustment (${params.adjustment_type}, ${params.quantity_delta > 0 ? '+' : ''}${params.quantity_delta})`,
      description: params.reason.trim(),
      priority: 'high',
      source_entity_type: 'stock_adjustment',
      source_entity_id: adj.id,
    })
  }
  revalidatePath('/inventory')
  revalidatePath('/inventory/adjustments')
  revalidatePath(`/warehouses/${params.warehouse_id}`)
  return adj
}

async function applyAdjustmentMovement(
  adjustmentId: string,
  tenantId: string,
  actorId: string,
  params: {
    warehouse_id: string
    product_id: string
    quantity_delta: number
    adjustment_type: string
    reason: string
  }
): Promise<string | null> {
  const trusted = createTrustedClient()
  const movementType = params.quantity_delta > 0 ? 'adjustment_plus' : 'adjustment_minus'
  const qty = Math.abs(params.quantity_delta)

  const { data: mov, error } = await trusted
    .from('stock_movement')
    .insert({
      tenant_id: tenantId,
      warehouse_id: params.warehouse_id,
      product_id: params.product_id,
      movement_type: movementType,
      quantity: qty,
      reason_code: params.adjustment_type,
      related_entity_type: 'stock_adjustment',
      related_entity_id: adjustmentId,
      actor_id: actorId,
      remark: params.reason,
    })
    .select('id')
    .single()
  if (error || !mov) {
    const m = error?.message ?? 'Stock movement failed'
    return /stock_available_qty_check|available_qty|negative/i.test(m)
      ? 'Not enough stock for this adjustment any more — stock has changed since it was requested'
      : m
  }

  await trusted.from('stock_adjustment').update({ movement_id: mov.id }).eq('id', adjustmentId).eq('tenant_id', tenantId)
  return null
}

export async function approveAdjustment(adjustmentId: string): Promise<{ success: true } | { error: string }> {
  const ctx = await getActorContext()
  if (!ctx) return { error: 'Not authenticated' }
  const { supabase, userId, tenantId, role } = ctx
  if (role !== 'manager' && role !== 'admin') return { error: 'Only managers can approve adjustments' }

  const { data: adj } = await supabase
    .from('stock_adjustment')
    .select('warehouse_id, product_id, quantity_delta, adjustment_type, reason, status')
    .eq('id', adjustmentId)
    .eq('tenant_id', tenantId)
    .single()
  if (!adj) return { error: 'Adjustment not found' }
  if (adj.status !== 'pending') return { error: `Cannot approve a ${adj.status} adjustment` }

  // STAB-04c (STK-13): claim the adjustment first (pending → approved only
  // once, so a double click can't apply it twice), apply the stock change, and
  // put it back to pending if the stock change fails so it can be retried.
  const trusted = createTrustedClient()
  const { data: claimed } = await trusted
    .from('stock_adjustment')
    .update({ status: 'approved', approved_by: userId, approved_at: new Date().toISOString() })
    .eq('id', adjustmentId)
    .eq('tenant_id', tenantId)
    .eq('status', 'pending')
    .select('id')
  if (!claimed || claimed.length === 0) return { error: 'This adjustment was already decided' }

  const movErr = await applyAdjustmentMovement(adjustmentId, tenantId, userId, adj as Parameters<typeof applyAdjustmentMovement>[3])
  if (movErr) {
    await trusted
      .from('stock_adjustment')
      .update({ status: 'pending', approved_by: null, approved_at: null })
      .eq('id', adjustmentId)
      .eq('tenant_id', tenantId)
    return { error: movErr }
  }

  // Mark related task as done
  await supabase
    .from('task')
    .update({ is_done: true, done_at: new Date().toISOString() })
    .eq('source_entity_type', 'stock_adjustment')
    .eq('source_entity_id', adjustmentId)
    .eq('is_done', false)

  revalidatePath('/inventory/adjustments')
  revalidatePath('/inventory')
  return { success: true }
}

export async function rejectAdjustment(
  adjustmentId: string,
  reason: string
): Promise<{ success: true } | { error: string }> {
  const ctx = await getActorContext()
  if (!ctx) return { error: 'Not authenticated' }
  const { supabase, userId, tenantId, role } = ctx
  if (role !== 'manager' && role !== 'admin') return { error: 'Only managers can reject adjustments' }
  if (!reason.trim()) return { error: 'Rejection reason is required' }

  const { error } = await createTrustedClient()
    .from('stock_adjustment')
    .update({
      status: 'rejected',
      approved_by: userId,
      approved_at: new Date().toISOString(),
      rejected_reason: reason.trim(),
    })
    .eq('id', adjustmentId)
    .eq('tenant_id', tenantId)
    .eq('status', 'pending')
  if (error) return { error: error.message }

  await supabase
    .from('task')
    .update({ is_done: true, done_at: new Date().toISOString() })
    .eq('source_entity_type', 'stock_adjustment')
    .eq('source_entity_id', adjustmentId)
    .eq('is_done', false)

  revalidatePath('/inventory/adjustments')
  return { success: true }
}
