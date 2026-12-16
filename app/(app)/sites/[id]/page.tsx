// Capability: Revenue (projects) + Field Operations — STAB-25.
// One site's diary: the day's reports with photos and material, the last 14
// days at a glance, what was planned, what is blocked, and the material
// table item by item.
import Link from 'next/link'
import { notFound, redirect } from 'next/navigation'
import { ArrowLeft, CalendarClock, ChevronLeft, ChevronRight, PenLine, Users } from 'lucide-react'
import { requestUser } from '@/lib/supabase/request'
import { getSiteDiary } from '@/lib/read-models/sites'
import { addDays, todayIST } from '@/lib/dates/ist'
import { BlockList, MaterialTable, ReportCard, fmtDay, inrShort } from '@/components/sites/site-parts'
import { cn } from '@/lib/utils'

export const dynamic = 'force-dynamic'

export default async function SiteDiaryPage({ params, searchParams }: {
  params: Promise<{ id: string }>
  searchParams: Promise<{ day?: string }>
}) {
  const user = await requestUser()
  if (!user) redirect('/login')
  const [{ id }, sp] = await Promise.all([params, searchParams])
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound()
  const d = await getSiteDiary(id, sp.day ?? null)
  if (!d) notFound()
  const today = todayIST()
  const { site, day } = d
  const isToday = day === today
  const href = (x: string) => (x === today ? `/sites/${id}` : `/sites/${id}?day=${x}`)

  return (
    <div className="flex max-w-5xl flex-col gap-5 p-4 md:p-6">
      <div className="flex flex-col gap-2">
        <Link href={isToday ? '/sites' : `/sites?day=${day}`} className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
          <ArrowLeft className="size-4" /> Sites
        </Link>
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-lg font-semibold">{site.name}</h1>
            <p className="text-sm text-muted-foreground">
              {[site.city, site.stage.label && (site.stage.no && site.stage.total ? `Stage ${site.stage.no} of ${site.stage.total} · ${site.stage.label}` : site.stage.label), site.owner].filter(Boolean).join(' · ')}
              {' · '}<Link href={`/projects/${id}`} className="text-primary hover:underline">Open project</Link>
            </p>
            {site.money.order_value > 0 && (
              <p className="text-xs text-muted-foreground tabular-nums">Order {inrShort(site.money.order_value)} · billed {inrShort(site.money.billed)} · received {inrShort(site.money.received)}</p>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-1">
            <Link href={href(addDays(day, -1))} className="inline-flex size-8 items-center justify-center rounded-md border hover:bg-muted" aria-label="Day before"><ChevronLeft className="size-4" /></Link>
            <span className="min-w-36 px-2 text-center text-sm font-medium tabular-nums">{isToday ? `Today, ${fmtDay(day)}` : fmtDay(day)}</span>
            <Link href={href(addDays(day, 1))} aria-label="Day after" aria-disabled={isToday}
              className={cn('inline-flex size-8 items-center justify-center rounded-md border hover:bg-muted', isToday && 'pointer-events-none opacity-40')}><ChevronRight className="size-4" /></Link>
            {d.running && (
              <Link href={`/sites/report?project=${id}`} className="ml-2 inline-flex h-8 items-center gap-1.5 rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground hover:bg-primary/90">
                <PenLine className="size-4" /><span className="hidden sm:inline">Write today’s report</span><span className="sm:hidden">Report</span>
              </Link>
            )}
          </div>
        </div>
      </div>

      <section aria-label="Last 14 days" className="flex flex-col gap-1.5">
        <h2 className="text-xs font-medium text-muted-foreground">Last 14 days</h2>
        <div className="grid grid-cols-7 gap-1 sm:grid-cols-14">
          {d.days.map((x) => {
            const dt = new Date(`${x.date}T12:00:00+05:30`)
            const label = `${fmtDay(x.date)}: ${x.reports ? `${x.reports} report${x.reports === 1 ? '' : 's'} (${x.names.join(', ')})${x.people != null ? `, ${x.people} on site` : ''}` : 'no report'}`
            return (
              <Link key={x.date} href={href(x.date)} title={label} aria-label={label}
                className={cn('flex flex-col items-center rounded-md border px-1 py-1.5 text-xs tabular-nums',
                  x.reports ? 'border-emerald-200 bg-emerald-50 text-emerald-900' : 'bg-muted/40 text-muted-foreground',
                  x.date === day && 'ring-2 ring-primary')}>
                <span>{dt.toLocaleDateString('en-IN', { weekday: 'narrow', timeZone: 'Asia/Kolkata' })} {dt.getUTCDate()}</span>
                <span className="inline-flex items-center gap-0.5 font-medium">{x.reports ? (x.people != null ? <><Users className="size-3" />{x.people}</> : '✓') : '—'}</span>
              </Link>
            )
          })}
        </div>
        <p className="text-xs text-muted-foreground">Green: a report was sent. The number is people on site.</p>
      </section>

      {(site.blocks.length > 0 || d.planned.length > 0) && (
        <div className="grid gap-3 sm:grid-cols-2">
          {site.blocks.length > 0 && (
            <section className="rounded-xl border border-red-200 bg-red-50/50 p-3">
              <h2 className="mb-1.5 text-sm font-medium text-red-900">Blocked now</h2>
              <BlockList blocks={site.blocks} />
            </section>
          )}
          {d.planned.length > 0 && (
            <section className="rounded-xl border bg-card p-3">
              <h2 className="mb-1.5 flex items-center gap-1.5 text-sm font-medium"><CalendarClock className="size-4" /> Planned for {isToday ? 'today' : 'this day'}</h2>
              <ul className="flex flex-col gap-1 text-sm">
                {d.planned.map((p, i) => <li key={i}><span className="font-medium">{(p.who ?? 'Someone').split(' ')[0]}: </span>{p.text}</li>)}
              </ul>
            </section>
          )}
        </div>
      )}

      <section className="flex flex-col gap-2">
        <h2 className="text-sm font-semibold">{isToday ? 'Today’s reports' : `Reports for ${fmtDay(day)}`}</h2>
        {site.reports.length === 0 ? (
          <div className="rounded-xl border border-dashed border-amber-300 p-6 text-center text-sm">
            <p className="font-medium text-amber-900">No report {isToday ? 'yet today' : 'on this day'}.</p>
            {d.running && isToday && <Link href={`/sites/report?project=${id}`} className="mt-2 inline-block text-primary hover:underline">Write today’s report</Link>}
          </div>
        ) : site.reports.map((r) => <ReportCard key={r.id} r={r} />)}
      </section>

      <section className="flex flex-col gap-2">
        <h2 className="text-sm font-semibold">Material, item by item</h2>
        <MaterialTable rows={d.materials} />
      </section>

      {d.earlier.length > 0 && (
        <section className="flex flex-col gap-2">
          <h2 className="text-sm font-semibold">Earlier this week</h2>
          <ul className="divide-y rounded-xl border bg-card">
            {d.earlier.map((r) => (
              <li key={r.id}>
                <Link href={href(r.report_date)} className="flex flex-col gap-0.5 px-3 py-2.5 hover:bg-muted/40 sm:flex-row sm:gap-3">
                  <span className="w-40 shrink-0 text-xs text-muted-foreground tabular-nums">
                    {fmtDay(r.report_date)} · {(r.reporter_name ?? 'Someone').split(' ')[0]}{r.people_on_site != null ? ` · ${r.people_on_site} on site` : ''}
                  </span>
                  <span className="line-clamp-2 text-sm">
                    {r.work_done}
                    {r.holdup && <span className="text-amber-800"> · Hold-up: {r.holdup}</span>}
                    {r.photos.length > 0 && <span className="text-muted-foreground"> · {r.photos.length} photo{r.photos.length === 1 ? '' : 's'}</span>}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}
