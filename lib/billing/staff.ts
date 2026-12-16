/**
 * lib/billing/staff.ts — STAB-17c.
 * Capability: Finance.
 *
 * Who may raise and issue invoices and record payments: owners, managers,
 * and people in a department marked "raises invoices and records payments"
 * (the standard Accounts department). The database applies the same rule
 * (is_billing_staff(), migration 0098). Cancelling and writing off stay with
 * managers. Not a server action — callers pass their own client.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

export async function canBill(supabase: SupabaseClient, userId: string, role: string | null | undefined): Promise<boolean> {
  if (role === 'admin' || role === 'manager') return true
  if (role === 'dealer') return false
  const { data: p } = await supabase.from('user_profile').select('tenant_id, department, is_active').eq('id', userId).maybeSingle()
  if (!p || !p.is_active || !p.department) return false
  const { data: d } = await supabase.from('department').select('can_bill, is_active')
    .eq('tenant_id', p.tenant_id).eq('key', p.department).maybeSingle()
  return !!d?.can_bill && !!d.is_active
}
