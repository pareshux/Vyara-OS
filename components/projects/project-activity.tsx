'use client'
// Capability: Revenue (projects) — STAB-18. One history for the project:
// stage work (updates, site visits, files, blocks, Done) and the project's
// timeline (quotes, orders, dispatches, invoices, payments) in one list.
// "Key updates" by default; "Everything" adds who-took-what, task and
// start/stop lines. Repeats in the same minute fold into one line.

import { useMemo, useState } from 'react'
import Link from 'next/link'
import { Pencil } from 'lucide-react'
import { cn } from '@/lib/utils'
import { BLOCK_REASON_LABEL, STATUS_LABEL, type BlockReason, type WorkStatus } from '@/lib/stage-work/rules'
import { useStageAct } from '@/lib/stage-work/use-act'
import type { ProjectStageWork, StageEvent, StageWork } from '@/lib/read-models/stage-work'
import { QuickNote } from '@/app/(app)/projects/[id]/quick-note'
import { OpenFile } from '@/components/attachment/open-file'

/** A project timeline entry, already put into words on the server. */
export type ActivityItem = {
  id: string
  at: string
  text: string
  detail?: string | null
  who?: string | null
  href?: string | null
  hrefLabel?: string | null
  key: boolean
  visitId?: string | null
  /** STAB-22: photos from the site visit, signed for display. */
  photos?: Array<{ id: string; url: string }>
}

/** STAB-22: a file added on a stage — photos show as a picture, others open. */
export type ActivityFile = { id: string; title: string | null; url: string | null }

type Row = {
  id: string
  at: string
  sent?: string | null
  text: string
  detail?: string | null
  context?: string | null
  who?: string | null
  href?: string | null
  hrefLabel?: string | null
  key: boolean
  tone?: 'red' | 'green'
  event?: StageEvent
  work?: StageWork
  folded?: number
  photos?: Array<{ id: string; url: string }>
  fileId?: string | null
}

const tz = 'Asia/Kolkata'
const fmtTime = new Intl.DateTimeFormat('en-IN', { timeZone: tz, hour: 'numeric', minute: '2-digit' })
const fmtDay = new Intl.DateTimeFormat('en-IN', { timeZone: tz, weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })
const fmtFull = new Intl.DateTimeFormat('en-IN', { timeZone: tz, day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })
const dayKey = (iso: string) => new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(new Date(iso))

const st = (s: string | null) => (s && s in STATUS_LABEL ? STATUS_LABEL[s as WorkStatus] : s ?? '')

function fromEvent(e: StageEvent, works: Map<string, StageWork>): Row {
  const context = e.substage_label ? `${e.stage_label} · ${e.substage_label}` : e.stage_label
  const base: Row = {
    id: e.id, at: e.occurred_at, context, who: e.actor_name, key: false, event: e,
    work: e.work_id ? works.get(e.work_id) : undefined,
    sent: Math.abs(new Date(e.created_at).getTime() - new Date(e.occurred_at).getTime()) > 10 * 60_000 ? e.created_at : null,
    text: e.note ?? e.kind,
  }
  switch (e.kind) {
    case 'arrived':
      if (e.to_status === 'done') return { ...base, key: true, text: 'Final stage reached', context: e.stage_label }
      if (!e.substage_label) {
        return { ...base, key: true, context: null, text: `Moved to ${e.stage_label}`,
          detail: e.to_user_name ? `${e.to_user_name} responsible` : e.note }
      }
      return { ...base, text: 'Opened', detail: e.to_user_name ? `${e.to_user_name} responsible` : e.note }
    case 'status': {
      const reason = e.block_reason ? BLOCK_REASON_LABEL[e.block_reason as BlockReason] ?? e.block_reason : null
      if (e.to_status === 'blocked') {
        return { ...base, key: true, tone: 'red', text: `Blocked — ${e.waiting_on ? `waiting on ${e.waiting_on}` : (reason ?? 'waiting').toLowerCase()}`, detail: e.note }
      }
      if (e.from_status === 'blocked') return { ...base, key: true, text: 'Unblocked', detail: e.note }
      if (e.to_status === 'done') return { ...base, key: true, tone: 'green', text: 'Marked done', detail: e.note }
      if (e.to_status === 'skipped') return { ...base, key: true, text: 'Skipped', detail: e.note }
      if (e.to_status === 'in_progress' && (e.from_status === 'not_started' || e.from_status === 'reopened')) {
        return { ...base, text: 'Started', detail: e.note }
      }
      return { ...base, text: `${st(e.from_status)} → ${st(e.to_status)}`, detail: e.note }
    }
    case 'assigned':
      return { ...base, text: e.note === 'Took the stage' ? `${e.to_user_name} took it` : `Responsible: ${e.from_user_name ?? '—'} → ${e.to_user_name}`,
        detail: e.note === 'Took the stage' ? null : e.note }
    case 'helper_added': return { ...base, text: `${e.to_user_name} is helping` }
    case 'helper_removed': return { ...base, text: `${e.from_user_name} stopped helping` }
    case 'note': return { ...base, key: true, text: e.note ?? '' }
    case 'file': return { ...base, key: true, text: `Added a file: ${e.note ?? ''}`, fileId: e.attachment_id }
    case 'file_removed': return { ...base, text: `Removed a file: ${e.note ?? ''}` }
    case 'visit': return { ...base, key: true, text: 'Site visit', detail: e.note,
      href: e.field_visit_id ? `/field/visits/${e.field_visit_id}` : null, hrefLabel: 'Open visit' }
    case 'skipped': return { ...base, key: true, text: 'Skipped' }
    case 'reopened': return { ...base, key: true, text: `Reopened (was ${st(e.from_status).toLowerCase()})` }
    case 'moved_pipeline': return { ...base, key: true, text: 'Project moved to another pipeline' }
    case 'tracking_started': return { ...base, text: e.note ?? 'Stage tracking started' }
    default: return base
  }
}

/** Fold lines that say the same thing, by the same person, in the same minute. */
function fold(rows: Row[]): Row[] {
  const out: Row[] = []
  for (const r of rows) {
    const prev = out[out.length - 1]
    if (prev && !prev.key && !r.key && prev.text === r.text && prev.detail === r.detail && prev.who === r.who &&
      Math.abs(new Date(prev.at).getTime() - new Date(r.at).getTime()) < 60_000) {
      prev.folded = (prev.folded ?? 1) + 1
      continue
    }
    out.push({ ...r })
  }
  return out
}

export function ProjectActivity({ stageData, items, projectId, noteBox, files = {} }: {
  stageData: ProjectStageWork | null
  items: ActivityItem[]
  projectId: string
  /** Files added on stages, by attachment id (photos carry a signed link). */
  files?: Record<string, ActivityFile>
  /** Show a note box here — only when the stage isn't tracked (the Now card has the update box otherwise). */
  noteBox?: boolean
}) {
  const [mode, setMode] = useState<'key' | 'all'>('key')
  const [shown, setShown] = useState(15)
  const workIds = stageData ? [...stageData.stages, ...stageData.current_substages].map((w) => w.id) : []
  const { act, busy } = useStageAct(workIds)

  const { rows, corrections } = useMemo(() => {
    const works = new Map(stageData ? [...stageData.stages, ...stageData.current_substages].map((w) => [w.id, w]) : [])
    const corrections = new Map<string, StageEvent[]>()
    const events = stageData?.events ?? []
    for (const e of events) if (e.kind === 'correction' && e.corrects_event_id) {
      corrections.set(e.corrects_event_id, [...(corrections.get(e.corrects_event_id) ?? []), e])
    }
    // A site visit is logged on the timeline (with its photos) and on the stage; show it once.
    const timelineVisits = new Set(items.map((i) => i.visitId).filter(Boolean))
    const stageRows = events
      .filter((e) => e.kind !== 'correction' && !(e.kind === 'visit' && e.field_visit_id && timelineVisits.has(e.field_visit_id)))
      .map((e) => fromEvent(e, works))
    const all = [...stageRows, ...items.map((i): Row => ({ ...i }))]
      .sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime())
    return { rows: all, corrections }
  }, [stageData, items])

  const list = fold(mode === 'key' ? rows.filter((r) => r.key) : rows)
  const visible = list.slice(0, shown)
  const hiddenKey = rows.length - rows.filter((r) => r.key).length

  // Day headers keep a long list scannable.
  const groups: { day: string; rows: Row[] }[] = []
  for (const r of visible) {
    const d = dayKey(r.at)
    if (groups[groups.length - 1]?.day !== d) groups.push({ day: d, rows: [] })
    groups[groups.length - 1].rows.push(r)
  }
  const today = dayKey(new Date().toISOString())

  return (
    <div className="flex flex-col gap-4">
      {noteBox && <QuickNote projectId={projectId} />}

      <div className="flex flex-wrap items-center gap-2">
        <div className="inline-flex rounded-lg border p-0.5" role="radiogroup" aria-label="Show">
          {([['key', 'Key updates'], ['all', 'Everything']] as const).map(([m, label]) => (
            <button key={m} type="button" role="radio" aria-checked={mode === m}
              onClick={() => { setMode(m); setShown(15) }}
              className={cn('h-8 rounded-md px-3 text-xs', mode === m ? 'bg-muted font-medium text-foreground' : 'text-muted-foreground')}>
              {label}
            </button>
          ))}
        </div>
        {mode === 'key' && hiddenKey > 0 && (
          <span className="text-xs text-muted-foreground">{hiddenKey} smaller changes hidden</span>
        )}
      </div>

      {visible.length === 0 ? (
        <p className="rounded-xl border border-dashed py-10 text-center text-sm text-muted-foreground">
          Nothing yet. Updates, site visits, quotes and payments will show here.
        </p>
      ) : (
        <div className="flex flex-col gap-3">
          <div className="overflow-hidden rounded-xl border bg-card">
          {groups.map((g) => (
            <section key={g.day}>
              <h3 className="border-b bg-muted/40 px-3 py-1.5 text-xs font-medium text-muted-foreground" suppressHydrationWarning>
                {g.day === today ? 'Today' : fmtDay.format(new Date(g.rows[0].at))}
              </h3>
              <ol className="flex flex-col divide-y border-b last:border-b-0">
                {g.rows.map((r) => {
                  const e = r.event
                  const canCorrect = !!e && !!r.work && (e.kind === 'note' || e.kind === 'status') &&
                    (e.actor_id === stageData?.me.id || !!stageData?.me.is_manager)
                  return (
                    <li key={r.id} className="flex gap-3 px-3 py-2.5">
                      <span className="w-16 shrink-0 pt-0.5 text-xs text-muted-foreground tabular-nums">{fmtTime.format(new Date(r.at))}</span>
                      <div className="min-w-0 flex-1">
                        <p className={cn('text-sm', r.tone === 'red' && 'text-red-700', r.tone === 'green' && 'text-emerald-700')}>
                          {r.text}
                          {r.folded && r.folded > 1 && <span className="text-muted-foreground"> · {r.folded} items</span>}
                        </p>
                        {r.detail && <p className="text-sm text-foreground/80 whitespace-pre-line">{r.detail}</p>}
                        <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
                          {r.context && <span>{r.context}{r.folded && r.folded > 1 ? ' and more' : ''}</span>}
                          {r.who && <span>{r.who}</span>}
                          {r.sent && <span>sent {fmtFull.format(new Date(r.sent))}</span>}
                          {r.href && <Link href={r.href} className="text-primary hover:underline">{r.hrefLabel ?? 'Open'}</Link>}
                          {canCorrect && (
                            <button type="button" className="inline-flex items-center gap-0.5 hover:text-foreground disabled:opacity-50" disabled={busy}
                              onClick={() => {
                                const note = window.prompt('What should it say? The original stays, with your correction below it.')
                                if (note && note.trim()) act(r.work!, 'correct', 'Correction added', { event_id: e!.id, note: note.trim() })
                              }}><Pencil className="size-3" /> Correct</button>
                          )}
                        </p>
                        {(() => {
                          const f = r.fileId ? files[r.fileId] : null
                          const pics = [...(r.photos ?? []), ...(f?.url ? [{ id: f.id, url: f.url }] : [])]
                          return (
                            <>
                              {pics.length > 0 && (
                                <div className="mt-1.5 flex flex-wrap gap-1.5">
                                  {pics.slice(0, 6).map((p) => (
                                    <a key={p.id} href={p.url} target="_blank" rel="noreferrer">
                                      {/* eslint-disable-next-line @next/next/no-img-element */}
                                      <img src={p.url} alt="Site photo" loading="lazy" className="size-16 rounded-md border object-cover hover:opacity-90" />
                                    </a>
                                  ))}
                                  {pics.length > 6 && <span className="self-center text-xs text-muted-foreground">+{pics.length - 6} more</span>}
                                </div>
                              )}
                              {f && !f.url && <OpenFile id={f.id} className="mt-0.5 text-xs text-primary">Open {f.title ?? 'file'}</OpenFile>}
                            </>
                          )
                        })()}
                        {e && (corrections.get(e.id) ?? []).map((c) => (
                          <p key={c.id} className="mt-1 text-xs text-amber-900">
                            Correction: {c.note} — {c.actor_name}, {fmtFull.format(new Date(c.created_at))}
                          </p>
                        ))}
                      </div>
                    </li>
                  )
                })}
              </ol>
            </section>
          ))}
          </div>
          {list.length > shown && (
            <button type="button" onClick={() => setShown((n) => n + 30)}
              className="self-start text-sm text-primary hover:underline">
              Show older ({list.length - shown} more)
            </button>
          )}
        </div>
      )}
    </div>
  )
}
