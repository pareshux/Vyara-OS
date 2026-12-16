'use server'

import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { createTrustedClient } from '@/lib/supabase/trusted'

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
  const { data: profile } = await createTrustedClient()
    .from('user_profile').select('is_active').eq('id', signed.user.id).maybeSingle()
  if (profile && profile.is_active === false) {
    await supabase.auth.signOut()
    return { error: 'Your login has been switched off. Ask the company owner if you think this is a mistake.' }
  }

  redirect('/dashboard?landing=1')
}
