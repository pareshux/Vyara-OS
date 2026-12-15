/**
 * Assistant settings (INT-009) — tenant.settings.assistant. Capability:
 * Intelligence. Pure; the database (save_company_settings) validates writes.
 */
import type { ModelTier } from './models'

export type AssistantSettings = { enabled: boolean; model: ModelTier; person_daily_limit: number; company_daily_limit: number }

export const ASSISTANT_DEFAULTS: AssistantSettings = { enabled: true, model: 'fast', person_daily_limit: 60, company_daily_limit: 300 }

/** Who may use the assistant in v1: owners and managers. */
export const ASSISTANT_ROLES = ['admin', 'manager'] as const

export function canUseAssistant(role: string | null | undefined): boolean {
  return role === 'admin' || role === 'manager'
}

export function readAssistantSettings(settings: unknown): AssistantSettings {
  const a = (settings && typeof settings === 'object' ? (settings as { assistant?: unknown }).assistant : null) as Record<string, unknown> | null
  if (!a || typeof a !== 'object') return { ...ASSISTANT_DEFAULTS }
  const int = (v: unknown, d: number) => {
    const n = Number(v)
    return Number.isInteger(n) && n >= 0 && n <= 5000 ? n : d
  }
  return {
    enabled: a.enabled === false || a.enabled === 'false' ? false : true,
    model: a.model === 'strong' ? 'strong' : 'fast',
    person_daily_limit: int(a.person_daily_limit, ASSISTANT_DEFAULTS.person_daily_limit),
    company_daily_limit: int(a.company_daily_limit, ASSISTANT_DEFAULTS.company_daily_limit),
  }
}

/** Example questions shown in the empty panel. */
export const EXAMPLE_QUESTIONS = [
  'How much did customers pay us this month?',
  'Which customers owe us the most, and how overdue?',
  'Which projects are blocked, and on whom?',
  "What's past its target right now?",
  'How many leads came in this week, and how many did we win?',
  'Who did the field team visit today?',
]
