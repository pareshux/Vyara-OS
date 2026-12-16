'use server'
// Capability: Intelligence (assistant) — INT-009.
// The owner switches the assistant on or off and sets the daily limit per
// person (tenant.settings.assistant through save_company_settings, audited).
// What the plan includes is set by Mindbox staff (saveAssistantPlan).

import { revalidatePath } from 'next/cache'
import { createClient } from '@/lib/supabase/server'
import { createTrustedClient } from '@/lib/supabase/trusted'
import { isMindboxStaff, readAssistantPlan } from '@/lib/assistant/settings'

type Ok = { success: true } | { error: string }

export async function saveAssistantSettings(input: { enabled: boolean; person_daily_limit: number }): Promise<Ok> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: 'Not signed in' }
  const { data: profile } = await supabase.from('user_profile').select('role, is_active, tenant_id').eq('id', user.id).single()
  if (!profile?.is_active || profile.role !== 'admin') return { error: 'Only the owner can change the assistant settings' }
  const person = Number(input.person_daily_limit)
  if (!Number.isInteger(person) || person < 0 || person > 5000) return { error: 'The daily limit must be a whole number from 0 to 5,000' }
  const { data: tenant } = await supabase.from('tenant').select('settings').eq('id', profile.tenant_id).single()
  const plan = readAssistantPlan(tenant?.settings)
  if (person > plan.company_daily_limit) return { error: `Your plan allows ${plan.company_daily_limit} questions a day for the whole company` }
  const { error } = await supabase.rpc('save_company_settings' as never, {
    p_section: 'assistant', p_value: { enabled: input.enabled === true, person_daily_limit: person },
  } as never)
  if (error) return { error: error.message }
  revalidatePath('/admin/assistant')
  revalidatePath('/', 'layout')
  return { success: true }
}

/**
 * Mindbox staff only: what the company's plan includes — questions a month,
 * the company's daily cap and the model. Written to tenant.settings.plan with
 * the service key (customers can't write that section), audited.
 */
export async function saveAssistantPlan(input: { monthly_limit: number; company_daily_limit: number; model: 'fast' | 'strong' }): Promise<Ok> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: 'Not signed in' }
  if (!isMindboxStaff(user.email)) return { error: 'Only Mindbox staff can change the plan' }
  const { data: profile } = await supabase.from('user_profile').select('role, is_active, tenant_id').eq('id', user.id).single()
  if (!profile?.is_active) return { error: 'Not allowed' }
  const monthly = Number(input.monthly_limit)
  const daily = Number(input.company_daily_limit)
  if (!Number.isInteger(monthly) || monthly < 0 || monthly > 1_000_000) return { error: 'Questions a month must be a whole number up to 10,00,000' }
  if (!Number.isInteger(daily) || daily < 0 || daily > 100_000) return { error: 'Questions a day must be a whole number up to 1,00,000' }
  if (input.model !== 'fast' && input.model !== 'strong') return { error: 'Choose a model' }
  const trusted = createTrustedClient()
  const { data: t } = await trusted.from('tenant').select('settings').eq('id', profile.tenant_id).single()
  const settings = (t?.settings ?? {}) as Record<string, unknown>
  const old = (settings.plan ?? {}) as Record<string, unknown>
  const next = { ...old, assistant_monthly_limit: monthly, assistant_company_daily_limit: daily, assistant_model: input.model }
  const { error } = await trusted.from('tenant').update({ settings: { ...settings, plan: next } }).eq('id', profile.tenant_id)
  if (error) return { error: error.message }
  await trusted.from('audit_log').insert({
    tenant_id: profile.tenant_id, entity_type: 'tenant', entity_id: profile.tenant_id, action: 'assistant_plan_updated',
    actor_id: user.id, actor_role: profile.role, old_value: old, new_value: { ...next, by: 'Mindbox staff' },
  })
  revalidatePath('/admin/assistant')
  return { success: true }
}
