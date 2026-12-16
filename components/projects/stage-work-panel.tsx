'use client'
// Capability: Revenue (projects) — STAB-12, reshaped in STAB-18.
// The project page's "Now" card: the current stage, who has it, what to do
// next, its sub-stages as a checklist, what is needed to move on, and the
// update box. History lives in the Activity tab; other stages in the header.
// All changes go through lib/stage-work/use-act → actOnStageWork.

import { useState, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import {
  AlertOctagon, Ban, Check, CheckCircle2, Circle, CircleDot, CloudOff, Hand, Lock, MoreHorizontal,
  Play, RotateCcw, SkipForward, UserMinus, UserPlus, Users,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { AttachmentUploadButton } from '@/components/attachment/upload-button'
import { cn } from '@/lib/utils'
import {
  BLOCK_REASONS, BLOCK_REASON_LABEL, STATUS_LABEL, STATUS_TONE, isOpen,
  type BlockReason, type WorkStatus,
} from '@/lib/stage-work/rules'
import { useStageAct, type Act } from '@/lib/stage-work/use-act'
import type { ProjectStageWork, StageWork } from '@/lib/read-models/stage-work'

const fmt = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })
const fmtDay = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short' })
const when = (iso: string | null) => (iso ? fmt.format(new Date(iso)) : '')
const day = (iso: string | null) => (iso ? fmtDay.format(new Date(iso)) : '')
/** "32 days" — whole days are enough on a checklist row. */
function age(iso: string) {
  const d = Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000)
  if (d < 1) {
    const h = Math.floor((Date.now() - new Date(iso).getTime()) / 3_600_000)
    return h < 1 ? 'just now' : h === 1 ? '1 hour' : `${h} hours`
  }
  return d === 1 ? '1 day' : `${d} days`
}

export function StatusPill({ status, className }: { status: WorkStatus; className?: string }) {
  return (
    <span className={cn('inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium', STATUS_TONE[status], className)}>
      {STATUS_LABEL[status]}
    </span>
  )
}

function StatusIcon({ status }: { status: WorkStatus }) {
  const c = 'size-4 shrink-0'
  switch (status) {
    case 'done': return <CheckCircle2 className={cn(c, 'text-emerald-600')} aria-label="Done" />
    case 'in_progress': return <CircleDot className={cn(c, 'text-sky-600')} aria-label="In progress" />
    case 'blocked': return <AlertOctagon className={cn(c, 'text-red-600')} aria-label="Blocked" />
    case 'skipped': return <SkipForward className={cn(c, 'text-muted-foreground')} aria-label="Skipped" />
    case 'reopened': return <RotateCcw className={cn(c, 'text-amber-600')} aria-label="Reopened" />
    default: return <Circle className={cn(c, 'text-muted-foreground/50')} aria-label="Not started" />
  }
}

/** Who may do what on one stage or sub-stage — same rules the database checks. */
function rights(w: StageWork, data: ProjectStageWork) {
  const me = data.me
  const effective = w.responsible_id && !w.responsible_inactive ? w.responsible_id : (w.department ? null : data.project_owner_id)
  const isResp = effective === me.id
  const isHelper = w.helpers.some((h) => h.id === me.id)
  const pool = !!w.department && !w.responsible_id
  return {
    isResp, isHelper, pool,
    onStage: isResp || isHelper || me.is_manager,
    live: !data.project_closed && w.stage_id === data.current_stage_id,
    canTake: pool && (me.is_manager || me.department === w.department),
    manager: me.is_manager,
  }
}

function personLabel(w: StageWork) {
  if (w.department && !w.responsible_id) return `Waiting for someone in ${w.department_name} to take it`
  return w.responsible_name ?? 'Project owner'
}

type Inline = null | 'block' | 'assign' | 'helper'

export function StageWorkPanel({ data, gates, advance }: {
  data: ProjectStageWork
  /** What is needed to move to the next stage (server-rendered). */
  gates?: ReactNode
  /** The Advance control (needs the pipeline's stage list). */
  advance?: ReactNode
}) {
  const workIds = [...data.stages, ...data.current_substages].map((w) => w.id)
  const { act, busy, waiting } = useStageAct(workIds, true)
  const current = data.stages.find((s) => s.stage_id === data.current_stage_id) ?? null

  if (!current) {
    return (
      <Card>
        <CardContent className="pt-4 flex flex-col gap-3">
          <p className="text-sm text-muted-foreground">This project’s stage isn’t tracked yet.</p>
          {advance}
        </CardContent>
      </Card>
    )
  }

  const subs = data.current_substages
  const doneSubs = subs.filter((s) => s.status === 'done' || s.status === 'skipped').length

  return (
    <Card>
      <CardContent className="pt-4 flex flex-col gap-4">
        <MainStage w={current} data={data} act={act} busy={busy} waiting={waiting} advance={advance} hasGates={!!gates} />

        {subs.length > 0 && (
          <section className="flex flex-col gap-2" aria-label="Sub-stages">
            <div className="flex items-baseline justify-between gap-2">
              <h3 className="text-xs font-medium text-muted-foreground">
                Sub-stages{data.substages_in_order ? ' — in order' : ''}
              </h3>
              <span className="text-xs text-muted-foreground tabular-nums">{doneSubs} of {subs.length} done</span>
            </div>
            <ul className="flex flex-col rounded-lg border divide-y">
              {subs.map((s, i) => {
                const lockedBy = data.substages_in_order ? subs.slice(0, i).find((x) => isOpen(x.status)) : undefined
                return (
                  <SubstageRow key={s.id} w={s} stage={current} data={data} act={act} busy={busy}
                    lockedBy={lockedBy?.substage_label ?? null} />
                )
              })}
            </ul>
          </section>
        )}

        {gates}

        {!data.project_closed && <UpdateBox w={current} data={data} act={act} busy={busy} />}
      </CardContent>
    </Card>
  )
}

// ─── The current stage ──────────────────────────────────────────────

function MainStage({ w, data, act, busy, waiting, advance, hasGates }: {
  w: StageWork; data: ProjectStageWork; act: Act; busy: boolean; waiting: number; advance?: ReactNode; hasGates?: boolean
}) {
  const r = rights(w, data)
  const [inline, setInline] = useState<Inline>(null)
  const label = w.stage_label

  return (
    <section className="flex flex-col gap-3" aria-label={`Current stage: ${label}`}>
      <div className="flex flex-col gap-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Now</span>
          {waiting > 0 && (
            <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 border border-amber-200 px-2 py-0.5 text-xs text-amber-900">
              <CloudOff className="size-3" /> {waiting} change{waiting === 1 ? '' : 's'} waiting to send
            </span>
          )}
          {data.project_closed && <span className="text-xs text-muted-foreground">Project closed — history only</span>}
        </div>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <h2 className="text-lg font-semibold leading-tight">{label}</h2>
          <StatusPill status={w.status} />
          {w.overdue && (
            <span className="rounded-full bg-red-50 border border-red-200 px-2 py-0.5 text-xs text-red-800">
              Past target — {w.sla_days} days allowed
            </span>
          )}
          {w.before_rework && (
            <span className="rounded-full bg-amber-50 border border-amber-200 px-2 py-0.5 text-xs text-amber-900">Done before the project moved back</span>
          )}
        </div>
        <p className="text-sm text-muted-foreground flex flex-wrap items-center gap-x-1.5">
          <span className="text-foreground">{personLabel(w)}</span>
          {w.responsible_inactive && <span className="text-xs text-red-700">(no longer active — the project owner covers it)</span>}
          {w.helpers.length > 0 && <span>· with {w.helpers.map((h) => h.name).join(', ')}</span>}
          {/* Relative time: the browser's clock differs from the server's by the render delay. */}
          <span suppressHydrationWarning>
            · {w.status === 'done' && w.done_at ? `done ${when(w.done_at)}` : `here ${age(w.arrived_at)}`}
          </span>
        </p>
      </div>

      {w.status === 'blocked' && <BlockedNote w={w} />}
      {w.escalation && <p className="text-xs font-medium text-red-800">{w.escalation}</p>}

      {r.live && (
        <div className="flex flex-wrap items-center gap-2">
          {r.canTake && (
            <Button size="sm" disabled={busy} onClick={() => act(w, 'claim', 'Stage taken')}>
              <Hand className="size-3.5" /> Take it
            </Button>
          )}
          {r.onStage && (w.status === 'not_started' || w.status === 'reopened') && (
            <Button size="sm" variant="outline" disabled={busy} onClick={() => act(w, 'start', `${label} started`)}>
              <Play className="size-3.5" /> Start
            </Button>
          )}
          {r.onStage && isOpen(w.status) && w.status !== 'blocked' && (
            <>
              <Button size="sm" disabled={busy} onClick={() => act(w, 'done', `${label} done`)}>
                <Check className="size-3.5" /> Mark {label} done
              </Button>
              <Button size="sm" variant="outline" disabled={busy} onClick={() => setInline(inline === 'block' ? null : 'block')}>
                <Ban className="size-3.5" /> Blocked…
              </Button>
            </>
          )}
          {r.onStage && w.status === 'blocked' && (
            <Button size="sm" variant="outline" disabled={busy} onClick={() => act(w, 'unblock', `${label} unblocked`)}>
              <Play className="size-3.5" /> Unblocked — carry on
            </Button>
          )}
          <MoreMenu w={w} data={data} act={act} busy={busy} onInline={setInline} hideBlock />
          {advance && <div className="sm:ml-auto">{advance}</div>}
        </div>
      )}
      {!r.live && advance}

      {/* What Done needs is the "To finish … and move to …" list below when it's shown. */}
      {r.live && isOpen(w.status) && data.done_needs.length > 0 && !hasGates && (
        <p className="text-xs text-muted-foreground">Before Done: {data.done_needs.join(', ')}</p>
      )}
      {r.live && !r.onStage && !r.pool && isOpen(w.status) && (
        <p className="text-xs text-muted-foreground">Only the people on this stage or a manager can change it.</p>
      )}
      {r.live && r.pool && !r.canTake && (
        <p className="text-xs text-muted-foreground">Someone in {w.department_name} takes this stage.</p>
      )}

      <InlineForms inline={inline} setInline={setInline} w={w} data={data} act={act} busy={busy} />
    </section>
  )
}

// ─── One sub-stage, one row ─────────────────────────────────────────

function SubstageRow({ w, stage, data, act, busy, lockedBy }: {
  w: StageWork; stage: StageWork; data: ProjectStageWork; act: Act; busy: boolean; lockedBy: string | null
}) {
  const r = rights(w, data)
  const [inline, setInline] = useState<Inline>(null)
  const label = w.substage_label ?? w.stage_label
  const locked = !!lockedBy && isOpen(w.status)
  // Only name the person when it isn't the stage's own person.
  const samePerson = w.responsible_id === stage.responsible_id && w.department === stage.department
  const meta =
    w.status === 'done' ? `Done ${day(w.done_at)}${w.done_by_name && w.done_by_name !== stage.responsible_name ? ` by ${w.done_by_name}` : ''}`
    : w.status === 'skipped' ? 'Skipped'
    : w.status === 'blocked' ? `Blocked ${w.blocked_since ? `since ${day(w.blocked_since)}` : ''}`
    : `${STATUS_LABEL[w.status]} · ${age(w.arrived_at)}`

  return (
    <li className={cn('flex flex-col gap-1.5 px-3 py-2.5', w.status === 'blocked' && 'bg-red-50/40')}>
      <div className="flex items-start gap-2.5">
        <span className="mt-0.5"><StatusIcon status={w.status} /></span>
        <div className="flex-1 min-w-0">
          <div className="flex flex-wrap items-baseline gap-x-2">
            <span className={cn('text-sm', w.status === 'done' || w.status === 'skipped' ? 'text-muted-foreground' : 'font-medium')}>{label}</span>
            <span className={cn('text-xs tabular-nums', w.status === 'blocked' ? 'text-red-700' : w.overdue ? 'text-red-700' : 'text-muted-foreground')}
              suppressHydrationWarning>
              {meta}{w.overdue ? ' · past target' : ''}
            </span>
            {locked && (
              <span className="inline-flex items-center gap-1 text-xs text-muted-foreground"><Lock className="size-3" /> after {lockedBy}</span>
            )}
          </div>
          {(!samePerson || w.helpers.length > 0) && (
            <p className="text-xs text-muted-foreground">
              {!samePerson && <span className="text-foreground">{personLabel(w)}</span>}
              {w.helpers.length > 0 && <span>{!samePerson ? ' · ' : ''}with {w.helpers.map((h) => h.name).join(', ')}</span>}
            </p>
          )}
          {w.status === 'blocked' && <BlockedNote w={w} compact />}
          {w.escalation && <p className="text-xs font-medium text-red-800">{w.escalation}</p>}
        </div>

        {r.live && (
          <div className="flex items-center gap-1 shrink-0">
            {r.canTake && (
              <Button size="sm" variant="outline" className="h-9 sm:h-7" disabled={busy} onClick={() => act(w, 'claim', 'Sub-stage taken')}>
                <Hand className="size-3.5" /> Take it
              </Button>
            )}
            {r.onStage && !r.canTake && isOpen(w.status) && w.status !== 'blocked' && (
              <Button size="sm" variant="outline" className="h-9 sm:h-7" disabled={busy || locked} onClick={() => act(w, 'done', `${label} done`)}>
                <Check className="size-3.5" /> Done
              </Button>
            )}
            {r.onStage && w.status === 'blocked' && (
              <Button size="sm" variant="outline" className="h-9 sm:h-7" disabled={busy} onClick={() => act(w, 'unblock', `${label} unblocked`)}>
                <Play className="size-3.5" /> Unblock
              </Button>
            )}
            <MoreMenu w={w} data={data} act={act} busy={busy} onInline={setInline} locked={locked} />
          </div>
        )}
      </div>
      <InlineForms inline={inline} setInline={setInline} w={w} data={data} act={act} busy={busy} />
    </li>
  )
}

function BlockedNote({ w, compact }: { w: StageWork; compact?: boolean }) {
  const reason = BLOCK_REASON_LABEL[w.block_reason as BlockReason] ?? 'Blocked'
  const lines = [
    w.waiting_on ? `Waiting on ${w.waiting_on}` : reason,
    w.block_note,
    w.blocked_until ? `expected by ${day(w.blocked_until)}` : null,
  ].filter(Boolean)
  if (compact) return <p className="text-xs text-red-800">{lines.join(' · ')}</p>
  return (
    <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-900 flex items-start gap-2">
      <AlertOctagon className="size-4 shrink-0 mt-0.5" />
      <div className="flex flex-col">
        <span>{lines.join(' · ')}</span>
        <span className="text-xs">Since {when(w.blocked_since)}</span>
      </div>
    </div>
  )
}

// ─── The ⋯ menu: the less frequent actions ──────────────────────────

function MoreMenu({ w, data, act, busy, onInline, hideBlock, locked }: {
  w: StageWork; data: ProjectStageWork; act: Act; busy: boolean
  onInline: (i: Inline) => void; hideBlock?: boolean; locked?: boolean
}) {
  const r = rights(w, data)
  const label = w.substage_label ?? w.stage_label
  const items: ReactNode[] = []
  if (!hideBlock && r.onStage && isOpen(w.status) && w.status !== 'blocked') {
    items.push(<DropdownMenuItem key="block" onSelect={() => onInline('block')}><Ban className="size-3.5" /> Mark blocked…</DropdownMenuItem>)
  }
  // Waiting to be taken: Take it is the button, so Done moves here.
  if (!hideBlock && r.canTake && r.onStage && isOpen(w.status) && w.status !== 'blocked' && !locked) {
    items.push(<DropdownMenuItem key="done" onSelect={() => act(w, 'done', `${label} done`)}><Check className="size-3.5" /> Mark done</DropdownMenuItem>)
  }
  // The stage's own Start is a button; a sub-stage's lives here (Done is its button).
  if (!hideBlock && r.onStage && (w.status === 'not_started' || w.status === 'reopened') && !locked) {
    items.push(<DropdownMenuItem key="start" onSelect={() => act(w, 'start', `${label} started`)}><Play className="size-3.5" /> Started</DropdownMenuItem>)
  }
  if ((r.isResp || r.manager) && w.status === 'done') {
    items.push(<DropdownMenuItem key="undo" onSelect={() => { if (window.confirm(`Undo Done on ${label}?`)) act(w, 'undo_done', `${label} back in progress`) }}>
      <RotateCcw className="size-3.5" /> Undo done</DropdownMenuItem>)
  }
  if (r.manager && isOpen(w.status)) {
    items.push(<DropdownMenuItem key="skip" onSelect={() => { if (window.confirm(`Skip ${label}? It will show as skipped.`)) act(w, 'skip', `${label} skipped`) }}>
      <SkipForward className="size-3.5" /> Skip</DropdownMenuItem>)
  }
  const people: ReactNode[] = []
  if (r.manager) people.push(<DropdownMenuItem key="assign" onSelect={() => onInline('assign')}><Users className="size-3.5" /> Change who’s responsible…</DropdownMenuItem>)
  if (r.manager) people.push(<DropdownMenuItem key="helper" onSelect={() => onInline('helper')}><UserPlus className="size-3.5" /> Add a helper…</DropdownMenuItem>)
  if (!r.isHelper && !r.isResp && !r.pool) {
    people.push(<DropdownMenuItem key="help" onSelect={() => act(w, 'helper_add', 'You’re helping on this')}><UserPlus className="size-3.5" /> I’m helping on this</DropdownMenuItem>)
  }
  for (const h of w.helpers) {
    if (h.id === data.me.id || r.manager) {
      people.push(<DropdownMenuItem key={`rm-${h.id}`} onSelect={() => act(w, 'helper_remove', `${h.name} removed`, { user_id: h.id })}>
        <UserMinus className="size-3.5" /> {h.id === data.me.id ? 'Stop helping' : `Remove ${h.name}`}</DropdownMenuItem>)
    }
  }
  if (items.length + people.length === 0) return null
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size="icon" variant="ghost" className="size-9 sm:size-7" disabled={busy} aria-label={`More for ${label}`}>
          <MoreHorizontal className="size-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        {items}
        {items.length > 0 && people.length > 0 && <DropdownMenuSeparator />}
        {people}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function InlineForms({ inline, setInline, w, data, act, busy }: {
  inline: Inline; setInline: (i: Inline) => void; w: StageWork; data: ProjectStageWork; act: Act; busy: boolean
}) {
  const label = w.substage_label ?? w.stage_label
  if (inline === 'block') {
    return <BlockForm label={label} busy={busy} people={data.people.filter((p) => p.id !== data.me.id)} departments={data.departments}
      onCancel={() => setInline(null)}
      onSubmit={(args) => { setInline(null); act(w, 'block', `${label} marked blocked`, args) }} />
  }
  if (inline === 'assign' || inline === 'helper') {
    const choices = inline === 'assign'
      ? data.people.filter((p) => p.id !== w.responsible_id)
      : data.people.filter((p) => p.id !== w.responsible_id && !w.helpers.some((h) => h.id === p.id))
    return (
      <div className="flex flex-wrap items-center gap-2 rounded-md border border-dashed p-2 ml-6">
        <span className="text-xs">{inline === 'assign' ? `Who is responsible for ${label}?` : `Who is helping on ${label}?`}</span>
        <Select value="" disabled={busy} onValueChange={(v) => {
          setInline(null)
          if (inline === 'assign') {
            const note = window.prompt('Why are you changing who is responsible? (optional)') ?? undefined
            act(w, 'assign', 'Responsible person changed', { user_id: v, note })
          } else {
            act(w, 'helper_add', 'Helper added', { user_id: v })
          }
        }}>
          <SelectTrigger className="h-8 w-56 text-xs" aria-label={inline === 'assign' ? 'Responsible person' : 'Helper'}><SelectValue placeholder="Choose a person" /></SelectTrigger>
          <SelectContent>
            {choices.map((p) => (
              <SelectItem key={p.id} value={p.id}>{p.name}{p.department ? ` · ${data.departments.find((d) => d.key === p.department)?.name ?? p.department}` : ''}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button size="xs" variant="ghost" onClick={() => setInline(null)}>Cancel</Button>
      </div>
    )
  }
  return null
}

type WaitingKind = 'colleague' | 'department' | 'customer' | 'supplier'
const WAITING: { value: WaitingKind; label: string }[] = [
  { value: 'customer', label: 'The customer' },
  { value: 'supplier', label: 'A supplier' },
  { value: 'colleague', label: 'A colleague' },
  { value: 'department', label: 'A department' },
]

function BlockForm({ label, busy, people, departments, onSubmit, onCancel }: {
  label: string; busy: boolean
  people: { id: string; name: string }[]; departments: { key: string; name: string }[]
  onSubmit: (a: Record<string, string | undefined>) => void; onCancel: () => void
}) {
  const [reason, setReason] = useState<BlockReason>('customer')
  const [note, setNote] = useState('')
  const [until, setUntil] = useState('')
  const [kind, setKind] = useState<WaitingKind | ''>('')
  const [who, setWho] = useState('')
  const [dept, setDept] = useState('')
  const whoMissing = !kind || (kind === 'colleague' && !who) || (kind === 'department' && !dept)
  return (
    <div className="flex flex-col gap-2 rounded-md border border-dashed p-2">
      <p className="text-xs font-medium">What is {label} waiting for?</p>
      <div className="flex flex-wrap gap-2">
        <Select value={reason} onValueChange={(v) => setReason(v as BlockReason)} disabled={busy}>
          <SelectTrigger className="h-8 w-56 text-xs" aria-label="Reason"><SelectValue /></SelectTrigger>
          <SelectContent>{BLOCK_REASONS.map((r) => <SelectItem key={r.value} value={r.value}>{r.label}</SelectItem>)}</SelectContent>
        </Select>
        <label className="flex items-center gap-1.5 text-xs">
          Expected by
          <Input type="date" value={until} onChange={(e) => setUntil(e.target.value)} className="h-8 w-40" disabled={busy} />
        </label>
      </div>
      <div className="flex flex-col gap-1.5">
        <p className="text-xs font-medium">Who is it waiting on?</p>
        <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Waiting on">
          {WAITING.map((k) => (
            <button key={k.value} type="button" role="radio" aria-checked={kind === k.value} disabled={busy}
              onClick={() => setKind(k.value)}
              className={cn('h-8 rounded-md border px-2.5 text-xs', kind === k.value ? 'border-primary bg-primary/10 text-primary font-medium' : 'text-muted-foreground')}>
              {k.label}
            </button>
          ))}
        </div>
        {kind === 'colleague' && (
          <Select value={who} onValueChange={setWho} disabled={busy}>
            <SelectTrigger className="h-8 w-64 text-xs" aria-label="Colleague"><SelectValue placeholder="Choose the colleague" /></SelectTrigger>
            <SelectContent>{people.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}</SelectContent>
          </Select>
        )}
        {kind === 'department' && (
          <Select value={dept} onValueChange={setDept} disabled={busy}>
            <SelectTrigger className="h-8 w-64 text-xs" aria-label="Department"><SelectValue placeholder="Choose the department" /></SelectTrigger>
            <SelectContent>{departments.map((d) => <SelectItem key={d.key} value={d.key}>{d.name}</SelectItem>)}</SelectContent>
          </Select>
        )}
        {(kind === 'colleague' || kind === 'department') && (
          <p className="text-xs text-muted-foreground">They’ll be told, and chased if it isn’t sorted within the target.</p>
        )}
        {(kind === 'customer' || kind === 'supplier') && (
          <p className="text-xs text-muted-foreground">You’ll be reminded to chase them if it isn’t sorted within the target.</p>
        )}
      </div>
      <Input placeholder={reason === 'other' ? 'What is it waiting for? (needed)' : 'Details (optional)'} value={note}
        onChange={(e) => setNote(e.target.value)} disabled={busy} className="h-8 text-sm" />
      <div className="flex gap-2">
        <Button size="xs" variant="destructive" disabled={busy || whoMissing || (reason === 'other' && note.trim().length === 0)}
          onClick={() => onSubmit({
            reason, note: note.trim() || undefined, until: until || undefined,
            waiting_kind: kind || undefined,
            waiting_user: kind === 'colleague' ? who : undefined,
            waiting_department: kind === 'department' ? dept : undefined,
          })}>Mark blocked</Button>
        <Button size="xs" variant="ghost" onClick={onCancel} disabled={busy}>Cancel</Button>
      </div>
    </div>
  )
}

function UpdateBox({ w, data, act, busy }: { w: StageWork; data: ProjectStageWork; act: Act; busy: boolean }) {
  const router = useRouter()
  const [note, setNote] = useState('')
  return (
    <div className="flex flex-col gap-2 border-t pt-4">
      <Textarea rows={2} placeholder={`Update on ${w.stage_label} — what was done, what’s next`} value={note}
        onChange={(e) => setNote(e.target.value)} disabled={busy} maxLength={2000} className="min-h-14" />
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" disabled={busy || note.trim().length === 0}
          onClick={() => { act(w, 'note', 'Update added', { note: note.trim() }); setNote('') }}>
          Add update
        </Button>
        <AttachmentUploadButton tenantId={data.tenant_id} entityType="project" entityId={data.project_id}
          kind="photo" label="Photo" size="sm" variant="ghost" metadata={{ stage_work_id: w.id }} onUploaded={() => router.refresh()} />
        <AttachmentUploadButton tenantId={data.tenant_id} entityType="project" entityId={data.project_id}
          kind="document" label="File" size="sm" variant="ghost" metadata={{ stage_work_id: w.id }} onUploaded={() => router.refresh()} />
      </div>
    </div>
  )
}
