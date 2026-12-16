/**
 * lib/alerts/sender.ts — STAB-15: sends the WhatsApp outbox and the morning
 * summary. Capability: Platform (notifications). Server only (service key).
 *
 * Called by the scheduler (/api/cron/alerts and the Inngest job) and kicked
 * after actions that raise alerts. Safe to run twice at once: rows are
 * claimed with SKIP LOCKED and the summary is unique per person per day.
 */
import { createTrustedClient } from '@/lib/supabase/trusted'
import { sendWhatsApp } from '@/lib/aisensy/client'
import { normaliseIndianMobile } from '@/lib/whatsapp/phone'
import { alertEvent, alertPath } from './events'
import { readAlertSettings, whatsappFor, type AlertSettings } from './settings'
import { isEveningSummaryTime, isWorkingTime, istParts, nextWorkingStart } from './timing'
import {
  decideDelivery, firstName, shouldBundle, summaryLine, templateSafe, type SummaryCounts,
} from './plan'

type Delivery = {
  id: string; tenant_id: string; notification_id: string | null; user_id: string; event: string
  status: string; urgent: boolean; attempts: number; created_at: string
}

type Company = {
  id: string; name: string; settings: AlertSettings; holidays: Set<string>; apiKey: string | null
}

const MAX_ATTEMPTS = 3

export function appBaseUrl(): string {
  const explicit = process.env.NEXT_PUBLIC_APP_URL
  if (explicit) return explicit.replace(/\/$/, '')
  if (process.env.VERCEL_PROJECT_PRODUCTION_URL) return `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
  return 'http://localhost:3000'
}

function connected(apiKey: string | null): boolean {
  return !!apiKey || process.env.AISENSY_STUB === '1'
}

async function loadCompany(db: ReturnType<typeof createTrustedClient>, tenantId: string): Promise<Company | null> {
  const [{ data: t }, { data: hol }, { data: sec }] = await Promise.all([
    db.from('tenant').select('id, name, settings').eq('id', tenantId).maybeSingle(),
    db.from('company_holiday').select('holiday_date').eq('tenant_id', tenantId),
    db.from('tenant_secret').select('value').eq('tenant_id', tenantId).eq('kind', 'aisensy_api_key').maybeSingle(),
  ])
  if (!t) return null
  const settings = readAlertSettings((t.settings as Record<string, unknown> | null)?.alerts)
  const company = (t.settings as { company?: { legal_name?: string } } | null)?.company
  return {
    id: t.id,
    name: company?.legal_name || t.name || 'Your company',
    settings,
    holidays: new Set((hol ?? []).map((h) => String(h.holiday_date))),
    apiKey: sec?.value ?? null,
  }
}

/** Is the thing the alert is about still waiting on this person? */
async function stillNeeded(
  db: ReturnType<typeof createTrustedClient>,
  n: { event: string | null; entity_type: string | null; entity_id: string | null; is_read: boolean },
  userId: string,
): Promise<boolean> {
  if (n.is_read) return false
  if (!n.entity_id) return true
  if (n.event === 'approval_waiting') {
    const { data } = await db.from('approval_request').select('status').eq('id', n.entity_id).maybeSingle()
    return data?.status === 'pending'
  }
  if (n.event === 'complaint_assigned') {
    const { data } = await db.from('complaint').select('assignee_id, deleted_at').eq('id', n.entity_id).maybeSingle()
    return !!data && !data.deleted_at && data.assignee_id === userId
  }
  if (n.entity_type === 'project') {
    const { data } = await db.from('project').select('deleted_at').eq('id', n.entity_id).maybeSingle()
    return !!data && !data.deleted_at
  }
  return true
}

function istDayStartIso(now: Date): string {
  const { ymd } = istParts(now)
  return new Date(Date.parse(`${ymd}T00:00:00+05:30`)).toISOString()
}

export type OutboxResult = { claimed: number; sent: number; held: number; skipped: number; failed: number; bundles: number }

export async function processOutbox(now = new Date()): Promise<OutboxResult> {
  const db = createTrustedClient()
  const out: OutboxResult = { claimed: 0, sent: 0, held: 0, skipped: 0, failed: 0, bundles: 0 }
  const { data: claimed, error } = await db.rpc('stab15_claim_outbox', { p_limit: 200 })
  if (error) throw new Error(`Could not read the alert outbox: ${error.message}`)
  const rows = (claimed ?? []) as Delivery[]
  out.claimed = rows.length
  if (!rows.length) return out

  const companies = new Map<string, Company | null>()
  const set = async (id: string, patch: Record<string, unknown>) => {
    await db.from('alert_delivery').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', id)
  }

  // Group per person so bundling and the daily cap see everything at once.
  const byUser = new Map<string, Delivery[]>()
  for (const r of rows) byUser.set(r.user_id, [...(byUser.get(r.user_id) ?? []), r])

  const dayStart = istDayStartIso(now)
  const since15 = new Date(now.getTime() - 15 * 60_000).toISOString()

  for (const [userId, list] of byUser) {
    const tenantId = list[0].tenant_id
    if (!companies.has(tenantId)) companies.set(tenantId, await loadCompany(db, tenantId))
    const co = companies.get(tenantId)
    const { data: person } = await db.from('user_profile')
      .select('id, full_name, phone, is_active, role, whatsapp_alerts, alert_mute').eq('id', userId).maybeSingle()
    const phone = normaliseIndianMobile(person?.phone)
    const [{ count: sentToday }, { count: sent15 }] = await Promise.all([
      db.from('alert_delivery').select('id', { count: 'exact', head: true })
        .eq('user_id', userId).eq('status', 'sent').gte('sent_at', dayStart).neq('event', 'morning_summary'),
      db.from('alert_delivery').select('id', { count: 'exact', head: true })
        .eq('user_id', userId).eq('status', 'sent').gte('sent_at', since15),
    ])
    let sentCount = sentToday ?? 0
    const working = co ? isWorkingTime(now, co.settings.hours, co.holidays) : false

    const toSend: Array<{ d: Delivery; title: string; path: string }> = []
    const seen = new Set<string>()
    for (const d of list) {
      const { data: n } = d.notification_id
        ? await db.from('notification').select('event, title, entity_type, entity_id, is_read').eq('id', d.notification_id).maybeSingle()
        : { data: null }
      if (!n || !co) { await set(d.id, { status: 'skipped', reason: 'Alert no longer exists' }); out.skipped++; continue }

      // One WhatsApp per item per reason per day: same event, same record, same wording.
      const sameKey = `${d.event}|${n.entity_id ?? ''}|${n.title}`
      const { count: same } = n.entity_id ? await db.from('alert_delivery')
        .select('id, notification!inner(entity_id, title)', { count: 'exact', head: true })
        .eq('user_id', userId).eq('event', d.event).eq('status', 'sent').gte('sent_at', new Date(now.getTime() - 86_400_000).toISOString())
        .eq('notification.entity_id', n.entity_id).eq('notification.title', n.title) : { count: 0 }

      const decision = decideDelivery({
        companyEnabled: co.settings.enabled,
        companyConnected: connected(co.apiKey),
        eventOn: whatsappFor(co.settings, d.event),
        personActive: !!person?.is_active && person.role !== 'dealer',
        consent: person?.whatsapp_alerts ?? null,
        phoneOk: phone.ok,
        muted: (person?.alert_mute as string[] | null) ?? [],
        event: d.event,
        urgent: d.urgent,
        escalation: d.event.startsWith('escalation'),
        stillNeeded: await stillNeeded(db, n, userId),
        sentSameToday: (same ?? 0) > 0 || seen.has(sameKey),
        workingNow: working,
        sentToday: sentCount,
      })
      if (decision.action === 'skip') { await set(d.id, { status: 'skipped', reason: decision.reason }); out.skipped++; continue }
      if (decision.action === 'hold') {
        await set(d.id, { status: 'held', reason: decision.reason,
          send_after: nextWorkingStart(now, co.settings.hours, co.holidays).toISOString() })
        out.held++; continue
      }
      sentCount++
      seen.add(sameKey)
      toSend.push({ d, title: n.title as string, path: alertPath(n.entity_type, n.entity_id, n.event) })
    }
    if (!toSend.length || !co || !phone.ok) continue

    const base = appBaseUrl()
    const name = firstName(person?.full_name)
    const record = async (ids: string[], res: Awaited<ReturnType<typeof sendWhatsApp>>, attempts: number, bundleId?: string) => {
      if (res.ok) {
        for (const id of ids) await set(id, {
          status: 'sent', sent_at: new Date().toISOString(), provider_id: res.messageId,
          reason: res.mode === 'stub' ? 'Logged — not sent (test mode)' : null, bundle_id: bundleId ?? null,
        })
        out.sent += ids.length
      } else {
        const final = attempts >= MAX_ATTEMPTS || res.code !== 'network'
        for (const id of ids) await set(id, final
          ? { status: 'failed', reason: res.error }
          : { status: 'queued', reason: res.error, send_after: new Date(Date.now() + 10 * 60_000).toISOString() })
        if (final) out.failed += ids.length
      }
    }

    if (shouldBundle(toSend.length, sent15 ?? 0)) {
      const bundleId = crypto.randomUUID()
      const titles = templateSafe(toSend.map((x) => x.title).join(' · '), 600)
      const res = await sendWhatsApp({
        to: phone.e164, userName: person?.full_name ?? name, apiKey: co.apiKey,
        campaign: co.settings.bundleCampaign,
        templateParams: [name, toSend.length, titles, `${base}/notifications`, templateSafe(co.name, 60)],
      })
      await record(toSend.map((x) => x.d.id), res, Math.max(...toSend.map((x) => x.d.attempts)), bundleId)
      out.bundles++
    } else {
      for (const x of toSend) {
        const ev = alertEvent(x.d.event)
        const res = await sendWhatsApp({
          to: phone.e164, userName: person?.full_name ?? name, apiKey: co.apiKey,
          campaign: co.settings.events[x.d.event]?.campaign ?? ev?.campaign ?? 'mos_alert',
          templateParams: [name, templateSafe(x.title), `${base}${x.path}`, templateSafe(co.name, 60)],
        })
        await record([x.d.id], res, x.d.attempts)
      }
    }
  }
  return out
}

export type SummaryResult = { companies: number; people: number; sent: number; skipped: number }

/** Morning summary: once per person per working day, at or after the start of working hours. */
export async function sendMorningSummaries(now = new Date()): Promise<SummaryResult> {
  const db = createTrustedClient()
  const res: SummaryResult = { companies: 0, people: 0, sent: 0, skipped: 0 }
  const { data: tenants } = await db.from('tenant').select('id, settings')
  const { ymd } = istParts(now)
  for (const t of tenants ?? []) {
    const enabled = (t.settings as { alerts?: { enabled?: boolean } } | null)?.alerts?.enabled === true
    if (!enabled) continue
    const co = await loadCompany(db, t.id)
    if (!co || !isWorkingTime(now, co.settings.hours, co.holidays)) continue
    res.companies++
    const { data: people } = await db.from('user_profile')
      .select('id, full_name, phone, role').eq('tenant_id', t.id).eq('is_active', true).eq('whatsapp_alerts', true).neq('role', 'dealer')
    for (const p of people ?? []) {
      res.people++
      const phone = normaliseIndianMobile(p.phone)
      const { data: counts } = await db.rpc('stab15_summary_counts', { p_user: p.id })
      const line = summaryLine((counts ?? {}) as SummaryCounts)
      // Claim today's summary first (unique per person per day) so a second run sends nothing.
      const { data: row, error } = await db.from('alert_delivery').insert({
        tenant_id: t.id, user_id: p.id, event: 'morning_summary', status: 'sending', summary_date: ymd,
      }).select('id').maybeSingle()
      if (error || !row) continue
      // Alerts held overnight are covered by this summary.
      await db.from('alert_delivery').update({ status: 'summarised', bundle_id: row.id, updated_at: new Date().toISOString() })
        .eq('user_id', p.id).eq('status', 'held')
      if (!line || !phone.ok || !connected(co.apiKey)) {
        await db.from('alert_delivery').update({ status: 'skipped',
          reason: !line ? 'Nothing on their plate' : !phone.ok ? 'No usable mobile number' : 'The company WhatsApp account is not connected',
        }).eq('id', row.id)
        res.skipped++; continue
      }
      const sent = await sendWhatsApp({
        to: phone.e164, userName: p.full_name ?? 'Team', apiKey: co.apiKey, campaign: co.settings.summaryCampaign,
        templateParams: [firstName(p.full_name), templateSafe(line, 600), `${appBaseUrl()}/my-stages`, templateSafe(co.name, 60)],
      })
      await db.from('alert_delivery').update(sent.ok
        ? { status: 'sent', sent_at: new Date().toISOString(), provider_id: sent.messageId,
            reason: sent.mode === 'stub' ? 'Logged — not sent (test mode)' : null }
        : { status: 'failed', reason: sent.error }).eq('id', row.id)
      if (sent.ok) res.sent++; else res.skipped++
    }
  }
  return res
}

/** STAB-16: run the escalation ladder (raises reminders and escalations as alerts). */
export async function runEscalations(now = new Date()): Promise<number> {
  const { data, error } = await createTrustedClient().rpc('stab16_check', { p_now: now.toISOString() })
  if (error) throw new Error(`Escalation check failed: ${error.message}`)
  return (data as number) ?? 0
}

/**
 * STAB-26: the owner's evening summary of the day's sites. Every company with
 * a running site gets one per working day, at the end of working hours, in
 * the app — and on WhatsApp through the outbox when alerts are switched on.
 */
export async function sendEveningSiteSummaries(now = new Date()): Promise<{ companies: number; sent: number }> {
  const db = createTrustedClient()
  const out = { companies: 0, sent: 0 }
  const { ymd } = istParts(now)
  const { data: tenants } = await db.from('tenant').select('id, settings').eq('is_active', true)
  for (const t of tenants ?? []) {
    const settings = readAlertSettings((t.settings as Record<string, unknown> | null)?.alerts)
    const { data: hol } = await db.from('company_holiday').select('holiday_date').eq('tenant_id', t.id)
    const holidays = new Set((hol ?? []).map((h) => String(h.holiday_date)))
    if (!isEveningSummaryTime(now, settings.hours, holidays)) continue
    out.companies++
    const { data, error } = await db.rpc('stab24_evening_summary', { p_tenant: t.id, p_day: ymd })
    if (error) { console.error('[alerts] evening summary failed', t.id, error.message); continue }
    if ((data as { sent?: boolean } | null)?.sent) out.sent++
  }
  return out
}

export async function runAlerts(now = new Date()) {
  const escalations = await runEscalations(now)
  const summary = await sendMorningSummaries(now)
  const evening = await sendEveningSiteSummaries(now)
  const outbox = await processOutbox(now)
  return { escalations, summary, evening, outbox }
}
