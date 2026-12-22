'use server'

import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { createTrustedClient } from '@/lib/supabase/trusted'
import { tenantAccess } from '@/lib/tenants/access'
import { isMindboxStaff } from '@/lib/assistant/settings'

export async function signIn(formData: FormData) {
  const email = formData.get('email') as string
  const password = formData.get('password') as string

  const supabase = await createClient()

  const { data: signed, error } = await supabase.auth.signInWithPassword({ email, password })

  if (error) {
    return { error: error.message }
  }

  // STAB-13: a deactivated team member (or revoked dealer) can't sign in.
  // Read with the server key: the login's own token may not carry a company
  // claim once it is switched off, so its own row can be hidden from it.
  const trusted = createTrustedClient()
  const { data: profile } = await trusted
    .from('user_profile').select('is_active, tenant_id').eq('id', signed.user.id).maybeSingle()
  // PLAT-032: Mindbox staff without a company of their own go to the staff console.
  if (!profile && isMindboxStaff(signed.user.email)) redirect('/staff')
  if (profile && profile.is_active === false) {
    await supabase.auth.signOut()
    return { error: 'Your login has been switched off. Ask the company owner if you think this is a mistake.' }
  }

  // PLAT-032: the company's trial has ended or Mindbox has paused it — show
  // why and how to reach us instead of the app.
  if (profile?.tenant_id) {
    const { data: tenant } = await trusted
      .from('tenant').select('account_type, trial_ends_at, locked_at, lock_reason').eq('id', profile.tenant_id).maybeSingle()
    if (tenantAccess(tenant).state === 'locked') redirect('/account-locked')
  }

  redirect('/dashboard?landing=1')
}
