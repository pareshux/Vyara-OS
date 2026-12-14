'use server'
// Capability: Platform (notification transport settings)
// STAB-08 (WA-01): the owner switches WhatsApp payment reminders on or off
// for the company and names the approved AiSensy campaign. Off by default.

import { revalidatePath } from 'next/cache'
import { createClient } from '@/lib/supabase/server'
import { createTrustedClient } from '@/lib/supabase/trusted'
import { REMINDER_FEATURE } from '@/lib/whatsapp/reminder'

export async function saveWhatsAppReminderSettings(params: {
  enabled: boolean
  campaign: string
}): Promise<{ success: true } | { error: string }> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: 'Not authenticated' }
  const { data: profile } = await supabase
    .from('user_profile')
    .select('tenant_id, role')
    .eq('id', user.id)
    .single()
  if (!profile) return { error: 'Not authenticated' }
  if (profile.role !== 'admin') return { error: 'Only the owner can change WhatsApp reminder settings' }

  const campaign = params.campaign.trim()
  if (params.enabled && !campaign) return { error: 'Enter the AiSensy campaign name before switching reminders on' }
  if (campaign && !/^[\w .-]{2,80}$/.test(campaign)) return { error: 'Campaign name: letters, numbers, spaces, - _ . only' }

  const { data: existing } = await supabase
    .from('tenant_feature')
    .select('id')
    .eq('tenant_id', profile.tenant_id)
    .eq('code', REMINDER_FEATURE)
    .maybeSingle()

  const row = {
    is_enabled: params.enabled,
    config: { campaign },
    updated_at: new Date().toISOString(),
    updated_by: user.id,
  }
  const { data: saved, error } = existing
    ? await supabase.from('tenant_feature').update(row).eq('id', existing.id).select('id').single()
    : await supabase.from('tenant_feature')
        .insert({ ...row, tenant_id: profile.tenant_id, code: REMINDER_FEATURE, created_by: user.id })
        .select('id').single()
  if (error || !saved) return { error: error?.message ?? 'Could not save' }

  await createTrustedClient().from('audit_log').insert({
    tenant_id: profile.tenant_id,
    entity_type: 'tenant_feature',
    entity_id: saved.id,
    action: 'whatsapp_reminders_updated',
    actor_id: user.id,
    actor_role: profile.role,
    new_value: { enabled: params.enabled, campaign },
  })

  revalidatePath('/admin/whatsapp')
  revalidatePath('/collections')
  return { success: true }
}
