/**
 * lib/whatsapp/reminder.ts — one place that decides whether an overdue
 * payment reminder may go out, to whom, and with what values.
 * Capability: Finance (collections) on Platform transport.
 *
 * Used by the daily reminder job and the manual "Send reminder" button, so
 * both follow the same rules (STAB-08):
 *  - WA-01: only for companies that switched reminders on
 *    (tenant_feature `enable_whatsapp_reminders`, off by default).
 *  - WA-03 / BIL-14: never for disputed or promise-to-pay collections,
 *    closed collections, or draft / cancelled / paid / written-off invoices.
 *  - WA-04: phone, name, amount and invoice number are read from the
 *    database here, never taken from the browser.
 *  - WA-06: the phone is normalised (Indian mobiles only) or the reminder
 *    is refused with the reason.
 *
 * Plain module (no 'use server'): callers pass their own Supabase client
 * (the job uses the service client; the button uses the logged-in user's,
 * so company isolation also applies).
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { normaliseIndianMobile, maskPhone } from './phone'

export const REMINDER_FEATURE = 'enable_whatsapp_reminders'
/** Campaign used when the company hasn't set its own (kept for the existing
 *  approved AiSensy campaign; set config.campaign per company to change it). */
export const DEFAULT_REMINDER_CAMPAIGN = 'vyara_dunning_v1'

/** Collection stages that must never get an automatic or manual reminder. */
export const NO_REMINDER_STAGES = ['promise_to_pay', 'disputed', 'paid', 'written_off'] as const
const NO_REMINDER_INVOICE = ['draft', 'cancelled', 'paid', 'written_off']

export type ReminderSettings = { enabled: boolean; campaign: string }

export async function reminderSettings(
  client: SupabaseClient,
  tenantId: string,
): Promise<ReminderSettings> {
  const { data } = await client
    .from('tenant_feature')
    .select('is_enabled, config')
    .eq('tenant_id', tenantId)
    .eq('code', REMINDER_FEATURE)
    .maybeSingle()
  const cfg = (data?.config ?? {}) as { campaign?: unknown }
  const campaign = typeof cfg.campaign === 'string' && cfg.campaign.trim() ? cfg.campaign.trim() : DEFAULT_REMINDER_CAMPAIGN
  return { enabled: !!data?.is_enabled, campaign }
}

export type ReminderTarget = {
  collectionId: string
  tenantId: string
  stageKey: string | null
  invoiceId: string
  invoiceNumber: string
  dueDate: string | null
  outstanding: number
  buyerName: string
  to: string          // 91XXXXXXXXXX
  toMasked: string
  templateParams: [string, string]
  previewText: string
}

export type ReminderCheck = { ok: true; target: ReminderTarget } | { ok: false; reason: string }

type InvoiceJoin = {
  id: string; invoice_number: string; due_date: string | null; status: string
  billed_amount: number | string | null; paid_amount: number | string | null
  buyer: { name: string | null; phone: string | null } | { name: string | null; phone: string | null }[] | null
}

const one = <T,>(v: T | T[] | null | undefined): T | null => (Array.isArray(v) ? v[0] ?? null : v ?? null)

/** Everything a reminder needs, from the database, or why it can't go. */
export async function checkReminder(
  client: SupabaseClient,
  collectionId: string,
  tenantId: string,
): Promise<ReminderCheck> {
  const { data: c } = await client
    .from('collection')
    .select(`id, tenant_id, closed_at, deleted_at,
             stage:current_stage_id(stage_key),
             invoice:invoice_id(id, invoice_number, due_date, status, billed_amount, paid_amount,
                                buyer:buyer_firm_id(name, phone))`)
    .eq('id', collectionId)
    .eq('tenant_id', tenantId)
    .maybeSingle()
  if (!c || c.deleted_at) return { ok: false, reason: 'Collection not found' }
  if (c.closed_at) return { ok: false, reason: 'This collection is closed' }

  const stageKey = (one(c.stage as { stage_key: string } | { stage_key: string }[] | null))?.stage_key ?? null
  if (stageKey && (NO_REMINDER_STAGES as readonly string[]).includes(stageKey)) {
    const why = stageKey === 'promise_to_pay' ? 'the customer has promised to pay'
      : stageKey === 'disputed' ? 'the invoice is disputed' : 'the collection is settled'
    return { ok: false, reason: `No reminder: ${why}` }
  }

  const inv = one(c.invoice as InvoiceJoin | InvoiceJoin[] | null)
  if (!inv) return { ok: false, reason: 'No invoice on this collection' }
  if (NO_REMINDER_INVOICE.includes(inv.status)) return { ok: false, reason: `No reminder: the invoice is ${inv.status.replace('_', ' ')}` }

  const outstanding = Math.round((Number(inv.billed_amount ?? 0) - Number(inv.paid_amount ?? 0)) * 100) / 100
  if (outstanding <= 0) return { ok: false, reason: 'Nothing is outstanding on this invoice' }

  const buyer = one(inv.buyer)
  const phone = normaliseIndianMobile(buyer?.phone)
  if (!phone.ok) return { ok: false, reason: `No reminder: ${phone.reason}` }

  const amount = outstanding.toLocaleString('en-IN', { maximumFractionDigits: 2 })
  const due = inv.due_date ? ` (due ${inv.due_date})` : ''
  return {
    ok: true,
    target: {
      collectionId: c.id,
      tenantId,
      stageKey,
      invoiceId: inv.id,
      invoiceNumber: inv.invoice_number,
      dueDate: inv.due_date,
      outstanding,
      buyerName: buyer?.name ?? 'Customer',
      to: phone.e164,
      toMasked: maskPhone(phone.e164),
      templateParams: [inv.invoice_number, amount],
      previewText: `Reminder: Invoice ${inv.invoice_number} for ₹${amount} is overdue${due}. Please settle at the earliest.`,
    },
  }
}
