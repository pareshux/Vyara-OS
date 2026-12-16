'use server'

import { revalidatePath } from 'next/cache'
import { canBill } from '@/lib/billing/staff'
import { createClient } from '@/lib/supabase/server'
import { createTrustedClient } from '@/lib/supabase/trusted'
import { closeCollectionForInvoice } from '@/lib/billing/close-collection'
import { sendWhatsApp, whatsappConfigured } from '@/lib/aisensy/client'
import { companyWhatsAppKey } from '@/lib/alerts/company'
import { reminderSettings, checkReminder } from '@/lib/whatsapp/reminder'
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
    .from('collection_stage')
    .select('id')
    .is('tenant_id', null)
    .eq('stage_key', key)
    .single()
  return data?.id as string | undefined
}

async function advanceCollectionStage(
  supabase: Awaited<ReturnType<typeof createClient>>,
  collectionId: string,
  newStageKey: string,
  remark?: string,
  actorId?: string,
  tenantId?: string
): Promise<{ success: true } | { error: string }> {
  const newStageId = await stageIdByKey(supabase, newStageKey)
  if (!newStageId) return { error: `Stage ${newStageKey} not seeded` }
  const { data: existing } = await supabase
    .from('collection')
    .select('current_stage_id')
    .eq('id', collectionId)
    .single()
  if (!existing) return { error: 'Collection not found' }
  if (existing.current_stage_id === newStageId) return { success: true }

  const { error: uErr } = await supabase
    .from('collection')
    .update({
      current_stage_id: newStageId,
      updated_at: new Date().toISOString(),
      updated_by: actorId ?? null,
    })
    .eq('id', collectionId)
  if (uErr) return { error: uErr.message }

  if (tenantId) {
    await supabase.from('collection_stage_history').insert({
      tenant_id: tenantId,
      collection_id: collectionId,
      from_stage_id: existing.current_stage_id,
      to_stage_id: newStageId,
      actor_id: actorId ?? null,
      remark: remark ?? null,
    })
  }
  return { success: true }
}

// ─── Server actions ────────────────────────────────────────────────────────

export async function recordReceipt(params: {
  invoice_id: string
  amount: number
  payment_mode: 'cheque' | 'neft' | 'rtgs' | 'upi' | 'cash' | 'card' | 'other'
  payment_reference?: string
  received_at: string  // YYYY-MM-DD
  notes?: string
}): Promise<{ id: string } | { error: string }> {
  const ctx = await getActorContext()
  if (!ctx) return { error: 'Not authenticated' }
  const { supabase, userId, tenantId, role } = ctx
  // STAB-04d (BIL-06) / STAB-17c: a receipt marks the invoice paid and stops
  // the reminders, so it is recorded by billing staff (owners, managers, accounts).
  if (!(await canBill(supabase, userId, role))) {
    return { error: 'Only owners, managers and accounts staff can record a payment' }
  }
  if (!(params.amount > 0)) return { error: 'Amount must be greater than zero' }
  const { data: inv } = await supabase
    .from('invoice')
    .select('id, status')
    .eq('id', params.invoice_id)
    .eq('tenant_id', tenantId)
    .maybeSingle()
  if (!inv) return { error: 'Invoice not found' }
  if (inv.status === 'cancelled' || inv.status === 'written_off' || inv.status === 'draft') {
    return { error: `Can’t record a payment against a ${String(inv.status).replace('_', ' ')} invoice` }
  }

  const { data, error } = await supabase
    .from('receipt')
    .insert({
      tenant_id: tenantId,
      invoice_id: params.invoice_id,
      amount: params.amount,
      payment_mode: params.payment_mode,
      payment_reference: params.payment_reference ?? null,
      received_at: params.received_at,
      notes: params.notes ?? null,
      created_by: userId,
    })
    .select('id')
    .single()
  if (error) return { error: error.message }

  try {
    await inngest.send({
      name: 'payment.received',
      data: { invoice_id: params.invoice_id, amount: params.amount },
    })
  } catch (e) { console.warn('inngest.send(payment.received) failed (non-fatal):', e) }

  revalidatePath('/collections')
  revalidatePath('/invoices')
  revalidatePath(`/invoices/${params.invoice_id}`)
  return { id: data.id }
}

export async function recordPromiseToPay(params: {
  collection_id: string
  invoice_id: string
  amount: number
  promise_date: string
  contact_id?: string
  notes?: string
}): Promise<{ id: string } | { error: string }> {
  const ctx = await getActorContext()
  if (!ctx) return { error: 'Not authenticated' }
  const { supabase, userId, tenantId } = ctx

  const { data, error } = await supabase
    .from('promise_to_pay')
    .insert({
      tenant_id: tenantId,
      collection_id: params.collection_id,
      invoice_id: params.invoice_id,
      amount: params.amount,
      promise_date: params.promise_date,
      contact_id: params.contact_id ?? null,
      notes: params.notes ?? null,
      created_by: userId,
    })
    .select('id')
    .single()
  if (error) return { error: error.message }

  await advanceCollectionStage(supabase, params.collection_id, 'promise_to_pay', 'PTP recorded', userId, tenantId)

  // Open a follow-up task on the promise date
  await supabase.from('task').insert({
    tenant_id: tenantId,
    type: 'payment_ptp',
    title: `Follow up: PTP ₹${params.amount.toLocaleString('en-IN')} due ${params.promise_date}`,
    description: 'Confirm if the promise to pay was honoured.',
    due_at: new Date(`${params.promise_date}T10:00:00.000Z`).toISOString(),
    priority: 'high',
    source_entity_type: 'collection',
    source_entity_id: params.collection_id,
  })

  try {
    await inngest.send({
      name: 'payment.promised',
      data: { promise_id: data.id, amount: params.amount, promise_date: params.promise_date },
    })
  } catch (e) { console.warn('inngest.send(payment.promised) failed (non-fatal):', e) }

  revalidatePath('/collections')
  revalidatePath(`/invoices/${params.invoice_id}`)
  return { id: data.id }
}

/**
 * Manual "Send reminder" button.
 *
 * STAB-08 (WA-04): the browser used to send the phone, amount, invoice
 * number and template, and the server trusted them — a supervisor sent a
 * ₹9,99,999 reminder to a random number. Now the browser sends only the
 * collection id; everything else is read from the database by the same
 * checks the daily job uses (lib/whatsapp/reminder.ts): WhatsApp switched
 * on for the company, not disputed / promised / closed / draft, a real
 * Indian mobile. Only owners and managers can send.
 */
export async function sendDunningWhatsApp(params: {
  collection_id: string
}): Promise<{ ok: true; mode: 'live' | 'stub'; activity_id: string } | { error: string }> {
  const ctx = await getActorContext()
  if (!ctx) return { error: 'Not authenticated' }
  const { supabase, userId, tenantId } = ctx
  if (ctx.role !== 'admin' && ctx.role !== 'manager') {
    return { error: 'Only owners and managers can send payment reminders' }
  }

  const settings = await reminderSettings(supabase, tenantId)
  if (!settings.enabled) {
    return { error: 'WhatsApp reminders are switched off for this company. The owner can turn them on in Admin → WhatsApp reminders.' }
  }
  const apiKey = await companyWhatsAppKey(tenantId)
  if (!apiKey && !whatsappConfigured()) return { error: "WhatsApp isn't set up yet (no AiSensy account connected)" }

  const check = await checkReminder(supabase, params.collection_id, tenantId)
  if (!check.ok) return { error: check.reason }
  const t = check.target

  const result = await sendWhatsApp({
    to: t.to,
    userName: t.buyerName,
    campaign: settings.campaign,
    templateParams: t.templateParams,
    apiKey,
  })

  // WA-07/08: only a real send counts as sent; test mode is "logged".
  const outcome = !result.ok ? 'failed' : result.mode === 'live' ? 'sent' : 'logged'
  const { data, error } = await supabase
    .from('collection_activity')
    .insert({
      tenant_id: tenantId,
      collection_id: t.collectionId,
      channel: 'whatsapp',
      template_key: settings.campaign,
      outcome,
      external_id: result.ok ? result.messageId : null,
      notes: !result.ok ? result.error : result.mode === 'stub' ? 'Test mode — not sent' : null,
      payload: { to: t.toMasked, params: t.templateParams, mode: result.ok ? result.mode : 'failed', manual: true },
      created_by: userId,
    })
    .select('id')
    .single()
  if (!result.ok) return { error: `Not sent: ${result.error}` }
  if (error) return { error: error.message }

  if (result.mode === 'live') {
    await supabase
      .from('collection')
      .update({ last_dunning_at: new Date().toISOString() })
      .eq('id', t.collectionId)
    await advanceCollectionStage(supabase, t.collectionId, 'dunning_whatsapp', 'WhatsApp reminder sent', userId, tenantId)
  }

  revalidatePath('/collections')
  return { ok: true, mode: result.mode, activity_id: data.id }
}

/** What the reminder dialog shows: built on the server from the same checks. */
export async function previewDunningWhatsApp(collectionId: string): Promise<
  | { ok: true; to: string; name: string; text: string; enabled: boolean }
  | { error: string }
> {
  const ctx = await getActorContext()
  if (!ctx) return { error: 'Not authenticated' }
  const settings = await reminderSettings(ctx.supabase, ctx.tenantId)
  const check = await checkReminder(ctx.supabase, collectionId, ctx.tenantId)
  if (!check.ok) return { error: check.reason }
  const d = check.target.to.slice(2)
  return {
    ok: true,
    to: `+91 ${d.slice(0, 5)} ${d.slice(5)}`,
    name: check.target.buyerName,
    text: check.target.previewText,
    enabled: settings.enabled,
  }
}

export async function markCollectionDisputed(
  collectionId: string,
  remark: string
): Promise<{ success: true } | { error: string }> {
  const ctx = await getActorContext()
  if (!ctx) return { error: 'Not authenticated' }
  if (!remark.trim()) return { error: 'A remark is required when marking disputed' }
  const r = await advanceCollectionStage(ctx.supabase, collectionId, 'disputed', remark, ctx.userId, ctx.tenantId)
  revalidatePath('/collections')
  return r
}

export async function writeOffCollection(
  collectionId: string,
  remark: string
): Promise<{ success: true } | { error: string }> {
  const ctx = await getActorContext()
  if (!ctx) return { error: 'Not authenticated' }
  // STAB-04d (BIL-16): writing off money is a manager decision.
  if (ctx.role !== 'admin' && ctx.role !== 'manager') {
    return { error: 'Only admins or managers can write off a collection' }
  }
  if (!remark.trim()) return { error: 'A remark is required to write off' }
  const { data: c } = await ctx.supabase
    .from('collection')
    .select('invoice_id, closed_at')
    .eq('id', collectionId)
    .eq('tenant_id', ctx.tenantId)
    .maybeSingle()
  if (!c) return { error: 'Collection not found' }
  if (c.closed_at) return { error: 'This collection is already closed' }

  const trusted = createTrustedClient()
  if (c.invoice_id) {
    await trusted
      .from('invoice')
      .update({ status: 'written_off', updated_at: new Date().toISOString(), updated_by: ctx.userId })
      .eq('id', c.invoice_id)
      .eq('tenant_id', ctx.tenantId)
      .in('status', ['draft', 'sent', 'partial_paid'])
    // Moves the collection to written off AND closes it (before, it stayed
    // open, so reminders kept going for money we had written off).
    await closeCollectionForInvoice(trusted, ctx.tenantId, c.invoice_id, 'written_off', ctx.userId, remark.trim())
  }
  revalidatePath('/collections')
  return { success: true }
}
