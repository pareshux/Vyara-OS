'use server'
// Capability: Platform — PLAT-030 company AI switch, INT-016 privacy mode.
// Only the owner changes them; every change writes audit_log.

import { revalidatePath } from 'next/cache'
import { createClient } from '@/lib/supabase/server'
import { AI_FEATURE_CODE, currentAIPolicy } from '@/lib/ai/policy'

type Ok = { success: true } | { error: string }

export async function saveAIPolicy(input: { enabled: boolean; privacy: boolean }): Promise<Ok> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: 'Not signed in' }
  const { data: profile } = await supabase.from('user_profile').select('tenant_id, role, is_active').eq('id', user.id).single()
  if (!profile?.is_active || profile.role !== 'admin') return { error: 'Only the owner can change the AI settings' }

  const enabled = input.enabled === true
  const privacy = input.privacy !== false
  const before = await currentAIPolicy()

  // tenant_feature: owners write their own company's rows (0075).
  const { data: existing } = await supabase.from('tenant_feature')
    .select('id, config').eq('tenant_id', profile.tenant_id).eq('code', AI_FEATURE_CODE).maybeSingle()
  const config = { ...((existing?.config as Record<string, unknown> | null) ?? {}), privacy_mode: privacy }
  const { error } = existing
    ? await supabase.from('tenant_feature').update({ is_enabled: enabled, config, updated_at: new Date().toISOString(), updated_by: user.id }).eq('id', existing.id)
    : await supabase.from('tenant_feature').insert({ tenant_id: profile.tenant_id, code: AI_FEATURE_CODE, is_enabled: enabled, config, created_by: user.id, updated_by: user.id })
  if (error) return { error: error.message }

  await supabase.from('audit_log').insert({
    tenant_id: profile.tenant_id, entity_type: 'tenant', entity_id: profile.tenant_id,
    action: 'ai_policy_updated', actor_id: user.id, actor_role: 'admin',
    old_value: before, new_value: { enabled, privacy },
  })
  revalidatePath('/', 'layout')
  return { success: true }
}
