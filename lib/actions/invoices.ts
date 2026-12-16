'use server'

import { revalidatePath } from 'next/cache'
import { createClient } from '@/lib/supabase/server'
import { createTrustedClient } from '@/lib/supabase/trusted'
import { closeCollectionForInvoice, openCollectionForInvoice } from '@/lib/billing/close-collection'
import { inngest } from '@/lib/inngest/client'
import { canBill } from '@/lib/billing/staff'
import { splitLines, placeOfSupply, isIntraState } from '@/lib/billing/gst'

function isAdminish(role: string | null | undefined) {
  return role === 'admin' || role === 'manager'
}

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


// ─── INVOICE DEFAULTS LOOKUP (for new-invoice form auto-fill) ────────────────

export type InvoiceDefaults = {
  tax: { id: string; code: string; label: string; rate_pct: number } | null
  paymentTerm: {
    id: string
    code: string
    label: string
    days: number
    source: 'firm' | 'tenant_default'
  } | null
}

/**
 * Returns the tenant's active default tax_rate + the payment term for
 * the given buyer firm (falling back to the tenant default). Both lookups
 * are tenant-scoped via RLS — no service-role key needed.
 */
export async function getInvoiceDefaults(params: {
  buyer_firm_id?: string | null
}): Promise<{ defaults: InvoiceDefaults } | { error: string }> {
  const ctx = await getActorContext()
  if (!ctx) return { error: 'Not authenticated' }

  const [taxRes, firmRes, ptDefaultRes] = await Promise.all([
    ctx.supabase
      .from('tax_rate')
      .select('id, code, label, rate_pct')
      .is('deleted_at', null)
      .eq('is_active', true)
      .eq('is_default', true)
      .maybeSingle(),
    params.buyer_firm_id
      ? ctx.supabase
          .from('firm')
          .select('default_payment_term_id, payment_term:default_payment_term_id(id, code, label, days)')
          .eq('id', params.buyer_firm_id)
          .maybeSingle()
      : Promise.resolve({ data: null }),
    ctx.supabase
      .from('payment_term')
      .select('id, code, label, days')
      .is('deleted_at', null)
      .eq('is_active', true)
      .eq('is_default', true)
      .maybeSingle(),
  ])

  const tax = taxRes.data
    ? { id: taxRes.data.id, code: taxRes.data.code, label: taxRes.data.label, rate_pct: Number(taxRes.data.rate_pct) }
    : null

  // Firm-level payment_term wins if the firm has one set
  const firmPt = firmRes.data?.payment_term
    ? (Array.isArray(firmRes.data.payment_term) ? firmRes.data.payment_term[0] : firmRes.data.payment_term)
    : null

  const paymentTerm = firmPt
    ? { id: firmPt.id, code: firmPt.code, label: firmPt.label, days: Number(firmPt.days), source: 'firm' as const }
    : ptDefaultRes.data
    ? { id: ptDefaultRes.data.id, code: ptDefaultRes.data.code, label: ptDefaultRes.data.label, days: Number(ptDefaultRes.data.days), source: 'tenant_default' as const }
    : null

  return { defaults: { tax, paymentTerm } }
}

export type InvoiceLineInput = {
  description: string
  sku_code?: string | null
  unit?: string | null
  quantity: number
  unit_price: number
  gst_pct: number
  hsn_code?: string | null
  product_id?: string | null
  sales_order_line_id?: string | null
}

async function companyStateCode(supabase: Awaited<ReturnType<typeof createClient>>, tenantId: string): Promise<string | null> {
  const { data } = await supabase.from('tenant').select('settings').eq('id', tenantId).maybeSingle()
  const c = ((data?.settings as { company?: { state_code?: string | null; gstin?: string | null } } | null)?.company) ?? {}
  if (c.state_code && /^[0-9]{2}$/.test(c.state_code)) return c.state_code
  return c.gstin && /^[0-9]{2}/.test(c.gstin) ? c.gstin.slice(0, 2) : null
}

async function buyerSupply(supabase: Awaited<ReturnType<typeof createClient>>, firmId: string | null | undefined): Promise<string | null> {
  if (!firmId) return null
  const { data } = await supabase.from('firm').select('gstin, state').eq('id', firmId).maybeSingle()
  if (!data) return null
  const { stateCodeFor } = await import('@/lib/gst/states')
  return placeOfSupply(data.gstin as string | null, stateCodeFor(data.state as string | null))
}

/**
 * STAB-17c: what an order still has to be billed for — one row per order
 * line with the quantity not yet on a live invoice, its HSN/SAC and GST rate
 * (the product's, else the company default), plus whether the supply is
 * within the company's state (CGST + SGST) or not (IGST).
 */
export async function getOrderLinesForInvoice(orderId: string): Promise<{
  project_id: string | null
  buyer_firm_id: string | null
  intraState: boolean
  placeOfSupply: string | null
  lines: Array<InvoiceLineInput & { ordered: number; invoiced: number }>
} | { error: string }> {
  const ctx = await getActorContext()
  if (!ctx) return { error: 'Not authenticated' }
  const { supabase, tenantId } = ctx
  const { data: order } = await supabase.from('sales_order')
    .select('id, project_id, buyer_firm_id, lines:sales_order_line(id, product_id, product_name, sku_code, unit, quantity, unit_price, sort_order, product:product_id(hsn_code, default_tax_rate_id))')
    .eq('id', orderId).eq('tenant_id', tenantId).is('deleted_at', null).maybeSingle()
  if (!order) return { error: 'Order not found' }
  const [{ data: rates }, { data: billed }] = await Promise.all([
    supabase.from('tax_rate').select('id, rate_pct, is_default').or(`tenant_id.eq.${tenantId},tenant_id.is.null`).eq('is_active', true).is('deleted_at', null),
    supabase.from('invoice_line').select('sales_order_line_id, quantity, invoice:invoice_id!inner(status, deleted_at, sales_order_id)').eq('invoice.sales_order_id', orderId),
  ])
  const rateById = new Map((rates ?? []).map((r) => [r.id as string, Number(r.rate_pct)]))
  const defaultRate = Number((rates ?? []).find((r) => r.is_default)?.rate_pct ?? 18)
  const invoiced: Record<string, number> = {}
  for (const b of (billed ?? []) as Array<{ sales_order_line_id: string | null; quantity: number | null; invoice: unknown }>) {
    const inv = (Array.isArray(b.invoice) ? b.invoice[0] : b.invoice) as { status: string; deleted_at: string | null } | null
    if (!b.sales_order_line_id || !inv || inv.deleted_at || ['cancelled', 'written_off'].includes(inv.status)) continue
    invoiced[b.sales_order_line_id] = (invoiced[b.sales_order_line_id] ?? 0) + Number(b.quantity ?? 0)
  }
  const pos = await buyerSupply(supabase, order.buyer_firm_id as string | null)
  const company = await companyStateCode(supabase, tenantId)
  type L = { id: string; product_id: string | null; product_name: string; sku_code: string; unit: string; quantity: number; unit_price: number; sort_order: number; product: unknown }
  const lines = ((order.lines ?? []) as L[]).sort((a, b) => a.sort_order - b.sort_order).map((l) => {
    const pr = (Array.isArray(l.product) ? l.product[0] : l.product) as { hsn_code: string | null; default_tax_rate_id: string | null } | null
    const done = invoiced[l.id] ?? 0
    return {
      description: l.product_name, sku_code: l.sku_code, unit: l.unit,
      quantity: Math.max(0, Number(l.quantity) - done), unit_price: Number(l.unit_price),
      gst_pct: pr?.default_tax_rate_id ? rateById.get(pr.default_tax_rate_id) ?? defaultRate : defaultRate,
      hsn_code: pr?.hsn_code ?? null, product_id: l.product_id, sales_order_line_id: l.id,
      ordered: Number(l.quantity), invoiced: done,
    }
  })
  return {
    project_id: (order.project_id as string | null) ?? null,
    buyer_firm_id: (order.buyer_firm_id as string | null) ?? null,
    intraState: isIntraState(company, pos), placeOfSupply: pos, lines,
  }
}

/** STAB-17c: intra/inter-state for a buyer (the form shows CGST+SGST or IGST). */
export async function getSupplyForBuyer(firmId: string | null): Promise<{ intraState: boolean; placeOfSupply: string | null }> {
  const ctx = await getActorContext()
  if (!ctx) return { intraState: true, placeOfSupply: null }
  const pos = await buyerSupply(ctx.supabase, firmId)
  const company = await companyStateCode(ctx.supabase, ctx.tenantId)
  return { intraState: isIntraState(company, pos), placeOfSupply: pos }
}

export async function createInvoiceManual(params: {
  project_id?: string
  sales_order_id?: string
  buyer_firm_id?: string
  invoice_date: string                          // ISO date
  due_date: string                              // ISO date
  payment_terms_days?: number
  external_invoice_number?: string
  /** Used only when there are no lines (photo entry / quick record). */
  subtotal?: number
  gst_pct?: number
  retention_pct?: number
  is_running_bill?: boolean
  running_bill_seq?: number
  is_final_bill?: boolean
  notes?: string
  tax_rate_id?: string | null
  payment_term_id?: string | null
  /** STAB-17c: what is billed, with HSN/SAC and GST per line. */
  lines?: InvoiceLineInput[]
}): Promise<{ id: string; invoice_number: string } | { error: string }> {
  const ctx = await getActorContext()
  if (!ctx) return { error: 'Not authenticated' }
  const { supabase, userId, tenantId } = ctx
  if (!(await canBill(supabase, userId, ctx.role))) {
    return { error: 'Only owners, managers and accounts staff can raise invoices' }
  }

  const retention_pct = params.retention_pct ?? 0
  if (!(retention_pct >= 0 && retention_pct <= 20)) return { error: 'Retention is 0 to 20%' }

  // ── Lines → amounts and GST split ──
  const lines = (params.lines ?? []).filter((l) => Number(l.quantity) > 0)
  for (const [i, l] of lines.entries()) {
    if (!l.description?.trim()) return { error: `Line ${i + 1}: add a description` }
    if (!(Number(l.unit_price) >= 0)) return { error: `Line ${i + 1}: the rate isn’t valid` }
    if (!(Number(l.gst_pct) >= 0 && Number(l.gst_pct) <= 50)) return { error: `Line ${i + 1}: GST is 0 to 50%` }
    if (l.hsn_code && !/^[0-9]{4,8}$/.test(l.hsn_code.replace(/\s+/g, ''))) return { error: `Line ${i + 1}: HSN / SAC should be 4 to 8 digits` }
  }
  if (lines.length === 0 && !(Number(params.subtotal) > 0)) return { error: 'Add at least one line with a quantity' }

  // Order lines can't be billed beyond what was ordered.
  if (params.sales_order_id && lines.some((l) => l.sales_order_line_id)) {
    const left = await getOrderLinesForInvoice(params.sales_order_id)
    if ('error' in left) return left
    const remaining = new Map(left.lines.map((l) => [l.sales_order_line_id, l.quantity]))
    for (const l of lines) {
      if (!l.sales_order_line_id) continue
      const r = remaining.get(l.sales_order_line_id)
      if (r === undefined) return { error: `${l.description} isn’t on this order` }
      if (Number(l.quantity) > r + 1e-9) return { error: `${l.description}: only ${r} ${l.unit ?? ''} left to bill on this order`.replace(/ +/g, ' ') }
    }
  }

  // Validate running-bill state: if flagged, sequence is required; and the
  // (order, seq) pair must be unique among non-deleted running bills.
  if (params.is_running_bill) {
    if (typeof params.running_bill_seq !== 'number' || params.running_bill_seq <= 0) {
      return { error: 'Running bill sequence (1, 2, 3 …) is required' }
    }
    if (params.sales_order_id) {
      const { data: dup } = await supabase
        .from('invoice')
        .select('id, invoice_number')
        .eq('sales_order_id', params.sales_order_id)
        .eq('is_running_bill', true)
        .eq('running_bill_seq', params.running_bill_seq)
        .is('deleted_at', null)
        .maybeSingle()
      if (dup) {
        return { error: `RA-Bill #${params.running_bill_seq} already exists for this order (${dup.invoice_number}).` }
      }
    }
  }

  const pos = await buyerSupply(supabase, params.buyer_firm_id)
  const intra = isIntraState(await companyStateCode(supabase, tenantId), pos)
  const split = lines.length
    ? splitLines(lines.map((l) => ({ quantity: Number(l.quantity), unit_price: Number(l.unit_price), gst_pct: Number(l.gst_pct) })), intra)
    : splitLines([{ quantity: 1, unit_price: Number(params.subtotal), gst_pct: params.gst_pct ?? 18 }], intra)
  const t = split.totals
  const gst_pct = t.rates.length === 1 ? t.rates[0] : (t.subtotal > 0 ? Math.round((t.gst / t.subtotal) * 10000) / 100 : 0)
  const retention_amount = Math.round((t.total * retention_pct) / 100 * 100) / 100
  const billed_amount = Math.round((t.total - retention_amount) * 100) / 100

  const { data: invoice, error } = await supabase
    .from('invoice')
    .insert({
      tenant_id: tenantId,
      source: 'manual',
      external_invoice_number: params.external_invoice_number ?? null,
      project_id: params.project_id ?? null,
      sales_order_id: params.sales_order_id ?? null,
      buyer_firm_id: params.buyer_firm_id ?? null,
      invoice_date: params.invoice_date,
      due_date: params.due_date,
      payment_terms_days: params.payment_terms_days ?? 30,
      subtotal: t.subtotal,
      gst_pct,
      gst_amount: t.gst,
      cgst_amount: t.cgst,
      sgst_amount: t.sgst,
      igst_amount: t.igst,
      place_of_supply: pos,
      total: t.total,
      retention_pct,
      retention_amount,
      billed_amount,
      paid_amount: 0,
      is_running_bill: params.is_running_bill ?? false,
      running_bill_seq: params.running_bill_seq ?? null,
      is_final_bill: params.is_final_bill ?? false,
      status: 'draft',
      notes: params.notes ?? null,
      tax_rate_id: params.tax_rate_id ?? null,
      payment_term_id: params.payment_term_id ?? null,
      created_by: userId,
      updated_by: userId,
    })
    .select('id, invoice_number')
    .single()

  if (error) return { error: error.message }

  if (lines.length > 0) {
    const { error: lineErr } = await supabase.from('invoice_line').insert(
      lines.map((l, i) => ({
        tenant_id: tenantId,
        invoice_id: invoice.id,
        description: l.description.trim(),
        sku_code: l.sku_code ?? null,
        quantity: Number(l.quantity),
        unit: l.unit ?? null,
        unit_price: Number(l.unit_price),
        line_total: split.lines[i].taxable,
        gst_pct: Number(l.gst_pct),
        gst_amount: split.lines[i].gst,
        hsn_code: l.hsn_code?.replace(/\s+/g, '') || null,
        product_id: l.product_id ?? null,
        sales_order_line_id: l.sales_order_line_id ?? null,
        sort_order: i,
      }))
    )
    if (lineErr) {
      // Don't leave a draft with no lines behind.
      await createTrustedClient().from('invoice').update({ deleted_at: new Date().toISOString() }).eq('id', invoice.id)
      return { error: `Could not save the invoice lines: ${lineErr.message}` }
    }
  }

  try {
    await inngest.send({ name: 'invoice.synced', data: { invoice_id: invoice.id, source: 'manual' } })
  } catch (e) { console.warn('inngest.send(invoice.synced) failed (non-fatal):', e) }

  revalidatePath('/invoices')
  revalidatePath('/collections')
  if (params.project_id) revalidatePath(`/projects/${params.project_id}`)
  return { id: invoice.id, invoice_number: invoice.invoice_number as string }
}


export async function updateInvoiceStatus(
  invoiceId: string,
  status: 'sent' | 'paid' | 'cancelled' | 'written_off'
): Promise<{ success: true } | { error: string }> {
  const ctx = await getActorContext()
  if (!ctx) return { error: 'Not authenticated' }
  const { supabase, userId, tenantId, role } = ctx
  // STAB-04d (BIL-16) / STAB-17c: issuing and marking paid are for billing
  // staff (owners, managers, accounts); cancelling and writing off for managers.
  if (status === 'cancelled' || status === 'written_off') {
    if (!isAdminish(role)) return { error: 'Only a manager can cancel or write off an invoice' }
  } else if (!(await canBill(supabase, userId, role))) {
    return { error: 'Only owners, managers and accounts staff can issue invoices or mark them paid' }
  }

  const { data: inv } = await supabase
    .from('invoice')
    .select('id, status, billed_amount, paid_amount')
    .eq('id', invoiceId)
    .eq('tenant_id', tenantId)
    .maybeSingle()
  if (!inv) return { error: 'Invoice not found' }

  const allowedFrom: Record<typeof status, string[]> = {
    sent: ['draft'],
    paid: ['sent', 'partial_paid'],
    cancelled: ['draft', 'sent', 'partial_paid'],
    written_off: ['draft', 'sent', 'partial_paid'],
  }
  if (!allowedFrom[status].includes(inv.status as string)) {
    return { error: `A ${String(inv.status).replace('_', ' ')} invoice can’t be marked ${status.replace('_', ' ')}` }
  }

  const trusted = createTrustedClient()
  const nowIso = new Date().toISOString()

  // STAB-08 (BIL-16): "Mark fully paid" used to flip the status and leave the
  // paid amount at 0, so outstanding and receipts disagreed with the status.
  // Now it records a receipt for what's left; the receipt trigger sets the
  // paid amount, marks the invoice paid and closes the collection.
  if (status === 'paid') {
    const remaining = Math.round((Number(inv.billed_amount ?? 0) - Number(inv.paid_amount ?? 0)) * 100) / 100
    await closeCollectionForInvoice(trusted, tenantId, invoiceId, 'paid', userId, 'Invoice marked fully paid')
    if (remaining > 0) {
      const { error: rErr } = await trusted.from('receipt').insert({
        tenant_id: tenantId,
        invoice_id: invoiceId,
        amount: remaining,
        payment_mode: 'other',
        notes: 'Marked fully paid without payment details — add the mode and reference if known',
        created_by: userId,
      })
      if (rErr) return { error: rErr.message }
    }
    const { data: after } = await trusted.from('invoice').select('status').eq('id', invoiceId).maybeSingle()
    if (after?.status !== 'paid') {
      await trusted.from('invoice')
        .update({ status: 'paid', updated_at: nowIso, updated_by: userId })
        .eq('id', invoiceId).eq('tenant_id', tenantId)
    }
    revalidatePath(`/invoices/${invoiceId}`)
    revalidatePath('/invoices')
    revalidatePath('/collections')
    return { success: true }
  }

  const { data: changed, error } = await trusted
    .from('invoice')
    .update({ status, updated_at: nowIso, updated_by: userId })
    .eq('id', invoiceId)
    .eq('tenant_id', tenantId)
    .eq('status', inv.status)
    .select('id')
  if (error) return { error: error.message }
  if (!changed || changed.length === 0) return { error: 'The invoice changed in the meantime — refresh and try again' }

  // STAB-08 (BIL-15): issuing a draft makes it a receivable — open its
  // collection now (drafts no longer get one at creation).
  if (status === 'sent') {
    const opened = await openCollectionForInvoice(trusted, tenantId, invoiceId)
    if (!opened.ok) console.warn('openCollectionForInvoice failed:', opened.error)
    try {
      await inngest.send({ name: 'invoice.synced', data: { invoice_id: invoiceId, source: 'issued' } })
    } catch (e) { console.warn('inngest.send(invoice.synced) failed (non-fatal):', e) }
  }

  // Paid, cancelled or written off: the collection (dunning) for this invoice
  // is over, so close it. Before, it stayed open and reminders kept going.
  if (status !== 'sent') {
    await closeCollectionForInvoice(trusted, tenantId, invoiceId, 'written_off', userId,
      status === 'cancelled' ? 'Invoice cancelled' : 'Invoice written off')
  }

  revalidatePath(`/invoices/${invoiceId}`)
  revalidatePath('/invoices')
  revalidatePath('/collections')
  return { success: true }
}
