// Capability: Revenue (projects) + Field Operations — STAB-22.
// Site updates: what the team posted — stage updates with photos, files,
// blocks, Done, and site visits — across every project, one day (or the
// last 7) at a time, by person or project.
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { ChevronLeft, ChevronRight, Camera } from 'lucide-react'
import { requestUser } from '@/lib/supabase/request'
import { getSiteUpdates } from '@/lib/read-models/site-updates'
import { UpdateFeed } from '@/components/updates/update-feed'
import { addDays, todayIST } from '@/lib/dates/ist'
import { cn } from '@/lib/utils'

export const dynamic = 'force-dynamic'

const DAY = /^\d{4}-\d{2}-\d{2}$/
const istStart = (d: string) => new Date(`${d}T00:00:00+05:30`).toISOString()
const fmt = (d: string) => new Date(`${d}T12:00:00+05:30`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' })

export default async function SiteUpdatesPage({ searchParams }: {
  searchParams: Promise<{ day?: string; week?: string; who?: string; project?: string }>
}) {
  const user = await requestUser()
  if (!user) redirect('/login')
  const sp = await searchParams
  const today = todayIST()
  const day = sp.day && DAY.test(sp.day) && sp.day <= today ? sp.day : today
  const week = sp.week === '1'
  const from = istStart(week ? addDays(day, -6) : day)
  const to = istStart(addDays(day, 1))
  const who = sp.who ?? null
  const project = sp.project ?? null

  const [data, everyone] = await Promise.all([
    getSiteUpdates({ from, to, userId: who, projectId: project }),
    // People chips always list everyone who posted in the range.
    who || project ? getSiteUpdates({ from, to, limit: 400 }) : Promise.resolve(null),
  ])
  const chips = (everyone ?? data).people
  const projects = (everyone ?? data).projects

  const q = (over: Record<string, string | null>) => {
    const p = new URLSearchParams()
    const v = { day: day === today ? null : day, week: week ? '1' : null, who, project, ...over }
    for (const [k, val] of Object.entries(v)) if (val) p.set(k, val)
    const s = p.toString()
    return s ? `/updates?${s}` : '/updates'
  }
  const photoCount = data.items.reduce((n, i) => n + i.photos.length, 0)

  return (
    <div className="flex max-w-4xl flex-col gap-4 p-4 md:p-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold">Site updates</h1>
          <p className="text-sm text-muted-foreground">What the team posted — updates, photos, site visits, blocks and finished work.</p>
        </div>
        <div className="flex items-center gap-1">
          <Link href={q({ day: addDays(day, week ? -7 : -1) })} className="inline-flex size-8 items-center justify-center rounded-md border hover:bg-muted" aria-label="Earlier">
            <ChevronLeft className="size-4" />
          </Link>
          <span className="min-w-36 px-2 text-center text-sm font-medium tabular-nums">
            {week ? `${fmt(addDays(day, -6))} – ${fmt(day)}` : day === today ? `Today, ${fmt(day)}` : fmt(day)}
          </span>
          <Link href={q({ day: addDays(day, week ? 7 : 1) > today ? today : addDays(day, week ? 7 : 1) })}
            className={cn('inline-flex size-8 items-center justify-center rounded-md border hover:bg-muted', day >= today && 'pointer-events-none opacity-40')}
            aria-label="Later" aria-disabled={day >= today}>
            <ChevronRight className="size-4" />
          </Link>
          <div className="ml-2 inline-flex rounded-lg border p-0.5 text-xs">
            <Link href={q({ week: null })} className={cn('rounded-md px-2.5 py-1', !week ? 'bg-muted font-medium' : 'text-muted-foreground')}>Day</Link>
            <Link href={q({ week: '1' })} className={cn('rounded-md px-2.5 py-1', week ? 'bg-muted font-medium' : 'text-muted-foreground')}>7 days</Link>
          </div>
        </div>
      </div>

      {chips.length > 0 && (
        <div className="flex flex-wrap gap-1.5" aria-label="People">
          <Link href={q({ who: null })} className={cn('rounded-full border px-2.5 py-1 text-xs', !who ? 'border-primary bg-primary/10 font-medium text-primary' : 'text-muted-foreground hover:bg-muted')}>
            Everyone
          </Link>
          {chips.map((p) => (
            <Link key={p.id} href={q({ who: who === p.id ? null : p.id })}
              className={cn('rounded-full border px-2.5 py-1 text-xs tabular-nums', who === p.id ? 'border-primary bg-primary/10 font-medium text-primary' : 'hover:bg-muted')}>
              {p.name} <span className="text-muted-foreground">· {[p.updates && `${p.updates} update${p.updates === 1 ? '' : 's'}`, p.visits && `${p.visits} visit${p.visits === 1 ? '' : 's'}`, p.photos && `${p.photos} photo${p.photos === 1 ? '' : 's'}`].filter(Boolean).join(', ')}</span>
            </Link>
          ))}
        </div>
      )}
      {projects.length > 1 && (
        <form action="/updates" className="flex items-center gap-2 text-xs">
          {day !== today && <input type="hidden" name="day" value={day} />}
          {week && <input type="hidden" name="week" value="1" />}
          {who && <input type="hidden" name="who" value={who} />}
          <label htmlFor="project" className="text-muted-foreground">Project</label>
          <select id="project" name="project" defaultValue={project ?? ''} className="h-8 rounded-md border bg-background px-2 text-xs">
            <option value="">All projects</option>
            {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
          <button type="submit" className="h-8 rounded-md border px-2.5 hover:bg-muted">Show</button>
        </form>
      )}

      {data.items.length === 0 ? (
        <div className="rounded-xl border border-dashed py-12 text-center">
          <Camera className="mx-auto size-6 text-muted-foreground" />
          <p className="mt-2 text-sm font-medium">Nothing posted {week ? 'in these 7 days' : day === today ? 'yet today' : 'on this day'}.</p>
          <p className="mt-1 text-sm text-muted-foreground">Updates and photos added on a project’s stage, and finished site visits, show here.</p>
          {!week && <Link href={q({ week: '1' })} className="mt-3 inline-block text-sm text-primary hover:underline">See the last 7 days</Link>}
        </div>
      ) : (
        <>
          <p className="text-xs text-muted-foreground tabular-nums">{data.items.length} item{data.items.length === 1 ? '' : 's'}{photoCount ? ` · ${photoCount} photo${photoCount === 1 ? '' : 's'}` : ''}</p>
          <UpdateFeed items={data.items} grouped={week} />
          {data.truncated && <p className="text-xs text-muted-foreground">Showing the latest 400. Pick a person or a project to see the rest.</p>}
        </>
      )}
    </div>
  )
}
