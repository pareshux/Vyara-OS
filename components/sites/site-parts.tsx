// Capability: Revenue (projects) + Field Operations — STAB-24/25.
// Pieces shared by the Sites page, the site diary and the report form.
import { Ban, Users, ClipboardList, AlertTriangle, CalendarClock } from 'lucide-react'
import type { MaterialRow, SiteBlock, SiteReport } from '@/lib/read-models/sites'
import { cn } from '@/lib/utils'

const tz = 'Asia/Kolkata'
const fmtTime = new Intl.DateTimeFormat('en-IN', { timeZone: tz, hour: 'numeric', minute: '2-digit' })
export const fmtDay = (d: string) => new Date(`${d}T12:00:00+05:30`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', timeZone: tz })

/** ₹6.79 Cr / ₹12.5 L / ₹45,000 */
export function inrShort(n: number): string {
  if (n >= 1e7) return `₹${(n / 1e7).toFixed(2).replace(/\.?0+$/, '')} Cr`
  if (n >= 1e5) return `₹${(n / 1e5).toFixed(2).replace(/\.?0+$/, '')} L`
  return `₹${Math.round(n).toLocaleString('en-IN')}`
}

export const qtyText = (q: number, unit: string | null) =>
  `${Number.isInteger(q) ? q.toLocaleString('en-IN') : q.toLocaleString('en-IN', { maximumFractionDigits: 2 })}${unit ? ` ${unit}` : ''}`

export function PhotoStrip({ photos, limit = 6, size = 'md' }: { photos: SiteReport['photos']; limit?: number; size?: 'sm' | 'md' }) {
  const shown = photos.filter((p) => p.url).slice(0, limit)
  if (!shown.length) return null
  const more = photos.length - shown.length
  return (
    <div className="flex flex-wrap gap-1.5">
      {shown.map((p) => (
        <a key={p.id} href={p.url!} target="_blank" rel="noreferrer" title={p.title ?? 'Photo'}
          className={cn('block overflow-hidden rounded-md border bg-muted', size === 'sm' ? 'size-12' : 'size-20 sm:size-24')}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={p.url!} alt={p.title ?? 'Site photo'} className="size-full object-cover" loading="lazy" />
        </a>
      ))}
      {more > 0 && <span className="self-center text-xs text-muted-foreground">+{more} more</span>}
    </div>
  )
}

export function BlockList({ blocks, compact }: { blocks: SiteBlock[]; compact?: boolean }) {
  if (!blocks.length) return null
  return (
    <ul className="flex flex-col gap-1">
      {blocks.map((b, i) => (
        <li key={i} className="flex items-start gap-1.5 text-sm text-red-800">
          <Ban className="mt-0.5 size-3.5 shrink-0" />
          <span>
            <span className="font-medium">{b.label}</span>
            {' — '}{b.waiting_on ? `waiting on ${b.waiting_on}` : b.reason.toLowerCase()}
            <span className="tabular-nums">{` · ${b.days} day${b.days === 1 ? '' : 's'}`}</span>
            {!compact && b.note && <span className="block text-xs text-red-700/80">{b.note}</span>}
          </span>
        </li>
      ))}
    </ul>
  )
}

export function ReportCard({ r, showDate }: { r: SiteReport; showDate?: boolean }) {
  const received = r.materials.filter((m) => m.kind === 'received')
  const used = r.materials.filter((m) => m.kind === 'used')
  return (
    <article className="flex flex-col gap-2.5 rounded-xl border bg-card p-3 sm:p-4">
      <header className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
        <p className="text-sm font-medium">{r.reporter_name ?? 'Someone'}</p>
        <p className="text-xs text-muted-foreground tabular-nums" suppressHydrationWarning>
          {showDate ? `${fmtDay(r.report_date)} · ` : ''}sent {fmtTime.format(new Date(r.updated_at))}
          {r.people_on_site != null && <> · <Users className="inline size-3" /> {r.people_on_site} on site</>}
        </p>
      </header>
      <p className="whitespace-pre-line text-sm">{r.work_done}</p>
      {r.holdup && (
        <p className="flex items-start gap-1.5 rounded-md bg-amber-50 px-2 py-1.5 text-sm text-amber-900">
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0" /><span><span className="font-medium">Hold-up: </span>{r.holdup}</span>
        </p>
      )}
      {(received.length > 0 || used.length > 0) && (
        <div className="grid gap-2 text-sm sm:grid-cols-2">
          {received.length > 0 && (
            <div>
              <p className="text-xs font-medium text-muted-foreground">Received at site</p>
              <ul>{received.map((m, i) => <li key={i} className="tabular-nums">{m.item} — {qtyText(m.qty, m.unit)}</li>)}</ul>
            </div>
          )}
          {used.length > 0 && (
            <div>
              <p className="text-xs font-medium text-muted-foreground">Used today</p>
              <ul>{used.map((m, i) => <li key={i} className="tabular-nums">{m.item} — {qtyText(m.qty, m.unit)}</li>)}</ul>
            </div>
          )}
        </div>
      )}
      <PhotoStrip photos={r.photos} limit={8} />
      {r.tomorrow_plan && (
        <p className="flex items-start gap-1.5 text-sm text-muted-foreground">
          <CalendarClock className="mt-0.5 size-3.5 shrink-0" /><span><span className="font-medium text-foreground">Tomorrow: </span>{r.tomorrow_plan}</span>
        </p>
      )}
    </article>
  )
}

export function MaterialTable({ rows }: { rows: MaterialRow[] }) {
  if (!rows.length) {
    return (
      <div className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">
        <ClipboardList className="mx-auto mb-1 size-5" />
        No material on this site yet — orders, purchase orders, dispatches and material in the daily reports show here.
      </div>
    )
  }
  const cell = 'px-2 py-2 text-right tabular-nums'
  const show = (q: number, warn?: boolean) => (q ? <span className={cn(warn && 'font-medium text-amber-800')}>{qtyText(q, null)}</span> : <span className="text-muted-foreground">—</span>)
  return (
    <div className="overflow-x-auto rounded-xl border bg-card">
      <table className="w-full min-w-[720px] text-sm">
        <thead className="bg-muted/40 text-xs text-muted-foreground">
          <tr>
            <th className="px-3 py-2 text-left font-medium">Item</th>
            <th className="px-2 py-2 text-right font-medium">Customer order</th>
            <th className="px-2 py-2 text-right font-medium">Bought</th>
            <th className="px-2 py-2 text-right font-medium">In store</th>
            <th className="px-2 py-2 text-right font-medium">Sent to site</th>
            <th className="px-2 py-2 text-right font-medium">Used</th>
            <th className="px-2 py-2 text-right font-medium">At site now</th>
            <th className="px-3 py-2 text-right font-medium">Still to send</th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {rows.map((r) => (
            <tr key={r.key}>
              <td className="px-3 py-2">
                {r.item}{r.unit && <span className="text-xs text-muted-foreground"> · {r.unit}</span>}
                {r.due_from_vendor > 0 && <span className="block text-xs text-amber-800 tabular-nums">{qtyText(r.due_from_vendor, r.unit)} still due from the vendor</span>}
              </td>
              <td className={cell}>{show(r.order)}</td>
              <td className={cell}>{show(r.bought)}</td>
              <td className={cell}>{show(r.in_store, r.bought > r.in_store)}</td>
              <td className={cell}>{show(r.sent)}</td>
              <td className={cell}>{show(r.used)}{r.used_on_day > 0 && <span className="block text-xs text-muted-foreground">{qtyText(r.used_on_day, null)} today</span>}</td>
              <td className={cell}>{r.at_site < 0 ? <span className="font-medium text-red-700" title="More reported used than sent">{qtyText(r.at_site, null)}</span> : show(r.at_site)}</td>
              <td className={cn(cell, 'px-3')}>{show(r.to_send, r.to_send > 0)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="border-t px-3 py-2 text-xs text-muted-foreground">
        Customer order is from the sales order; bought and in store from purchase orders and goods received; sent to site from dispatches; used from the daily site reports. At site now = sent (or received at site, if more) minus used.
      </p>
    </div>
  )
}
