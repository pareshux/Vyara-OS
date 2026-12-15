// Capability: Platform — STAB-13: people edit their own name, phone and photo.
// Role, department, job title and territory are shown, set by an owner/manager.
import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { ROLE_LABEL } from '@/lib/team/menu'
import { signOut } from './actions'
import { ProfileForm } from './profile-form'
import { AlertPrefs } from './alert-prefs'
import { ALERT_EVENTS } from '@/lib/alerts/events'
import { normaliseIndianMobile } from '@/lib/whatsapp/phone'

export const dynamic = 'force-dynamic'

export default async function ProfilePage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')

  const { data: profile } = await supabase
    .from('user_profile')
    .select('full_name, role, tenant_id, phone, avatar_url, department, job_title, territory, whatsapp_alerts, alert_mute')
    .eq('id', user.id)
    .single()
  if (!profile) redirect('/login')

  let deptName: string | null = null
  if (profile.department) {
    const { data: d } = await supabase.from('department').select('name')
      .eq('tenant_id', profile.tenant_id).eq('key', profile.department).maybeSingle()
    deptName = d?.name ?? profile.department
  }
  let avatarUrl: string | null = null
  if (profile.avatar_url) {
    const { data: signed } = await supabase.storage.from('ai-uploads').createSignedUrl(profile.avatar_url, 60 * 60)
    avatarUrl = signed?.signedUrl ?? null
  }

  const { data: tenant } = await supabase.from('tenant').select('settings').eq('id', profile.tenant_id).maybeSingle()
  const companyOn = (tenant?.settings as { alerts?: { enabled?: boolean } } | null)?.alerts?.enabled === true

  const rows: [string, string | null][] = [
    ['Role', ROLE_LABEL[profile.role] ?? profile.role],
    ['Department', deptName],
    ['Job title', profile.job_title],
    ['Territory', profile.territory],
  ]

  return (
    <div className="p-4 md:p-6 flex flex-col gap-4 max-w-lg">
      <h1 className="text-lg font-semibold text-foreground">My profile</h1>

      <Card>
        <CardContent className="pt-4">
          <ProfileForm
            tenantId={profile.tenant_id}
            userId={user.id}
            email={user.email ?? ''}
            fullName={profile.full_name ?? ''}
            phone={profile.phone ?? ''}
            avatarUrl={avatarUrl}
          />
        </CardContent>
      </Card>

      <Card>
        <CardContent className="pt-4 flex flex-col gap-2 text-sm">
          {rows.map(([k, v]) => (
            <div key={k} className="flex justify-between gap-4">
              <span className="text-muted-foreground">{k}</span>
              <span className="text-right">{v || '—'}</span>
            </div>
          ))}
          <p className="text-xs text-muted-foreground pt-2 border-t border-border">
            Your role, department, job title and territory are set by an owner or manager.
          </p>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="pt-4">
          <AlertPrefs
            companyOn={companyOn}
            whatsapp={(profile.whatsapp_alerts as boolean | null) ?? null}
            hasPhone={normaliseIndianMobile(profile.phone).ok}
            mutable={ALERT_EVENTS.filter((e) => e.mutable).map((e) => ({ code: e.code, label: e.label }))}
            muted={(profile.alert_mute as string[] | null) ?? []}
          />
        </CardContent>
      </Card>

      <form action={signOut}>
        <Button
          type="submit"
          variant="outline"
          className="w-full text-destructive hover:text-destructive hover:bg-destructive/10 border-destructive/20"
        >
          Sign out
        </Button>
      </form>
    </div>
  )
}
