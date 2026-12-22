'use server'

// Capability: Platform (auth)
// STAB-05 (DLR-05) — after someone sets their password, record a dealer's
// first sign-in and tell the page where to go next.
// PLAT-032 — the first time someone opens an invite, they also give their
// first name, last name and mobile (the sign-up form).

import { createClient } from '@/lib/supabase/server'
import { createTrustedClient } from '@/lib/supabase/trusted'
import { getDealerContext, markDealerAccepted } from '@/lib/dealer/context'
import { normaliseIndianMobile } from '@/lib/whatsapp/phone'

export async function finishAccountSetup(): Promise<{ next: string }> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { next: '/login' }
  const ctx = await getDealerContext(supabase, user.id)
  if (ctx) {
    await markDealerAccepted(ctx)
    return { next: '/dealer-portal/dashboard' }
  }
  return { next: '/dashboard?landing=1' }
}

export type SignupProfile = { needsProfile: boolean; firstName: string; lastName: string; phone: string; company: string | null }

/**
 * What the sign-up form starts with. Only an invite (or a re-sent setup link)
 * for someone who hasn't filled in the form asks for their details; password
 * resets just set the password.
 */
export async function getSignupProfile(linkType: string | null): Promise<SignupProfile> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  const empty = { needsProfile: false, firstName: '', lastName: '', phone: '', company: null }
  if (!user) return empty
  const meta = (user.user_metadata ?? {}) as { signed_up_at?: string; first_name?: string; last_name?: string; full_name?: string }
  // A setup link re-sent to someone invited (magiclink) counts as an invite.
  const invited = linkType === 'invite' || (linkType === 'magiclink' && !!user.invited_at)
  if (meta.signed_up_at || !invited) return empty
  const trusted = createTrustedClient()
  const { data: p } = await trusted.from('user_profile').select('full_name, phone, tenant_id').eq('id', user.id).maybeSingle()
  const full = (p?.full_name as string | null) ?? meta.full_name ?? ''
  const [first, ...rest] = full.trim().split(/\s+/)
  const { data: t } = p?.tenant_id ? await trusted.from('tenant').select('name').eq('id', p.tenant_id).maybeSingle() : { data: null }
  return {
    needsProfile: true,
    firstName: meta.first_name ?? first ?? '',
    lastName: meta.last_name ?? rest.join(' '),
    phone: ((p?.phone as string | null) ?? '').replace(/\D/g, '').replace(/^91(?=\d{10}$)/, ''),
    company: (t?.name as string | null) ?? null,
  }
}

/** Save the sign-up form's details to the person's own profile. */
export async function completeSignup(input: { firstName: string; lastName: string; phone: string }): Promise<{ ok: true } | { error: string }> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: 'Your link has expired. Ask for a new invite.' }
  const firstName = input.firstName.trim()
  const lastName = input.lastName.trim()
  if (!firstName) return { error: 'Enter your first name' }
  if (!lastName) return { error: 'Enter your last name' }
  const phone = normaliseIndianMobile(input.phone)
  if (!phone.ok) return { error: 'Enter a 10-digit Indian mobile number' }
  const fullName = `${firstName} ${lastName}`.slice(0, 120)

  const trusted = createTrustedClient()
  const { data: prof } = await trusted.from('user_profile').select('id').eq('id', user.id).maybeSingle()
  if (prof) {
    const { error } = await trusted.from('user_profile').update({ full_name: fullName, phone: phone.e164 }).eq('id', user.id)
    if (error) return { error: 'Could not save your details. Please try again.' }
  }
  await trusted.auth.admin.updateUserById(user.id, {
    user_metadata: { ...(user.user_metadata ?? {}), full_name: fullName, first_name: firstName, last_name: lastName, signed_up_at: new Date().toISOString() },
  })
  return { ok: true }
}
