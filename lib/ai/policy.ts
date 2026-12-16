/**
 * Company AI policy (PLAT-030, INT-016). Capability: Platform.
 *
 * One place answers "may this company's data go to an AI model, and how?".
 * Stored in the tenant_feature row 'enable_ai_surfaces' (owner-only writes):
 *   is_enabled            — the company AI switch. No row = OFF.
 *   config.privacy_mode   — the AI sees placeholders instead of names, notes
 *                           and amounts (lib/assistant/privacy.ts). Unset = ON.
 *
 * Every entry point that sends company data to a model checks this first:
 *   assistant — /api/assistant, /api/assistant/eval
 *   summary   — daily digest, owner / customer / visit / team briefs
 *   reader    — photo, voice-note and pasted-text reading; needs the real
 *               content, so it is refused while privacy mode is on.
 */
import { cache } from 'react'
import { getTenantFeatures } from '@/lib/auth/features'

export type AIUse = 'assistant' | 'summary' | 'reader'
export type AIPolicy = { enabled: boolean; privacy: boolean }

export const AI_FEATURE_CODE = 'enable_ai_surfaces'

export const AI_OFF_MESSAGE = 'AI features are switched off for your company. The owner can turn them on in Settings → Privacy & AI.'
export const AI_READER_PRIVACY_MESSAGE = "Reading photos, voice notes and pasted text needs the real content, so it's off while privacy mode is on. Fill this in by hand, or ask the owner about Settings → Privacy & AI."

export function policyFromRow(row: { is_enabled?: boolean | null; config?: unknown } | null | undefined): AIPolicy {
  if (!row) return { enabled: false, privacy: true }
  const cfg = (row.config && typeof row.config === 'object' ? row.config : {}) as Record<string, unknown>
  return { enabled: row.is_enabled === true, privacy: cfg.privacy_mode !== false }
}

/** Why this use is refused, or null when it's allowed. */
export function aiRefusal(policy: AIPolicy, use: AIUse): string | null {
  if (!policy.enabled) return AI_OFF_MESSAGE
  if (use === 'reader' && policy.privacy) return AI_READER_PRIVACY_MESSAGE
  return null
}

export function aiAllows(policy: AIPolicy, use: AIUse): boolean {
  return aiRefusal(policy, use) === null
}

/** For server code that knows the company (cron jobs, service-role paths). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function aiPolicyFor(db: { from: (table: string) => any }, tenantId: string): Promise<AIPolicy> {
  const { data } = await db
    .from('tenant_feature')
    .select('is_enabled, config')
    .eq('tenant_id', tenantId)
    .eq('code', AI_FEATURE_CODE)
    .maybeSingle()
  return policyFromRow(data)
}

/** For the signed-in person's company (RLS picks the row). Cached per request. */
export const currentAIPolicy = cache(async (): Promise<AIPolicy> => {
  const f = (await getTenantFeatures())[AI_FEATURE_CODE]
  // getTenantFeatures falls back to the code default (off) when there's no row.
  return { enabled: f.is_enabled, privacy: f.config.privacy_mode !== false }
})

/** Thrown inside AI plumbing when a use isn't allowed; callers show .message. */
export class AIRefusedError extends Error {
  constructor(message: string) { super(message); this.name = 'AIRefusedError' }
}
