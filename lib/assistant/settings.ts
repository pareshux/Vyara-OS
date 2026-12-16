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

/**
 * What the company's plan includes (tenant.settings.plan) — set by Mindbox,
 * not by the customer: save_company_settings has no 'plan' section, so only
 * server code with the service key writes it (staff screen or SQL).
 * Older companies may still carry model / company_daily_limit under
 * settings.assistant; those are read as the fallback.
 */
export type AssistantPlan = { monthly_limit: number; company_daily_limit: number; model: ModelTier }

export const PLAN_DEFAULTS: AssistantPlan = { monthly_limit: 3000, company_daily_limit: 300, model: 'fast' }

export function readAssistantPlan(settings: unknown): AssistantPlan {
  const s = (settings && typeof settings === 'object' ? settings : {}) as { plan?: Record<string, unknown>; assistant?: Record<string, unknown> }
  const p = (s.plan && typeof s.plan === 'object' ? s.plan : {}) as Record<string, unknown>
  const a = (s.assistant && typeof s.assistant === 'object' ? s.assistant : {}) as Record<string, unknown>
  const int = (v: unknown, max: number) => {
    const n = Number(v)
    return v != null && v !== '' && Number.isInteger(n) && n >= 0 && n <= max ? n : null
  }
  return {
    monthly_limit: int(p.assistant_monthly_limit, 1_000_000) ?? PLAN_DEFAULTS.monthly_limit,
    company_daily_limit: int(p.assistant_company_daily_limit, 100_000) ?? int(a.company_daily_limit, 5000) ?? PLAN_DEFAULTS.company_daily_limit,
    model: p.assistant_model === 'strong' || p.assistant_model === 'fast' ? p.assistant_model : a.model === 'strong' ? 'strong' : 'fast',
  }
}

/** The first day of this India month (YYYY-MM-01) and of the next one. */
export function monthBounds(today: string): { start: string; next: string } {
  const [y, m] = today.split('-').map(Number)
  const ny = m === 12 ? y + 1 : y
  const nm = m === 12 ? 1 : m + 1
  return { start: `${y}-${String(m).padStart(2, '0')}-01`, next: `${ny}-${String(nm).padStart(2, '0')}-01` }
}

/** Mindbox people who see models, cost and the model test (server env, comma-separated emails). */
export function isMindboxStaff(email: string | null | undefined): boolean {
  if (!email) return false
  const list = (process.env.MINDBOX_STAFF_EMAILS ?? '').split(',').map((e) => e.trim().toLowerCase()).filter(Boolean)
  return list.includes(email.toLowerCase())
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
