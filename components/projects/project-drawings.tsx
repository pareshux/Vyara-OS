'use client'
// Capability: Revenue (projects) — STAB-21. The project's "Drawings & files"
// tab: the drawing register (revisions, sent to whom, approved by whom and
// when, comments, history) and every other file on the project.
import { useMemo, useState, useTransition, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import {
  CheckCircle2, ChevronDown, ChevronRight, Clock, FileText, History, Image as ImageIcon, MoreHorizontal, Plus, Send, XCircle, CircleDashed,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { AttachmentUploadButton } from '@/components/attachment/upload-button'
import { OpenFile } from '@/components/attachment/open-file'
import { actOnDrawing, type DrawingAction } from '@/lib/actions/drawings'
import type { Drawing, DrawingRevision, DrawingStatus, ProjectDrawings, ProjectFile } from '@/lib/read-models/project-drawings'
import { cn } from '@/lib/utils'

const STATUS: Record<DrawingStatus, { label: string; cls: string; icon: typeof CheckCircle2 }> = {
  draft: { label: 'Not sent', cls: 'bg-muted text-muted-foreground', icon: CircleDashed },
  submitted: { label: 'Waiting for approval', cls: 'bg-amber-100 text-amber-900', icon: Clock },
  approved: { label: 'Approved', cls: 'bg-emerald-100 text-emerald-800', icon: CheckCircle2 },
  approved_with_comments: { label: 'Approved with comments', cls: 'bg-emerald-50 text-emerald-800 ring-1 ring-emerald-200', icon: CheckCircle2 },
  rejected: { label: 'Rejected — revise', cls: 'bg-red-100 text-red-800', icon: XCircle },
}

const EVENT_TEXT: Record<string, string> = {
  added: 'Added', revised: 'New revision', submitted: 'Sent for approval', approved: 'Approved',
  approved_with_comments: 'Approved with comments', rejected: 'Rejected', decision_withdrawn: 'Decision withdrawn',
  renamed: 'Renamed', removed: 'Removed',
}

const d = (iso: string | null, withYear = false) => iso
  ? new Date(iso.length === 10 ? `${iso}T12:00:00+05:30` : iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', ...(withYear ? { year: 'numeric' } : {}), timeZone: 'Asia/Kolkata' })
  : ''
const dt = (iso: string) => new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' })
const daysSince = (iso: string) => Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000))
const todayIst = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10)

function StatusPill({ status }: { status: DrawingStatus }) {
  const s = STATUS[status]
  const Icon = s.icon
  return <span className={cn('inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap', s.cls)}><Icon className="size-3" />{s.label}</span>
}

/** One line saying where the current revision stands, in words. */
function whereItStands(r: DrawingRevision): ReactNode {
  if (r.status === 'submitted') {
    const n = r.submitted_at ? daysSince(r.submitted_at) : 0
    return <>Sent to {r.submitted_to} on {d(r.submitted_at)} · <span className={n > 7 ? 'text-red-700 font-medium' : ''}>waiting {n} day{n === 1 ? '' : 's'}</span></>
  }
  if (r.status === 'draft') return <>Added {d(r.created_at)}{r.created_by_name ? ` by ${r.created_by_name}` : ''} · not sent yet</>
  const who = `${r.decided_by_name}${r.decided_by_org ? ` (${r.decided_by_org})` : ''}`
  const verb = r.status === 'rejected' ? 'Rejected' : 'Approved'
  return <>{verb} by {who} on {d(r.decided_on)}</>
}

type Form = { kind: 'add' } | { kind: 'revise' | 'submit' | 'decide' | 'withdraw' | 'rename' | 'remove'; drawing: Drawing }

export function ProjectDrawingsTab({ projectId, tenantId, data }: { projectId: string; tenantId: string; data: ProjectDrawings }) {
  const [form, setForm] = useState<Form | null>(null)
  const [open, setOpen] = useState<Set<string>>(new Set())
  const toggle = (id: string) => setOpen((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n })
  const { summary } = data

  return (
    <div className="flex flex-col gap-6">
      <section className="flex flex-col gap-3">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold">Drawings</h3>
            <p className="text-xs text-muted-foreground tabular-nums">
              {summary.total === 0 ? 'No drawings in the register yet.'
                : [`${summary.total} drawing${summary.total === 1 ? '' : 's'}`, `${summary.approved} approved`,
                    summary.waiting && `${summary.waiting} waiting for approval`, summary.rejected && `${summary.rejected} to revise`,
                    summary.not_sent && `${summary.not_sent} not sent`].filter(Boolean).join(' · ')}
            </p>
          </div>
          {form?.kind !== 'add' && <Button size="sm" onClick={() => setForm({ kind: 'add' })}><Plus className="size-3.5" /> Add drawing</Button>}
        </div>

        {form?.kind === 'add' && <AddForm projectId={projectId} tenantId={tenantId} onDone={() => setForm(null)} />}

        {data.drawings.length > 0 && (
          <ul className="flex flex-col divide-y rounded-lg border bg-card">
            {data.drawings.map((dr) => {
              const cur = dr.current
              const isOpen = open.has(dr.id)
              const active = form && form.kind !== 'add' && form.drawing.id === dr.id ? form : null
              return (
                <li key={dr.id} className="flex flex-col">
                  <div className="flex items-start gap-2 p-3">
                    <button type="button" onClick={() => toggle(dr.id)} className="mt-0.5 text-muted-foreground hover:text-foreground"
                      aria-label={isOpen ? 'Hide history' : 'Show revisions and history'} aria-expanded={isOpen}>
                      {isOpen ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
                    </button>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        {dr.number && <span className="font-mono text-xs text-muted-foreground">{dr.number}</span>}
                        {cur?.file ? <OpenFile id={cur.file.id} className="text-sm font-medium" title="Open the current revision">{dr.title}</OpenFile>
                          : <span className="text-sm font-medium">{dr.title}</span>}
                        {cur && <span className="rounded bg-muted px-1.5 text-xs font-medium tabular-nums">{cur.rev}</span>}
                        {cur && <StatusPill status={cur.status} />}
                      </div>
                      {cur && <p className="mt-0.5 text-xs text-muted-foreground">{dr.discipline ? `${dr.discipline} · ` : ''}{whereItStands(cur)}</p>}
                      {cur?.decision_note && cur.status !== 'submitted' && (
                        <p className={cn('mt-1 text-xs', cur.status === 'rejected' ? 'text-red-800' : 'text-foreground')}>“{cur.decision_note}”</p>
                      )}
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      {cur?.status === 'draft' && <Button size="sm" variant="outline" onClick={() => setForm({ kind: 'submit', drawing: dr })}><Send className="size-3.5" /> Sent</Button>}
                      {cur?.status === 'submitted' && <Button size="sm" variant="outline" onClick={() => setForm({ kind: 'decide', drawing: dr })}>Record decision</Button>}
                      {cur?.status === 'rejected' && <Button size="sm" variant="outline" onClick={() => setForm({ kind: 'revise', drawing: dr })}>New revision</Button>}
                      <DrawingMenu dr={dr} onPick={(k) => setForm({ kind: k, drawing: dr })} />
                    </div>
                  </div>
                  {active && (
                    <div className="border-t bg-muted/30 p-3">
                      <DrawingForm form={active} projectId={projectId} tenantId={tenantId} data={data} onDone={() => setForm(null)} />
                    </div>
                  )}
                  {isOpen && <DrawingHistory dr={dr} />}
                </li>
              )
            })}
          </ul>
        )}
      </section>

      <FilesSection files={data.files} />
    </div>
  )
}

function DrawingMenu({ dr, onPick }: { dr: Drawing; onPick: (k: Exclude<Form['kind'], 'add'>) => void }) {
  const s = dr.current?.status
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size="icon" variant="ghost" className="size-9 sm:size-7" aria-label={`More for ${dr.title}`}><MoreHorizontal className="size-4" /></Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        {s === 'draft' && <DropdownMenuItem onSelect={() => onPick('submit')}>Mark as sent for approval…</DropdownMenuItem>}
        {(s === 'draft' || s === 'submitted') && <DropdownMenuItem onSelect={() => onPick('decide')}>Record decision…</DropdownMenuItem>}
        <DropdownMenuItem onSelect={() => onPick('revise')}>Upload a new revision…</DropdownMenuItem>
        {(s === 'approved' || s === 'approved_with_comments' || s === 'rejected') && (
          <DropdownMenuItem onSelect={() => onPick('withdraw')}>Withdraw the decision…</DropdownMenuItem>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => onPick('rename')}>Rename…</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => onPick('remove')} className="text-red-700">Remove from register…</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function DrawingHistory({ dr }: { dr: Drawing }) {
  return (
    <div className="grid gap-4 border-t bg-muted/20 p-3 pl-9 md:grid-cols-2">
      <div>
        <p className="mb-1.5 text-xs font-medium text-muted-foreground">Revisions</p>
        <ul className="flex flex-col gap-2">
          {dr.revisions.map((r) => (
            <li key={r.id} className="text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded bg-muted px-1.5 font-medium tabular-nums">{r.rev}</span>
                {r.file ? <OpenFile id={r.file.id} className="font-medium">{r.file.title ?? 'Open file'}</OpenFile> : <span className="text-muted-foreground">No file</span>}
                <StatusPill status={r.status} />
                {r.superseded_at && <span className="text-muted-foreground">replaced {d(r.superseded_at)}</span>}
              </div>
              <p className="mt-0.5 text-muted-foreground">{whereItStands(r)}</p>
              {r.decision_note && <p className="mt-0.5">“{r.decision_note}”</p>}
              {r.decision_file && <OpenFile id={r.decision_file.id} className="mt-0.5 text-primary">Signed copy: {r.decision_file.title ?? 'open'}</OpenFile>}
              {r.note && <p className="mt-0.5 text-muted-foreground">Note: {r.note}</p>}
            </li>
          ))}
        </ul>
      </div>
      <div>
        <p className="mb-1.5 flex items-center gap-1 text-xs font-medium text-muted-foreground"><History className="size-3" /> History</p>
        <ol className="flex flex-col gap-1.5">
          {dr.events.map((e) => (
            <li key={e.id} className="text-xs">
              <span className="tabular-nums text-muted-foreground">{dt(e.occurred_at)}</span>{' · '}
              <span className="font-medium">{e.rev ? `${e.rev} · ` : ''}{EVENT_TEXT[e.kind] ?? e.kind}</span>
              {e.approver ? <> — {e.kind === 'submitted' ? 'to ' : 'by '}{e.approver}</> : null}
              {e.actor_name ? <span className="text-muted-foreground"> · recorded by {e.actor_name}</span> : null}
              {e.note ? <p className="text-muted-foreground">{e.note}</p> : null}
            </li>
          ))}
        </ol>
      </div>
    </div>
  )
}

function useDrawingAct(projectId: string, onDone: () => void) {
  const router = useRouter()
  const [busy, start] = useTransition()
  const run = (action: DrawingAction, args: Record<string, string>, ok: string) => start(async () => {
    const r = await actOnDrawing({ project_id: projectId, action, args })
    if ('error' in r) { toast.error(r.error); return }
    toast.success(ok)
    onDone()
    router.refresh()
  })
  return { busy, run }
}

function UploadSlot({ tenantId, projectId, label, file, onFile }: {
  tenantId: string; projectId: string; label: string
  file: { id: string; title: string | null } | null; onFile: (f: { id: string; title: string | null }) => void
}) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <AttachmentUploadButton tenantId={tenantId} entityType="project" entityId={projectId} kind="document" size="sm"
        variant="outline" label={file ? 'Replace file' : label} metadata={{ drawing: true }} preferCamera={false}
        onUploaded={(a) => onFile({ id: a.id, title: a.title })} />
      {file && <span className="flex items-center gap-1 text-xs text-muted-foreground"><FileText className="size-3.5" />{file.title}</span>}
    </div>
  )
}

function AddForm({ projectId, tenantId, onDone }: { projectId: string; tenantId: string; onDone: () => void }) {
  const { busy, run } = useDrawingAct(projectId, onDone)
  const [f, setF] = useState({ number: '', title: '', discipline: '', rev: 'R0', note: '' })
  const [file, setFile] = useState<{ id: string; title: string | null } | null>(null)
  return (
    <div className="flex flex-col gap-3 rounded-lg border bg-muted/30 p-3">
      <div className="grid gap-2 sm:grid-cols-[8rem_1fr_10rem_5rem]">
        <Input placeholder="Number, e.g. M-101" value={f.number} onChange={(e) => setF({ ...f, number: e.target.value })} aria-label="Drawing number" />
        <Input placeholder="Title, e.g. Plant room layout" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} aria-label="Drawing title" />
        <Input placeholder="Type, e.g. Ducting" value={f.discipline} onChange={(e) => setF({ ...f, discipline: e.target.value })} aria-label="Drawing type" />
        <Input placeholder="R0" value={f.rev} onChange={(e) => setF({ ...f, rev: e.target.value })} aria-label="Revision" />
      </div>
      <UploadSlot tenantId={tenantId} projectId={projectId} label="Attach the drawing" file={file} onFile={setFile} />
      <div className="flex gap-2">
        <Button size="sm" disabled={busy || !f.title.trim() || !file}
          onClick={() => run('add', { ...f, attachment_id: file!.id }, 'Drawing added')}>Add to register</Button>
        <Button size="sm" variant="ghost" onClick={onDone}>Cancel</Button>
      </div>
    </div>
  )
}

function DrawingForm({ form, projectId, tenantId, data, onDone }: {
  form: Exclude<Form, { kind: 'add' }>; projectId: string; tenantId: string; data: ProjectDrawings; onDone: () => void
}) {
  const { busy, run } = useDrawingAct(projectId, onDone)
  const dr = form.drawing
  const cur = dr.current
  const [note, setNote] = useState('')
  const [to, setTo] = useState(cur?.submitted_to ?? '')
  const [decision, setDecision] = useState<'approved' | 'approved_with_comments' | 'rejected'>('approved')
  const [byName, setByName] = useState('')
  const [byOrg, setByOrg] = useState(cur?.submitted_to ?? '')
  const [on, setOn] = useState(todayIst())
  const [file, setFile] = useState<{ id: string; title: string | null } | null>(null)
  const nextRev = useMemo(() => `R${(cur?.rev_no ?? -1) + 1}`, [cur])
  const [rev, setRev] = useState(nextRev)
  const [names, setNames] = useState({ number: dr.number ?? '', title: dr.title, discipline: dr.discipline ?? '' })
  const base = { drawing_id: dr.id }
  const label = `${dr.number ? `${dr.number} ` : ''}${dr.title}${cur ? ` ${cur.rev}` : ''}`

  if (form.kind === 'submit') return (
    <Fields title={`Sent ${label} for approval`}>
      <Input list="dr-orgs" placeholder="Sent to, e.g. Prism MEP Consultants" value={to} onChange={(e) => setTo(e.target.value)} aria-label="Sent to" />
      <Textarea rows={2} placeholder="Note (optional) — e.g. emailed to Ketan with the transmittal" value={note} onChange={(e) => setNote(e.target.value)} />
      <Orgs data={data} />
      <Actions busy={busy} disabled={!to.trim()} onCancel={onDone} label="Mark as sent"
        onSave={() => run('submit', { ...base, submitted_to: to, note }, `${label} marked as sent`)} />
    </Fields>
  )
  if (form.kind === 'decide') return (
    <Fields title={`Decision on ${label}`}>
      <div role="radiogroup" aria-label="Decision" className="flex flex-wrap gap-2">
        {(['approved', 'approved_with_comments', 'rejected'] as const).map((k) => (
          <button key={k} type="button" role="radio" aria-checked={decision === k} onClick={() => setDecision(k)}
            className={cn('h-8 rounded-md border px-2.5 text-xs', decision === k ? 'border-primary bg-primary/10 font-medium text-primary' : 'text-muted-foreground')}>
            {k === 'approved' ? 'Approved' : k === 'approved_with_comments' ? 'Approved with comments' : 'Rejected'}
          </button>
        ))}
      </div>
      <div className="grid gap-2 sm:grid-cols-[1fr_1fr_10rem]">
        <Input list="dr-names" placeholder="Who decided, e.g. Ketan Shah" value={byName} onChange={(e) => setByName(e.target.value)} aria-label="Who decided" />
        <Input list="dr-orgs" placeholder="From, e.g. Prism MEP Consultants" value={byOrg} onChange={(e) => setByOrg(e.target.value)} aria-label="Their company" />
        <Input type="date" max={todayIst()} value={on} onChange={(e) => setOn(e.target.value)} aria-label="Date of decision" />
      </div>
      <Textarea rows={2} placeholder={decision === 'approved' ? 'Comments (optional)' : 'Their comments (needed)'} value={note} onChange={(e) => setNote(e.target.value)} />
      <UploadSlot tenantId={tenantId} projectId={projectId} label="Attach signed copy / approval mail (optional)" file={file} onFile={setFile} />
      <Orgs data={data} />
      <Actions busy={busy} disabled={!byName.trim() || (decision !== 'approved' && !note.trim())} onCancel={onDone} label="Save decision"
        onSave={() => run('decide', { ...base, decision, by_name: byName, by_org: byOrg, on, note, decision_attachment_id: file?.id ?? '' },
          `${label} ${decision === 'rejected' ? 'rejected' : 'approved'}`)} />
    </Fields>
  )
  if (form.kind === 'revise') return (
    <Fields title={`New revision of ${dr.number ? `${dr.number} ` : ''}${dr.title}`}>
      <div className="grid gap-2 sm:grid-cols-[6rem_1fr]">
        <Input value={rev} onChange={(e) => setRev(e.target.value)} aria-label="Revision" />
        <Input placeholder="What changed (optional)" value={note} onChange={(e) => setNote(e.target.value)} aria-label="What changed" />
      </div>
      <UploadSlot tenantId={tenantId} projectId={projectId} label="Attach the new revision" file={file} onFile={setFile} />
      <Actions busy={busy} disabled={!file} onCancel={onDone} label={`Add ${rev}`}
        onSave={() => run('revise', { ...base, rev, note, attachment_id: file!.id }, `${rev} added`)} />
    </Fields>
  )
  if (form.kind === 'withdraw') return (
    <Fields title={`Withdraw the decision on ${label}`}>
      <Textarea rows={2} placeholder="Why (needed) — e.g. recorded on the wrong drawing" value={note} onChange={(e) => setNote(e.target.value)} />
      <Actions busy={busy} disabled={!note.trim()} onCancel={onDone} label="Withdraw decision"
        onSave={() => run('withdraw', { ...base, note }, 'Decision withdrawn')} />
    </Fields>
  )
  if (form.kind === 'rename') return (
    <Fields title="Rename">
      <div className="grid gap-2 sm:grid-cols-[8rem_1fr_10rem]">
        <Input placeholder="Number" value={names.number} onChange={(e) => setNames({ ...names, number: e.target.value })} aria-label="Drawing number" />
        <Input placeholder="Title" value={names.title} onChange={(e) => setNames({ ...names, title: e.target.value })} aria-label="Drawing title" />
        <Input placeholder="Type" value={names.discipline} onChange={(e) => setNames({ ...names, discipline: e.target.value })} aria-label="Drawing type" />
      </div>
      <Actions busy={busy} disabled={!names.title.trim()} onCancel={onDone} label="Save"
        onSave={() => run('rename', { ...base, ...names }, 'Renamed')} />
    </Fields>
  )
  return (
    <Fields title={`Remove ${dr.number ? `${dr.number} ` : ''}${dr.title} from the register`}>
      <p className="text-xs text-muted-foreground">Its files and history are kept. Only a manager or the person who added it can remove it.</p>
      <Textarea rows={2} placeholder="Why (needed)" value={note} onChange={(e) => setNote(e.target.value)} />
      <Actions busy={busy} disabled={!note.trim()} onCancel={onDone} label="Remove" danger
        onSave={() => run('remove', { ...base, note }, 'Removed from the register')} />
    </Fields>
  )
}

function Orgs({ data }: { data: ProjectDrawings }) {
  return (
    <>
      <datalist id="dr-orgs">{data.approver_orgs.map((o) => <option key={o} value={o} />)}</datalist>
      <datalist id="dr-names">{data.approver_names.map((o) => <option key={o} value={o} />)}</datalist>
    </>
  )
}

function Fields({ title, children }: { title: string; children: ReactNode }) {
  return <div className="flex flex-col gap-2"><p className="text-sm font-medium">{title}</p>{children}</div>
}

function Actions({ busy, disabled, onCancel, onSave, label, danger }: {
  busy: boolean; disabled: boolean; onCancel: () => void; onSave: () => void; label: string; danger?: boolean
}) {
  return (
    <div className="flex gap-2">
      <Button size="sm" variant={danger ? 'destructive' : 'default'} disabled={busy || disabled} onClick={onSave}>{label}</Button>
      <Button size="sm" variant="ghost" onClick={onCancel}>Cancel</Button>
    </div>
  )
}

function FilesSection({ files }: { files: ProjectFile[] }) {
  const [show, setShow] = useState(24)
  const photos = files.filter((f) => f.url)
  const docs = files.filter((f) => !f.url)
  return (
    <section className="flex flex-col gap-3">
      <div>
        <h3 className="text-sm font-semibold">Other files and photos</h3>
        <p className="text-xs text-muted-foreground">Everything uploaded on a stage, from a site visit or on the project.</p>
      </div>
      {files.length === 0 && <p className="text-sm text-muted-foreground">No files yet. Photos and files added on a stage or a site visit show here.</p>}
      {docs.length > 0 && (
        <ul className="flex flex-col divide-y rounded-lg border bg-card">
          {docs.map((f) => (
            <li key={f.id} className="flex items-start gap-2 p-2.5 text-sm">
              <FileText className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
              <div className="min-w-0 flex-1">
                <OpenFile id={f.id} className="font-medium">{f.title ?? 'File'}</OpenFile>
                <p className="text-xs text-muted-foreground">
                  {[f.stage_label, f.created_by_name, d(f.created_at, true)].filter(Boolean).join(' · ')}
                </p>
              </div>
            </li>
          ))}
        </ul>
      )}
      {photos.length > 0 && (
        <>
          <p className="flex items-center gap-1 text-xs font-medium text-muted-foreground"><ImageIcon className="size-3" /> Photos ({photos.length})</p>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-6">
            {photos.slice(0, show).map((f) => (
              <a key={f.id} href={f.url!} target="_blank" rel="noreferrer" className="group flex flex-col gap-1">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={f.url!} alt={f.title ?? 'Site photo'} loading="lazy" className="aspect-square w-full rounded-md border object-cover group-hover:opacity-90" />
                <span className="truncate text-[11px] text-muted-foreground">{[f.created_by_name, d(f.created_at)].filter(Boolean).join(' · ')}</span>
              </a>
            ))}
          </div>
          {photos.length > show && <Button size="sm" variant="ghost" onClick={() => setShow(show + 24)}>Show more photos</Button>}
        </>
      )}
    </section>
  )
}
