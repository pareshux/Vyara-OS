// Capability: Platform (notifications) — STAB-15: Settings → Alerts.
import { redirect } from 'next/navigation'
import Link from 'next/link'
import { BellRing, ChevronRight } from 'lucide-react'
import { createClient } from '@/lib/supabase/server'
import { createTrustedClient } from '@/lib/supabase/trusted'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { readAlertSettings } from '@/lib/alerts/settings'
import { ALERT_EVENTS, alertEvent } from '@/lib/alerts/events'
import { normaliseIndianMobile } from '@/lib/whatsapp/phone'
import { AlertSettingsForm, HolidayEditor, KeyForm, TestButton } from './forms'

export const dynamic = 'force-dynamic'

const STATUS_LABEL: Record<string, string> = {
  queued: 'Waiting', held: 'Held for the morning', sending: 'Sending', sent: 'Sent', failed: 'Failed',
  skipped: 'Not sent', summarised: 'In the morning summary',
}

export default async function AlertsSettingsPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')
  const { data: profile } = await supabase.from('user_profile').select('tenant_id, role').eq('id', user.id).single()
  if (profile?.role !== 'admin' && profile?.role !== 'manager') redirect('/dashboard')
  const isOwner = profile.role === 'admin'
  const tenantId = profile.tenant_id

  const db = createTrustedClient()
  const [{ data: tenant }, { data: holidays }, { data: key }, { data: people }, { data: recent }] = await Promise.all([
    supabase.from('tenant').select('settings').eq('id', tenantId).single(),
    supabase.from('company_holiday').select('id, holiday_date, name').eq('tenant_id', tenantId).order('holiday_date'),
    db.from('tenant_secret').select('value, updated_at').eq('tenant_id', tenantId).eq('kind', 'aisensy_api_key').maybeSingle(),
    supabase.from('user_profile').select('id, full_name, role, phone, whatsapp_alerts, is_active')
      .eq('tenant_id', tenantId).eq('is_active', true).neq('role', 'dealer').order('full_name'),
    supabase.from('alert_delivery').select('id, user_id, event, status, reason, created_at, sent_at')
      .eq('tenant_id', tenantId).order('created_at', { ascending: false }).limit(40),
  ])
  const settings = readAlertSettings((tenant?.settings as Record<string, unknown> | null)?.alerts)
  const names = new Map((people ?? []).map((p) => [p.id, p.full_name as string]))
  const today = new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10)
  const unreachable = (people ?? []).map((p) => {
    const phone = normaliseIndianMobile(p.phone)
    const why = !phone.ok ? 'No usable mobile number'
      : p.whatsapp_alerts === null ? 'Has not answered yet'
      : p.whatsapp_alerts === false ? 'Said no' : null
    return { id: p.id, name: p.full_name as string, why }
  }).filter((p) => p.why)
  const reachable = (people?.length ?? 0) - unreachable.length
  const stub = process.env.AISENSY_STUB === '1'

  return (
    <div className="p-4 md:p-6 flex flex-col gap-4 max-w-4xl">
      <div className="flex items-center gap-1.5 text-sm text-muted-foreground">
        <Link href="/admin" className="hover:text-foreground">Settings</Link>
        <ChevronRight className="size-3.5" />
        <span className="text-foreground font-medium">Alerts</span>
      </div>
      <div className="flex items-center gap-3">
        <div className="flex size-10 items-center justify-center rounded-xl bg-primary/10 text-primary">
          <BellRing className="size-5" />
        </div>
        <div>
          <h1 className="text-lg font-semibold">Alerts</h1>
          <p className="text-sm text-muted-foreground">
            Everyone always gets alerts in the app. When switched on, the alerts marked below also go to people&apos;s
            WhatsApp — only to people who agreed — from your company&apos;s own WhatsApp account.
          </p>
        </div>
      </div>

      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-base">Company WhatsApp account</CardTitle></CardHeader>
        <CardContent className="flex flex-col gap-3 text-sm">
          <p>
            {key ? <>Connected{isOwner && <> — AiSensy key ending <span className="font-mono">…{key.value.slice(-4)}</span></>}.</>
              : stub ? <>Test mode — messages are logged, not sent.</>
              : <span className="text-amber-700">Not connected. Alerts can&apos;t be switched on until it is.</span>}
          </p>
          {isOwner && <KeyForm connected={!!key} />}
          <p className="text-xs text-muted-foreground">
            Each WhatsApp alert uses a template approved by Meta in your AiSensy account. Create one API campaign per alert
            with the campaign name and text shown under &ldquo;Which alerts go on WhatsApp&rdquo;.
          </p>
          {isOwner && (key || stub) && <TestButton />}
        </CardContent>
      </Card>

      <AlertSettingsForm
        canEdit={isOwner}
        initial={settings}
        events={ALERT_EVENTS.map((e) => ({ code: e.code, label: e.label, group: e.group, mutable: e.mutable, template: e.template, defaultCampaign: e.campaign }))}
      />

      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-base">Holidays</CardTitle></CardHeader>
        <CardContent className="flex flex-col gap-3 text-sm">
          <p className="text-xs text-muted-foreground">
            Holidays count like Sundays: WhatsApp alerts wait for the next working morning (critical complaints still go),
            and payment reminders aren&apos;t sent.
          </p>
          <HolidayEditor
            canEdit={isOwner}
            holidays={(holidays ?? []).map((h) => ({ id: h.id, date: String(h.holiday_date), name: h.name, past: String(h.holiday_date) < today }))}
          />
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-base">Who can be reached on WhatsApp</CardTitle></CardHeader>
        <CardContent className="flex flex-col gap-2 text-sm">
          <p><span className="tabular-nums font-medium">{reachable}</span> of <span className="tabular-nums">{people?.length ?? 0}</span> people.</p>
          {unreachable.length > 0 && (
            <ul className="divide-y rounded-md border">
              {unreachable.map((p) => (
                <li key={p.id} className="flex items-center justify-between px-3 py-2">
                  <span>{p.name}</span><span className="text-xs text-muted-foreground">{p.why}</span>
                </li>
              ))}
            </ul>
          )}
          <p className="text-xs text-muted-foreground">
            Each person answers once, in the app, and can change it on their profile. People who said no still get every alert in the app.
          </p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-base">Recent WhatsApp alerts</CardTitle></CardHeader>
        <CardContent className="text-sm">
          {!recent?.length ? (
            <p className="text-muted-foreground">Nothing yet. Alerts show here once WhatsApp is switched on.</p>
          ) : (
            <ul className="divide-y rounded-md border">
              {recent.map((r) => (
                <li key={r.id} className="grid grid-cols-[1fr_auto] gap-x-3 px-3 py-2">
                  <span>
                    <span className="font-medium">{names.get(r.user_id) ?? 'Someone'}</span>
                    <span className="text-muted-foreground"> · {r.event === 'morning_summary' ? 'Morning summary' : alertEvent(r.event)?.label ?? r.event}</span>
                  </span>
                  <span className={
                    r.status === 'sent' ? 'text-emerald-700 text-xs' : r.status === 'failed' ? 'text-red-700 text-xs' : 'text-muted-foreground text-xs'
                  }>{STATUS_LABEL[r.status] ?? r.status}</span>
                  <span className="text-xs text-muted-foreground col-span-2">
                    {new Date(r.created_at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' })}
                    {r.reason ? ` — ${r.reason}` : ''}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
