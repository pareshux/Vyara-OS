/**
 * Inventory module Inngest handlers — Slice 2.5 Step 5.
 *
 * - onDispatchCompletedConsumeReservation: no longer moves stock (STAB-06c).
 *   Stock leaves inside the dispatch_advance database function when a
 *   dispatch leaves 'scheduled'. Kept registered so queued events finish.
 *
 * - inventoryDailyCheck: cron, 09:00 IST. For each (warehouse, product)
 *   where available_qty < min_level, creates a stock_low task assigned
 *   to the warehouse manager + notification. 24h cooldown per stock row.
 */
import { inngest } from './client'
import { createClient } from '@supabase/supabase-js'

type Logger = {
  info: (msg: string, meta?: unknown) => void
  warn: (msg: string, meta?: unknown) => void
  error: (msg: string, meta?: unknown) => void
}

function sb() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!
  )
}

export const onDispatchCompletedConsumeReservation = inngest.createFunction(
  { id: 'inventory-on-dispatch-completed', triggers: [{ event: 'dispatch.completed' }] },
  async ({ event, logger }: { event: { data: { dispatch_id: string } }; logger: Logger }) => {
    const dispatchId = event.data.dispatch_id
    if (!dispatchId) return { skipped: true }

    // STAB-06c: stock now leaves inside dispatch_advance (migration 0084), in
    // the same transaction as the stage move — reservation first, then free
    // stock. This job used to do it after delivery and could double-count or
    // skip lines, so it no longer moves stock. Kept registered so events
    // already queued finish cleanly.
    logger.info('Stock is issued by dispatch_advance — nothing to do', { dispatchId })
    return { skipped: 'handled-in-database' }

  }
)

export const inventoryDailyCheck = inngest.createFunction(
  { id: 'inventory-daily-check', triggers: [{ cron: '30 3 * * *' }] }, // 03:30 UTC = 09:00 IST
  async ({ logger }: { logger: Logger }) => {
    const supabase = sb()

    // Pull all low-stock rows (available < min_level)
    const { data: rows } = await supabase
      .from('stock')
      .select(
        `id, tenant_id, warehouse_id, product_id, available_qty, min_level, last_movement_at,
         warehouse:warehouse_id(id, code, name, manager_id),
         product:product_id(id, sku_code, name, unit)`
      )
      .not('min_level', 'is', null)
    if (!rows) return { checked: 0, created: 0 }

    type Row = {
      id: string
      tenant_id: string
      warehouse_id: string
      product_id: string
      available_qty: number
      min_level: number
      warehouse: { id: string; code: string; name: string; manager_id: string | null } | { id: string; code: string; name: string; manager_id: string | null }[] | null
      product: { id: string; sku_code: string; name: string; unit: string } | { id: string; sku_code: string; name: string; unit: string }[] | null
    }

    const lowRows = (rows as unknown as Row[]).filter((r) => Number(r.available_qty) < Number(r.min_level))
    logger.info(`Found ${lowRows.length} low-stock rows`)

    let created = 0
    for (const r of lowRows) {
      const wh = Array.isArray(r.warehouse) ? r.warehouse[0] : r.warehouse
      const pr = Array.isArray(r.product) ? r.product[0] : r.product
      if (!wh || !pr) continue

      // Cooldown: skip if there's a stock_low task for this (warehouse, product) created in last 24h
      const cutoff = new Date(Date.now() - 24 * 3600 * 1000).toISOString()
      const { data: recentTasks } = await supabase
        .from('task')
        .select('id')
        .eq('source_entity_type', 'stock')
        .eq('source_entity_id', r.id)
        .eq('type', 'stock_low')
        .gte('created_at', cutoff)
        .limit(1)
      if (recentTasks && recentTasks.length > 0) continue

      const { data: task } = await supabase
        .from('task')
        .insert({
          tenant_id: r.tenant_id,
          type: 'stock_low',
          title: `Low stock: ${pr.sku_code} at ${wh.code} (${Number(r.available_qty).toLocaleString('en-IN')} ${pr.unit}, min ${Number(r.min_level).toLocaleString('en-IN')})`,
          description: `${pr.name} has dropped below its minimum level at ${wh.name}. Replenish via receipt or transfer.`,
          priority: 'high',
          assignee_id: wh.manager_id,
          source_entity_type: 'stock',
          source_entity_id: r.id,
        })
        .select('id')
        .single()

      if (wh.manager_id) {
        await supabase.from('notification').insert({
          tenant_id: r.tenant_id,
          user_id: wh.manager_id,
          type: 'stock_low',
          title: `Low stock — ${pr.sku_code}`,
          body: `${pr.name} at ${wh.code}: ${Number(r.available_qty).toLocaleString('en-IN')} ${pr.unit} (min ${Number(r.min_level).toLocaleString('en-IN')}).`,
          entity_type: 'stock',
          entity_id: r.id,
        })
      }

      if (task) created++
    }

    return { checked: lowRows.length, created }
  }
)
