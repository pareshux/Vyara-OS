'use server'

import { revalidatePath } from 'next/cache'
import { createClient } from '@/lib/supabase/server'

function isAdminish(role: string | null | undefined) {
  return role === 'admin' || role === 'manager'
}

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

export async function createStockTransfer(params: {
  from_warehouse_id: string
  to_warehouse_id: string
  scheduled_at?: string
  notes?: string
  lines: Array<{ product_id: string; quantity: number; notes?: string }>
}): Promise<{ id: string; transfer_number: string } | { error: string }> {
  const ctx = await getActorContext()
  if (!ctx) return { error: 'Not authenticated' }
  if (!isAdminish(ctx.role)) return { error: 'Only admins or managers can move stock between warehouses' }
  const { supabase, userId, tenantId } = ctx
  if (params.from_warehouse_id === params.to_warehouse_id) return { error: 'Source and destination must differ' }
  if (!params.lines?.length) return { error: 'At least one line item is required' }

  const { data: transfer, error } = await supabase
    .from('stock_transfer')
    .insert({
      tenant_id: tenantId,
      from_warehouse_id: params.from_warehouse_id,
      to_warehouse_id: params.to_warehouse_id,
      status: 'draft',
      scheduled_at: params.scheduled_at ?? null,
      notes: params.notes ?? null,
      created_by: userId,
      updated_by: userId,
    })
    .select('id, transfer_number')
    .single()
  if (error) return { error: error.message }

  const { error: lineErr } = await supabase.from('stock_transfer_line').insert(
    params.lines.map((l, i) => ({
      tenant_id: tenantId,
      stock_transfer_id: transfer.id,
      product_id: l.product_id,
      quantity: l.quantity,
      notes: l.notes ?? null,
      sort_order: i,
    }))
  )
  if (lineErr) return { error: lineErr.message }

  revalidatePath('/inventory/transfers')
  return { id: transfer.id, transfer_number: transfer.transfer_number as string }
}

// STAB-06a (STK-04): Ship / Receive / Cancel run as one database step
// (stock_transfer_move) — it locks the transfer, checks its status and the
// stock, and moves every line or none. A double click or a short line can no
// longer move stock twice or leave a transfer half-shipped.

async function moveTransfer(
  transferId: string,
  action: 'ship' | 'complete' | 'cancel',
  reason?: string
): Promise<{ success: true } | { error: string }> {
  const ctx = await getActorContext()
  if (!ctx) return { error: 'Not authenticated' }
  if (!isAdminish(ctx.role)) return { error: 'Only admins or managers can move stock between warehouses' }

  const { error } = await ctx.supabase.rpc('stock_transfer_move', {
    p_transfer_id: transferId,
    p_action: action,
    p_reason: reason?.trim() || null,
  })
  if (error) return { error: error.message }

  revalidatePath(`/inventory/transfers/${transferId}`)
  revalidatePath('/inventory/transfers')
  revalidatePath('/inventory')
  return { success: true }
}

/** Draft → In Transit: stock leaves the source warehouse. */
export async function shipStockTransfer(transferId: string): Promise<{ success: true } | { error: string }> {
  return moveTransfer(transferId, 'ship')
}

/** In Transit → Completed: stock arrives at the destination warehouse. */
export async function completeStockTransfer(transferId: string): Promise<{ success: true } | { error: string }> {
  return moveTransfer(transferId, 'complete')
}

/** Cancel a draft or in-transit transfer; in-transit stock goes back to the source. */
export async function cancelStockTransfer(transferId: string, reason: string): Promise<{ success: true } | { error: string }> {
  if (!reason.trim()) return { error: 'Cancellation reason is required' }
  return moveTransfer(transferId, 'cancel', reason)
}
