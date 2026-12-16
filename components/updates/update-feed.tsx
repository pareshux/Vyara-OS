// Capability: Revenue (projects) + Field Operations — STAB-22.
// A list of what the team posted, grouped by day. Used on Site updates and
// (first few) on the Dashboard.
import Link from 'next/link'
import { Ban, CheckCircle2, FileText, MapPin, MessageSquare, PlayCircle, Camera, ClipboardCheck } from 'lucide-react'
import { OpenFile } from '@/components/attachment/open-file'
import type { SiteUpdate, UpdateKind } from '@/lib/read-models/site-updates'
import { cn } from '@/lib/utils'

const tz = 'Asia/Kolkata'
const fmtTime = new Intl.DateTimeFormat('en-IN', { timeZone: tz, hour: 'numeric', minute: '2-digit' })
const fmtDay = new Intl.DateTimeFormat('en-IN', { timeZone: tz, weekday: 'long', day: 'numeric', month: 'short' })
const dayKey = (iso: string) => new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(new Date(iso))

const KIND: Record<UpdateKind, { label: string; icon: typeof MessageSquare; cls: string }> = {
  update: { label: 'Update', icon: MessageSquare, cls: 'text-primary' },
  photo: { label: 'Photos', icon: Camera, cls: 'text-primary' },
  file: { label: 'File', icon: FileText, cls: 'text-muted-foreground' },
  visit: { label: 'Site visit', icon: MapPin, cls: 'text-sky-700' },
  blocked: { label: 'Blocked', icon: Ban, cls: 'text-red-700' },
  unblocked: { label: 'Unblocked', icon: PlayCircle, cls: 'text-emerald-700' },
  done: { label: 'Marked done', icon: CheckCircle2, cls: 'text-emerald-700' },
  report: { label: 'Site report', icon: ClipboardCheck, cls: 'text-primary' },
}

export function UpdateFeed({ items, grouped = true, photoLimit = 8 }: { items: SiteUpdate[]; grouped?: boolean; photoLimit?: number }) {
  const groups: { day: string; rows: SiteUpdate[] }[] = []
  for (const it of items) {
    const d = dayKey(it.at)
    if (!grouped && groups.length) { groups[0].rows.push(it); continue }
    if (groups[groups.length - 1]?.day !== d) groups.push({ day: d, rows: [] })
    groups[groups.length - 1].rows.push(it)
  }
  const today = dayKey(new Date().toISOString())
  return (
    <div className="overflow-hidden rounded-xl border bg-card">
      {groups.map((g) => (
        <section key={g.day}>
          {grouped && (
            <h3 className="border-b bg-muted/40 px-3 py-1.5 text-xs font-medium text-muted-foreground" suppressHydrationWarning>
              {g.day === today ? 'Today' : fmtDay.format(new Date(g.rows[0].at))} · {g.rows.length}
            </h3>
          )}
          <ol className="flex flex-col divide-y border-b last:border-b-0">
            {g.rows.map((it) => {
              const k = KIND[it.kind]
              const Icon = k.icon
              return (
                <li key={it.id} className="flex gap-3 px-3 py-3">
                  <div className="flex w-14 shrink-0 flex-col items-start gap-1 pt-0.5">
                    <span className="text-xs tabular-nums text-muted-foreground">{fmtTime.format(new Date(it.at))}</span>
                    <Icon className={cn('size-4', k.cls)} aria-label={k.label} />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm">
                      <span className="font-medium">{it.who.name ?? 'Someone'}</span>
                      <span className="text-muted-foreground"> · </span>
                      {it.project
                        ? <Link href={it.href ?? `/projects/${it.project.id}`} className="hover:underline">{it.project.name}</Link>
                        : it.subject ? <span>{it.subject}</span> : <span className="text-muted-foreground">Visit</span>}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      <span className={cn('font-medium', k.cls)}>{k.label}</span>{it.context ? ` · ${it.context}` : ''}
                      {it.kind === 'visit' && it.href && <> · <Link href={it.href} className="text-primary hover:underline">Open visit</Link></>}
                    </p>
                    {it.text && <p className={cn('mt-1 whitespace-pre-line text-sm', it.kind === 'blocked' && 'text-red-800')}>{it.text}</p>}
                    {it.photos.length > 0 && (
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {it.photos.slice(0, photoLimit).map((p) => (
                          <a key={p.id} href={p.url} target="_blank" rel="noreferrer">
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img src={p.url} alt="Site photo" loading="lazy" className="size-20 rounded-md border object-cover hover:opacity-90 sm:size-24" />
                          </a>
                        ))}
                        {it.photos.length > photoLimit && <span className="self-center text-xs text-muted-foreground">+{it.photos.length - photoLimit} more</span>}
                      </div>
                    )}
                    {it.files.length > 0 && (
                      <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1">
                        {it.files.map((f) => (
                          <OpenFile key={f.id} id={f.id} className="inline-flex items-center gap-1 text-xs text-primary">
                            <FileText className="size-3.5" />{f.title ?? 'File'}
                          </OpenFile>
                        ))}
                      </div>
                    )}
                  </div>
                </li>
              )
            })}
          </ol>
        </section>
      ))}
    </div>
  )
}
