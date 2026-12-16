'use server'

import { revalidatePath } from 'next/cache'
import { createClient } from '@/lib/supabase/server'
import { inngest } from '@/lib/inngest/client'

async function getActorContext() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return null

  const { data: profile } = await supabase
    .from('user_profile')
    .select('tenant_id, role')
    .eq('id', user.id)
    .single()
  if (!profile) return null
  return { supabase, userId: user.id, tenantId: profile.tenant_id, role: profile.role }
}

async function stageIdByKey(
  supabase: Awaited<ReturnType<typeof createClient>>,
  key: string
): Promise<string | undefined> {
  const { data } = await supabase
    .from('dispatch_stage')
    .select('id')
    .is('tenant_id', null)
    .eq('stage_key', key)
    .single()
  return data?.id as string | undefined
}

export async function scheduleDispatch(params: {
  sales_order_id: string
  scheduled_at: string
  transporter_id?: string
  lr_number?: string
  vehicle_number?: string
  driver_phone?: string
  notes?: string
  /** lines to ship (snapshot of sales_order_line ids + qty) */
  lines: Array<{ sales_order_line_id?: string; product_name: string; sku_code: string; unit: string; quantity: number }>
}): Promise<{ id: string; dispatch_number: string } | { error: string }> {
  const ctx = await getActorContext()
  if (!ctx) return { error: 'Not authenticated' }
  const { supabase, userId, tenantId } = ctx

  const stageId = await stageIdByKey(supabase, 'scheduled')
  if (!stageId) return { error: 'Dispatch stages not seeded' }

  // Read project + owner for denormalization (cross-module READ is fine)
  const { data: order } = await supabase
    .from('sales_order')
    .select('project_id, owner_id')
    .eq('id', params.sales_order_id)
    .single()
  if (!order) return { error: 'Order not found' }

  // ─── STAB-17a: services (installation, commissioning…) aren't shipped ───
  {
    const srcIds = params.lines.map((l) => l.sales_order_line_id).filter((v): v is string => !!v)
    if (srcIds.length > 0) {
      const { data: srcLines } = await supabase
        .from('sales_order_line')
        .select('id, product:product_id(is_stocked)')
        .in('id', srcIds)
      const service = new Set(
        (srcLines ?? [])
          .filter((l) => {
            const pr = (Array.isArray(l.product) ? l.product[0] : l.product) as { is_stocked: boolean } | null
            return pr?.is_stocked === false
          })
          .map((l) => l.id as string),
      )
      params = { ...params, lines: params.lines.filter((l) => !l.sales_order_line_id || !service.has(l.sales_order_line_id)) }
      if (params.lines.length === 0) return { error: 'Service items aren’t dispatched — pick at least one item that ships' }
    }
  }

  // ─── Over-dispatch guard ────────────────────────────────────────────────
  // Across tranches, sum(dispatched_qty) must not exceed sales_order_line.quantity.
  // We exclude cancelled and deleted dispatches from the prior-shipped tally.
  const linesWithSrc = params.lines.filter((l) => l.sales_order_line_id)
  if (linesWithSrc.length > 0) {
    const cancelledStageId = await stageIdByKey(supabase, 'cancelled')
    let validDispatches = supabase
      .from('dispatch')
      .select('id')
      .eq('sales_order_id', params.sales_order_id)
      .is('deleted_at', null)
    if (cancelledStageId) {
      validDispatches = validDispatches.neq('current_stage_id', cancelledStageId)
    }
    const { data: priorDispatches } = await validDispatches
    const priorDispatchIds = (priorDispatches ?? []).map((d) => d.id as string)

    const sourceLineIds = linesWithSrc.map((l) => l.sales_order_line_id!) as string[]
    const { data: priorLineRows } = priorDispatchIds.length > 0
      ? await supabase
          .from('dispatch_line')
          .select('sales_order_line_id, quantity')
          .in('dispatch_id', priorDispatchIds)
          .in('sales_order_line_id', sourceLineIds)
      : { data: [] as Array<{ sales_order_line_id: string | null; quantity: number }> }

    const priorShipped: Record<string, number> = {}
    for (const r of priorLineRows ?? []) {
      if (!r.sales_order_line_id) continue
      priorShipped[r.sales_order_line_id] = (priorShipped[r.sales_order_line_id] ?? 0) + Number(r.quantity)
    }

    const { data: orderLines } = await supabase
      .from('sales_order_line')
      .select('id, quantity, sku_code, unit')
      .in('id', sourceLineIds)
    const orderedByLine = Object.fromEntries(
      (orderLines ?? []).map((l) => [l.id as string, { ordered: Number(l.quantity), sku: l.sku_code as string, unit: l.unit as string }])
    )

    for (const reqLine of linesWithSrc) {
      const lineId = reqLine.sales_order_line_id!
      const meta = orderedByLine[lineId]
      if (!meta) continue
      const already = priorShipped[lineId] ?? 0
      const cumulative = already + Number(reqLine.quantity)
      if (cumulative > meta.ordered + 0.0001) {
        return {
          error: `${meta.sku}: cannot dispatch ${reqLine.quantity} ${meta.unit} — ${already} already shipped, only ${(meta.ordered - already).toFixed(2)} remaining of ${meta.ordered} ordered.`,
        }
      }
    }
  }

  const { data: dispatch, error } = await supabase
    .from('dispatch')
    .insert({
      tenant_id: tenantId,
      sales_order_id: params.sales_order_id,
      project_id: order.project_id,
      transporter_id: params.transporter_id ?? null,
      current_stage_id: stageId,
      scheduled_at: params.scheduled_at,
      lr_number: params.lr_number ?? null,
      vehicle_number: params.vehicle_number ?? null,
      driver_phone: params.driver_phone ?? null,
      notes: params.notes ?? null,
      owner_id: order.owner_id,
      created_by: userId,
      updated_by: userId,
    })
    .select('id, dispatch_number')
    .single()
  if (error) return { error: error.message }

  if (params.lines.length > 0) {
    const { error: lineErr } = await supabase.from('dispatch_line').insert(
      params.lines.map((l, i) => ({
        tenant_id: tenantId,
        dispatch_id: dispatch.id,
        sales_order_line_id: l.sales_order_line_id ?? null,
        product_name: l.product_name,
        sku_code: l.sku_code,
        unit: l.unit,
        quantity: l.quantity,
        sort_order: i,
      }))
    )
    if (lineErr) {
      // STAB-06c: the database re-checks over-dispatch under a lock on the
      // order line; if it (or anything else) refuses a line, drop the header
      // so no empty dispatch is left behind.
      await supabase
        .from('dispatch')
        .update({ deleted_at: new Date().toISOString(), updated_by: userId })
        .eq('id', dispatch.id)
      return { error: lineErr.message }
    }
  }

  await supabase.from('dispatch_stage_history').insert({
    tenant_id: tenantId,
    dispatch_id: dispatch.id,
    from_stage_id: null,
    to_stage_id: stageId,
    actor_id: userId,
    remark: 'Dispatch scheduled',
  })

  try {
    await inngest.send({
      name: 'dispatch.scheduled',
      data: { dispatch_id: dispatch.id, order_id: params.sales_order_id },
    })
  } catch (e) { console.warn('inngest.send(dispatch.scheduled) failed (non-fatal):', e) }

  revalidatePath('/dispatches')
  revalidatePath('/warehouse')
  revalidatePath(`/orders/${params.sales_order_id}`)
  return { id: dispatch.id, dispatch_number: dispatch.dispatch_number as string }
}

// STAB-06c (STK-03, STK-18): stage moves run in the database function
// dispatch_advance — fixed steps only, cancelling needs a manager, and the
// stock leaves (reservation first, then free stock) when the dispatch leaves
// 'scheduled'. Cancelling an in-transit dispatch puts the stock back. All in
// one transaction: if there isn't enough stock, nothing moves.
export async function advanceDispatchStage(
  dispatchId: string,
  stageKey: 'in_transit' | 'delivered' | 'pod_uploaded' | 'closed' | 'cancelled',
  remark?: string
): Promise<{ success: true } | { error: string }> {
  const ctx = await getActorContext()
  if (!ctx) return { error: 'Not authenticated' }
  const { supabase, tenantId } = ctx

  const { error: mErr } = await supabase.rpc('dispatch_advance', {
    p_dispatch_id: dispatchId,
    p_stage_key: stageKey,
    p_remark: remark ?? null,
  })
  if (mErr) return { error: mErr.message }

  if (stageKey === 'delivered') {
    const { data: dispatch } = await supabase
      .from('dispatch')
      .select('project_id, dispatch_number')
      .eq('id', dispatchId)
      .single()

    try {
      await inngest.send({
        name: 'dispatch.completed',
        data: { dispatch_id: dispatchId },
      })
    } catch (e) { console.warn('inngest.send(dispatch.completed) failed (non-fatal):', e) }

    // Auto-create a "POD pending" task if no POD yet
    if (dispatch) {
      await supabase.from('task').insert({
        tenant_id: tenantId,
        project_id: dispatch.project_id,
        type: 'dispatch_pod_pending',
        title: `Upload POD for ${dispatch.dispatch_number}`,
        priority: 'medium',
        source_entity_type: 'dispatch',
        source_entity_id: dispatchId,
      })
    }
  }

  revalidatePath(`/dispatches/${dispatchId}`)
  revalidatePath('/dispatches')
  revalidatePath('/warehouse')
  revalidatePath('/inventory')
  return { success: true }
}

export async function recordPOD(params: {
  dispatch_id: string
  pod_url: string  // storage path (e.g. "<tenant_id>/<dispatch_id>/pod.jpg")
  signature_name?: string
}): Promise<{ success: true } | { error: string }> {
  const ctx = await getActorContext()
  if (!ctx) return { error: 'Not authenticated' }
  const { supabase, userId, tenantId } = ctx

  // STAB-06c: one database step — checks the dispatch is in transit or
  // delivered, issues stock if it hadn't left yet, records the POD and
  // the stage history.
  const { error: mErr } = await supabase.rpc('dispatch_advance', {
    p_dispatch_id: params.dispatch_id,
    p_stage_key: 'pod_uploaded',
    p_remark: 'POD captured',
    p_pod_url: params.pod_url,
    p_pod_signature: params.signature_name ?? null,
  })
  if (mErr) return { error: mErr.message }

  // Mark any pending POD task done
  await supabase
    .from('task')
    .update({ is_done: true, done_at: new Date().toISOString() })
    .eq('source_entity_type', 'dispatch')
    .eq('source_entity_id', params.dispatch_id)
    .eq('type', 'dispatch_pod_pending')
    .eq('is_done', false)

  try {
    await inngest.send({
      name: 'dispatch.completed',
      data: { dispatch_id: params.dispatch_id, pod_url: params.pod_url },
    })
  } catch (e) { console.warn('inngest.send(dispatch.completed/pod) failed (non-fatal):', e) }

  revalidatePath(`/dispatches/${params.dispatch_id}`)
  revalidatePath('/dispatches')
  revalidatePath('/warehouse')
  return { success: true }
}

export async function updateDispatchNotes(
  dispatchId: string,
  notes: string
): Promise<{ success: true } | { error: string }> {
  const ctx = await getActorContext()
  if (!ctx) return { error: 'Not authenticated' }
  const { supabase, userId, tenantId } = ctx

  const { data: existing } = await supabase
    .from('dispatch')
    .select('id, project_id, dispatch_number, notes')
    .eq('id', dispatchId)
    .single()
  if (!existing) return { error: 'Dispatch not found' }

  const cleaned = notes.trim()
  const { error } = await supabase
    .from('dispatch')
    .update({
      notes: cleaned.length > 0 ? cleaned : null,
      updated_at: new Date().toISOString(),
      updated_by: userId,
    })
    .eq('id', dispatchId)
  if (error) return { error: error.message }

  // Surface the change on the project's timeline so the manager sees that
  // the dispatcher logged something on this tranche.
  await supabase.from('activity').insert({
    tenant_id: tenantId,
    entity_type: 'dispatch',
    entity_id: dispatchId,
    project_id: existing.project_id,
    type: 'note',
    actor_id: userId,
    content: {
      note: cleaned
        ? `Dispatch ${existing.dispatch_number} note updated: ${cleaned.slice(0, 280)}`
        : `Dispatch ${existing.dispatch_number} note cleared`,
    },
  })

  revalidatePath(`/dispatches/${dispatchId}`)
  revalidatePath('/dispatches')
  revalidatePath('/warehouse')
  if (existing.project_id) revalidatePath(`/projects/${existing.project_id}`)
  return { success: true }
}

export async function createTransporter(params: {
  name: string
  contact_name?: string
  phone?: string
  vehicle_count?: number
  notes?: string
}): Promise<{ id: string } | { error: string }> {
  const ctx = await getActorContext()
  if (!ctx) return { error: 'Not authenticated' }
  const { supabase, userId, tenantId } = ctx

  const { data, error } = await supabase
    .from('transporter')
    .insert({
      tenant_id: tenantId,
      name: params.name,
      contact_name: params.contact_name ?? null,
      phone: params.phone ?? null,
      vehicle_count: params.vehicle_count ?? null,
      notes: params.notes ?? null,
      created_by: userId,
      updated_by: userId,
    })
    .select('id')
    .single()
  if (error) return { error: error.message }
  revalidatePath('/dispatches')
  revalidatePath('/warehouse')
  return { id: data.id }
}
