/**
 * Collection module Inngest functions.
 *
 *   - onInvoiceSyncedCreateCollection: ensures every invoice has a
 *     matching collection row in "due" state.
 *
 *   - dailyCollectionCheck (cron 09:30 IST = 04:00 UTC):
 *     for each open collection, advance state based on ageing and
 *     send a WhatsApp reminder when appropriate (see below).
 */
import { inngest } from './client'
import { createClient } from '@supabase/supabase-js'
import { sendWhatsApp, whatsappConfigured } from '@/lib/aisensy/client'
import { reminderSettings, checkReminder, NO_REMINDER_STAGES } from '@/lib/whatsapp/reminder'
import { todayIST, daysBetween, isSundayIST } from '@/lib/dates/ist'
import { companyWhatsAppKey, isCompanyHoliday } from '@/lib/alerts/company'
import { openCollectionForInvoice } from '@/lib/billing/close-collection'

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

export const onInvoiceSyncedCreateCollection = inngest.createFunction(
  { id: 'collection-on-invoice-synced', triggers: [{ event: 'invoice.synced' }] },
  async ({ event, logger }: { event: { data: { invoice_id: string; source: string } }; logger: Logger }) => {
    const supabase = sb()
    const invoiceId = event.data.invoice_id

    const { data: existing } = await supabase
      .from('collection')
      .select('id')
      .eq('invoice_id', invoiceId)
      .is('deleted_at', null)
      .maybeSingle()
    if (existing) {
      logger.info('Collection already exists', { invoiceId })
      return { skipped: 'exists' }
    }

    const { data: invoice } = await supabase
      .from('invoice')
      .select('id, tenant_id, status')
      .eq('id', invoiceId)
      .single()
    if (!invoice) return { skipped: 'no-invoice' }
    // STAB-08 (BIL-15): a draft isn't a receivable yet. The collection is
    // created when the invoice is issued (updateInvoiceStatus → sent).
    if ((invoice as { status?: string }).status === 'draft') return { skipped: 'draft' }

    const res = await openCollectionForInvoice(supabase as never, invoice.tenant_id, invoiceId)
    if (!res.ok) {
      logger.error('Failed to create collection', { error: res.error })
      return { error: res.error }
    }
    logger.info('Created collection', { invoiceId })
    return { created: true }
  }
)

/**
 * Daily ageing engine — runs once per day at 10:00 IST.
 *
 * STAB-08:
 *  - WA-12: stages only move forward from due / pre-due. Before, a
 *    collection in "WhatsApp reminder" was moved back to "overdue" every
 *    day (and the overdue event fired again), then forward again on the
 *    next reminder. Promise-to-pay, disputed and AI-voice stages are left
 *    alone.
 *  - WA-03 / BIL-14: no stage change or reminder for disputed,
 *    promise-to-pay, draft, cancelled, paid or written-off.
 *  - WA-01: reminders only for companies that switched them on.
 *  - WA-11: one bad row is logged and skipped; it no longer stops the run.
 *  - WA-07/08: a failed or test-mode send is recorded as such, never as
 *    sent, and doesn't move the stage or reset the 5-day clock.
 */
export const dailyCollectionCheck = inngest.createFunction(
  { id: 'collection-daily-check', triggers: [{ cron: '30 4 * * *' }] }, // 04:30 UTC = 10:00 IST
  async ({ logger }: { logger: Logger }) => {
    const supabase = sb()

    const { data: stageRows } = await supabase
      .from('collection_stage')
      .select('id, stage_key')
      .is('tenant_id', null)
    const stageById = new Map((stageRows ?? []).map((r) => [r.id as string, r.stage_key as string]))
    const idOf = (key: string) => (stageRows ?? []).find((r) => r.stage_key === key)?.id as string | undefined
    const preDueId = idOf('pre_due_reminder')
    const overdueId = idOf('overdue')
    const dunningId = idOf('dunning_whatsapp')
    if (!preDueId || !overdueId || !dunningId) {
      logger.error('Missing one of: pre_due / overdue / dunning_whatsapp stages')
      return { error: 'stages-missing' }
    }

    const { data: rows } = await supabase
      .from('collection')
      .select(
        `id, current_stage_id, tenant_id, invoice_id, last_dunning_at,
         invoice:invoice_id(id, invoice_number, due_date, billed_amount, paid_amount, status)`
      )
      .is('deleted_at', null)
      .is('closed_at', null)

    type Inv = { id: string; invoice_number: string; due_date: string | null; billed_amount: number; paid_amount: number; status: string }
    type Row = { id: string; current_stage_id: string; tenant_id: string; invoice_id: string; last_dunning_at: string | null; invoice: Inv | Inv[] | null }

    const today = new Date()
    const todayStr = todayIST(today)
    // No automated payment reminders on Sundays (stage moves still happen).
    const quietDay = isSundayIST(today)
    const envConfigured = whatsappConfigured()
    // STAB-15: each company's own WhatsApp key (falls back to the shared one) and its holidays.
    const companyByTenant = new Map<string, { apiKey: string | null; holiday: boolean }>()
    const companyFor = async (tenantId: string) => {
      if (!companyByTenant.has(tenantId)) {
        companyByTenant.set(tenantId, {
          apiKey: await companyWhatsAppKey(tenantId),
          holiday: await isCompanyHoliday(tenantId, todayStr),
        })
      }
      return companyByTenant.get(tenantId)!
    }

    // WA-01: which companies want reminders, and with which campaign.
    const settingsByTenant = new Map<string, Awaited<ReturnType<typeof reminderSettings>>>()
    const settingsFor = async (tenantId: string) => {
      if (!settingsByTenant.has(tenantId)) settingsByTenant.set(tenantId, await reminderSettings(supabase, tenantId))
      return settingsByTenant.get(tenantId)!
    }

    const advanced: Array<{ id: string; to: string }> = []
    const dunningSent: string[] = []
    const dunningLogged: string[] = []
    const dunningSkipped: string[] = []
    const dunningFailed: string[] = []
    const rowErrors: string[] = []

    for (const raw of (rows ?? []) as unknown as Row[]) {
      try {
        const inv = Array.isArray(raw.invoice) ? raw.invoice[0] : raw.invoice
        if (!inv) continue
        if (['draft', 'paid', 'cancelled', 'written_off'].includes(inv.status)) continue
        if (Number(inv.billed_amount) - Number(inv.paid_amount) <= 0) continue
        if (!inv.due_date) continue

        const stageKey = stageById.get(raw.current_stage_id) ?? null
        // WA-03: a customer who promised to pay or disputes the invoice is
        // handled by a person, not the robot.
        if (stageKey && (NO_REMINDER_STAGES as readonly string[]).includes(stageKey)) continue
        if (stageKey === 'ai_voice_escalation') continue

        // Due today → 0; due yesterday → -1.
        const daysToDue = daysBetween(todayStr, inv.due_date.slice(0, 10))

        // 1) Stage moves — forward only, from due / pre-due (WA-12).
        let currentStageId = raw.current_stage_id
        const earlyStage = stageKey === 'due' || stageKey === 'pre_due_reminder'
        if (earlyStage && daysToDue < 0) {
          const { data: moved } = await supabase
            .from('collection')
            .update({ current_stage_id: overdueId, updated_at: new Date().toISOString() })
            .eq('id', raw.id)
            .eq('current_stage_id', raw.current_stage_id) // only if nobody moved it meanwhile
            .select('id')
          if (moved?.length) {
            advanced.push({ id: raw.id, to: 'overdue' })
            currentStageId = overdueId
            await supabase.from('collection_stage_history').insert({
              tenant_id: raw.tenant_id,
              collection_id: raw.id,
              from_stage_id: raw.current_stage_id,
              to_stage_id: overdueId,
              remark: `Auto-advanced (${Math.abs(daysToDue)}d past due)`,
            })
            // Fires once: only on the actual move into overdue.
            await inngest.send({ name: 'invoice.overdue', data: { invoice_id: inv.id, days_overdue: Math.abs(daysToDue) } })
          }
        } else if (stageKey === 'due' && daysToDue >= 0 && daysToDue <= 3) {
          const { data: moved } = await supabase
            .from('collection')
            .update({ current_stage_id: preDueId, updated_at: new Date().toISOString() })
            .eq('id', raw.id)
            .eq('current_stage_id', raw.current_stage_id)
            .select('id')
          if (moved?.length) {
            advanced.push({ id: raw.id, to: 'pre_due_reminder' })
            currentStageId = preDueId
            await supabase.from('collection_stage_history').insert({
              tenant_id: raw.tenant_id,
              collection_id: raw.id,
              from_stage_id: raw.current_stage_id,
              to_stage_id: preDueId,
              remark: `Auto-advanced (${daysToDue}d to due)`,
            })
          }
        }

        // 2) Reminder: 3+ days overdue and none in the last 5 days.
        const dueForReminder =
          !quietDay &&
          daysToDue <= -3 &&
          (!raw.last_dunning_at || (today.getTime() - new Date(raw.last_dunning_at).getTime()) / 86_400_000 >= 5)
        if (!dueForReminder) continue

        const settings = await settingsFor(raw.tenant_id)
        if (!settings.enabled) { dunningSkipped.push(`${inv.invoice_number}: reminders off for this company`); continue }
        const company = await companyFor(raw.tenant_id)
        if (company.holiday) { dunningSkipped.push(`${inv.invoice_number}: company holiday`); continue }
        if (!company.apiKey && !envConfigured) { dunningSkipped.push(`${inv.invoice_number}: WhatsApp not set up`); continue }

        const check = await checkReminder(supabase, raw.id, raw.tenant_id)
        if (!check.ok) {
          dunningSkipped.push(`${inv.invoice_number}: ${check.reason}`)
          // WA-17: record that a reminder couldn't go (e.g. no mobile) — once
          // per 5 days, the same cadence as reminders, not on every run.
          const { data: recent } = await supabase
            .from('collection_activity')
            .select('id')
            .eq('collection_id', raw.id)
            .eq('channel', 'whatsapp')
            .eq('outcome', 'failed')
            .gte('created_at', new Date(today.getTime() - 5 * 86_400_000).toISOString())
            .limit(1)
          if (recent?.length) continue
          await supabase.from('collection_activity').insert({
            tenant_id: raw.tenant_id, collection_id: raw.id, channel: 'whatsapp',
            template_key: settings.campaign, outcome: 'failed', notes: check.reason,
            payload: { today: todayStr, mode: 'skipped' },
          })
          continue
        }
        const t = check.target
        const result = await sendWhatsApp({
          to: t.to, userName: t.buyerName, campaign: settings.campaign, templateParams: t.templateParams,
          apiKey: company.apiKey,
        })
        const outcome = !result.ok ? 'failed' : result.mode === 'live' ? 'sent' : 'logged'
        await supabase.from('collection_activity').insert({
          tenant_id: raw.tenant_id,
          collection_id: raw.id,
          channel: 'whatsapp',
          template_key: settings.campaign,
          outcome,
          external_id: result.ok ? result.messageId : null,
          notes: !result.ok ? result.error : result.mode === 'stub' ? 'Test mode — not sent' : null,
          payload: { to: t.toMasked, params: t.templateParams, today: todayStr, mode: result.ok ? result.mode : 'failed' },
        })
        if (!result.ok) { dunningFailed.push(`${inv.invoice_number}: ${result.error}`); continue }
        if (result.mode === 'stub') { dunningLogged.push(inv.invoice_number); continue }

        dunningSent.push(inv.invoice_number)
        await supabase
          .from('collection')
          .update({ current_stage_id: dunningId, last_dunning_at: new Date().toISOString(), updated_at: new Date().toISOString() })
          .eq('id', raw.id)
        if (currentStageId !== dunningId) {
          await supabase.from('collection_stage_history').insert({
            tenant_id: raw.tenant_id,
            collection_id: raw.id,
            from_stage_id: currentStageId,
            to_stage_id: dunningId,
            remark: 'WhatsApp reminder sent',
          })
        }
      } catch (e) {
        // WA-11: keep going with the other invoices.
        const msg = e instanceof Error ? e.message : String(e)
        rowErrors.push(`${raw.id}: ${msg}`)
        logger.error('Collection row failed', { collection_id: raw.id, error: msg })
      }
    }

    logger.info('Daily collection check complete', {
      advanced: advanced.length,
      dunningSent: dunningSent.length,
      dunningLogged: dunningLogged.length,
      dunningSkipped: dunningSkipped.length,
      dunningFailed: dunningFailed.length,
      rowErrors: rowErrors.length,
    })
    return { advanced, dunningSent, dunningLogged, dunningSkipped, dunningFailed, rowErrors, quietDay }
  }
)
