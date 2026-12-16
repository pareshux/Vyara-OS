'use server'
// Capability: Intelligence (assistant) — INT-009.
// The owner switches the assistant on or off and sets daily limits
// (tenant.settings.assistant through save_company_settings, audited).

import { revalidatePath } from 'next/cache'
import { createClient } from '@/lib/supabase/server'

type Ok = { success: true } | { error: string }

export async function saveAssistantSettings(input: { enabled: boolean; model: 'fast' | 'strong'; person_daily_limit: number; company_daily_limit: number }): Promise<Ok> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: 'Not signed in' }
  const { data: profile } = await supabase.from('user_profile').select('role, is_active').eq('id', user.id).single()
  if (!profile?.is_active || profile.role !== 'admin') return { error: 'Only the owner can change the assistant settings' }
  const person = Number(input.person_daily_limit)
  const company = Number(input.company_daily_limit)
  if (![person, company].every((n) => Number.isInteger(n) && n >= 0 && n <= 5000)) return { error: 'Daily limits must be whole numbers from 0 to 5,000' }
  if (person > company) return { error: "One person's limit can't be more than the company's" }
  const { error } = await supabase.rpc('save_company_settings' as never, {
    p_section: 'assistant', p_value: { enabled: input.enabled === true, model: input.model === 'strong' ? 'strong' : 'fast', person_daily_limit: person, company_daily_limit: company },
  } as never)
  if (error) return { error: error.message }
  revalidatePath('/admin/assistant')
  revalidatePath('/', 'layout')
  return { success: true }
}
