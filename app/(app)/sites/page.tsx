// Capability: Revenue (projects) + Field Operations — STAB-25.
// Every running site on one screen for the owner: who reported today and
// which sites sent nothing, people on site, what was done, what is blocked
// and on whom, material and billing. One day at a time.
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { ChevronLeft, ChevronRight, HardHat, PenLine, Users } from 'lucide-react'
import { requestUser } from '@/lib/supabase/request'
import { getSitesOverview, type SiteSummary } from '@/lib/read-models/sites'
import { addDays, daysBetween, todayIST } from '@/lib/dates/ist'
import { BlockList, PhotoStrip, fmtDay, inrShort } from '@/components/sites/site-parts'
import { cn } from '@/lib/utils'

export const dynamic = 'force-dynamic'

export default async function SitesPage({ searchParams }: { searchParams: Promise<{ day?: string }> }) {
  const user = await requestUser()
  if (!user) redirect('/login')
  const sp = await searchParams
  const data = await getSitesOverview(sp.day ?? null)
  if (!data) redirect('/login')
  const today = todayIST()
  const { day, sites } = data
  const reported = sites.filter((s) => s.reports.length > 0).length
  const people = sites.reduce((n, s) => n + (s.people ?? 0), 0)
  const blocked = sites.filter((s) => s.blocks.length > 0).length
  const href = (d: string) => (d === today ? '/sites' : `/sites?day=${d}`)
  const isToday = day === today

  return (
    <div className="flex max-w-5xl flex-col gap-4 p-4 md:p-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold">Sites</h1>
          <p className="text-sm text-muted-foreground">Every running site: the day’s reports, people, blockers, material and billing.</p>
        </div>
        <div className="flex flex-wrap items-center gap-1">
          <Link href={href(addDays(day, -1))} className="inline-flex size-8 items-center justify-center rounded-md border hover:bg-muted" aria-label="Day before">
            <ChevronLeft className="size-4" />
          </Link>
          <span className="min-w-36 px-2 text-center text-sm font-medium tabular-nums">{isToday ? `Today, ${fmtDay(day)}` : fmtDay(day)}</span>
          <Link href={href(addDays(day, 1))} aria-label="Day after" aria-disabled={isToday}
            className={cn('inline-flex size-8 items-center justify-center rounded-md border hover:bg-muted', isToday && 'pointer-events-none opacity-40')}>
            <ChevronRight className="size-4" />
          </Link>
          <Link href="/sites/report" className="ml-2 inline-flex h-8 items-center gap-1.5 rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground hover:bg-primary/90">
            <PenLine className="size-4" /><span className="hidden sm:inline">Write today’s report</span><span className="sm:hidden">Report</span>
          </Link>
        </div>
      </div>

      {sites.length === 0 ? (
        <div className="rounded-xl border border-dashed py-12 text-center">
          <HardHat className="mx-auto size-6 text-muted-foreground" />
          <p className="mt-2 text-sm font-medium">No running sites.</p>
          <p className="mt-1 text-sm text-muted-foreground">A project shows here once it has an order and until it reaches its final stage.</p>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-3 gap-2 sm:gap-3">
            <Stat label={isToday ? 'Reported today' : 'Reported'} value={`${reported} of ${sites.length}`} tone={reported < sites.length ? 'warn' : 'ok'} />
            <Stat label="People on site" value={people ? String(people) : '—'} />
            <Stat label="Sites blocked" value={String(blocked)} tone={blocked ? 'bad' : 'ok'} />
          </div>
          <div className="flex flex-col gap-3">
            {sites.map((s) => <SiteCard key={s.id} s={s} day={day} today={today} />)}
          </div>
        </>
      )}
    </div>
  )
}

function Stat({ label, value, tone }: { label: string; value: string; tone?: 'ok' | 'warn' | 'bad' }) {
  return (
    <div className="rounded-xl border bg-card px-3 py-2.5">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className={cn('text-lg font-semibold tabular-nums', tone === 'warn' && 'text-amber-700', tone === 'bad' && 'text-red-700')}>{value}</p>
    </div>
  )
}

function SiteCard({ s, day, today }: { s: SiteSummary; day: string; today: string }) {
  const diary = day === today ? `/sites/${s.id}` : `/sites/${s.id}?day=${day}`
  const last = s.last_report ? daysBetween(s.last_report, day) : null
  const billedPct = s.money.order_value > 0 ? Math.min(100, Math.round((s.money.billed / s.money.order_value) * 100)) : null
  const holdups = s.reports.filter((r) => r.holdup)
  const m = s.material
  return (
    <section className={cn('flex flex-col gap-3 rounded-xl border bg-card p-3 sm:p-4', s.reports.length === 0 && 'border-amber-300')}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <Link href={diary} className="font-medium hover:underline">{s.name}</Link>
          <p className="text-xs text-muted-foreground">
            {[s.city, s.stage.label && (s.stage.no && s.stage.total ? `Stage ${s.stage.no} of ${s.stage.total} · ${s.stage.label}` : s.stage.label), s.owner].filter(Boolean).join(' · ')}
          </p>
        </div>
        {s.reports.length === 0 ? (
          <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-900">
            No report {day === today ? 'today' : 'this day'}{last != null && last > 0 ? ` · last report ${last} day${last === 1 ? '' : 's'} ${day === today ? 'ago' : 'before'}` : last == null ? ' · none in 14 days' : ''}
          </span>
        ) : (
          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-800 tabular-nums">
            {s.reports.length} report{s.reports.length === 1 ? '' : 's'}
            {s.people != null && <> · <Users className="size-3" /> {s.people} on site</>}
          </span>
        )}
      </div>

      {s.reports.length > 0 && (
        <div className="flex flex-col gap-2">
          {s.reports.map((r) => (
            <div key={r.id} className="text-sm">
              <span className="font-medium">{(r.reporter_name ?? 'Someone').split(' ')[0]}: </span>
              <span className="line-clamp-2 inline">{r.work_done}</span>
            </div>
          ))}
          <PhotoStrip photos={s.reports.flatMap((r) => r.photos)} limit={5} size="sm" />
        </div>
      )}

      {(s.blocks.length > 0 || holdups.length > 0) && (
        <div className="flex flex-col gap-1">
          <BlockList blocks={s.blocks} compact />
          {holdups.map((r) => (
            <p key={r.id} className="text-sm text-amber-900"><span className="font-medium">Hold-up ({(r.reporter_name ?? '').split(' ')[0]}): </span>{r.holdup}</p>
          ))}
        </div>
      )}

      <div className="grid gap-2 border-t pt-2.5 text-xs text-muted-foreground sm:grid-cols-2">
        <p>
          <span className="font-medium text-foreground">Material: </span>
          {m.items === 0 ? 'nothing ordered yet' : [
            m.bought_value > 0 && `bought ${inrShort(m.bought_value)} from vendors`,
            m.due_from_vendor > 0 ? `${m.due_from_vendor} item${m.due_from_vendor === 1 ? '' : 's'} still due from vendors` : m.bought_value > 0 && 'nothing due from vendors',
            m.to_send > 0 ? `${m.to_send} item${m.to_send === 1 ? '' : 's'} still to send to site` : 'everything ordered has been sent',
            m.used_on_day > 0 && `${m.used_on_day} used ${day === today ? 'today' : 'that day'}`,
          ].filter(Boolean).join(' · ')}
        </p>
        <div>
          <p className="tabular-nums">
            <span className="font-medium text-foreground">Billing: </span>
            {s.money.order_value > 0 ? `${inrShort(s.money.billed)} billed of ${inrShort(s.money.order_value)} (before GST) · ${inrShort(s.money.received)} received` : s.money.billed > 0 ? `${inrShort(s.money.billed)} billed · ${inrShort(s.money.received)} received` : 'not billed yet'}
          </p>
          {billedPct != null && (
            <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-muted" aria-label={`${billedPct}% billed`}>
              <div className="h-full bg-primary" style={{ width: `${billedPct}%` }} />
            </div>
          )}
        </div>
      </div>
      <Link href={diary} className="self-start text-sm text-primary hover:underline">Open site diary</Link>
    </section>
  )
}
