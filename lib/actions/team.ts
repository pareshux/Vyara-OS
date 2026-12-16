'use server'

/**
 * lib/actions/team.ts — STAB-13 / PLAT-023: team and people.
 * Capability: Platform (people, roles, departments).
 *
 * Rules agreed in the STAB-13 edge-case doc (15 Dec 2026):
 *   1. Departments are the company's own list, each with a menu setting.
 *   2. Owners invite anyone; managers invite team members only, and can't
 *      change roles or deactivate anyone.
 *   3. Roles show as Owner / Manager / Team member; the database keeps at
 *      least one active owner.
 *   4. Deactivating hands the person's open work over (one person, or per
 *      kind; stage work can go back to each project's owner; skipping is
 *      allowed) and signs them out — one database step (stab13_deactivate).
 *   5. Department, job title, territory: owner, or a manager for a team
 *      member. People edit their own name, phone and photo.
 *   6. A wrong email on an invite nobody has used can be corrected;
 *      otherwise invite again.
 *   7. Reactivating gives the login back, not the work.
 *
 * Writes to user_profile go through the trusted client after the checks
 * below (the login rules only let people edit their own row); every change
 * writes an audit_log row.
 */

import { revalidatePath } from 'next/cache'
import { headers } from 'next/headers'
import { createClient } from '@/lib/supabase/server'
import { createTrustedClient } from '@/lib/supabase/trusted'
import { MENU_HREFS, STANDARD_DEPARTMENTS, departmentKey } from '@/lib/team/menu'
import { normaliseIndianMobile } from '@/lib/whatsapp/phone'

type Role = 'admin' | 'manager' | 'sales_engineer'
const ROLES: Role[] = ['admin', 'manager', 'sales_engineer']
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

type Ctx = {
  supabase: Awaited<ReturnType<typeof createClient>>
  userId: string
  tenantId: string
  role: string
}

async function actor(): Promise<Ctx | null> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return null
  const { data: p } = await supabase
    .from('user_profile')
    .select('tenant_id, role, is_active')
    .eq('id', user.id)
    .single()
  if (!p || !p.is_active || p.role === 'dealer') return null
  return { supabase, userId: user.id, tenantId: p.tenant_id, role: p.role }
}

async function audit(ctx: Ctx, entityType: string, entityId: string, action: string, oldValue: unknown, newValue: unknown) {
  await createTrustedClient().from('audit_log').insert({
    tenant_id: ctx.tenantId, entity_type: entityType, entity_id: entityId, action,
    actor_id: ctx.userId, actor_role: ctx.role, old_value: oldValue ?? null, new_value: newValue ?? null,
  })
}

async function requestOrigin(): Promise<string> {
  const h = await headers()
  const origin = h.get('origin')
  if (origin) return origin
  const host = h.get('x-forwarded-host') ?? h.get('host') ?? 'localhost:3000'
  const proto = h.get('x-forwarded-proto') ?? (host.startsWith('localhost') || host.startsWith('127.') ? 'http' : 'https')
  return `${proto}://${host}`
}

async function setupLink(email: string, origin: string): Promise<{ link: string } | { error: string }> {
  const { data, error } = await createTrustedClient().auth.admin.generateLink({ type: 'magiclink', email })
  if (error || !data?.properties?.hashed_token) return { error: 'Could not create a setup link. Please try again.' }
  return { link: `${origin}/auth/set-password?token_hash=${data.properties.hashed_token}&type=magiclink` }
}

/** The member, in the actor's company, plus their login status. */
async function member(ctx: Ctx, userId: string) {
  const trusted = createTrustedClient()
  const { data: p } = await trusted
    .from('user_profile')
    .select('id, tenant_id, role, full_name, department, job_title, territory, phone, is_active, reports_to')
    .eq('id', userId)
    .eq('tenant_id', ctx.tenantId)
    .maybeSingle()
  if (!p || p.role === 'dealer') return null
  const { data: s } = await trusted.rpc('stab13_login_status', { p_ids: [userId] })
  const login = (Array.isArray(s) ? s[0] : s) as { email: string; last_sign_in_at: string | null } | undefined
  return { ...p, email: login?.email ?? null, signedIn: !!login?.last_sign_in_at }
}

async function activeDepartment(tenantId: string, key: string | null): Promise<boolean> {
  if (!key) return true
  const { data } = await createTrustedClient()
    .from('department').select('is_active').eq('tenant_id', tenantId).eq('key', key).maybeSingle()
  return !!data?.is_active
}

function cleanText(v: string | null | undefined, max: number): string | null {
  const t = (v ?? '').trim().replace(/\s+/g, ' ')
  return t ? t.slice(0, max) : null
}

// ─── Read ─────────────────────────────────────────────────────────────────

export type TeamMember = {
  id: string
  full_name: string
  role: Role
  department: string | null
  job_title: string | null
  territory: string | null
  phone: string | null
  is_active: boolean
  /** STAB-16: who they report to (escalations go here). */
  reports_to: string | null
  email: string | null
  status: 'active' | 'invited' | 'deactivated'
  last_sign_in_at: string | null
  invited_at: string | null
}

export type Department = {
  id: string
  key: string
  name: string
  sort_order: number
  is_active: boolean
  menu: string[] | null
  /** STAB-17c: people here raise invoices and record payments. */
  can_bill: boolean
  people: number
}

export async function getTeam(): Promise<
  { me: { id: string; role: string }; members: TeamMember[]; departments: Department[] } | { error: string }
> {
  const ctx = await actor()
  if (!ctx) return { error: 'Not signed in' }
  if (ctx.role !== 'admin' && ctx.role !== 'manager') return { error: 'Only owners and managers can see the team' }
  const trusted = createTrustedClient()
  const [{ data: people }, { data: depts }] = await Promise.all([
    trusted.from('user_profile')
      .select('id, full_name, role, department, job_title, territory, phone, is_active, reports_to')
      .eq('tenant_id', ctx.tenantId).neq('role', 'dealer').order('full_name'),
    trusted.from('department').select('id, key, name, sort_order, is_active, menu, can_bill')
      .eq('tenant_id', ctx.tenantId).order('sort_order').order('name'),
  ])
  const ids = (people ?? []).map((p) => p.id)
  const { data: logins } = ids.length
    ? await trusted.rpc('stab13_login_status', { p_ids: ids })
    : { data: [] }
  const byId = new Map(((logins ?? []) as { id: string; email: string; last_sign_in_at: string | null; invited_at: string | null }[]).map((l) => [l.id, l]))
  const members: TeamMember[] = (people ?? []).map((p) => {
    const l = byId.get(p.id)
    return {
      ...p,
      role: p.role as Role,
      email: l?.email ?? null,
      last_sign_in_at: l?.last_sign_in_at ?? null,
      invited_at: l?.invited_at ?? null,
      status: !p.is_active ? 'deactivated' : l?.last_sign_in_at ? 'active' : 'invited',
    }
  })
  const departments: Department[] = (depts ?? []).map((d) => ({
    ...d,
    menu: (d.menu as string[] | null) ?? null,
    people: members.filter((m) => m.department === d.key && m.is_active).length,
  }))
  return { me: { id: ctx.userId, role: ctx.role }, members, departments }
}

// ─── Invite ───────────────────────────────────────────────────────────────

export async function inviteStaff(params: {
  email: string
  full_name: string
  role: Role
  department?: string | null
  job_title?: string | null
}): Promise<{ user_id: string; email_sent: boolean; setup_link?: string } | { error: string }> {
  const ctx = await actor()
  if (!ctx) return { error: 'Not signed in' }
  if (ctx.role !== 'admin' && ctx.role !== 'manager') return { error: 'Only owners and managers can invite people' }
  if (!ROLES.includes(params.role)) return { error: 'Choose a role' }
  if (ctx.role === 'manager' && params.role !== 'sales_engineer') {
    return { error: 'Managers can invite team members only. Ask an owner to add a manager or owner.' }
  }
  const email = params.email.trim().toLowerCase()
  const fullName = cleanText(params.full_name, 80)
  if (!fullName) return { error: 'Enter their name' }
  if (!EMAIL_RE.test(email)) return { error: 'That email address doesn’t look right' }
  const department = params.department || null
  if (!(await activeDepartment(ctx.tenantId, department))) return { error: 'Choose one of your departments' }
  const jobTitle = cleanText(params.job_title, 60)

  const trusted = createTrustedClient()
  const origin = await requestOrigin()
  const { data: found } = await trusted.rpc('auth_user_by_email', { p_email: email })
  const existing = (Array.isArray(found) ? found[0] : found) as { id: string; last_sign_in_at: string | null } | undefined

  if (existing) {
    const { data: prof } = await trusted
      .from('user_profile').select('tenant_id, role, is_active, full_name').eq('id', existing.id).maybeSingle()
    if (prof && prof.tenant_id !== ctx.tenantId) {
      return { error: 'This email already has an account with another company. Use a different email.' }
    }
    if (prof?.role === 'dealer') return { error: 'This email is a dealer login. Use a different email for a team member.' }
    if (prof && !prof.is_active) return { error: `${prof.full_name} was deactivated. Reactivate them from the team list instead.` }
    if (prof) {
      if (existing.last_sign_in_at) return { error: `${prof.full_name} is already on your team.` }
      // Invited, never signed in: hand out a fresh link (the earlier one stops working).
      const link = await setupLink(email, origin)
      if ('error' in link) return link
      await audit(ctx, 'user_profile', existing.id, 'user_reinvited', null, { email })
      revalidatePath('/admin/team')
      return { user_id: existing.id, email_sent: false, setup_link: link.link }
    }
    // An account with no profile: only if it has never been used.
    if (existing.last_sign_in_at) return { error: 'This email already has an account that has been used. Use a different email.' }
    const { error: pErr } = await trusted.from('user_profile').insert({
      id: existing.id, tenant_id: ctx.tenantId, role: params.role, full_name: fullName,
      department, job_title: jobTitle, is_active: true,
    })
    if (pErr) return { error: 'Could not set up the login. Please try again.' }
    const link = await setupLink(email, origin)
    if ('error' in link) return link
    await audit(ctx, 'user_profile', existing.id, 'user_invited', null, { email, role: params.role, department })
    revalidatePath('/admin/team')
    return { user_id: existing.id, email_sent: false, setup_link: link.link }
  }

  // Brand-new account: invite email, or a setup link to share if email can't go.
  const redirectTo = `${origin}/auth/set-password`
  let userId: string
  let emailSent = false
  let link: string | undefined
  const { data: inv, error: invErr } = await trusted.auth.admin.inviteUserByEmail(email, {
    data: { full_name: fullName }, redirectTo,
  })
  if (!invErr && inv?.user) {
    userId = inv.user.id
    emailSent = true
  } else {
    const { data: gen, error: genErr } = await trusted.auth.admin.generateLink({
      type: 'invite', email, options: { data: { full_name: fullName }, redirectTo },
    })
    if (genErr || !gen?.user) return { error: 'Could not create the login. Please try again.' }
    userId = gen.user.id
    link = `${origin}/auth/set-password?token_hash=${gen.properties.hashed_token}&type=invite`
  }
  const { error: profErr } = await trusted.from('user_profile').insert({
    id: userId, tenant_id: ctx.tenantId, role: params.role, full_name: fullName,
    department, job_title: jobTitle, is_active: true,
  })
  if (profErr) return { error: 'Could not set up the login. Please try again.' }
  await audit(ctx, 'user_profile', userId, 'user_invited', null, { email, role: params.role, department })
  revalidatePath('/admin/team')
  return { user_id: userId, email_sent: emailSent, setup_link: link }
}

/** A fresh one-time setup link for someone who hasn't signed in yet. */
export async function getStaffSetupLink(userId: string): Promise<{ link: string } | { error: string }> {
  const ctx = await actor()
  if (!ctx) return { error: 'Not signed in' }
  const m = await member(ctx, userId)
  if (!m) return { error: 'Person not found' }
  if (!(ctx.role === 'admin' || (ctx.role === 'manager' && m.role === 'sales_engineer'))) {
    return { error: 'Only an owner can do this for a manager or owner' }
  }
  if (!m.is_active) return { error: 'This person is deactivated' }
  if (m.signedIn) return { error: `${m.full_name} has already signed in. They can use “Forgot password?” on the sign-in page.` }
  if (!m.email) return { error: 'Login not found' }
  return setupLink(m.email, await requestOrigin())
}

/** Decision 6: fix a mistyped email, only while nobody has used the invite. */
export async function correctInviteEmail(userId: string, newEmail: string): Promise<{ link: string } | { error: string }> {
  const ctx = await actor()
  if (!ctx) return { error: 'Not signed in' }
  const m = await member(ctx, userId)
  if (!m) return { error: 'Person not found' }
  if (!(ctx.role === 'admin' || (ctx.role === 'manager' && m.role === 'sales_engineer'))) {
    return { error: 'Only an owner can do this for a manager or owner' }
  }
  if (!m.is_active) return { error: 'This person is deactivated' }
  if (m.signedIn) return { error: 'This invite has been used, so the email can’t be changed here. Invite the right email instead.' }
  const email = newEmail.trim().toLowerCase()
  if (!EMAIL_RE.test(email)) return { error: 'That email address doesn’t look right' }
  if (email === m.email) return { error: 'That’s the same email' }
  const trusted = createTrustedClient()
  const { data: found } = await trusted.rpc('auth_user_by_email', { p_email: email })
  if (Array.isArray(found) ? found.length : found) return { error: 'That email already has an account. Use a different email.' }
  const { error } = await trusted.auth.admin.updateUserById(userId, { email, email_confirm: true })
  if (error) return { error: 'Could not change the email. Please try again.' }
  await audit(ctx, 'user_profile', userId, 'invite_email_corrected', { email: m.email }, { email })
  revalidatePath('/admin/team')
  return setupLink(email, await requestOrigin())
}

// ─── Edit ─────────────────────────────────────────────────────────────────

export async function updateMember(userId: string, patch: {
  full_name?: string
  role?: Role
  department?: string | null
  job_title?: string | null
  territory?: string | null
  reports_to?: string | null
}): Promise<{ success: true } | { error: string }> {
  const ctx = await actor()
  if (!ctx) return { error: 'Not signed in' }
  if (ctx.role !== 'admin' && ctx.role !== 'manager') return { error: 'Only owners and managers can edit people' }
  const m = await member(ctx, userId)
  if (!m) return { error: 'Person not found' }
  if (ctx.role === 'manager') {
    if (m.role !== 'sales_engineer') return { error: 'Managers can edit team members only' }
    if (patch.role !== undefined && patch.role !== m.role) return { error: 'Only an owner can change someone’s role' }
  }

  const next: Record<string, unknown> = {}
  if (patch.full_name !== undefined) {
    const n = cleanText(patch.full_name, 80)
    if (!n) return { error: 'Enter their name' }
    if (n !== m.full_name) next.full_name = n
  }
  if (patch.role !== undefined && patch.role !== m.role) {
    if (!ROLES.includes(patch.role)) return { error: 'Choose a role' }
    if (!m.is_active) return { error: 'Reactivate them before changing their role' }
    next.role = patch.role
  }
  if (patch.department !== undefined && (patch.department || null) !== m.department) {
    if (!(await activeDepartment(ctx.tenantId, patch.department || null))) return { error: 'Choose one of your departments' }
    next.department = patch.department || null
  }
  if (patch.job_title !== undefined && cleanText(patch.job_title, 60) !== m.job_title) next.job_title = cleanText(patch.job_title, 60)
  if (patch.territory !== undefined && cleanText(patch.territory, 60) !== m.territory) next.territory = cleanText(patch.territory, 60)
  // STAB-16: who they report to — owner only; checked again in the database (same company, active, no loops).
  if (patch.reports_to !== undefined && (patch.reports_to || null) !== (m.reports_to ?? null)) {
    if (ctx.role !== 'admin') return { error: 'Only the owner can change who someone reports to' }
    next.reports_to = patch.reports_to || null
  }
  if (Object.keys(next).length === 0) return { success: true }

  const { error } = await createTrustedClient()
    .from('user_profile').update({ ...next, updated_at: new Date().toISOString() })
    .eq('id', userId).eq('tenant_id', ctx.tenantId)
  if (error) {
    if (/active owner/.test(error.message)) return { error: 'The company needs at least one active owner — make someone else an owner first.' }
    if (/loop|themselves|active person/.test(error.message)) return { error: error.message }
    return { error: 'Could not save. Please try again.' }
  }
  const old = Object.fromEntries(Object.keys(next).map((k) => [k, (m as Record<string, unknown>)[k] ?? null]))
  await audit(ctx, 'user_profile', userId, next.role ? 'user_role_changed' : 'user_updated', old, next)
  // A role change applies on their next request; end sessions so the token's role is fresh.
  if (next.role) await createTrustedClient().rpc('end_user_sessions', { p_user_id: userId })
  revalidatePath('/admin/team')
  return { success: true }
}

// ─── Deactivate / reactivate ─────────────────────────────────────────────

export type Holdings = {
  projects: number; stage_work: number; helping: number; tasks: number; leads: number; orders: number
  dispatches: number; complaints: number; vehicles: number; warehouses: number
  approval_rules: string[]; stage_defaults: string[]
}

export async function getHoldings(userId: string): Promise<{ holdings: Holdings; name: string } | { error: string }> {
  const ctx = await actor()
  if (!ctx) return { error: 'Not signed in' }
  if (ctx.role !== 'admin') return { error: 'Only an owner can deactivate people' }
  const m = await member(ctx, userId)
  if (!m) return { error: 'Person not found' }
  const { data, error } = await createTrustedClient().rpc('stab13_holdings', { p_user: userId })
  if (error || !data) return { error: 'Could not read their work. Please try again.' }
  return { holdings: data as Holdings, name: m.full_name }
}

export type HandoverPlan = {
  projects?: string | null
  stage_work?: string | null // a person, or 'project_owner'
  tasks?: string | null
  leads?: string | null
  orders?: string | null
  dispatches?: string | null
  complaints?: string | null
}

export async function deactivateMember(userId: string, plan: HandoverPlan): Promise<
  { moved: Record<string, number> } | { error: string }
> {
  const ctx = await actor()
  if (!ctx) return { error: 'Not signed in' }
  if (ctx.role !== 'admin') return { error: 'Only an owner can deactivate people' }
  if (userId === ctx.userId) return { error: 'You can’t deactivate yourself' }
  const clean = Object.fromEntries(Object.entries(plan).filter(([, v]) => v))
  const { data, error } = await createTrustedClient().rpc('stab13_deactivate', {
    p_actor: ctx.userId, p_user: userId, p_plan: clean,
  })
  if (error) {
    if (/active owner/.test(error.message)) return { error: 'The company needs at least one active owner — make someone else an owner first.' }
    return { error: error.message.replace(/^.*?ERROR:\s*/, '') || 'Could not deactivate. Please try again.' }
  }
  revalidatePath('/admin/team')
  revalidatePath('/my-stages')
  return { moved: (data ?? {}) as Record<string, number> }
}

/** Cancel an invite nobody has used: the login is switched off. */
export async function cancelInvite(userId: string): Promise<{ success: true } | { error: string }> {
  const ctx = await actor()
  if (!ctx) return { error: 'Not signed in' }
  if (ctx.role !== 'admin') return { error: 'Only an owner can cancel an invite' }
  const m = await member(ctx, userId)
  if (!m) return { error: 'Person not found' }
  if (m.signedIn) return { error: `${m.full_name} has signed in — use Deactivate instead.` }
  const r = await deactivateMember(userId, {})
  return 'error' in r ? r : { success: true }
}

/** Decision 7: the login comes back; their earlier work stays where it went. */
export async function reactivateMember(userId: string): Promise<{ success: true } | { error: string }> {
  const ctx = await actor()
  if (!ctx) return { error: 'Not signed in' }
  if (ctx.role !== 'admin') return { error: 'Only an owner can reactivate people' }
  const m = await member(ctx, userId)
  if (!m) return { error: 'Person not found' }
  if (m.is_active) return { error: `${m.full_name} is already active` }
  const patch: Record<string, unknown> = { is_active: true, updated_at: new Date().toISOString() }
  // A retired department isn't kept on a returning person.
  if (m.department && !(await activeDepartment(ctx.tenantId, m.department))) patch.department = null
  const { error } = await createTrustedClient()
    .from('user_profile').update(patch).eq('id', userId).eq('tenant_id', ctx.tenantId)
  if (error) return { error: 'Could not reactivate. Please try again.' }
  await audit(ctx, 'user_profile', userId, 'user_reactivated', { is_active: false }, patch)
  revalidatePath('/admin/team')
  return { success: true }
}

// ─── Departments (owner) ─────────────────────────────────────────────────

function cleanMenu(menu: string[] | null | undefined): string[] | null {
  if (menu === null || menu === undefined) return null
  return Array.from(new Set(menu.filter((h) => MENU_HREFS.has(h))))
}

export async function createDepartment(params: { name: string; menu?: string[] | null }): Promise<{ id: string } | { error: string }> {
  const ctx = await actor()
  if (!ctx) return { error: 'Not signed in' }
  if (ctx.role !== 'admin') return { error: 'Only an owner can change departments' }
  const name = cleanText(params.name, 60)
  if (!name || name.length < 2) return { error: 'Enter a department name' }
  const key = departmentKey(name)
  if (key.length < 2) return { error: 'Use letters or numbers in the name' }
  const { data: dup } = await ctx.supabase.from('department').select('id, is_active').eq('tenant_id', ctx.tenantId).eq('key', key).maybeSingle()
  if (dup) return { error: dup.is_active ? 'You already have that department' : 'That department is retired — bring it back instead' }
  const { data: last } = await ctx.supabase.from('department').select('sort_order').eq('tenant_id', ctx.tenantId)
    .order('sort_order', { ascending: false }).limit(1).maybeSingle()
  const { data, error } = await ctx.supabase.from('department').insert({
    tenant_id: ctx.tenantId, key, name, sort_order: (last?.sort_order ?? 0) + 10,
    menu: cleanMenu(params.menu), created_by: ctx.userId, updated_by: ctx.userId,
  }).select('id').single()
  if (error || !data) return { error: 'Could not add the department. Please try again.' }
  await audit(ctx, 'department', data.id, 'department_created', null, { key, name })
  revalidatePath('/admin/team')
  return { id: data.id }
}

export async function updateDepartment(id: string, patch: {
  name?: string; menu?: string[] | null; is_active?: boolean; sort_order?: number; can_bill?: boolean
}): Promise<{ success: true } | { error: string }> {
  const ctx = await actor()
  if (!ctx) return { error: 'Not signed in' }
  if (ctx.role !== 'admin') return { error: 'Only an owner can change departments' }
  const { data: d } = await ctx.supabase.from('department').select('id, name, menu, is_active, sort_order, can_bill')
    .eq('id', id).eq('tenant_id', ctx.tenantId).maybeSingle()
  if (!d) return { error: 'Department not found' }
  const next: Record<string, unknown> = {}
  if (patch.name !== undefined) {
    const n = cleanText(patch.name, 60)
    if (!n || n.length < 2) return { error: 'Enter a department name' }
    next.name = n
  }
  if (patch.menu !== undefined) next.menu = cleanMenu(patch.menu)
  if (patch.is_active !== undefined) next.is_active = patch.is_active
  if (patch.sort_order !== undefined) next.sort_order = Math.round(patch.sort_order)
  if (patch.can_bill !== undefined && patch.can_bill !== d.can_bill) next.can_bill = patch.can_bill
  if (Object.keys(next).length === 0) return { success: true }
  const { error } = await ctx.supabase.from('department').update({ ...next, updated_by: ctx.userId })
    .eq('id', id).eq('tenant_id', ctx.tenantId)
  if (error) return { error: /Stages still go to/.test(error.message) ? error.message : 'Could not save. Please try again.' }
  await audit(ctx, 'department', id, 'department_updated',
    Object.fromEntries(Object.keys(next).map((k) => [k, (d as Record<string, unknown>)[k]])), next)
  revalidatePath('/admin/team')
  return { success: true }
}

export async function deleteDepartment(id: string): Promise<{ success: true } | { error: string }> {
  const ctx = await actor()
  if (!ctx) return { error: 'Not signed in' }
  if (ctx.role !== 'admin') return { error: 'Only an owner can change departments' }
  const { data: d } = await ctx.supabase.from('department').select('id, key, name').eq('id', id).eq('tenant_id', ctx.tenantId).maybeSingle()
  if (!d) return { error: 'Department not found' }
  const { error } = await ctx.supabase.from('department').delete().eq('id', id).eq('tenant_id', ctx.tenantId)
  if (error) return { error: /in use/.test(error.message) ? `${d.name} is in use — retire it instead.` : 'Could not delete. Please try again.' }
  await audit(ctx, 'department', id, 'department_deleted', { key: d.key, name: d.name }, null)
  revalidatePath('/admin/team')
  return { success: true }
}

/** Add whichever of the six standard departments the company doesn't have. */
export async function addStandardDepartments(): Promise<{ added: number } | { error: string }> {
  const ctx = await actor()
  if (!ctx) return { error: 'Not signed in' }
  if (ctx.role !== 'admin') return { error: 'Only an owner can change departments' }
  const { data: have } = await ctx.supabase.from('department').select('key').eq('tenant_id', ctx.tenantId)
  const haveKeys = new Set((have ?? []).map((d) => d.key))
  const rows = STANDARD_DEPARTMENTS.filter((d) => !haveKeys.has(d.key)).map((d, i) => ({
    tenant_id: ctx.tenantId, key: d.key, name: d.name, menu: d.menu, sort_order: (i + 1) * 10,
    can_bill: !!d.can_bill, created_by: ctx.userId, updated_by: ctx.userId,
  }))
  if (rows.length === 0) return { added: 0 }
  const { error } = await ctx.supabase.from('department').insert(rows)
  if (error) return { error: 'Could not add the departments. Please try again.' }
  await audit(ctx, 'department', ctx.tenantId, 'departments_standard_added', null, { keys: rows.map((r) => r.key) })
  revalidatePath('/admin/team')
  return { added: rows.length }
}

// ─── My profile (everyone) ───────────────────────────────────────────────

export async function updateMyProfile(params: { full_name: string; phone: string }): Promise<{ success: true } | { error: string }> {
  const ctx = await actor()
  if (!ctx) return { error: 'Not signed in' }
  const name = cleanText(params.full_name, 80)
  if (!name) return { error: 'Enter your name' }
  let phone: string | null = null
  if (params.phone.trim()) {
    const p = normaliseIndianMobile(params.phone)
    if (!p.ok) return { error: 'Enter a 10-digit Indian mobile number' }
    phone = `+${p.e164}`
  }
  // Own row, own login: the database lets people change only these fields.
  const { error } = await ctx.supabase.from('user_profile')
    .update({ full_name: name, phone, updated_at: new Date().toISOString() }).eq('id', ctx.userId)
  if (error) return { error: 'Could not save. Please try again.' }
  revalidatePath('/profile')
  revalidatePath('/', 'layout')
  return { success: true }
}

/** After the browser uploads to <tenant>/avatar/<user>/…, record it (or clear with null). */
export async function setMyAvatar(path: string | null): Promise<{ success: true } | { error: string }> {
  const ctx = await actor()
  if (!ctx) return { error: 'Not signed in' }
  if (path !== null) {
    const prefix = `${ctx.tenantId}/avatar/${ctx.userId}/`
    if (!path.startsWith(prefix) || path.includes('..')) return { error: 'Upload the photo again' }
    const name = path.slice(prefix.length)
    const { data: files } = await createTrustedClient().storage.from('ai-uploads').list(prefix.slice(0, -1), { search: name })
    if (!(files ?? []).some((f) => f.name === name)) return { error: 'The photo did not finish uploading. Try again.' }
  }
  const { data: before } = await ctx.supabase.from('user_profile').select('avatar_url').eq('id', ctx.userId).single()
  const { error } = await ctx.supabase.from('user_profile')
    .update({ avatar_url: path, updated_at: new Date().toISOString() }).eq('id', ctx.userId)
  if (error) return { error: 'Could not save the photo. Please try again.' }
  // The old photo isn't kept.
  const old = before?.avatar_url as string | null
  if (old && old !== path && old.startsWith(`${ctx.tenantId}/avatar/${ctx.userId}/`)) {
    await createTrustedClient().storage.from('ai-uploads').remove([old])
  }
  revalidatePath('/profile')
  revalidatePath('/', 'layout')
  return { success: true }
}
