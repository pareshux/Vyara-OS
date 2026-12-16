'use client'
// Capability: Revenue (projects) — STAB-27 projects list (see page.tsx).

import { useState } from 'react'
import Link from 'next/link'
import { usePathname, useSearchParams } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { FolderKanban, ListChecks, PlusCircle, User } from 'lucide-react'
import { CreateProjectSheet } from './create-project-sheet'
import { ListFilter } from '@/components/app/list-filter'
import type { Health } from '@/lib/read-models/project-progress'
import { cn } from '@/lib/utils'

export type ProjectRow = {
  id: string
  name: string
  customer: string | null
  city: string | null
  /** Shown only for projects outside the company's main pipeline. */
  pipeline: string | null
  stage: { id: string; label: string; color: string; no: number | null; total: number | null; final: boolean } | null
  health: Health
  reason: string | null
  owner: { id: string; name: string } | null
  value: number | null
  valueIsEstimate: boolean
  mine: boolean
}

const HEALTH: Record<Health, { label: string; dot: string; text: string; pill: string }> = {
  blocked: { label: 'Blocked', dot: 'bg-rose-600', text: 'text-rose-700', pill: 'border-rose-200 bg-rose-50 text-rose-800' },
  needs_attention: { label: 'Needs attention', dot: 'bg-amber-500', text: 'text-amber-700', pill: 'border-amber-200 bg-amber-50 text-amber-900' },
  on_track: { label: 'On track', dot: 'bg-emerald-500', text: 'text-emerald-700', pill: 'border-emerald-200 bg-emerald-50 text-emerald-900' },
}

/** ₹6.79 Cr / ₹12.5 L / ₹45,000 */
function inrShort(n: number): string {
  if (n >= 1e7) return `₹${(n / 1e7).toFixed(2).replace(/\.?0+$/, '')} Cr`
  if (n >= 1e5) return `₹${(n / 1e5).toFixed(2).replace(/\.?0+$/, '')} L`
  return `₹${Math.round(n).toLocaleString('en-IN')}`
}

/** "Kavita Desai" → "Kavita D." */
const shortName = (n: string) => { const [a, ...r] = n.trim().split(/\s+/); return r.length ? `${a} ${r[r.length - 1][0]}.` : a }

export function ProjectsClient({
  rows, counts, mineCount, firms, users, currentUserId, stageOptions, ownerOptions, pipelineOptions, pipelines,
  totalCount, filtered, work,
}: {
  rows: ProjectRow[]
  counts: Record<Health, number>
  mineCount: number
  firms: { id: string; name: string }[]
  users: { id: string; full_name: string }[]
  currentUserId: string
  stageOptions: { value: string; label: string; color?: string }[]
  ownerOptions: { value: string; label: string }[]
  pipelineOptions: { value: string; label: string }[]
  pipelines: { key: string; name: string }[]
  totalCount: number
  filtered: boolean
  work: string | null
}) {
  const [sheetOpen, setSheetOpen] = useState(false)
  const pathname = usePathname()
  const sp = useSearchParams()
  const health = sp.get('health')
  const mine = sp.get('mine') === '1'
  const toggle = (key: string, value: string) => {
    const p = new URLSearchParams(sp.toString())
    if (p.get(key) === value) p.delete(key); else p.set(key, value)
    const s = p.toString()
    return s ? `${pathname}?${s}` : pathname
  }
  const clearWork = () => {
    const p = new URLSearchParams(sp.toString()); p.delete('work')
    const s = p.toString()
    return s ? `${pathname}?${s}` : pathname
  }
  const inHand = rows.reduce((s, r) => s + (!r.valueIsEstimate && r.value ? r.value : 0), 0)

  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-foreground">Projects</h1>
          <p className="text-sm text-muted-foreground tabular-nums">
            {filtered ? `${rows.length} of ${totalCount} projects` : `${totalCount} ${totalCount === 1 ? 'project' : 'projects'}`}
            {inHand > 0 && ` · ${inHand >= 1e5 ? inrShort(inHand) : `₹${inHand.toLocaleString('en-IN')}`} in orders`}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {/* STAB-12: the stages on me — also reachable on a phone, where the sidebar is hidden */}
          <Button size="sm" variant="outline" asChild>
            <Link href="/my-stages"><ListChecks className="size-4 mr-1.5" />Your work</Link>
          </Button>
          <Button size="sm" onClick={() => setSheetOpen(true)}>
            <PlusCircle className="size-4 mr-1.5" />
            New project
          </Button>
        </div>
      </div>

      {/* Status pills: count what the other filters leave, click to narrow. */}
      <div className="flex flex-wrap items-center gap-2" aria-label="Filter by status">
        {(['blocked', 'needs_attention', 'on_track'] as Health[]).map((h) => (
          <Link key={h} href={toggle('health', h)} scroll={false} aria-pressed={health === h}
            className={cn('inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-sm transition-colors',
              health === h ? HEALTH[h].pill + ' font-medium' : 'bg-card hover:bg-muted', counts[h] === 0 && health !== h && 'opacity-60')}>
            <span className={cn('size-2 rounded-full', HEALTH[h].dot)} />
            {HEALTH[h].label}
            <span className="tabular-nums text-muted-foreground">{counts[h]}</span>
          </Link>
        ))}
        <span className="mx-1 hidden h-5 w-px bg-border sm:block" />
        <Link href={toggle('mine', '1')} scroll={false} aria-pressed={mine}
          className={cn('inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-sm transition-colors',
            mine ? 'border-primary bg-primary/10 font-medium text-primary' : 'bg-card hover:bg-muted')}>
          <User className="size-3.5" /> On my stages
          <span className="tabular-nums text-muted-foreground">{mineCount}</span>
        </Link>
        {work && (
          <Link href={clearWork()} scroll={false} className="inline-flex items-center gap-1 rounded-full border border-primary bg-primary/10 px-3 py-1 text-sm text-primary">
            Stage: {work === 'overdue' ? 'past its days' : work === 'done' ? 'done, waiting to move on' : work.replace('_', ' ')} ✕
          </Link>
        )}
      </div>

      <ListFilter
        searchPlaceholder="Search name, customer or city…"
        keepParams={['health', 'mine', 'work']}
        selects={[
          { key: 'stage', label: 'Stage', placeholder: 'All stages', options: stageOptions },
          { key: 'owner', label: 'Owner', placeholder: 'All owners', options: ownerOptions },
          ...(pipelineOptions.length > 1 ? [{ key: 'segment', label: 'Pipeline', placeholder: 'All pipelines', options: pipelineOptions }] : []),
        ]}
      />

      {rows.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-border bg-card py-16 text-center">
          <FolderKanban className="size-8 mb-3 text-muted-foreground/50" />
          <p className="text-sm font-medium text-foreground">{filtered ? 'No projects match' : 'No projects yet'}</p>
          <p className="mt-1 text-sm text-muted-foreground">
            {filtered ? 'Try another status or clear the filters.' : 'Create your first project to start tracking it stage by stage.'}
          </p>
          {!filtered && <Button size="sm" className="mt-4" onClick={() => setSheetOpen(true)}>Create project</Button>}
        </div>
      ) : (
        <>
          {/* Phone: one card per project */}
          <ul className="flex flex-col gap-2 md:hidden">
            {rows.map((r) => (
              <li key={r.id}>
                <Link href={`/projects/${r.id}`} className="flex flex-col gap-2 rounded-xl border bg-card p-3 active:bg-muted/40">
                  <div className="flex items-start justify-between gap-2">
                    <p className="font-medium leading-snug">{r.name}</p>
                    {r.value != null && <span className="shrink-0 text-sm tabular-nums">{inrShort(r.value)}</span>}
                  </div>
                  <p className="text-xs text-muted-foreground">{[r.customer, r.city, r.owner && shortName(r.owner.name)].filter(Boolean).join(' · ')}</p>
                  <StageCell r={r} />
                  <StatusCell r={r} />
                </Link>
              </li>
            ))}
          </ul>

          {/* Desktop: table */}
          <div className="hidden overflow-hidden rounded-xl border border-border bg-card md:block">
            <table className="w-full table-fixed text-sm">
              <colgroup>
                <col className="w-[34%]" />
                <col className="w-[22%]" />
                <col className="w-[24%]" />
                <col className="w-[10%]" />
                <col className="w-[10%]" />
              </colgroup>
              <thead>
                <tr className="border-b border-border bg-muted/40 text-xs text-muted-foreground">
                  <th className="px-4 py-2.5 text-left font-medium">Project</th>
                  <th className="px-3 py-2.5 text-left font-medium">Stage</th>
                  <th className="px-3 py-2.5 text-left font-medium">Status</th>
                  <th className="px-3 py-2.5 text-left font-medium">Owner</th>
                  <th className="px-4 py-2.5 text-right font-medium">Value</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {rows.map((r) => (
                  <tr key={r.id} className="group align-top hover:bg-muted/30">
                    <td className="px-4 py-3">
                      <Link href={`/projects/${r.id}`} className="block truncate font-medium text-foreground group-hover:text-primary" title={r.name}>
                        {r.name}
                      </Link>
                      <p className="truncate text-xs text-muted-foreground">{[r.customer, r.city].filter(Boolean).join(' · ') || '—'}</p>
                    </td>
                    <td className="px-3 py-3"><StageCell r={r} /></td>
                    <td className="px-3 py-3"><StatusCell r={r} /></td>
                    <td className="truncate px-3 py-3 text-muted-foreground" title={r.owner?.name}>
                      {r.owner ? shortName(r.owner.name) : '—'}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums">
                      {r.value != null ? (
                        <>
                          <span className={cn(r.valueIsEstimate && 'text-muted-foreground')}>{inrShort(r.value)}</span>
                          <span className="block text-xs text-muted-foreground">{r.valueIsEstimate ? 'estimate' : 'order'}</span>
                        </>
                      ) : <span className="text-muted-foreground">—</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      <CreateProjectSheet
        open={sheetOpen}
        onOpenChange={setSheetOpen}
        pipelines={pipelines}
        firms={firms}
        users={users}
        currentUserId={currentUserId}
      />
    </>
  )
}

function StageCell({ r }: { r: ProjectRow }) {
  if (!r.stage) return <span className="text-muted-foreground">—</span>
  const { no, total } = r.stage
  const pct = no && total ? Math.round((no / total) * 100) : null
  return (
    <div className="min-w-0">
      <p className="truncate text-sm" title={r.stage.label}>{r.stage.label}</p>
      {pct != null && (
        <div className="mt-1 flex items-center gap-2">
          <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted" aria-label={`Stage ${no} of ${total}`}>
            <div className="h-full rounded-full bg-primary/70" style={{ width: `${pct}%` }} />
          </div>
          <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{no}/{total}</span>
        </div>
      )}
      {r.pipeline && <p className="truncate text-xs text-muted-foreground">{r.pipeline}</p>}
    </div>
  )
}

function StatusCell({ r }: { r: ProjectRow }) {
  const h = HEALTH[r.health]
  return (
    <div className="min-w-0">
      <p className={cn('inline-flex items-center gap-1.5 text-sm font-medium', h.text)}>
        <span className={cn('size-2 shrink-0 rounded-full', h.dot)} />{h.label}
      </p>
      {r.reason && <p className="line-clamp-2 text-xs text-muted-foreground" title={r.reason}>{r.reason}</p>}
    </div>
  )
}
