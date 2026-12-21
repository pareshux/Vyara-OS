// Capability: Platform (tenancy) — PLAT-032: where a signed-in person lands
// when their company's trial has ended or Mindbox has locked it. Their data
// is kept; they can contact Mindbox or sign out.
import { redirect } from 'next/navigation'
import { BuildingIcon, Lock } from 'lucide-react'
import { createClient } from '@/lib/supabase/server'
import { createTrustedClient } from '@/lib/supabase/trusted'
import { tenantAccess, istDate } from '@/lib/tenants/access'
import { MINDBOX_CONTACT, whatsappLink } from '@/lib/mindbox/contact'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'

export const dynamic = 'force-dynamic'

export default async function AccountLockedPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')

  // Read with the server key: the login's own token may not carry the
  // company claim, and this page must work for every locked company.
  const trusted = createTrustedClient()
  const { data: profile } = await trusted.from('user_profile').select('tenant_id').eq('id', user.id).maybeSingle()
  const { data: tenant } = profile?.tenant_id
    ? await trusted.from('tenant').select('name, account_type, trial_ends_at, locked_at, lock_reason').eq('id', profile.tenant_id).maybeSingle()
    : { data: null }
  const access = tenantAccess(tenant)
  if (access.state !== 'locked') redirect('/dashboard')

  const trialEnded = access.reason === 'trial_ended'
  const company = (tenant?.name as string | null) ?? 'Your company'

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4 py-12">
      <div className="w-full max-w-md">
        <div className="mb-8 flex justify-center">
          <div className="flex size-10 items-center justify-center rounded-xl bg-primary text-primary-foreground">
            <BuildingIcon className="size-5" />
          </div>
        </div>
        <Card>
          <CardHeader>
            <div className="mb-2 flex size-9 items-center justify-center rounded-lg bg-muted">
              <Lock className="size-4 text-muted-foreground" />
            </div>
            <CardTitle>{trialEnded ? 'Your free trial has ended' : 'This account is paused'}</CardTitle>
            <CardDescription>
              {trialEnded
                ? <>{company}&rsquo;s MindboxOS trial ended{tenant?.trial_ends_at ? <> on {istDate(tenant.trial_ends_at as string)}</> : null}. </>
                : <>{company}&rsquo;s MindboxOS account has been paused. </>}
              Everything your team entered is saved. Contact us to {trialEnded ? 'continue' : 'switch it back on'} and you&rsquo;ll pick up where you left off.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            <a
              href={whatsappLink(`Hi, this is about ${company}'s MindboxOS account.`)}
              target="_blank"
              rel="noreferrer"
              className="inline-flex h-9 items-center justify-center rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary/90"
            >
              Message us on WhatsApp
            </a>
            <a
              href={`mailto:${MINDBOX_CONTACT.email}?subject=${encodeURIComponent(`${company} — MindboxOS account`)}`}
              className="inline-flex h-9 items-center justify-center rounded-md border px-4 text-sm font-medium hover:bg-muted"
            >
              Email {MINDBOX_CONTACT.email}
            </a>
            <a href="/auth/signout" className="text-center text-sm text-muted-foreground hover:underline">Sign out</a>
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
