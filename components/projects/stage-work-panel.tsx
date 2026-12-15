'use client'
// Capability: Revenue (projects) — STAB-12. The project page's stage panel:
// who is on the current stage, its status, sub-stages, notes, files and the
// stage history. All changes go through lib/stage-work/queue → actOnStageWork.

import { useCallback, useEffect, useMemo, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import {
  AlertOctagon, Ban, Check, ChevronDown, ChevronRight, CircleDashed, CloudOff, Hand, History, Lock, Pencil,
  Play, RotateCcw, SkipForward, UserPlus, UserMinus, Users,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { AttachmentUploadButton } from '@/components/attachment/upload-button'
import { cn } from '@/lib/utils'
import {
  BLOCK_REASONS, BLOCK_REASON_LABEL, STATUS_LABEL, STATUS_TONE, formatMinutes, isOpen,
  type BlockReason, type WorkStatus,
} from '@/lib/stage-work/rules'
import { flush, queued, send } from '@/lib/stage-work/queue'
import type { StageAction } from '@/lib/actions/stage-work'
import type { ProjectStageWork, StageEvent, StageWork } from '@/lib/read-models/stage-work'

const fmt = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })
const fmtDay = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric' })
const when = (iso: string | null) => (iso ? fmt.format(new Date(iso)) : '')
const day = (iso: string | null) => (iso ? fmtDay.format(new Date(iso)) : '')
function since(iso: string) {
  const min = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000))
  return formatMinutes(min)
}

export function StatusPill({ status, className }: { status: WorkStatus; className?: string }) {
  return (
    <span className={cn('inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium', STATUS_TONE[status], className)}>
      {STATUS_LABEL[status]}
    </span>
  )
}

type Act = (w: StageWork, action: StageAction, label: string, args?: Record<string, string | undefined>) => void

export function StageWorkPanel({ data }: { data: ProjectStageWork }) {
  const router = useRouter()
  const [busy, start] = useTransition()
  const [waiting, setWaiting] = useState(0)
  const workIds = useMemo(() => [...data.stages, ...data.current_substages].map((w) => w.id), [data])

  const refreshWaiting = useCallback(() => setWaiting(queued(workIds).length), [workIds])

  useEffect(() => {
    refreshWaiting()
    const onOnline = async () => {
      if (queued().length === 0) return
      const r = await flush()
      if (r.sent) toast.success(`${r.sent} stage change${r.sent === 1 ? '' : 's'} sent`)
      for (const d of r.dropped) toast.error(d)
      refreshWaiting()
      router.refresh()
    }
    window.addEventListener('online', onOnline)
    if (navigator.onLine) void onOnline()
    return () => window.removeEventListener('online', onOnline)
  }, [refreshWaiting, router])

  const act: Act = (w, action, label, args) => {
    start(async () => {
      const run = async (expected: number | null, confirmed?: boolean): Promise<void> => {
        const r = await send({ work_id: w.id, action, args, expected_version: expected, label, confirmed })
        if ('queued' in r) {
          toast.message('No connection — saved on this phone, will send when you’re back online')
          refreshWaiting()
          return
        }
        if ('confirm' in r) {
          if (window.confirm(r.confirm)) return run(expected, true)
          return
        }
        if ('stale' in r) {
          const go = window.confirm(`${r.message} — it’s now “${STATUS_LABEL[r.status]}”. Still apply your change (${label.toLowerCase()})?`)
          if (go) return run(null, confirmed)
          router.refresh()
          return
        }
        if ('error' in r) { toast.error(r.error); return }
        toast.success(r.repeat ? 'Already saved' : label)
        router.refresh()
      }
      await run(w.version)
    })
  }

  const current = data.stages.find((s) => s.stage_id === data.current_stage_id) ?? null
  const earlier = data.stages.filter((s) => s.stage_id !== data.current_stage_id)

  return (
    <Card>
      <CardContent className="pt-4 flex flex-col gap-4">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-sm font-semibold">Stage work</h2>
          {waiting > 0 && (
            <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 border border-amber-200 px-2 py-0.5 text-xs text-amber-900">
              <CloudOff className="size-3" /> {waiting} change{waiting === 1 ? '' : 's'} waiting to send
            </span>
          )}
          {data.project_closed && <Badge variant="outline" className="text-xs">Project closed — history only</Badge>}
        </div>

        {current ? (
          <WorkBlock w={current} data={data} act={act} busy={busy} main />
        ) : (
          <p className="text-sm text-muted-foreground">This project’s stage isn’t tracked yet.</p>
        )}

        {current && data.current_substages.length > 0 && (
          <div className="flex flex-col gap-2">
            <p className="text-xs font-medium text-muted-foreground">
              Sub-stages{data.substages_in_order ? ' — in order' : ''}
            </p>
            <div className="flex flex-col rounded-lg border divide-y">
              {data.current_substages.map((s, i) => {
                const lockedBy = data.substages_in_order
                  ? data.current_substages.slice(0, i).find((x) => isOpen(x.status))
                  : undefined
                return <WorkBlock key={s.id} w={s} data={data} act={act} busy={busy} lockedBy={lockedBy?.substage_label ?? null} />
              })}
            </div>
          </div>
        )}

        {current && !data.project_closed && <NoteBox w={current} data={data} act={act} busy={busy} />}

        <HistoryList data={data} currentWorkIds={current ? [current.id, ...data.current_substages.map((s) => s.id)] : []} act={act} busy={busy} />

        {earlier.length > 0 && <EarlierStages stages={earlier} />}
      </CardContent>
    </Card>
  )
}

// ─── One stage or sub-stage ─────────────────────────────────────────

function WorkBlock({ w, data, act, busy, main, lockedBy }: {
  w: StageWork; data: ProjectStageWork; act: Act; busy: boolean; main?: boolean; lockedBy?: string | null
}) {
  const me = data.me
  const effective = w.responsible_id && !w.responsible_inactive ? w.responsible_id : (w.department ? null : data.project_owner_id)
  const isResp = effective === me.id
  const isHelper = w.helpers.some((h) => h.id === me.id)
  const onStage = isResp || isHelper || me.is_manager
  const live = !data.project_closed && w.stage_id === data.current_stage_id
  const pool = !!w.department && !w.responsible_id
  const canTake = pool && (me.is_manager || me.department === w.department)
  const [blocking, setBlocking] = useState(false)
  const label = w.substage_label ?? w.stage_label

  return (
    <div className={cn('flex flex-col gap-2', main ? '' : 'p-3')}>
      <div className="flex flex-wrap items-center gap-2">
        <span className={cn('font-medium', main ? 'text-base' : 'text-sm')}>{label}</span>
        <StatusPill status={w.status} />
        {w.overdue && <span className="rounded-full bg-red-50 border border-red-200 px-2 py-0.5 text-xs text-red-800">Overdue — {w.sla_days} days allowed</span>}
        {w.before_rework && <span className="rounded-full bg-amber-50 border border-amber-200 px-2 py-0.5 text-xs text-amber-900">Done before the project moved back</span>}
        {lockedBy && isOpen(w.status) && (
          <span className="inline-flex items-center gap-1 text-xs text-muted-foreground"><Lock className="size-3" /> after {lockedBy}</span>
        )}
        {/* Relative time: the browser's clock differs from the server's by the render delay. */}
        <span className="ml-auto text-xs text-muted-foreground tabular-nums" suppressHydrationWarning>
          {w.status === 'done' && w.done_at ? `Done ${when(w.done_at)}${w.done_by_name ? ` by ${w.done_by_name}` : ''}` : `Here for ${since(w.arrived_at)}`}
        </span>
      </div>

      {/* People */}
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="text-muted-foreground text-xs">Responsible:</span>
        {pool ? (
          <span className="text-sm">Waiting for someone in <b>{w.department_name}</b> to take it</span>
        ) : (
          <span className="text-sm">
            {w.responsible_name ?? 'Project owner'}
            {w.responsible_inactive && <span className="text-xs text-red-700"> (no longer active — the project owner covers it)</span>}
          </span>
        )}
        {canTake && live && (
          <Button size="xs" variant="outline" disabled={busy} onClick={() => act(w, 'claim', 'Stage taken')}>
            <Hand className="size-3" /> Take it
          </Button>
        )}
        {me.is_manager && (
          <Select value="" onValueChange={(v) => {
            const note = window.prompt('Why are you changing who is responsible? (optional)') ?? undefined
            act(w, 'assign', 'Responsible person changed', { user_id: v, note })
          }} disabled={busy}>
            <SelectTrigger className="h-7 w-40 text-xs" aria-label={`Change who is responsible for ${label}`}><SelectValue placeholder="Change…" /></SelectTrigger>
            <SelectContent>
              {data.people.filter((p) => p.id !== w.responsible_id).map((p) => (
                <SelectItem key={p.id} value={p.id}>{p.name}{p.department ? ` · ${data.departments.find((d) => d.key === p.department)?.name ?? p.department}` : ''}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-1.5 text-xs">
        <Users className="size-3.5 text-muted-foreground" />
        <span className="text-muted-foreground">Helping:</span>
        {w.helpers.length === 0 && <span className="text-muted-foreground">nobody</span>}
        {w.helpers.map((h) => (
          <span key={h.id} className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5">
            {h.name}
            {(h.id === me.id || me.is_manager) && (
              <button type="button" aria-label={`Remove ${h.name}`} disabled={busy} className="disabled:opacity-50"
                onClick={() => act(w, 'helper_remove', `${h.name} removed`, { user_id: h.id })}><UserMinus className="size-3" /></button>
            )}
          </span>
        ))}
        {!isHelper && !isResp && live && (
          <Button size="xs" variant="ghost" disabled={busy} onClick={() => act(w, 'helper_add', 'You’re helping on this stage')}>
            <UserPlus className="size-3" /> Help on this
          </Button>
        )}
        {me.is_manager && live && (
          <Select value="" onValueChange={(v) => act(w, 'helper_add', 'Helper added', { user_id: v })} disabled={busy}>
            <SelectTrigger className="h-6 w-32 text-xs" aria-label={`Add a helper to ${label}`}><SelectValue placeholder="Add helper…" /></SelectTrigger>
            <SelectContent>
              {data.people.filter((p) => p.id !== w.responsible_id && !w.helpers.some((h) => h.id === p.id)).map((p) => (
                <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      </div>

      {w.status === 'blocked' && (
        <div className="rounded-md border border-red-200 bg-red-50 p-2 text-sm text-red-900 flex flex-col gap-0.5">
          <span className="font-medium flex items-center gap-1"><AlertOctagon className="size-4" /> {BLOCK_REASON_LABEL[w.block_reason as BlockReason] ?? 'Blocked'}</span>
          {w.waiting_on && <span>Waiting on {w.waiting_on}</span>}
          {w.block_note && <span>{w.block_note}</span>}
          <span className="text-xs">
            Since {when(w.blocked_since)}{w.blocked_until ? ` · expected by ${day(w.blocked_until)}` : ''}
          </span>
        </div>
      )}
      {w.escalation && (
        <span className="text-xs font-medium text-red-800">{w.escalation}</span>
      )}
      {w.blocked_minutes > 0 && w.status !== 'blocked' && (
        <span className="text-xs text-muted-foreground">Was blocked for {formatMinutes(w.blocked_minutes)} in total</span>
      )}

      {main && isOpen(w.status) && data.done_needs.length > 0 && (
        <p className="text-xs text-muted-foreground">Before Done: {data.done_needs.join(', ')}</p>
      )}

      {/* Actions */}
      {live && (
        <div className="flex flex-wrap items-center gap-2">
          {onStage && (w.status === 'not_started' || w.status === 'reopened') && (
            <Button size="sm" variant="outline" disabled={busy || !!lockedBy} onClick={() => act(w, 'start', `${label} started`)}>
              <Play className="size-3.5" /> Start
            </Button>
          )}
          {onStage && isOpen(w.status) && w.status !== 'blocked' && (
            <>
              <Button size="sm" variant="outline" disabled={busy} onClick={() => setBlocking((b) => !b)}>
                <Ban className="size-3.5" /> Blocked…
              </Button>
              <Button size="sm" disabled={busy || !!lockedBy} onClick={() => act(w, 'done', `${label} done`)}>
                <Check className="size-3.5" /> Done
              </Button>
            </>
          )}
          {onStage && w.status === 'blocked' && (
            <Button size="sm" variant="outline" disabled={busy} onClick={() => act(w, 'unblock', `${label} unblocked`)}>
              <Play className="size-3.5" /> Unblocked — carry on
            </Button>
          )}
          {(isResp || me.is_manager) && w.status === 'done' && (
            <Button size="sm" variant="ghost" disabled={busy}
              onClick={() => { if (window.confirm(`Undo Done on ${label}?`)) act(w, 'undo_done', `${label} back in progress`) }}>
              <RotateCcw className="size-3.5" /> Undo Done
            </Button>
          )}
          {me.is_manager && isOpen(w.status) && (
            <Button size="sm" variant="ghost" disabled={busy}
              onClick={() => { if (window.confirm(`Skip ${label}? It will show as skipped.`)) act(w, 'skip', `${label} skipped`) }}>
              <SkipForward className="size-3.5" /> Skip
            </Button>
          )}
          {!onStage && isOpen(w.status) && !pool && (
            <span className="text-xs text-muted-foreground">Only the people on this stage or a manager can change its status.</span>
          )}
          {!onStage && pool && !canTake && (
            <span className="text-xs text-muted-foreground">Someone in {w.department_name} takes this stage.</span>
          )}
        </div>
      )}
      {blocking && <BlockForm label={label} busy={busy} people={data.people.filter((p) => p.id !== me.id)} departments={data.departments}
        onCancel={() => setBlocking(false)}
        onSubmit={(args) => { setBlocking(false); act(w, 'block', `${label} marked blocked`, args) }} />}
    </div>
  )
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

function NoteBox({ w, data, act, busy }: { w: StageWork; data: ProjectStageWork; act: Act; busy: boolean }) {
  const router = useRouter()
  const [note, setNote] = useState('')
  return (
    <div className="flex flex-col gap-2">
      <Textarea rows={2} placeholder={`Update on ${w.stage_label} — what was done, what’s next`} value={note}
        onChange={(e) => setNote(e.target.value)} disabled={busy} maxLength={2000} />
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant="outline" disabled={busy || note.trim().length === 0}
          onClick={() => { act(w, 'note', 'Update added', { note: note.trim() }); setNote('') }}>
          Add update
        </Button>
        <AttachmentUploadButton tenantId={data.tenant_id} entityType="project" entityId={data.project_id}
          kind="photo" label="Photo for this stage" size="sm" metadata={{ stage_work_id: w.id }} onUploaded={() => router.refresh()} />
        <AttachmentUploadButton tenantId={data.tenant_id} entityType="project" entityId={data.project_id}
          kind="document" label="File for this stage" size="sm" metadata={{ stage_work_id: w.id }} onUploaded={() => router.refresh()} />
      </div>
    </div>
  )
}

// ─── History ────────────────────────────────────────────────────────

function eventText(e: StageEvent): string {
  const st = (s: string | null) => (s && s in STATUS_LABEL ? STATUS_LABEL[s as WorkStatus] : s ?? '')
  switch (e.kind) {
    case 'arrived': return e.to_status === 'done' ? 'Final stage reached' : `Arrived${e.to_user_name ? ` — ${e.to_user_name} responsible` : ''}${e.note ? ` — ${e.note}` : ''}`
    case 'status': return `${st(e.from_status)} → ${st(e.to_status)}${e.block_reason ? ` · ${BLOCK_REASON_LABEL[e.block_reason as BlockReason] ?? e.block_reason}` : ''}${e.waiting_on ? ` · waiting on ${e.waiting_on}` : ''}${e.note ? ` — ${e.note}` : ''}`
    case 'assigned': return e.note === 'Took the stage' ? `${e.to_user_name} took the stage` : `Responsible: ${e.from_user_name ?? '—'} → ${e.to_user_name}${e.note ? ` — ${e.note}` : ''}`
    case 'helper_added': return `${e.to_user_name} is helping`
    case 'helper_removed': return `${e.from_user_name} stopped helping`
    case 'note': return e.note ?? ''
    case 'file': return `Added file: ${e.note ?? ''}`
    case 'file_removed': return `Removed file: ${e.note ?? ''}`
    case 'visit': return `Site visit: ${e.note ?? ''}`
    case 'skipped': return 'Skipped'
    case 'reopened': return `Reopened (was ${st(e.from_status).toLowerCase()})`
    case 'moved_pipeline': return 'Project moved to another pipeline'
    case 'tracking_started': return e.note ?? 'Stage tracking started'
    default: return e.note ?? e.kind
  }
}

function HistoryList({ data, currentWorkIds, act, busy }: { data: ProjectStageWork; currentWorkIds: string[]; act: Act; busy: boolean }) {
  const [all, setAll] = useState(false)
  const [open, setOpen] = useState(true)
  const corrections = new Map<string, StageEvent[]>()
  for (const e of data.events) if (e.kind === 'correction' && e.corrects_event_id) {
    corrections.set(e.corrects_event_id, [...(corrections.get(e.corrects_event_id) ?? []), e])
  }
  const list = data.events.filter((e) => e.kind !== 'correction' && (all || (e.work_id && currentWorkIds.includes(e.work_id))))
  const works = new Map([...data.stages, ...data.current_substages].map((w) => [w.id, w]))

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <button type="button" className="flex items-center gap-1 text-xs font-medium text-muted-foreground" onClick={() => setOpen((o) => !o)}>
          {open ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
          <History className="size-3.5" /> History
        </button>
        {open && (
          <button type="button" className="text-xs underline-offset-2 hover:underline text-muted-foreground" onClick={() => setAll((a) => !a)}>
            {all ? 'This stage only' : 'All stages'}
          </button>
        )}
      </div>
      {open && (
        <ol className="flex flex-col gap-1.5 border-l pl-3">
          {list.length === 0 && <li className="text-xs text-muted-foreground">Nothing yet.</li>}
          {list.map((e) => {
            const w = e.work_id ? works.get(e.work_id) : undefined
            const canCorrect = !!w && (e.kind === 'note' || e.kind === 'status') && (e.actor_id === data.me.id || data.me.is_manager)
            const late = Math.abs(new Date(e.created_at).getTime() - new Date(e.occurred_at).getTime()) > 10 * 60_000
            return (
              <li key={e.id} className="text-sm">
                <div className="flex flex-wrap items-baseline gap-x-2">
                  <span className="text-xs text-muted-foreground tabular-nums">{when(e.occurred_at)}</span>
                  {all && <span className="text-xs text-muted-foreground">{e.substage_label ? `${e.stage_label} · ${e.substage_label}` : e.stage_label}</span>}
                  <span>{eventText(e)}</span>
                  {e.actor_name && <span className="text-xs text-muted-foreground">— {e.actor_name}</span>}
                  {late && <span className="text-xs text-muted-foreground">(sent {when(e.created_at)})</span>}
                  {canCorrect && (
                    <button type="button" className="text-xs text-muted-foreground hover:text-foreground inline-flex items-center gap-0.5 disabled:opacity-50" disabled={busy}
                      onClick={() => {
                        const note = window.prompt('What should it say? The original stays, with your correction below it.')
                        if (note && note.trim()) act(w!, 'correct', 'Correction added', { event_id: e.id, note: note.trim() })
                      }}><Pencil className="size-3" /> Correct</button>
                  )}
                </div>
                {(corrections.get(e.id) ?? []).map((c) => (
                  <div key={c.id} className="ml-4 text-xs text-amber-900">
                    Correction: {c.note} — {c.actor_name}, {when(c.created_at)}
                  </div>
                ))}
              </li>
            )
          })}
        </ol>
      )}
    </div>
  )
}

function EarlierStages({ stages }: { stages: StageWork[] }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="flex flex-col gap-1.5">
      <button type="button" className="flex items-center gap-1 text-xs font-medium text-muted-foreground" onClick={() => setOpen((o) => !o)}>
        {open ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />} Other stages ({stages.length})
      </button>
      {open && (
        <ul className="flex flex-col divide-y rounded-lg border">
          {stages.map((s) => (
            <li key={s.id} className="flex flex-wrap items-center gap-2 p-2 text-sm">
              <span className="w-40 truncate">{s.stage_label}</span>
              <StatusPill status={s.status} />
              {s.before_tracking && <span className="text-xs text-muted-foreground">before stage tracking</span>}
              {s.before_rework && <span className="text-xs text-amber-800">before the project moved back</span>}
              <span className="ml-auto text-xs text-muted-foreground tabular-nums">
                {s.responsible_name ?? (s.status === 'skipped' ? '' : <CircleDashed className="inline size-3" />)}
                {s.done_at ? ` · ${day(s.done_at)}` : ''}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
