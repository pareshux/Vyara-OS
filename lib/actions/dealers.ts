'use server'

import { revalidatePath } from 'next/cache'
import { createClient } from '@/lib/supabase/server'
import { headers } from 'next/headers'
import { createTrustedClient } from '@/lib/supabase/trusted'

async function getActorContext() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return null
  const { data: profile } = await supabase
    .from('user_profile')
    .select('tenant_id, role')
    .eq('id', user.id)
    .single()
  if (!profile) return null
  return { supabase, userId: user.id, tenantId: profile.tenant_id, role: profile.role }
}

// ─── createDealerFromFirm ────────────────────────────────────────────────────

export async function createDealerFromFirm(params: {
  firm_id: string
  tier_id?: string | null
  territory_id?: string | null
  credit_limit?: number
  credit_period_days?: number
  dormancy_threshold_days?: number
  notes?: string
}): Promise<{ id: string; dealer_code: string } | { error: string }> {
  const ctx = await getActorContext()
  if (!ctx) return { error: 'Not authenticated' }
  if (ctx.role !== 'admin' && ctx.role !== 'manager') {
    return { error: 'Only admins or managers can create dealers' }
  }

  // Confirm firm exists and isn't already a dealer
  const { data: firm } = await ctx.supabase
    .from('firm')
    .select('id, name')
    .eq('id', params.firm_id)
    .is('deleted_at', null)
    .maybeSingle()
  if (!firm) return { error: 'Firm not found' }

  const { data: existing } = await ctx.supabase
    .from('dealer')
    .select('id')
    .eq('firm_id', params.firm_id)
    .is('deleted_at', null)
    .maybeSingle()
  if (existing) return { error: 'This firm is already registered as a dealer' }

  const { data, error } = await ctx.supabase
    .from('dealer')
    .insert({
      tenant_id: ctx.tenantId,
      firm_id: params.firm_id,
      tier_id: params.tier_id ?? null,
      territory_id: params.territory_id ?? null,
      credit_limit: params.credit_limit ?? null,
      credit_period_days: params.credit_period_days ?? 30,
      dormancy_threshold_days: params.dormancy_threshold_days ?? 90,
      notes: params.notes?.trim() || null,
      created_by: ctx.userId,
      updated_by: ctx.userId,
    })
    .select('id, dealer_code')
    .single()
  if (error) return { error: error.message }

  revalidatePath('/dealers')
  return { id: data.id, dealer_code: data.dealer_code as string }
}

// ─── updateDealer ────────────────────────────────────────────────────────────

export async function updateDealer(
  dealerId: string,
  patch: Partial<{
    tier_id: string | null
    territory_id: string | null
    credit_limit: number | null
    credit_period_days: number
    dormancy_threshold_days: number
    notes: string | null
    is_active: boolean
  }>
): Promise<{ success: true } | { error: string }> {
  const ctx = await getActorContext()
  if (!ctx) return { error: 'Not authenticated' }
  if (ctx.role !== 'admin' && ctx.role !== 'manager') {
    return { error: 'Only admins or managers can edit dealers' }
  }

  const { error } = await ctx.supabase
    .from('dealer')
    .update({ ...patch, updated_at: new Date().toISOString(), updated_by: ctx.userId })
    .eq('id', dealerId)
  if (error) return { error: error.message }

  revalidatePath('/dealers')
  revalidatePath(`/dealers/${dealerId}`)
  return { success: true }
}

// ─── deactivate / reactivate ────────────────────────────────────────────────

export async function setDealerActive(
  dealerId: string,
  isActive: boolean
): Promise<{ success: true } | { error: string }> {
  const res = await updateDealer(dealerId, { is_active: isActive })
  if ('error' in res) return res
  if (!isActive) {
    // STAB-05 (DLR-12): sign every login of this dealer out now. The database
    // already hides everything from them (current_dealer_id checks is_active).
    const ctx = await getActorContext()
    if (ctx) {
      const trusted = createTrustedClient()
      const { data: links } = await trusted
        .from('dealer_user')
        .select('auth_user_id')
        .eq('dealer_id', dealerId)
        .eq('tenant_id', ctx.tenantId)
      for (const l of links ?? []) {
        await trusted.rpc('end_user_sessions', { p_user_id: l.auth_user_id })
      }
    }
  }
  return res
}

// ─── inviteDealerUser ────────────────────────────────────────────────────────
/**
 * STAB-05 (DLR-04, DLR-05). Gives a person a login for this dealer.
 *
 *   * A brand-new email gets an account and an invite email; the link in it
 *     opens /auth/set-password. If the email can't be sent, a setup link is
 *     returned instead so the team can share it (e.g. on WhatsApp).
 *   * An email that already has an account is NEVER taken over: staff
 *     accounts, accounts in another company, and logins of another dealer are
 *     refused. Only an account that has never been used can be linked.
 *   * Re-inviting someone who hasn't signed in yet returns a fresh setup link.
 */
export async function inviteDealerUser(params: {
  dealer_id: string
  email: string
  full_name: string
}): Promise<
  { id: string; user_id: string; setup_link?: string; email_sent: boolean }
  | { error: string }
> {
  const ctx = await getActorContext()
  if (!ctx) return { error: 'Not authenticated' }
  if (ctx.role !== 'admin' && ctx.role !== 'manager') {
    return { error: 'Only admins or managers can invite dealer users' }
  }
  const email = params.email.trim().toLowerCase()
  const fullName = params.full_name.trim()
  if (!email || !fullName) return { error: 'Email and full name are required' }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { error: 'That email address doesn\u2019t look right' }

  const { data: dealer } = await ctx.supabase
    .from('dealer')
    .select('id, tenant_id')
    .eq('id', params.dealer_id)
    .is('deleted_at', null)
    .maybeSingle()
  if (!dealer || dealer.tenant_id !== ctx.tenantId) return { error: 'Dealer not found' }

  const trusted = createTrustedClient()
  const origin = await requestOrigin()
  const redirectTo = `${origin}/auth/set-password`

  const { data: found } = await trusted.rpc('auth_user_by_email', { p_email: email })
  const existing = (Array.isArray(found) ? found[0] : found) as { id: string; last_sign_in_at: string | null } | undefined

  if (existing) {
    const { data: profile } = await trusted
      .from('user_profile')
      .select('tenant_id, role')
      .eq('id', existing.id)
      .maybeSingle()
    if (profile && profile.tenant_id !== ctx.tenantId) {
      return { error: 'This email already has an account with another company. Use a different email for this dealer.' }
    }
    if (profile && profile.role !== 'dealer') {
      return { error: 'This email belongs to a member of your team. Use a different email for the dealer login.' }
    }
    const { data: links } = await trusted
      .from('dealer_user')
      .select('id, dealer_id, is_active')
      .eq('auth_user_id', existing.id)
    const other = (links ?? []).find((l) => l.dealer_id !== params.dealer_id)
    if (other) return { error: 'This email is already the login for another dealer.' }
    const mine = (links ?? []).find((l) => l.dealer_id === params.dealer_id)
    if (mine && !mine.is_active) return { error: 'This login was revoked. Use Reactivate instead.' }
    if (existing.last_sign_in_at) {
      return mine
        ? { error: 'This person already has access. They can use \u201cForgot password?\u201d on the sign-in page.' }
        : { error: 'This email already has an account that has been used. Use a different email for this dealer.' }
    }

    // Never signed in: safe to (re)issue a setup link and link it to this dealer
    if (!profile) {
      const { error: pErr } = await trusted.from('user_profile').insert({
        id: existing.id, tenant_id: ctx.tenantId, role: 'dealer', full_name: fullName, is_active: true,
      })
      if (pErr) return { error: 'Could not set up the login. Please try again.' }
    }
    let linkId = mine?.id
    if (!linkId) {
      const { data: link, error: lErr } = await trusted
        .from('dealer_user')
        .insert({ tenant_id: ctx.tenantId, dealer_id: params.dealer_id, auth_user_id: existing.id, invited_by: ctx.userId })
        .select('id')
        .single()
      if (lErr || !link) return { error: 'Could not link the login to this dealer. Please try again.' }
      linkId = link.id
    }
    const setup = await makeSetupLink(email, origin)
    if ('error' in setup) return setup
    revalidatePath(`/dealers/${params.dealer_id}`)
    return { id: linkId, user_id: existing.id, setup_link: setup.link, email_sent: false }
  }

  // Brand-new account
  let authUserId: string
  let emailSent = false
  let setupLink: string | undefined
  const { data: invited, error: inviteErr } = await trusted.auth.admin.inviteUserByEmail(email, {
    data: { full_name: fullName },
    redirectTo,
  })
  if (!inviteErr && invited?.user) {
    authUserId = invited.user.id
    emailSent = true
  } else {
    // Email couldn't be sent (or invites are off) — create the account and hand back a link
    const { data: gen, error: genErr } = await trusted.auth.admin.generateLink({
      type: 'invite', email, options: { data: { full_name: fullName }, redirectTo },
    })
    if (genErr || !gen?.user) return { error: 'Could not create the login. Please try again.' }
    authUserId = gen.user.id
    setupLink = `${origin}/auth/set-password?token_hash=${gen.properties.hashed_token}&type=invite`
  }

  const { error: profileErr } = await trusted.from('user_profile').insert({
    id: authUserId, tenant_id: ctx.tenantId, role: 'dealer', full_name: fullName, is_active: true,
  })
  if (profileErr) return { error: 'Could not set up the login. Please try again.' }

  const { data: link, error: linkErr } = await trusted
    .from('dealer_user')
    .insert({ tenant_id: ctx.tenantId, dealer_id: params.dealer_id, auth_user_id: authUserId, invited_by: ctx.userId })
    .select('id')
    .single()
  if (linkErr || !link) return { error: 'Could not link the login to this dealer. Please try again.' }

  revalidatePath(`/dealers/${params.dealer_id}`)
  return { id: link.id, user_id: authUserId, setup_link: setupLink, email_sent: emailSent }
}

// ─── getDealerSetupLink ──────────────────────────────────────────────────────
/**
 * A fresh one-time setup link for a dealer login that has never been used,
 * for sharing when the invite email didn't arrive. Using it makes any earlier
 * invite link stop working. Never available once the person has signed in.
 */
export async function getDealerSetupLink(
  dealerUserId: string
): Promise<{ link: string } | { error: string }> {
  const ctx = await getActorContext()
  if (!ctx) return { error: 'Not authenticated' }
  if (ctx.role !== 'admin' && ctx.role !== 'manager') {
    return { error: 'Only admins or managers can share setup links' }
  }
  const trusted = createTrustedClient()
  const { data: du } = await trusted
    .from('dealer_user')
    .select('auth_user_id, is_active')
    .eq('id', dealerUserId)
    .eq('tenant_id', ctx.tenantId)
    .maybeSingle()
  if (!du) return { error: 'Login not found' }
  if (!du.is_active) return { error: 'This login is revoked' }
  const { data: u } = await trusted.auth.admin.getUserById(du.auth_user_id)
  if (!u?.user?.email) return { error: 'Login not found' }
  if (u.user.last_sign_in_at) {
    return { error: 'This person has already signed in. They can use \u201cForgot password?\u201d on the sign-in page.' }
  }
  return makeSetupLink(u.user.email, await requestOrigin())
}

async function makeSetupLink(email: string, origin: string): Promise<{ link: string } | { error: string }> {
  const trusted = createTrustedClient()
  const { data, error } = await trusted.auth.admin.generateLink({ type: 'magiclink', email })
  if (error || !data?.properties?.hashed_token) return { error: 'Could not create a setup link. Please try again.' }
  return { link: `${origin}/auth/set-password?token_hash=${data.properties.hashed_token}&type=magiclink` }
}

async function requestOrigin(): Promise<string> {
  const h = await headers()
  const origin = h.get('origin')
  if (origin) return origin
  const host = h.get('x-forwarded-host') ?? h.get('host') ?? 'localhost:3000'
  const proto = h.get('x-forwarded-proto') ?? (host.startsWith('localhost') || host.startsWith('127.') ? 'http' : 'https')
  return `${proto}://${host}`
}

// ─── revokeDealerUser ────────────────────────────────────────────────────────

export async function revokeDealerUser(
  dealerUserId: string,
  reason: string
): Promise<{ success: true } | { error: string }> {
  const ctx = await getActorContext()
  if (!ctx) return { error: 'Not authenticated' }
  if (ctx.role !== 'admin' && ctx.role !== 'manager') {
    return { error: 'Only admins or managers can revoke dealer users' }
  }
  if (!reason.trim()) return { error: 'Revocation reason is required' }

  const trusted = createTrustedClient()
  const { data: link } = await trusted
    .from('dealer_user')
    .select('dealer_id, auth_user_id, is_active')
    .eq('id', dealerUserId)
    .eq('tenant_id', ctx.tenantId)
    .maybeSingle()
  if (!link) return { error: 'Dealer-user link not found' }
  if (!link.is_active) return { error: 'This dealer user is already revoked' }

  const { error } = await trusted
    .from('dealer_user')
    .update({
      is_active: false,
      revoked_at: new Date().toISOString(),
      revoked_by: ctx.userId,
      revoke_reason: reason.trim(),
    })
    .eq('id', dealerUserId)
    .eq('tenant_id', ctx.tenantId)
  if (error) return { error: 'Could not revoke the login. Please try again.' }

  // Lose access entirely: profile off, and signed out everywhere right now
  await trusted
    .from('user_profile')
    .update({ is_active: false })
    .eq('id', link.auth_user_id)
    .eq('tenant_id', ctx.tenantId)
    .eq('role', 'dealer')
  await trusted.rpc('end_user_sessions', { p_user_id: link.auth_user_id })

  revalidatePath(`/dealers/${link.dealer_id}`)
  return { success: true }
}

// ─── reactivateDealerUser ────────────────────────────────────────────────────

export async function reactivateDealerUser(
  dealerUserId: string
): Promise<{ success: true } | { error: string }> {
  const ctx = await getActorContext()
  if (!ctx) return { error: 'Not authenticated' }
  if (ctx.role !== 'admin' && ctx.role !== 'manager') {
    return { error: 'Only admins or managers can reactivate dealer users' }
  }

  const trusted = createTrustedClient()
  const { data: link } = await trusted
    .from('dealer_user')
    .select('dealer_id, auth_user_id')
    .eq('id', dealerUserId)
    .eq('tenant_id', ctx.tenantId)
    .maybeSingle()
  if (!link) return { error: 'Dealer-user link not found' }

  const { error } = await trusted
    .from('dealer_user')
    .update({ is_active: true, revoked_at: null, revoked_by: null, revoke_reason: null })
    .eq('id', dealerUserId)
    .eq('tenant_id', ctx.tenantId)
  if (error) return { error: 'Could not reactivate the login. Please try again.' }

  await trusted
    .from('user_profile')
    .update({ is_active: true })
    .eq('id', link.auth_user_id)
    .eq('tenant_id', ctx.tenantId)
    .eq('role', 'dealer')

  revalidatePath(`/dealers/${link.dealer_id}`)
  return { success: true }
}
