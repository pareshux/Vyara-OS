import { redirect } from 'next/navigation'
import { requestClient, requestUser } from '@/lib/supabase/request'
import { Sidebar } from '@/components/app/sidebar'
import { Topbar } from '@/components/app/topbar'
import { MobileNav } from '@/components/app/mobile-nav'
import { pickFeatures } from '@/lib/auth/features'
import { WhatsAppConsent } from '@/components/app/whatsapp-consent'
import { normaliseIndianMobile, maskPhone } from '@/lib/whatsapp/phone'
import { Assistant } from '@/components/assistant/assistant'
import { AIPolicyProvider } from '@/components/ai/ai-policy'
import { currentAIPolicy } from '@/lib/ai/policy'
import { canUseAssistant, readAssistantSettings } from '@/lib/assistant/settings'
import { productPages, readProducts } from '@/lib/products/catalog'
import { exampleQuestions } from '@/lib/assistant/products'
import { isMindboxStaff } from '@/lib/assistant/settings'
import { tenantAccess } from '@/lib/tenants/access'
import { TrialBanner } from '@/components/app/trial-banner'

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const supabase = await requestClient()
  const user = await requestUser()

  if (!user) {
    redirect('/login')
  }

  const [{ data: profile }, { count: notificationCount }, navFeatures] = await Promise.all([
    supabase
      .from('user_profile')
      .select('tenant_id, full_name, role, department, job_title, avatar_url, is_active, phone, whatsapp_alerts')
      .eq('id', user.id)
      .single(),
    supabase
      .from('notification')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', user.id)
      .eq('is_read', false),
    pickFeatures([
      'enable_field_sales',
      'enable_inventory',
      'enable_warehouse',
      'enable_dispatches',
      'enable_collections',
      'enable_finance',
      'enable_dealer_portal',
    ]),
  ])

  // Role gate (Decision H1) — dealer-role users belong in /dealer-portal/*.
  // Internal layout always redirects them out, so dealers never see internal pages.
  if (profile?.role === 'dealer') {
    redirect('/dealer-portal/dashboard')
  }
  // PLAT-032: a Mindbox staff login that isn't part of any company works
  // only in the staff console.
  if (!profile && isMindboxStaff(user.email)) redirect('/staff')
  // STAB-13: a deactivated team member is signed out with a reason.
  if (!profile || profile.is_active === false) {
    redirect('/auth/signout?reason=staff-inactive')
  }

  const userName = profile?.full_name ?? user.email ?? 'User'
  const userRole = profile?.role ?? 'sales_engineer'
  const userDepartment = (profile?.department ?? null) as string | null
  const userJobTitle = (profile?.job_title ?? null) as string | null

  // STAB-18 speed: the department's menu, the profile photo, the company row
  // and the AI switch only need the profile, so they load together.
  const avatarPath = (profile?.avatar_url ?? null) as string | null
  const [deptRes, signedRes, tenantRes, aiPolicy] = await Promise.all([
    userDepartment && profile?.tenant_id
      ? supabase.from('department').select('menu, is_active').eq('tenant_id', profile.tenant_id).eq('key', userDepartment).maybeSingle()
      : Promise.resolve({ data: null }),
    avatarPath && !avatarPath.startsWith('http')
      ? supabase.storage.from('ai-uploads').createSignedUrl(avatarPath, 60 * 60)
      : Promise.resolve({ data: null }),
    // Company settings: STAB-15 WhatsApp question, INT-009 assistant switch.
    // STAB-17d: the company's name shows in the sidebar, so it's always read.
    profile?.tenant_id
      ? supabase.from('tenant').select('name, settings, products, account_type, trial_ends_at, locked_at, lock_reason').eq('id', profile.tenant_id).maybeSingle()
      : Promise.resolve({ data: null }),
    // PLAT-030: the company AI switch hides every AI surface.
    currentAIPolicy(),
  ])

  // STAB-13: the department's own menu (null = whole menu; a retired or
  // missing department also falls back to the whole menu).
  const dept = deptRes.data as { menu: string[] | null; is_active: boolean } | null
  const menu: string[] | null = dept?.is_active ? (dept.menu ?? null) : null
  // Profile photo: a signed URL for a stored path (STAB-13 profile page).
  const avatarUrl: string | null = avatarPath && !avatarPath.startsWith('http')
    ? ((signedRes.data as { signedUrl?: string } | null)?.signedUrl ?? null)
    : avatarPath
  const tenantRow = tenantRes.data as {
    name: string | null; settings: unknown; products: unknown
    account_type: string | null; trial_ends_at: string | null; locked_at: string | null; lock_reason: string | null
  } | null
  // PLAT-032: a locked company (trial ended, or locked by Mindbox) can't use the app.
  const access = tenantAccess(tenantRow)
  if (access.state === 'locked') redirect('/account-locked')
  // PLAT-031: the company's products decide which menu pages show.
  const productMenu = productPages(readProducts(tenantRow?.products))
  const tenantSettings = tenantRow?.settings ?? null
  const companyName = ((tenantRow?.name as string | undefined) ?? '').trim() || null
  const showAssistant = aiPolicy.enabled && canUseAssistant(userRole) && readAssistantSettings(tenantSettings).enabled

  // STAB-15: ask once about WhatsApp alerts when the company has them on.
  let askWhatsApp: { hasPhone: boolean; phoneMasked: string | null } | null = null
  if (profile?.whatsapp_alerts == null && profile?.tenant_id) {
    if ((tenantSettings as { alerts?: { enabled?: boolean } } | null)?.alerts?.enabled === true) {
      const phone = normaliseIndianMobile(profile.phone as string | null)
      askWhatsApp = { hasPhone: phone.ok, phoneMasked: phone.ok ? maskPhone(phone.e164) : null }
    }
  }

  return (
    <AIPolicyProvider policy={aiPolicy}>
    <div className="flex h-full min-h-screen">
      <Sidebar userRole={userRole} department={userDepartment} menu={menu} productPages={productMenu} features={navFeatures} companyName={companyName} />
      <div className="flex flex-1 flex-col overflow-hidden">
        <Topbar companyName={companyName} userName={userName} userRole={userRole} userJobTitle={userJobTitle} avatarUrl={avatarUrl} notificationCount={notificationCount ?? 0} />
        {access.state === 'open' && access.trial && <TrialBanner daysLeft={access.daysLeft} endsAt={access.endsAt} />}
        {askWhatsApp && <WhatsAppConsent {...askWhatsApp} />}
        <main className="flex-1 overflow-auto pb-14 md:pb-0">
          {children}
        </main>
      </div>
      <MobileNav productPages={productMenu} />
      {showAssistant && <Assistant privacy={aiPolicy.privacy} examples={exampleQuestions(readProducts(tenantRow?.products))} />}
    </div>
    </AIPolicyProvider>
  )
}
