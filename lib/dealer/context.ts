// Capability: Relationship (dealer channel)
// STAB-05 — who is this dealer login, and what may the portal show them.
//
// Not a 'use server' file on purpose: these helpers take a client and return
// data, so they must not become browser-callable actions.
//
// Dealer logins can read only their own dealer rows (migration 0081), so
// anything internal the portal needs (the product catalogue without cost
// prices, the dealer's project, stage ids) is read here with the trusted
// client, always filtered by the dealer's own company.

import type { SupabaseClient } from '@supabase/supabase-js'
import { createTrustedClient } from '@/lib/supabase/trusted'

export type DealerContext = {
  userId: string
  dealerUserId: string
  dealerId: string
  tenantId: string
  firmId: string
  firmName: string
  defaultProjectId: string | null
  acceptedAt: string | null
}

/**
 * Resolve the active dealer for a logged-in user. Uses the user's own client
 * first (the database only returns the link while the login, the dealer and
 * the profile are all active), then confirms details with the trusted client.
 * Returns null for staff, revoked or deactivated dealers.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function getDealerContext(supabase: SupabaseClient<any, any, any>, userId: string): Promise<DealerContext | null> {
  const { data: link } = await supabase
    .from('dealer_user')
    .select('id, dealer_id, tenant_id, accepted_at')
    .eq('auth_user_id', userId)
    .eq('is_active', true)
    .maybeSingle()
  if (!link) return null

  const trusted = createTrustedClient()
  const { data: dealer } = await trusted
    .from('dealer')
    .select('id, tenant_id, firm_id, default_project_id, is_active, deleted_at, firm:firm_id(name)')
    .eq('id', link.dealer_id)
    .eq('tenant_id', link.tenant_id)
    .maybeSingle()
  if (!dealer || !dealer.is_active || dealer.deleted_at) return null

  const { data: profile } = await trusted
    .from('user_profile')
    .select('role, tenant_id, is_active')
    .eq('id', userId)
    .maybeSingle()
  if (!profile || profile.role !== 'dealer' || !profile.is_active || profile.tenant_id !== dealer.tenant_id) return null

  const firm = (Array.isArray(dealer.firm) ? dealer.firm[0] : dealer.firm) as { name: string } | null
  return {
    userId,
    dealerUserId: link.id,
    dealerId: dealer.id,
    tenantId: dealer.tenant_id,
    firmId: dealer.firm_id,
    firmName: firm?.name ?? 'Dealer',
    defaultProjectId: dealer.default_project_id,
    acceptedAt: link.accepted_at,
  }
}

export type DealerCatalogItem = {
  id: string
  sku_code: string
  name: string
  unit: string
  mrp: number | null
  category: string
}

/** Products a dealer may order — selling price only, never cost. */
export async function listDealerCatalog(tenantId: string): Promise<DealerCatalogItem[]> {
  const trusted = createTrustedClient()
  const { data } = await trusted
    .from('product')
    .select('id, sku_code, name, unit, mrp, category')
    .eq('tenant_id', tenantId)
    .eq('is_active', true)
    .is('deleted_at', null)
    .order('sku_code')
  return (data ?? []) as DealerCatalogItem[]
}

/** Record the dealer's first sign-in (once). */
export async function markDealerAccepted(ctx: DealerContext): Promise<void> {
  if (ctx.acceptedAt) return
  const trusted = createTrustedClient()
  await trusted
    .from('dealer_user')
    .update({ accepted_at: new Date().toISOString() })
    .eq('id', ctx.dealerUserId)
    .eq('tenant_id', ctx.tenantId)
    .is('accepted_at', null)
}
