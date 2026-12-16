// Capability: Revenue (projects) + Field Operations — STAB-24.
// Write the day's site report: pick the site (yours first), today or a day
// back, then the form.
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { ArrowLeft, HardHat } from 'lucide-react'
import { requestClient, requestUser } from '@/lib/supabase/request'
import { getReportForm } from '@/lib/read-models/sites'
import { addDays, todayIST } from '@/lib/dates/ist'
import { SiteReportForm } from '@/components/sites/report-form'
import { fmtDay } from '@/components/sites/site-parts'
import { cn } from '@/lib/utils'

export const dynamic = 'force-dynamic'

export default async function WriteSiteReportPage({ searchParams }: { searchParams: Promise<{ project?: string; day?: string }> }) {
  const user = await requestUser()
  if (!user) redirect('/login')
  const sp = await searchParams
  const today = todayIST()
  const yesterday = addDays(today, -1)
  const day = sp.day === yesterday ? yesterday : today
  const [form, { data: me }] = await Promise.all([
    getReportForm(sp.project ?? null, day),
    (await requestClient()).from('user_profile').select('tenant_id').eq('id', user.id).maybeSingle(),
  ])
  if (!form || !me) redirect('/login')
  const site = form.sites.find((s) => s.id === form.projectId) ?? null
  const q = (over: { project?: string | null; day?: string | null }) => {
    const p = new URLSearchParams()
    const v = { project: form.projectId, day: day === today ? null : day, ...over }
    for (const [k, val] of Object.entries(v)) if (val) p.set(k, val)
    const s = p.toString()
    return s ? `/sites/report?${s}` : '/sites/report'
  }

  return (
    <div className="flex max-w-2xl flex-col gap-4 p-4 md:p-6">
      <Link href={site ? `/sites/${site.id}` : '/sites'} className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" /> {site ? 'Site diary' : 'Sites'}
      </Link>
      <div>
        <h1 className="text-lg font-semibold">Daily site report</h1>
        <p className="text-sm text-muted-foreground">What happened on site today — it goes to the owner’s Sites page and the evening summary.</p>
      </div>

      {form.sites.length === 0 ? (
        <div className="rounded-xl border border-dashed py-10 text-center">
          <HardHat className="mx-auto size-6 text-muted-foreground" />
          <p className="mt-2 text-sm font-medium">No running sites to report on.</p>
          <p className="mt-1 text-sm text-muted-foreground">A project becomes a site once it has an order.</p>
        </div>
      ) : (
        <>
          <form action="/sites/report" className="flex flex-col gap-2 rounded-xl border bg-card p-3 sm:flex-row sm:items-end">
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <label htmlFor="project" className="text-xs font-medium text-muted-foreground">Site</label>
              <select id="project" name="project" defaultValue={form.projectId ?? ''} className="h-9 w-full rounded-md border bg-background px-2 text-sm">
                {form.sites.some((s) => s.mine) && (
                  <optgroup label="Your sites">{form.sites.filter((s) => s.mine).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</optgroup>
                )}
                <optgroup label={form.sites.some((s) => s.mine) ? 'Other sites' : 'Sites'}>
                  {form.sites.filter((s) => !s.mine).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </optgroup>
              </select>
            </div>
            {day !== today && <input type="hidden" name="day" value={day} />}
            <button type="submit" className="h-9 rounded-md border px-3 text-sm hover:bg-muted">Open</button>
          </form>
          <div className="inline-flex self-start rounded-lg border p-0.5 text-sm" aria-label="Day">
            <Link href={q({ day: null })} className={cn('rounded-md px-3 py-1', day === today ? 'bg-muted font-medium' : 'text-muted-foreground')}>Today, {fmtDay(today)}</Link>
            <Link href={q({ day: yesterday })} className={cn('rounded-md px-3 py-1', day === yesterday ? 'bg-muted font-medium' : 'text-muted-foreground')}>Yesterday</Link>
          </div>

          {site && (
            <SiteReportForm
              key={`${site.id}-${day}`}
              tenantId={me.tenant_id as string}
              projectId={site.id}
              projectName={site.name}
              day={day}
              isToday={day === today}
              existing={form.existing}
              items={form.items}
              blocks={form.blocks}
            />
          )}
        </>
      )}
    </div>
  )
}
