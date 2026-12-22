/**
 * lib/staff/customers.ts — PLAT-032: Mindbox staff's view of customer
 * companies. Capability: Platform (tenancy).
 *
 * Staff are the signed-in people whose email is in MINDBOX_STAFF_EMAILS.
 * Everything here reads across companies with the server key, so every entry
 * point checks `staffUser()` first. Plain module (not 'use server'): pages
 * import the reads; lib/actions/staff-customers.ts does the writes.
 */
import { createClient } from '@/lib/supabase/server'
import { createTrustedClient } from '@/lib/supabase/trusted'
import { isMindboxStaff } from '@/lib/assistant/settings'
import { readProducts, type ProductKey } from '@/lib/products/catalog'
import { tenantAccess, type TenantAccess } from '@/lib/tenants/access'

export type StaffUser = { id: string; email: string }

/** The signed-in Mindbox staff member, or null. */
export async function staffUser(): Promise<StaffUser | null> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user?.email || !isMindboxStaff(user.email)) return null
  return { id: user.id, email: user.email }
}

export type CustomerOwner = { id: string; name: string; phone: string | null; email: string | null; signedIn: boolean; invitedAt: string | null }

export type CustomerRow = {
  id: string
  name: string
  slug: string
  createdAt: string
  products: ProductKey[] | null
  accountType: 'trial' | 'customer'
  trialEndsAt: string | null
  lockedAt: string | null
  lockReason: string | null
  trialEndEmailedAt: string | null
  access: TenantAccess
  owners: CustomerOwner[]
  people: number
}

const TENANT_COLS = 'id, name, slug, created_at, products, account_type, trial_ends_at, locked_at, lock_reason, trial_end_emailed_at'

type TenantDb = {
  id: string; name: string; slug: string; created_at: string; products: unknown
  account_type: string; trial_ends_at: string | null; locked_at: string | null; lock_reason: string | null; trial_end_emailed_at: string | null
}

async function build(rows: TenantDb[]): Promise<CustomerRow[]> {
  if (rows.length === 0) return []
  const trusted = createTrustedClient()
  const ids = rows.map((r) => r.id)
  const { data: profiles } = await trusted.from('user_profile')
    .select('id, tenant_id, role, full_name, phone, is_active').in('tenant_id', ids)
  const profs = (profiles ?? []) as { id: string; tenant_id: string; role: string; full_name: string | null; phone: string | null; is_active: boolean | null }[]
  const ownerIds = profs.filter((p) => p.role === 'admin' && p.is_active !== false).map((p) => p.id)
  const logins = new Map<string, { email: string | null; last_sign_in_at: string | null; invited_at: string | null }>()
  if (ownerIds.length > 0) {
    const { data } = await trusted.rpc('stab13_login_status', { p_ids: ownerIds })
    for (const l of (data ?? []) as { id: string; email: string | null; last_sign_in_at: string | null; invited_at: string | null }[]) logins.set(l.id, l)
  }
  return rows.map((t) => {
    const mine = profs.filter((p) => p.tenant_id === t.id)
    return {
      id: t.id,
      name: t.name,
      slug: t.slug,
      createdAt: t.created_at,
      products: readProducts(t.products),
      accountType: t.account_type === 'trial' ? 'trial' : 'customer',
      trialEndsAt: t.trial_ends_at,
      lockedAt: t.locked_at,
      lockReason: t.lock_reason,
      trialEndEmailedAt: t.trial_end_emailed_at,
      access: tenantAccess(t),
      people: mine.filter((p) => p.role !== 'dealer' && p.is_active !== false).length,
      owners: mine.filter((p) => p.role === 'admin' && p.is_active !== false).map((p) => {
        const l = logins.get(p.id)
        return { id: p.id, name: p.full_name ?? '—', phone: p.phone, email: l?.email ?? null, signedIn: !!l?.last_sign_in_at, invitedAt: l?.invited_at ?? null }
      }),
    }
  })
}

export async function listCustomers(): Promise<CustomerRow[]> {
  const { data } = await createTrustedClient().from('tenant').select(TENANT_COLS).order('created_at', { ascending: false })
  return build((data ?? []) as TenantDb[])
}

export async function getCustomer(id: string): Promise<CustomerRow | null> {
  const { data } = await createTrustedClient().from('tenant').select(TENANT_COLS).eq('id', id).maybeSingle()
  if (!data) return null
  return (await build([data as TenantDb]))[0] ?? null
}
