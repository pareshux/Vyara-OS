// Capability: Platform (notifications) — STAB-16: Settings → Response times.
import { redirect } from 'next/navigation'
import Link from 'next/link'
import { ChevronRight, Timer } from 'lucide-react'
import { createClient } from '@/lib/supabase/server'
import { readTargets } from '@/lib/escalation/targets'
import { TargetsForm } from './targets-form'

export const dynamic = 'force-dynamic'

export default async function ResponseTimesPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')
  const { data: profile } = await supabase.from('user_profile').select('tenant_id, role').eq('id', user.id).single()
  if (profile?.role !== 'admin' && profile?.role !== 'manager') redirect('/dashboard')
  const { data: tenant } = await supabase.from('tenant').select('settings').eq('id', profile.tenant_id).single()
  const settings = (tenant?.settings ?? {}) as { targets?: unknown; alerts?: { hours?: { start?: string; end?: string } } }
  const hours = settings.alerts?.hours
  return (
    <div className="p-4 md:p-6 flex flex-col gap-4 max-w-3xl">
      <div className="flex items-center gap-1.5 text-sm text-muted-foreground">
        <Link href="/admin" className="hover:text-foreground">Settings</Link>
        <ChevronRight className="size-3.5" />
        <span className="text-foreground font-medium">Response times</span>
      </div>
      <div className="flex items-center gap-3">
        <div className="flex size-10 items-center justify-center rounded-xl bg-primary/10 text-primary"><Timer className="size-5" /></div>
        <div>
          <h1 className="text-lg font-semibold">Response times</h1>
          <p className="text-sm text-muted-foreground">
            How long things may wait before someone is chased. A working day is your working hours
            ({hours?.start ?? '09:00'}–{hours?.end ?? '19:00'}, set in <Link href="/admin/alerts" className="underline">Alerts</Link>) on a day that isn’t a holiday.
          </p>
        </div>
      </div>
      <TargetsForm initial={readTargets(settings.targets)} canEdit={profile.role === 'admin'} />
    </div>
  )
}
