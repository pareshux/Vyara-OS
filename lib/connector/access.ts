// Capability: Platform — PLAT-033: who may use the lead connector.
// Checked on every call, so switching it off or deactivating the person cuts access at once.
import type { SupabaseClient } from '@supabase/supabase-js'
import { tenantAccess } from '@/lib/tenants/access'

export type Member = { userId: string; tenantId: string; companyName: string; version: number }

export async function connectorMember(db: SupabaseClient, userId: string): Promise<Member | null> {
  const { data: p } = await db.from('user_profile').select('tenant_id, role, is_active').eq('id', userId).maybeSingle()
  if (!p || p.is_active === false || p.role !== 'admin' || !p.tenant_id) return null
  const { data: t } = await db.from('tenant')
    .select('name, settings, account_type, trial_ends_at, locked_at, lock_reason').eq('id', p.tenant_id).maybeSingle()
  if (!t || tenantAccess(t).state === 'locked') return null
  const c = (t.settings as { connector?: { enabled?: boolean; version?: number } } | null)?.connector
  if (c?.enabled !== true) return null
  return { userId, tenantId: p.tenant_id, companyName: t.name, version: c.version ?? 1 }
}
