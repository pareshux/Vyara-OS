'use server'

/**
 * lib/actions/staff-customers.ts — PLAT-031 / PLAT-032: Mindbox staff create
 * customer companies, pick their products, run trials and invite the owner.
 * Capability: Platform (tenancy).
 *
 * Only people in MINDBOX_STAFF_EMAILS may call these. Writes go through the
 * server key (tenant rows have no user write rule) and every change writes
 * an audit_log row in the customer's company.
 *
 * Create a customer:
 *   1. the owner's email must not already have a login;
 *   2. an invite login is made (no Supabase email), then the company, its
 *      module switches, the starter pack and the owner's profile;
 *   3. the invite goes out by email (Resend); if email isn't set up or fails,
 *      the setup link comes back so staff can share it on WhatsApp.
 */

import { revalidatePath } from 'next/cache'
import { headers } from 'next/headers'
import { createTrustedClient } from '@/lib/supabase/trusted'
import { staffUser, getCustomer, type StaffUser } from '@/lib/staff/customers'
import { featureSwitches, isProductKey, type ProductKey } from '@/lib/products/catalog'
import { trialEnd } from '@/lib/tenants/access'
import { applyStarterPack } from '@/lib/starter-packs/apply'
import { normaliseIndianMobile } from '@/lib/whatsapp/phone'
import { sendEmail } from '@/lib/email/send'
import { inviteEmail } from '@/lib/email/templates'

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

type Fail = { error: string }
export type InviteOutcome = { email_sent: boolean; setup_link?: string; email_error?: string }

async function requestOrigin(): Promise<string> {
  const h = await headers()
  const origin = h.get('origin')
  if (origin) return origin
  const host = h.get('x-forwarded-host') ?? h.get('host') ?? 'localhost:3000'
  const proto = h.get('x-forwarded-proto') ?? (host.startsWith('localhost') || host.startsWith('127.') ? 'http' : 'https')
  return `${proto}://${host}`
}

async function audit(staff: StaffUser, tenantId: string, action: string, oldValue: unknown, newValue: unknown) {
  await createTrustedClient().from('audit_log').insert({
    tenant_id: tenantId, entity_type: 'tenant', entity_id: tenantId, action,
    actor_id: staff.id, actor_role: 'mindbox_staff',
    old_value: oldValue ?? null, new_value: newValue ?? null,
    metadata: { staff_email: staff.email },
  })
}

function cleanProducts(input: unknown): ProductKey[] | Fail {
  if (!Array.isArray(input)) return { error: 'Choose at least one product' }
  const keys = Array.from(new Set(input.filter(isProductKey)))
  if (keys.length === 0) return { error: 'Choose at least one product' }
  return keys
}

function slugFrom(name: string): string {
  const base = name.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/\b(pvt|private|ltd|limited|llp)\b/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30) || 'company'
  return `${base}-${Math.random().toString(36).slice(2, 6)}`
}

/** Send (or fall back to sharing) the owner's invite. */
async function deliverInvite(p: {
  email: string; firstName: string; company: string; link: string; products: ProductKey[] | null; trialEndsAt: string | null
}): Promise<InviteOutcome> {
  const mail = inviteEmail({ firstName: p.firstName, company: p.company, link: p.link, products: p.products, trialEndsAt: p.trialEndsAt })
  const sent = await sendEmail({ to: p.email, ...mail })
  if (sent.ok) return { email_sent: true }
  return { email_sent: false, setup_link: p.link, email_error: sent.reason === 'not_configured' ? 'Email sending isn’t set up yet' : sent.error }
}

export type NewCustomerInput = {
  company: string
  firstName: string
  lastName: string
  email: string
  phone?: string
  products: string[]
  accountType: 'trial' | 'customer'
  trialDays?: number
  starterPack: 'hvac' | 'generic' | 'none'
}

export async function createCustomer(input: NewCustomerInput): Promise<({ tenant_id: string } & InviteOutcome) | Fail> {
  const staff = await staffUser()
  if (!staff) return { error: 'Only Mindbox staff can do this' }

  const company = (input.company ?? '').trim()
  const firstName = (input.firstName ?? '').trim()
  const lastName = (input.lastName ?? '').trim()
  const email = (input.email ?? '').trim().toLowerCase()
  if (company.length < 2) return { error: 'Enter the company name' }
  if (!firstName) return { error: 'Enter the owner’s first name' }
  if (!EMAIL_RE.test(email)) return { error: 'That email address doesn’t look right' }
  let phone: string | null = null
  if (input.phone && input.phone.trim()) {
    const ph = normaliseIndianMobile(input.phone)
    if (!ph.ok) return { error: 'That mobile number doesn’t look right (10-digit Indian mobile)' }
    phone = ph.e164
  }
  const products = cleanProducts(input.products)
  if ('error' in products) return products
  const accountType = input.accountType === 'trial' ? 'trial' : 'customer'
  const days = Number(input.trialDays ?? 7)
  if (accountType === 'trial' && (!Number.isInteger(days) || days < 1 || days > 90)) return { error: 'Trial length must be 1 to 90 days' }
  if (!['hvac', 'generic', 'none'].includes(input.starterPack)) return { error: 'Choose a starter setup' }

  const trusted = createTrustedClient()
  const { data: found } = await trusted.rpc('auth_user_by_email', { p_email: email })
  const existing = (Array.isArray(found) ? found[0] : found) as { id: string } | undefined
  if (existing?.id) return { error: 'This email already has a MindboxOS login. Use a different email for the owner.' }

  const origin = await requestOrigin()
  const fullName = [firstName, lastName].filter(Boolean).join(' ')
  const { data: gen, error: genErr } = await trusted.auth.admin.generateLink({
    type: 'invite', email,
    options: { data: { full_name: fullName, first_name: firstName, last_name: lastName }, redirectTo: `${origin}/auth/set-password` },
  })
  if (genErr || !gen?.user || !gen.properties?.hashed_token) return { error: 'Could not create the owner’s login. Please try again.' }
  const userId = gen.user.id
  const link = `${origin}/auth/set-password?token_hash=${gen.properties.hashed_token}&type=invite`

  const trialEndsAt = accountType === 'trial' ? trialEnd(days).toISOString() : null
  const { data: tenant, error: tErr } = await trusted.from('tenant').insert({
    name: company, slug: slugFrom(company), plan: 'pilot', settings: {},
    products, account_type: accountType, trial_ends_at: trialEndsAt,
  }).select('id').single()
  if (tErr || !tenant) {
    await trusted.auth.admin.deleteUser(userId)
    return { error: 'Could not create the company. Please try again.' }
  }
  const tenantId = tenant.id as string

  // Module switches: the products' own on, the rest of theirs off; AI and
  // WhatsApp payment reminders stay off until the owner turns them on.
  const switches = { ...featureSwitches(products), enable_ai_surfaces: false, enable_whatsapp_reminders: false }
  const { error: fErr } = await trusted.from('tenant_feature').upsert(
    Object.entries(switches).map(([code, is_enabled]) => ({ tenant_id: tenantId, code, is_enabled })),
    { onConflict: 'tenant_id,code' },
  )
  if (fErr) return { error: `Company created, but its module switches failed: ${fErr.message}` }

  const { error: pErr } = await trusted.from('user_profile').insert({
    id: userId, tenant_id: tenantId, role: 'admin', full_name: fullName, phone, is_active: true,
  })
  if (pErr) return { error: `Company created, but the owner’s profile failed: ${pErr.message}` }

  if (input.starterPack !== 'none') {
    const pack = await applyStarterPack(trusted, tenantId, input.starterPack, { actorId: userId })
    if ('error' in pack) return { error: `Company created, but the starter setup failed: ${pack.error}` }
  }

  await audit(staff, tenantId, 'customer_created', null, {
    company, owner_email: email, products, account_type: accountType, trial_ends_at: trialEndsAt, starter_pack: input.starterPack,
  })

  const outcome = await deliverInvite({ email, firstName, company, link, products, trialEndsAt })
  revalidatePath('/staff')
  return { tenant_id: tenantId, ...outcome }
}

/** A fresh invite for an owner who hasn't signed in yet. */
export async function resendOwnerInvite(tenantId: string, ownerId: string): Promise<InviteOutcome | Fail> {
  const staff = await staffUser()
  if (!staff) return { error: 'Only Mindbox staff can do this' }
  const c = await getCustomer(tenantId)
  if (!c) return { error: 'Company not found' }
  const owner = c.owners.find((o) => o.id === ownerId)
  if (!owner || !owner.email) return { error: 'Owner not found' }
  if (owner.signedIn) return { error: `${owner.name} has already signed in. They can use “Forgot password?” on the sign-in page.` }

  const origin = await requestOrigin()
  const { data: gen, error } = await createTrustedClient().auth.admin.generateLink({ type: 'magiclink', email: owner.email })
  if (error || !gen?.properties?.hashed_token) return { error: 'Could not create a new link. Please try again.' }
  const link = `${origin}/auth/set-password?token_hash=${gen.properties.hashed_token}&type=magiclink`
  const firstName = owner.name.split(' ')[0] || owner.name
  await audit(staff, tenantId, 'owner_reinvited', null, { owner_email: owner.email })
  return deliverInvite({ email: owner.email, firstName, company: c.name, link, products: c.products, trialEndsAt: c.accountType === 'trial' ? c.trialEndsAt : null })
}

/** Start or extend a trial: it ends `days` days from now, or from its current end if that is later. Unlocks a trial lock. */
export async function extendTrial(tenantId: string, days: number): Promise<{ trial_ends_at: string } | Fail> {
  const staff = await staffUser()
  if (!staff) return { error: 'Only Mindbox staff can do this' }
  if (!Number.isInteger(days) || days < 1 || days > 90) return { error: 'Choose 1 to 90 days' }
  const c = await getCustomer(tenantId)
  if (!c) return { error: 'Company not found' }
  const now = new Date()
  const from = c.accountType === 'trial' && c.trialEndsAt && new Date(c.trialEndsAt) > now ? new Date(c.trialEndsAt) : now
  const ends = trialEnd(days, from).toISOString()
  const unlock = c.lockReason === 'trial_ended'
  const { error } = await createTrustedClient().from('tenant').update({
    account_type: 'trial', trial_ends_at: ends, trial_end_emailed_at: null,
    ...(unlock ? { locked_at: null, lock_reason: null } : {}),
  }).eq('id', tenantId)
  if (error) return { error: 'Could not save. Please try again.' }
  await audit(staff, tenantId, 'trial_extended', { account_type: c.accountType, trial_ends_at: c.trialEndsAt, locked: !!c.lockedAt }, { trial_ends_at: ends, days })
  revalidatePath('/staff')
  return { trial_ends_at: ends }
}

/** Trial → paying customer. Clears a trial lock (a manual lock stays). */
export async function convertToCustomer(tenantId: string): Promise<{ ok: true } | Fail> {
  const staff = await staffUser()
  if (!staff) return { error: 'Only Mindbox staff can do this' }
  const c = await getCustomer(tenantId)
  if (!c) return { error: 'Company not found' }
  if (c.accountType === 'customer') return { error: `${c.name} is already a customer` }
  const unlock = c.lockReason === 'trial_ended'
  const { error } = await createTrustedClient().from('tenant').update({
    account_type: 'customer', trial_ends_at: null, trial_end_emailed_at: null,
    ...(unlock ? { locked_at: null, lock_reason: null } : {}),
  }).eq('id', tenantId)
  if (error) return { error: 'Could not save. Please try again.' }
  await audit(staff, tenantId, 'converted_to_customer', { account_type: 'trial', trial_ends_at: c.trialEndsAt }, { account_type: 'customer' })
  revalidatePath('/staff')
  return { ok: true }
}

/** Pause or resume a company by hand. Resuming doesn't lift a trial that has run out — extend it instead. */
export async function setLocked(tenantId: string, locked: boolean): Promise<{ ok: true } | Fail> {
  const staff = await staffUser()
  if (!staff) return { error: 'Only Mindbox staff can do this' }
  const c = await getCustomer(tenantId)
  if (!c) return { error: 'Company not found' }
  if (locked && c.lockedAt) return { error: `${c.name} is already locked` }
  if (!locked && c.lockReason !== 'manual') return { error: c.lockReason === 'trial_ended' ? 'The trial has ended — extend it or switch to Customer' : `${c.name} isn’t paused` }
  const { error } = await createTrustedClient().from('tenant').update(
    locked ? { locked_at: new Date().toISOString(), lock_reason: 'manual' } : { locked_at: null, lock_reason: null },
  ).eq('id', tenantId)
  if (error) return { error: 'Could not save. Please try again.' }
  await audit(staff, tenantId, locked ? 'customer_locked' : 'customer_unlocked', null, null)
  revalidatePath('/staff')
  return { ok: true }
}

/** Change the company's products; their module switches follow. */
export async function setProducts(tenantId: string, input: string[]): Promise<{ ok: true } | Fail> {
  const staff = await staffUser()
  if (!staff) return { error: 'Only Mindbox staff can do this' }
  const products = cleanProducts(input)
  if ('error' in products) return products
  const c = await getCustomer(tenantId)
  if (!c) return { error: 'Company not found' }
  const trusted = createTrustedClient()
  const { error } = await trusted.from('tenant').update({ products }).eq('id', tenantId)
  if (error) return { error: 'Could not save. Please try again.' }
  const { error: fErr } = await trusted.from('tenant_feature').upsert(
    Object.entries(featureSwitches(products)).map(([code, is_enabled]) => ({ tenant_id: tenantId, code, is_enabled })),
    { onConflict: 'tenant_id,code' },
  )
  if (fErr) return { error: `Products saved, but module switches failed: ${fErr.message}` }
  await audit(staff, tenantId, 'products_changed', { products: c.products }, { products })
  revalidatePath('/staff')
  return { ok: true }
}
