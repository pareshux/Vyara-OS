/**
 * lib/alerts/settings.ts — STAB-15: a company's alert settings, read from
 * tenant.settings.alerts. Capability: Platform (notifications). Pure.
 *
 * Shape (everything optional; defaults fill the gaps):
 *   { enabled: boolean,
 *     hours: { start: 'HH:MM', end: 'HH:MM', days: number[] },
 *     events: { [code]: { whatsapp?: boolean, campaign?: string } },
 *     summary: { campaign?: string }, bundle: { campaign?: string } }
 */
import { z } from 'zod'
import { ALERT_EVENTS, BUNDLE_CAMPAIGN, SUMMARY_CAMPAIGN, alertEvent } from './events'
import { DEFAULT_HOURS, validHours, type WorkingHours } from './timing'

const Campaign = z.string().trim().regex(/^[A-Za-z0-9_\- ]{1,80}$/, 'Use letters, numbers, - or _')

export const AlertSettingsSchema = z.object({
  enabled: z.boolean().optional(),
  hours: z.object({
    start: z.string(), end: z.string(), days: z.array(z.number().int().min(1).max(7)),
  }).optional(),
  events: z.record(z.string(), z.object({ whatsapp: z.boolean().optional(), campaign: Campaign.optional() })).optional(),
  summary: z.object({ campaign: Campaign.optional() }).optional(),
  bundle: z.object({ campaign: Campaign.optional() }).optional(),
}).passthrough()

export type AlertSettingsInput = z.infer<typeof AlertSettingsSchema>

export type AlertSettings = {
  enabled: boolean
  hours: WorkingHours
  events: Record<string, { whatsapp: boolean; campaign: string }>
  summaryCampaign: string
  bundleCampaign: string
}

export function readAlertSettings(raw: unknown): AlertSettings {
  const parsed = AlertSettingsSchema.safeParse(raw ?? {})
  const s = parsed.success ? parsed.data : {}
  const hours = s.hours && !validHours(s.hours) ? s.hours : DEFAULT_HOURS
  const events: AlertSettings['events'] = {}
  for (const e of ALERT_EVENTS) {
    const o = s.events?.[e.code]
    events[e.code] = { whatsapp: o?.whatsapp ?? e.whatsapp, campaign: o?.campaign || e.campaign }
  }
  return {
    enabled: s.enabled === true,
    hours,
    events,
    summaryCampaign: s.summary?.campaign || SUMMARY_CAMPAIGN,
    bundleCampaign: s.bundle?.campaign || BUNDLE_CAMPAIGN,
  }
}

/** Does this event go on WhatsApp for this company? Unknown events never do. */
export function whatsappFor(settings: AlertSettings, event: string | null | undefined): boolean {
  if (!event || !alertEvent(event)) return false
  return settings.events[event]?.whatsapp ?? false
}
