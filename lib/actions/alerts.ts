'use server'
// Capability: Platform (notifications) — STAB-15.
// Company alert settings (owner), the company's WhatsApp key (owner, never
// read back), holidays (owner), and each person's own WhatsApp answer and mutes.

import { revalidatePath } from 'next/cache'
import { createClient } from '@/lib/supabase/server'
import { createTrustedClient } from '@/lib/supabase/trusted'
import { ALERT_EVENTS, MUTABLE_EVENTS } from '@/lib/alerts/events'
import { AlertSettingsSchema } from '@/lib/alerts/settings'
import { validHours } from '@/lib/alerts/timing'
import { normaliseIndianMobile } from '@/lib/whatsapp/phone'
import { sendWhatsApp } from '@/lib/aisensy/client'
import { appBaseUrl } from '@/lib/alerts/sender'
import { firstName } from '@/lib/alerts/plan'
import { TARGET_DEFAULTS, validTarget } from '@/lib/escalation/targets'

type Ok = { success: true } | { error: string }

async function me() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return null
  const { data: profile } = await supabase.from('user_profile')
    .select('id, tenant_id, role, is_active, full_name, phone').eq('id', user.id).single()
  if (!profile?.is_active) return null
  return { supabase, user, profile }
}

async function owner() {
  const ctx = await me()
  if (!ctx) return { error: 'Not signed in' as const }
  if (ctx.profile.role !== 'admin') return { error: 'Only the owner can change alert settings' as const }
  return ctx
}

export async function saveAlertSettings(input: {
  enabled: boolean
  hours: { start: string; end: string; days: number[] }
  events: Record<string, { whatsapp: boolean; campaign: string }>
  summaryCampaign: string
  bundleCampaign: string
}): Promise<Ok> {
  const ctx = await owner()
  if ('error' in ctx) return { error: ctx.error }
  const hoursProblem = validHours(input.hours)
  if (hoursProblem) return { error: hoursProblem }
  const known = new Set(ALERT_EVENTS.map((e) => e.code))
  const events: Record<string, { whatsapp: boolean; campaign: string }> = {}
  for (const [code, v] of Object.entries(input.events ?? {})) {
    if (!known.has(code)) continue
    events[code] = { whatsapp: !!v.whatsapp, campaign: v.campaign.trim() }
  }
  const value = {
    enabled: !!input.enabled,
    hours: { start: input.hours.start, end: input.hours.end, days: [...new Set(input.hours.days)].sort() },
    events,
    summary: { campaign: input.summaryCampaign.trim() },
    bundle: { campaign: input.bundleCampaign.trim() },
  }
  const parsed = AlertSettingsSchema.safeParse(value)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    return { error: `${issue.path.join(' › ')}: ${issue.message}` }
  }
  if (value.enabled) {
    const { data: key } = await createTrustedClient().from('tenant_secret')
      .select('kind').eq('tenant_id', ctx.profile.tenant_id).eq('kind', 'aisensy_api_key').maybeSingle()
    if (!key && process.env.AISENSY_STUB !== '1') {
      return { error: 'Connect the company WhatsApp account (AiSensy API key) before switching alerts on' }
    }
  }
  const { error } = await ctx.supabase.rpc('save_company_settings' as never, { p_section: 'alerts', p_value: value } as never)
  if (error) return { error: error.message }
  revalidatePath('/admin/alerts')
  revalidatePath('/', 'layout')
  return { success: true }
}

export async function saveAisensyKey(key: string | null): Promise<Ok> {
  const ctx = await owner()
  if ('error' in ctx) return { error: ctx.error }
  const db = createTrustedClient()
  const trimmed = key?.trim() ?? ''
  if (trimmed && !/^[A-Za-z0-9._\-]{20,2000}$/.test(trimmed)) return { error: 'That does not look like an AiSensy API key' }
  if (trimmed) {
    const { error } = await db.from('tenant_secret').upsert({
      tenant_id: ctx.profile.tenant_id, kind: 'aisensy_api_key', value: trimmed,
      updated_at: new Date().toISOString(), updated_by: ctx.user.id,
    })
    if (error) return { error: error.message }
  } else {
    await db.from('tenant_secret').delete().eq('tenant_id', ctx.profile.tenant_id).eq('kind', 'aisensy_api_key')
  }
  await db.from('audit_log').insert({
    tenant_id: ctx.profile.tenant_id, entity_type: 'tenant', entity_id: ctx.profile.tenant_id,
    action: trimmed ? 'whatsapp_key_saved' : 'whatsapp_key_removed', actor_id: ctx.user.id, actor_role: 'admin',
    new_value: trimmed ? { key_ends: trimmed.slice(-4) } : null,
  })
  revalidatePath('/admin/alerts')
  return { success: true }
}

export async function addHoliday(date: string, name: string): Promise<Ok> {
  const ctx = await owner()
  if ('error' in ctx) return { error: ctx.error }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return { error: 'Pick a date' }
  if (!name.trim()) return { error: 'Give the holiday a name' }
  const { error } = await ctx.supabase.from('company_holiday').insert({
    tenant_id: ctx.profile.tenant_id, holiday_date: date, name: name.trim().slice(0, 80), created_by: ctx.user.id,
  })
  if (error) return { error: error.code === '23505' ? 'That date is already a holiday' : error.message }
  revalidatePath('/admin/alerts')
  return { success: true }
}

export async function removeHoliday(id: string): Promise<Ok> {
  const ctx = await owner()
  if ('error' in ctx) return { error: ctx.error }
  const { error } = await ctx.supabase.from('company_holiday').delete().eq('id', id).eq('tenant_id', ctx.profile.tenant_id)
  if (error) return { error: error.message }
  revalidatePath('/admin/alerts')
  return { success: true }
}

/** The person's own answer: WhatsApp alerts yes or no. */
export async function setMyWhatsAppAlerts(yes: boolean): Promise<Ok> {
  const ctx = await me()
  if (!ctx) return { error: 'Not signed in' }
  if (yes && !normaliseIndianMobile(ctx.profile.phone).ok) {
    return { error: 'Add your mobile number on your profile first' }
  }
  const { error } = await ctx.supabase.from('user_profile').update({
    whatsapp_alerts: yes, whatsapp_alerts_at: new Date().toISOString(),
  }).eq('id', ctx.user.id)
  if (error) return { error: error.message }
  revalidatePath('/', 'layout')
  return { success: true }
}

export async function setMyAlertMutes(codes: string[]): Promise<Ok> {
  const ctx = await me()
  if (!ctx) return { error: 'Not signed in' }
  const allowed = new Set(MUTABLE_EVENTS)
  const clean = [...new Set(codes)].filter((c) => allowed.has(c))
  const { error } = await ctx.supabase.from('user_profile').update({ alert_mute: clean }).eq('id', ctx.user.id)
  if (error) return { error: error.message }
  revalidatePath('/profile')
  return { success: true }
}

/** Owner sends one test message to their own mobile with the company account. */
export async function sendTestAlert(): Promise<Ok> {
  const ctx = await owner()
  if ('error' in ctx) return { error: ctx.error }
  const phone = normaliseIndianMobile(ctx.profile.phone)
  if (!phone.ok) return { error: 'Add your own mobile number on your profile first' }
  const db = createTrustedClient()
  const [{ data: key }, { data: t }] = await Promise.all([
    db.from('tenant_secret').select('value').eq('tenant_id', ctx.profile.tenant_id).eq('kind', 'aisensy_api_key').maybeSingle(),
    db.from('tenant').select('name, settings').eq('id', ctx.profile.tenant_id).single(),
  ])
  if (!key?.value && process.env.AISENSY_STUB !== '1') return { error: 'Connect the company WhatsApp account first' }
  const alerts = (t?.settings as { alerts?: { summary?: { campaign?: string } } } | null)?.alerts
  const res = await sendWhatsApp({
    to: phone.e164, userName: ctx.profile.full_name ?? 'Owner', apiKey: key?.value ?? null,
    campaign: alerts?.summary?.campaign || 'mos_morning_summary',
    templateParams: [firstName(ctx.profile.full_name), 'this is a test alert', `${appBaseUrl()}/notifications`, t?.name ?? 'Your company'],
  })
  if (!res.ok) return { error: `WhatsApp said: ${res.error}` }
  return { success: true }
}

/** STAB-16: owner saves response-time targets (checked again in the database). */
export async function saveTargets(values: Record<string, number>): Promise<Ok> {
  const ctx = await owner()
  if ('error' in ctx) return { error: ctx.error }
  const clean: Record<string, number> = {}
  for (const [k, v] of Object.entries(values)) {
    if (!(k in TARGET_DEFAULTS)) continue
    const n = Number(v)
    if (!validTarget(n)) return { error: 'Targets must be whole or half numbers from 0 to 365' }
    clean[k] = n
  }
  const { error } = await ctx.supabase.rpc('save_company_settings' as never, { p_section: 'targets', p_value: clean } as never)
  if (error) return { error: error.message }
  revalidatePath('/admin/response-times')
  return { success: true }
}
