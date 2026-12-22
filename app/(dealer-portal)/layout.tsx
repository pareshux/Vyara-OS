import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { getDealerContext, markDealerAccepted } from '@/lib/dealer/context'
import { DealerSidebar } from '@/components/dealer-portal/sidebar'
import { DealerTopbar } from '@/components/dealer-portal/topbar'
import { createTrustedClient } from '@/lib/supabase/trusted'
import { tenantAccess } from '@/lib/tenants/access'

export default async function DealerPortalLayout({ children }: { children: React.ReactNode }) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')

  // Role gate (Decision H1) — non-dealer users belong on /dashboard
  const { data: profile } = await supabase
    .from('user_profile')
    .select('id, full_name, role, tenant_id, is_active')
    .eq('id', user.id)
    .single()
  if (!profile) redirect('/auth/signout?reason=dealer-inactive')
  if (profile.role !== 'dealer') redirect('/dashboard')

  if (!profile.is_active) redirect('/auth/signout?reason=dealer-inactive')

  // PLAT-032: the company's trial has ended or Mindbox has paused it.
  const { data: tenant } = await createTrustedClient().from('tenant')
    .select('account_type, trial_ends_at, locked_at, lock_reason').eq('id', profile.tenant_id).maybeSingle()
  if (tenantAccess(tenant).state === 'locked') redirect('/account-locked')

  // STAB-05: the database hides everything once the login, the dealer or the
  // profile is switched off, so a revoked or deactivated dealer is signed out.
  const ctx = await getDealerContext(supabase, user.id)
  if (!ctx) redirect('/auth/signout?reason=dealer-inactive')
  await markDealerAccepted(ctx)

  const { data: dealer } = await supabase
    .from('dealer')
    .select('id, dealer_code, firm:firm_id(name, city)')
    .eq('id', ctx.dealerId)
    .maybeSingle()
  if (!dealer) redirect('/auth/signout?reason=dealer-inactive')

  const firm = (Array.isArray(dealer.firm) ? dealer.firm[0] : dealer.firm) as { name: string; city: string | null } | null

  return (
    <div className="flex h-full min-h-screen">
      <DealerSidebar />
      <div className="flex flex-1 flex-col overflow-hidden">
        <DealerTopbar
          userName={profile.full_name ?? user.email ?? 'Dealer'}
          dealerCode={dealer.dealer_code}
          firmName={firm?.name ?? '—'}
          firmCity={firm?.city ?? null}
        />
        <main className="flex-1 overflow-auto pb-14 md:pb-0">
          {children}
        </main>
      </div>
    </div>
  )
}
