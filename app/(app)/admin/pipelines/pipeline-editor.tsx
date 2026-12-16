'use client'
import { useState, useTransition } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { ArrowDown, ArrowUp, Plus, Trash2, Archive, RotateCcw, ShieldCheck, Bell, X, Users, ChevronDown, ChevronRight, Cog } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent } from '@/components/ui/card'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { GATE_CHOICES, gateDescription } from '@/lib/pipelines/editor'
import {
  addGate, addStage, createPipeline, deleteStage, moveStage, movePipeline, removeGate,
  setGateHard, setStageRetired, updatePipeline, updateStage,
  updateStageWork, addSubstage, updateSubstage, moveSubstage, setSubstageRetired, deleteSubstage,
} from '@/lib/actions/pipelines'
import { SUBSTAGE_RULE_LABEL, type SubstageRule } from '@/lib/stage-work/rules'

export type EditorPipeline = { id: string; key: string; name: string; is_active: boolean; projects: number; stages: number }
export type EditorGate = { id: string; label: string; is_hard: boolean; required_document_type: string | null; required_field_name: string | null }
export type EditorStage = {
  id: string; stage_key: string; label: string; color: string; sla_days: number | null
  is_terminal: boolean; is_paving_stage: boolean; is_active: boolean
  starts_won_projects: boolean
  projects: number; used: boolean; gates: EditorGate[]
  // STAB-12
  substages_in_order: boolean; substage_rule: SubstageRule
  default_mode: 'project_owner' | 'user' | 'department'; default_user_id: string | null; default_department: string | null
  substages: EditorSub[]
}
export type EditorSub = {
  id: string; label: string; sla_days: number | null; is_active: boolean; is_auto: boolean; used: boolean
  default_mode: 'stage' | 'project_owner' | 'user' | 'department'; default_user_id: string | null; default_department: string | null
}
export type EditorPerson = { id: string; name: string; department: string | null }
export type EditorDepartment = { key: string; name: string }
type Directory = { people: EditorPerson[]; departments: EditorDepartment[] }
const deptName = (dir: Directory, key: string | null) => dir.departments.find((d) => d.key === key)?.name ?? key ?? ''

type Result = { ok: true } | { error: string }

export function PipelineEditor({ canEdit, pipelines, selectedKey, stages, people, departments }: {
  canEdit: boolean
  pipelines: EditorPipeline[]
  selectedKey: string | null
  stages: EditorStage[]
  people: EditorPerson[]
  departments: EditorDepartment[]
}) {
  const dir: Directory = { people, departments }
  const router = useRouter()
  const [busy, start] = useTransition()
  const run = (fn: () => Promise<Result>, okMsg?: string) =>
    start(async () => {
      const r = await fn()
      if ('error' in r) toast.error(r.error)
      else { if (okMsg) toast.success(okMsg); router.refresh() }
    })

  const selected = pipelines.find((p) => p.key === selectedKey) ?? null
  const off = !canEdit || busy

  return (
    <div className="grid gap-4 md:grid-cols-[15rem_minmax(0,1fr)]">
      {/* Pipelines */}
      <div className="flex flex-col gap-2">
        <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Pipelines</p>
        <div className="flex flex-col rounded-lg border divide-y">
          {pipelines.length === 0 && <p className="p-3 text-sm text-muted-foreground">No pipelines yet.</p>}
          {pipelines.map((p) => (
            <Link key={p.id} href={`/admin/pipelines?p=${p.key}`}
              className={`p-3 text-sm flex flex-col gap-0.5 hover:bg-muted/50 ${p.key === selectedKey ? 'bg-primary/5 border-l-2 border-l-primary' : ''}`}>
              <span className="font-medium flex items-center gap-2">
                {p.name}
                {!p.is_active && <Badge variant="outline" className="text-[10px]">Retired</Badge>}
              </span>
              <span className="text-xs text-muted-foreground tabular-nums">{p.stages} stages · {p.projects} projects</span>
            </Link>
          ))}
        </div>
        {canEdit && <NewPipeline pipelines={pipelines} busy={busy} run={run} onCreated={(k) => router.push(`/admin/pipelines?p=${k}`)} />}
      </div>

      {/* Selected pipeline */}
      <div className="flex flex-col gap-3">
        {!selected ? (
          <Card><CardContent className="pt-4 text-sm text-muted-foreground">
            Add a pipeline to start — for example “Projects” with stages like Enquiry → Quotation → Order → Installation → Handover.
          </CardContent></Card>
        ) : (
          <>
            <PipelineHeader key={selected.id} p={selected} off={off} canEdit={canEdit} run={run}
              first={pipelines[0]?.id === selected.id} last={pipelines.at(-1)?.id === selected.id} />
            <div className="flex flex-col rounded-lg border divide-y">
              {stages.length === 0 && <p className="p-3 text-sm text-muted-foreground">No stages yet — add the first one below.</p>}
              {stages.map((s, i) => (
                <StageRow key={s.id + s.label + s.color + s.sla_days} s={s} first={i === 0} last={i === stages.length - 1}
                  off={off} canEdit={canEdit} run={run} dir={dir} />
              ))}
            </div>
            {canEdit && <NewStage pipelineKey={selected.key} stages={stages} busy={busy} run={run} />}
          </>
        )}
        {!canEdit && <p className="text-xs text-muted-foreground">Only the owner can change pipelines and stages.</p>}
      </div>
    </div>
  )
}

type Run = (fn: () => Promise<Result>, okMsg?: string) => void

function NewPipeline({ pipelines, busy, run, onCreated }: { pipelines: EditorPipeline[]; busy: boolean; run: Run; onCreated: (k: string) => void }) {
  const [name, setName] = useState('')
  const [copy, setCopy] = useState<string>('none')
  return (
    <div className="flex flex-col gap-2 rounded-lg border border-dashed p-3">
      <Label htmlFor="np-name" className="text-xs">New pipeline</Label>
      <Input id="np-name" placeholder="e.g. Service jobs" value={name} onChange={(e) => setName(e.target.value)} disabled={busy} />
      {pipelines.length > 0 && (
        <Select value={copy} onValueChange={setCopy} disabled={busy}>
          <SelectTrigger className="w-full h-8 text-xs"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="none">Start empty</SelectItem>
            {pipelines.map((p) => <SelectItem key={p.key} value={p.key}>Copy stages from {p.name}</SelectItem>)}
          </SelectContent>
        </Select>
      )}
      <Button size="sm" disabled={busy || name.trim().length < 2}
        onClick={() => run(async () => {
          const r = await createPipeline({ name, copy_from: copy === 'none' ? null : copy })
          if ('ok' in r) { setName(''); onCreated(r.key) }
          return r
        }, 'Pipeline added')}>
        <Plus className="size-3.5" /> Add pipeline
      </Button>
    </div>
  )
}

function PipelineHeader({ p, off, canEdit, run, first, last }: { p: EditorPipeline; off: boolean; canEdit: boolean; run: Run; first: boolean; last: boolean }) {
  const [name, setName] = useState(p.name)
  return (
    <div className="flex flex-wrap items-end gap-2">
      <div className="flex flex-col gap-1 grow min-w-[12rem]">
        <Label htmlFor="pl-name" className="text-xs">Pipeline name</Label>
        <Input id="pl-name" value={name} onChange={(e) => setName(e.target.value)} disabled={off} />
      </div>
      {canEdit && (
        <>
          <Button variant="outline" size="sm" disabled={off || name.trim() === p.name}
            onClick={() => run(() => updatePipeline({ id: p.id, name }), 'Pipeline renamed')}>Save name</Button>
          <Button variant="ghost" size="icon-sm" aria-label="Move pipeline up" disabled={off || first} onClick={() => run(() => movePipeline(p.id, 'up'))}><ArrowUp className="size-4" /></Button>
          <Button variant="ghost" size="icon-sm" aria-label="Move pipeline down" disabled={off || last} onClick={() => run(() => movePipeline(p.id, 'down'))}><ArrowDown className="size-4" /></Button>
          {p.is_active ? (
            <Button variant="outline" size="sm" disabled={off}
              onClick={() => { if (confirm(`Retire “${p.name}”? Its ${p.projects} projects stay as they are; new projects can’t use it.`)) run(() => updatePipeline({ id: p.id, is_active: false }), 'Pipeline retired') }}>
              <Archive className="size-3.5" /> Retire
            </Button>
          ) : (
            <Button variant="outline" size="sm" disabled={off} onClick={() => run(() => updatePipeline({ id: p.id, is_active: true }), 'Pipeline back in use')}>
              <RotateCcw className="size-3.5" /> Use again
            </Button>
          )}
        </>
      )}
      <p className="basis-full text-xs text-muted-foreground font-mono">key: {p.key}</p>
    </div>
  )
}

function StageRow({ s, first, last, off, canEdit, run, dir }: { s: EditorStage; first: boolean; last: boolean; off: boolean; canEdit: boolean; run: Run; dir: Directory }) {
  const [label, setLabel] = useState(s.label)
  const [color, setColor] = useState(s.color)
  const [sla, setSla] = useState(s.sla_days?.toString() ?? '')
  const [adding, setAdding] = useState(false)
  const dirty = label.trim() !== s.label || color !== s.color || sla !== (s.sla_days?.toString() ?? '')

  return (
    <div className={`p-3 flex flex-col gap-2 ${s.is_active ? '' : 'bg-muted/40'}`}>
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex flex-col">
          <Button variant="ghost" size="icon-xs" aria-label={`Move ${s.label} up`} disabled={off || first} onClick={() => run(() => moveStage(s.id, 'up'))}><ArrowUp className="size-3.5" /></Button>
          <Button variant="ghost" size="icon-xs" aria-label={`Move ${s.label} down`} disabled={off || last} onClick={() => run(() => moveStage(s.id, 'down'))}><ArrowDown className="size-3.5" /></Button>
        </div>
        <input type="color" aria-label={`${s.label} colour`} value={color} onChange={(e) => setColor(e.target.value)} disabled={off}
          className="size-7 rounded border bg-transparent p-0.5 disabled:opacity-60" />
        <Input aria-label="Stage name" value={label} onChange={(e) => setLabel(e.target.value)} disabled={off} className="h-8 w-56 grow sm:grow-0" />
        <div className="flex items-center gap-1">
          <Input aria-label={`${s.label} days allowed`} inputMode="numeric" value={sla} placeholder="—"
            onChange={(e) => setSla(e.target.value.replace(/\D/g, '').slice(0, 3))} disabled={off} className="h-8 w-14 tabular-nums" />
          <span className="text-xs text-muted-foreground">days allowed</span>
        </div>
        {canEdit && dirty && (
          <Button size="sm" disabled={off} onClick={() => run(() => updateStage({
            id: s.id, label, color, sla_days: sla === '' ? null : Number(sla),
          }), 'Stage saved')}>Save</Button>
        )}
        <span className="ml-auto flex items-center gap-1.5 text-xs text-muted-foreground tabular-nums">
          {!s.is_active && <Badge variant="outline" className="text-[10px]">Retired</Badge>}
          {s.projects} project{s.projects === 1 ? '' : 's'} here
        </span>
      </div>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pl-8 text-xs">
        <label className="flex items-center gap-1.5">
          <input type="checkbox" checked={s.is_terminal} disabled={off}
            onChange={(e) => run(() => updateStage({ id: s.id, is_terminal: e.target.checked }))} />
          Final stage (project finished)
        </label>
        <label className="flex items-center gap-1.5">
          <input type="checkbox" checked={s.is_paving_stage} disabled={off}
            onChange={(e) => run(() => updateStage({ id: s.id, is_paving_stage: e.target.checked }))} />
          Follow-up task when a project arrives
        </label>
        {!s.is_terminal && (
          <label className="flex items-center gap-1.5">
            <input type="checkbox" checked={s.starts_won_projects} disabled={off}
              onChange={(e) => run(() => updateStage({ id: s.id, starts_won_projects: e.target.checked }))} />
            Projects from won leads start here
          </label>
        )}
        {canEdit && (
          <span className="ml-auto flex items-center gap-1">
            {s.is_active ? (
              <Button variant="ghost" size="xs" disabled={off}
                onClick={() => run(() => setStageRetired(s.id, true), `“${s.label}” retired`)}><Archive className="size-3" /> Retire</Button>
            ) : (
              <Button variant="ghost" size="xs" disabled={off}
                onClick={() => run(() => setStageRetired(s.id, false), `“${s.label}” back in use`)}><RotateCcw className="size-3" /> Use again</Button>
            )}
            {!s.used && (
              <Button variant="ghost" size="xs" className="text-destructive" disabled={off}
                onClick={() => { if (confirm(`Delete the stage “${s.label}”? No project has used it.`)) run(() => deleteStage(s.id), 'Stage deleted') }}>
                <Trash2 className="size-3" /> Delete
              </Button>
            )}
          </span>
        )}
      </div>

      {/* Gates: what must be in place to enter this stage */}
      <div className="pl-8 flex flex-col gap-1.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-xs text-muted-foreground">To enter:</span>
          {s.gates.length === 0 && <span className="text-xs text-muted-foreground">no checks</span>}
          {s.gates.map((g) => (
            <span key={g.id} className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs ${g.is_hard ? 'border-amber-300 bg-amber-50 text-amber-900' : 'bg-muted/50'}`}>
              {g.is_hard ? <ShieldCheck className="size-3" /> : <Bell className="size-3" />}
              {gateDescription(g)}
              <span className="text-muted-foreground">· {g.is_hard ? 'blocks' : 'reminder'}</span>
              {canEdit && (
                <>
                  <button type="button" className="underline-offset-2 hover:underline disabled:opacity-50" disabled={off}
                    onClick={() => run(() => setGateHard(g.id, !g.is_hard))}>{g.is_hard ? 'make reminder' : 'make blocking'}</button>
                  <button type="button" aria-label={`Remove check ${g.label}`} disabled={off} className="disabled:opacity-50"
                    onClick={() => run(() => removeGate(g.id), 'Check removed')}><X className="size-3" /></button>
                </>
              )}
            </span>
          ))}
          {canEdit && !adding && (
            <Button variant="ghost" size="xs" disabled={off} onClick={() => setAdding(true)}><Plus className="size-3" /> Add check</Button>
          )}
        </div>
        {canEdit && adding && <NewGate stageId={s.id} busy={off} run={run} onDone={() => setAdding(false)} />}
      </div>

      {!s.is_terminal && <StageWorkSettings s={s} off={off} canEdit={canEdit} run={run} dir={dir} />}
    </div>
  )
}

// ─── STAB-12: who works a stage, and its sub-stages ─────────────────

type Mode = 'stage' | 'project_owner' | 'user' | 'department'

function peopleText(mode: Mode, userId: string | null, dept: string | null, dir: Directory): string {
  if (mode === 'stage') return 'same as the stage'
  if (mode === 'project_owner') return 'the project owner'
  if (mode === 'user') return dir.people.find((p) => p.id === userId)?.name ?? 'a person who has left — choose again'
  return `anyone in ${deptName(dir, dept)} (they take it)`
}

function PeoplePicker({ mode, userId, dept, allowStage, dir, off, onSave }: {
  mode: Mode; userId: string | null; dept: string | null; allowStage: boolean; dir: Directory; off: boolean
  onSave: (v: { default_mode: Mode; default_user_id?: string | null; default_department?: string | null }) => void
}) {
  const [m, setM] = useState<Mode>(mode)
  const [u, setU] = useState(userId ?? '')
  const [d, setD] = useState(dept ?? '')
  const dirty = m !== mode || (m === 'user' && u !== (userId ?? '')) || (m === 'department' && d !== (dept ?? ''))
  const ready = m === 'user' ? !!u : m === 'department' ? !!d : true
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      <Select value={m} onValueChange={(v) => setM(v as Mode)} disabled={off}>
        <SelectTrigger className="h-7 w-44 text-xs" aria-label="Who works it by default"><SelectValue /></SelectTrigger>
        <SelectContent>
          {allowStage && <SelectItem value="stage">Same as the stage</SelectItem>}
          <SelectItem value="project_owner">Project owner</SelectItem>
          <SelectItem value="user">A named person</SelectItem>
          <SelectItem value="department" disabled={dir.departments.length === 0}>Anyone in a department</SelectItem>
        </SelectContent>
      </Select>
      {m === 'user' && (
        <Select value={u} onValueChange={setU} disabled={off}>
          <SelectTrigger className="h-7 w-44 text-xs" aria-label="Person"><SelectValue placeholder="Choose person" /></SelectTrigger>
          <SelectContent>{dir.people.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}{p.department ? ` · ${deptName(dir, p.department)}` : ''}</SelectItem>)}</SelectContent>
        </Select>
      )}
      {m === 'department' && (
        <Select value={d} onValueChange={setD} disabled={off}>
          <SelectTrigger className="h-7 w-40 text-xs" aria-label="Department"><SelectValue placeholder="Choose department" /></SelectTrigger>
          <SelectContent>{dir.departments.map((x) => <SelectItem key={x.key} value={x.key}>{x.name}</SelectItem>)}</SelectContent>
        </Select>
      )}
      {dirty && ready && (
        <Button size="xs" disabled={off} onClick={() => onSave({ default_mode: m, default_user_id: m === 'user' ? u : null, default_department: m === 'department' ? d : null })}>Save</Button>
      )}
    </span>
  )
}

function StageWorkSettings({ s, off, canEdit, run, dir }: { s: EditorStage; off: boolean; canEdit: boolean; run: Run; dir: Directory }) {
  const [open, setOpen] = useState(false)
  const [newSub, setNewSub] = useState('')
  const activeSubs = s.substages.filter((x) => x.is_active).length
  return (
    <div className="pl-8 flex flex-col gap-2">
      <button type="button" className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground w-fit" onClick={() => setOpen((o) => !o)}>
        {open ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
        <Users className="size-3.5" /> Worked by {peopleText(s.default_mode, s.default_user_id, s.default_department, dir)}
        {' · '}{activeSubs} sub-stage{activeSubs === 1 ? '' : 's'}
      </button>
      {open && (
        <div className="flex flex-col gap-2 rounded-md border bg-muted/20 p-2">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="text-muted-foreground">Who works this stage by default:</span>
            {canEdit ? (
              <PeoplePicker mode={s.default_mode} userId={s.default_user_id} dept={s.default_department} allowStage={false} dir={dir} off={off}
                onSave={(v) => run(() => updateStageWork({ id: s.id, ...v, default_mode: v.default_mode as 'project_owner' | 'user' | 'department' }), 'Saved — applies to projects arriving from now on')} />
            ) : <span>{peopleText(s.default_mode, s.default_user_id, s.default_department, dir)}</span>}
          </div>

          <div className="flex flex-col rounded-md border bg-background divide-y">
            {s.substages.length === 0 && <p className="p-2 text-xs text-muted-foreground">No sub-stages. Add steps inside this stage, e.g. “Drawing check”, “Site measure”.</p>}
            {s.substages.map((x, i) => (
              <SubRow key={x.id + x.label + x.sla_days + x.default_mode + x.default_user_id + x.default_department}
                x={x} first={i === 0} last={i === s.substages.length - 1} off={off} canEdit={canEdit} run={run} dir={dir} />
            ))}
          </div>

          {canEdit && (
            <div className="flex flex-wrap items-center gap-2">
              <Input aria-label="New sub-stage" placeholder="New sub-stage, e.g. Site measure" value={newSub} onChange={(e) => setNewSub(e.target.value)}
                disabled={off} className="h-8 w-60 text-sm" />
              <Button size="xs" disabled={off || newSub.trim().length < 2}
                onClick={() => run(async () => { const r = await addSubstage({ stage_id: s.id, label: newSub }); if ('ok' in r) setNewSub(''); return r }, 'Sub-stage added')}>
                <Plus className="size-3" /> Add sub-stage
              </Button>
            </div>
          )}

          {s.substages.length > 0 && (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
              <label className="flex items-center gap-1.5">
                <input type="checkbox" checked={s.substages_in_order} disabled={off}
                  onChange={(e) => run(() => updateStageWork({ id: s.id, substages_in_order: e.target.checked }))} />
                Sub-stages go in order (each starts after the one before is done)
              </label>
              <span className="flex items-center gap-1.5">
                When the stage is finished with sub-stages open:
                <Select value={s.substage_rule} disabled={off} onValueChange={(v) => run(() => updateStageWork({ id: s.id, substage_rule: v as SubstageRule }))}>
                  <SelectTrigger className="h-7 w-72 text-xs" aria-label="Open sub-stages rule"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {(Object.keys(SUBSTAGE_RULE_LABEL) as SubstageRule[]).map((k) => <SelectItem key={k} value={k}>{SUBSTAGE_RULE_LABEL[k]}</SelectItem>)}
                  </SelectContent>
                </Select>
              </span>
            </div>
          )}
        </div>
      )}
    </div>
  )
}

function SubRow({ x, first, last, off, canEdit, run, dir }: { x: EditorSub; first: boolean; last: boolean; off: boolean; canEdit: boolean; run: Run; dir: Directory }) {
  const [label, setLabel] = useState(x.label)
  const [sla, setSla] = useState(x.sla_days?.toString() ?? '')
  const dirty = label.trim() !== x.label || sla !== (x.sla_days?.toString() ?? '')
  return (
    <div className={`p-2 flex flex-wrap items-center gap-2 text-xs ${x.is_active ? '' : 'bg-muted/40'}`}>
      {canEdit && (
        <span className="flex">
          <Button variant="ghost" size="icon-xs" aria-label={`Move ${x.label} up`} disabled={off || first} onClick={() => run(() => moveSubstage(x.id, 'up'))}><ArrowUp className="size-3" /></Button>
          <Button variant="ghost" size="icon-xs" aria-label={`Move ${x.label} down`} disabled={off || last} onClick={() => run(() => moveSubstage(x.id, 'down'))}><ArrowDown className="size-3" /></Button>
        </span>
      )}
      <Input aria-label="Sub-stage name" value={label} onChange={(e) => setLabel(e.target.value)} disabled={!canEdit || off} className="h-7 w-44 text-xs" />
      <Input aria-label={`${x.label} days allowed`} inputMode="numeric" value={sla} placeholder="—" disabled={!canEdit || off}
        onChange={(e) => setSla(e.target.value.replace(/\D/g, '').slice(0, 3))} className="h-7 w-12 text-xs tabular-nums" />
      <span className="text-muted-foreground">days</span>
      {canEdit && dirty && (
        <Button size="xs" disabled={off} onClick={() => run(() => updateSubstage({ id: x.id, label, sla_days: sla === '' ? null : Number(sla) }), 'Sub-stage saved')}>Save</Button>
      )}
      {x.is_auto ? (
        <span className="inline-flex items-center gap-1 text-muted-foreground"><Cog className="size-3" /> Worked out from orders and dispatch</span>
      ) : canEdit ? (
        <PeoplePicker mode={x.default_mode} userId={x.default_user_id} dept={x.default_department} allowStage dir={dir} off={off}
          onSave={(v) => run(() => updateSubstage({ id: x.id, ...v }), 'Saved — applies to projects arriving from now on')} />
      ) : <span className="text-muted-foreground">{peopleText(x.default_mode, x.default_user_id, x.default_department, dir)}</span>}
      {!x.is_active && <Badge variant="outline" className="text-[10px]">Retired</Badge>}
      {canEdit && (
        <span className="ml-auto flex items-center gap-1">
          {x.is_active
            ? <Button variant="ghost" size="xs" disabled={off} onClick={() => run(() => setSubstageRetired(x.id, true), `“${x.label}” retired`)}><Archive className="size-3" /> Retire</Button>
            : <Button variant="ghost" size="xs" disabled={off} onClick={() => run(() => setSubstageRetired(x.id, false), `“${x.label}” back in use`)}><RotateCcw className="size-3" /> Use again</Button>}
          {!x.used && !x.is_auto && (
            <Button variant="ghost" size="xs" className="text-destructive" disabled={off}
              onClick={() => { if (confirm(`Delete the sub-stage “${x.label}”?`)) run(() => deleteSubstage(x.id), 'Sub-stage deleted') }}><Trash2 className="size-3" /> Delete</Button>
          )}
        </span>
      )}
    </div>
  )
}

function NewGate({ stageId, busy, run, onDone }: { stageId: string; busy: boolean; run: Run; onDone: () => void }) {
  const [choice, setChoice] = useState('upload')
  const [doc, setDoc] = useState('')
  const [hard, setHard] = useState(true)
  const hint = GATE_CHOICES.find((c) => c.value === choice)?.hint
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-md border border-dashed p-2">
      <Select value={choice} onValueChange={setChoice} disabled={busy}>
        <SelectTrigger className="h-8 w-64 text-xs"><SelectValue /></SelectTrigger>
        <SelectContent>
          {GATE_CHOICES.map((c) => <SelectItem key={c.value} value={c.value}>{c.label}</SelectItem>)}
        </SelectContent>
      </Select>
      {choice === 'upload' && (
        <Input aria-label="Document name" placeholder="Document name" value={doc} onChange={(e) => setDoc(e.target.value)} disabled={busy} className="h-8 w-56" />
      )}
      <label className="flex items-center gap-1.5 text-xs">
        <input type="checkbox" checked={hard} onChange={(e) => setHard(e.target.checked)} disabled={busy} />
        Block the move until done
      </label>
      <Button size="xs" disabled={busy || (choice === 'upload' && doc.trim().length < 2)}
        onClick={() => run(async () => {
          const r = await addGate({ stage_id: stageId, choice, document_name: doc, is_hard: hard })
          if ('ok' in r) onDone()
          return r
        }, 'Check added')}>Add</Button>
      <Button variant="ghost" size="xs" onClick={onDone} disabled={busy}>Cancel</Button>
      {hint && <p className="basis-full text-xs text-muted-foreground">{hint}</p>}
    </div>
  )
}

function NewStage({ pipelineKey, stages, busy, run }: { pipelineKey: string; stages: EditorStage[]; busy: boolean; run: Run }) {
  const [label, setLabel] = useState('')
  // Default: before the final stages, so a new step lands among the open ones.
  const lastOpen = [...stages].reverse().find((s) => !s.is_terminal && s.stage_key !== 'lost')
  const [after, setAfter] = useState<string>(lastOpen?.id ?? 'end')
  return (
    <div className="flex flex-wrap items-end gap-2 rounded-lg border border-dashed p-3">
      <div className="flex flex-col gap-1">
        <Label htmlFor="ns-label" className="text-xs">New stage</Label>
        <Input id="ns-label" placeholder="e.g. Site survey" value={label} onChange={(e) => setLabel(e.target.value)} disabled={busy} className="w-56" />
      </div>
      {stages.length > 0 && (
        <div className="flex flex-col gap-1">
          <Label className="text-xs">Place after</Label>
          <Select value={after} onValueChange={setAfter} disabled={busy}>
            <SelectTrigger className="h-9 w-56"><SelectValue /></SelectTrigger>
            <SelectContent>
              {stages.map((s) => <SelectItem key={s.id} value={s.id}>{s.label}</SelectItem>)}
              <SelectItem value="end">At the end</SelectItem>
            </SelectContent>
          </Select>
        </div>
      )}
      <Button disabled={busy || label.trim().length < 2}
        onClick={() => run(async () => {
          const r = await addStage({ pipeline_key: pipelineKey, label, after_stage_id: after === 'end' ? null : after })
          if ('ok' in r) setLabel('')
          return r
        }, 'Stage added')}>
        <Plus className="size-4" /> Add stage
      </Button>
    </div>
  )
}
