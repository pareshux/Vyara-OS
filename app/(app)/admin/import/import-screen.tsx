'use client'

import { useMemo, useRef, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { AlertTriangle, CheckCircle2, Download, FileSpreadsheet, Loader2, RotateCcw, Upload, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent } from '@/components/ui/card'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { createClient } from '@/lib/supabase/client'
import { KINDS, kindDef, MAX_BYTES, type ImportKind } from '@/lib/import/kinds'
import { csvLine } from '@/lib/import/values'
import { confirmImport, previewImport, undoImport, type ImportRecord, type Preview } from '@/lib/actions/imports'
import type { PlanRow, RowStatus } from '@/lib/import/plan'

const IGNORE = '__ignore'
const STATUS: Record<RowStatus, { label: string; tone: string }> = {
  new: { label: 'New', tone: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  update: { label: 'Update', tone: 'bg-sky-50 text-sky-700 border-sky-200' },
  same: { label: 'Same', tone: 'bg-muted text-muted-foreground border-border' },
  problem: { label: 'Problem', tone: 'bg-rose-50 text-rose-700 border-rose-200' },
}
const PAGE = 100

type File_ = { path: string; name: string }

export function ImportScreen({ tenantId, userId, initialKind, history, isOwner }: {
  tenantId: string; userId: string; initialKind: ImportKind | null; history: ImportRecord[]; isOwner: boolean
}) {
  const router = useRouter()
  const [kind, setKind] = useState<ImportKind | null>(initialKind)
  const [file, setFile] = useState<File_ | null>(null)
  const [preview, setPreview] = useState<Preview | null>(null)
  const [filter, setFilter] = useState<RowStatus | 'all'>('all')
  const [shown, setShown] = useState(PAGE)
  const [busy, start] = useTransition()
  const [stage, setStage] = useState<string | null>(null)
  const [result, setResult] = useState<{ added: number; updated: number; problems: number; importId: string } | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const def = kind ? kindDef(kind)! : null

  function reset(k: ImportKind | null = kind) {
    setKind(k); setFile(null); setPreview(null); setFilter('all'); setShown(PAGE); setResult(null)
  }

  async function pick(f: File) {
    if (!kind) return
    if (f.size > MAX_BYTES) { toast.error('The file is over 5 MB — split it into smaller files.'); return }
    if (!/\.(xlsx|csv|txt)$/i.test(f.name)) { toast.error(/\.xls$/i.test(f.name) ? 'Save it as .xlsx or CSV in Excel first.' : 'Choose an Excel (.xlsx) or CSV file.'); return }
    setResult(null)
    start(async () => {
      setStage('Uploading…')
      const safe = f.name.replace(/[^a-zA-Z0-9._-]/g, '_').slice(-80)
      const path = `${tenantId}/import/${userId}/${Date.now()}-${safe}`
      const { error } = await createClient().storage.from('ai-uploads').upload(path, f, { contentType: f.type || 'application/octet-stream' })
      if (error) { setStage(null); toast.error('Upload failed. Try again.'); return }
      setFile({ path, name: f.name })
      setStage('Checking every row…')
      const r = await previewImport({ kind, path, fileName: f.name })
      setStage(null)
      if ('error' in r) { toast.error(r.error); setFile(null); return }
      setPreview(r); setFilter(r.counts.problem ? 'problem' : 'all'); setShown(PAGE)
    })
  }

  function remap(mapping: (string | null)[], sheet?: string) {
    if (!file || !kind) return
    start(async () => {
      setStage('Checking every row…')
      const r = await previewImport({ kind, path: file.path, fileName: file.name, mapping: sheet ? undefined : mapping, sheet: sheet ?? preview?.sheet })
      setStage(null)
      if ('error' in r) { toast.error(r.error); return }
      setPreview(r); setShown(PAGE)
    })
  }

  function confirm() {
    if (!file || !kind || !preview) return
    start(async () => {
      setStage('Importing…')
      const r = await confirmImport({ kind, path: file.path, fileName: file.name, sheet: preview.sheet, mapping: preview.mapping, hash: preview.hash })
      setStage(null)
      if ('error' in r) { toast.error(r.error); return }
      if ('changed' in r) {
        setPreview(r.changed)
        toast.warning('Something changed since the preview (someone edited or imported meanwhile). Check the rows again, then import.')
        return
      }
      setResult(r); setPreview(null); setFile(null)
      toast.success(`Imported: ${r.added} added, ${r.updated} updated`)
      router.refresh()
    })
  }

  function downloadProblems() {
    if (!preview) return
    const rows = preview.rows.filter((r) => r.status === 'problem')
    const lines = [csvLine([...preview.headers, 'Problem']), ...rows.map((r) => csvLine([...preview.headers.map((_, i) => r.cells[i] ?? ''), r.problems.join('; ')]))]
    const blob = new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob); a.download = `${kind}-problems.csv`; a.click()
    URL.revokeObjectURL(a.href)
  }

  const rows = useMemo(() => (preview?.rows ?? []).filter((r) => filter === 'all' || r.status === filter), [preview, filter])
  const writes = preview ? preview.counts.new + preview.counts.update : 0
  const unknown = preview ? preview.headers.map((h, i) => (h && !preview.mapping[i] ? h : null)).filter(Boolean) as string[] : []

  return (
    <div className="flex flex-col gap-4">
      {/* 1. What */}
      <Card>
        <CardContent className="pt-4 flex flex-col gap-3">
          <p className="text-sm font-medium">1. What are you importing?</p>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
            {KINDS.map((k) => (
              <button key={k.kind} type="button" onClick={() => reset(k.kind)} disabled={busy}
                className={`rounded-lg border p-2.5 text-left text-sm transition-colors ${kind === k.kind ? 'border-primary bg-primary/5' : 'border-border hover:bg-muted/40'}`}>
                <span className="font-medium">{k.label}</span>
              </button>
            ))}
          </div>
          {def && <p className="text-sm text-muted-foreground">{def.blurb}</p>}
        </CardContent>
      </Card>

      {/* 2. File */}
      {def && !preview && (
        <Card>
          <CardContent className="pt-4 flex flex-col gap-3">
            <p className="text-sm font-medium">2. Fill the template, then upload it</p>
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="outline" size="sm" asChild>
                <a href={`/api/import/template?kind=${def.kind}`}><Download className="size-3.5" /> Download {def.label.toLowerCase()} template</a>
              </Button>
              <input ref={inputRef} type="file" accept=".xlsx,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" className="hidden"
                onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) pick(f) }} />
              <Button size="sm" disabled={busy} onClick={() => inputRef.current?.click()}>
                {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Upload className="size-3.5" />} Upload Excel or CSV
              </Button>
              {stage && <span className="text-sm text-muted-foreground">{stage}</span>}
            </div>
            <p className="text-xs text-muted-foreground">
              Columns: {def.fields.map((f) => f.label + (f.required ? ' *' : '')).join(', ')}. Your own headings work too — you can match them in the next step. Up to 5,000 rows.
            </p>
          </CardContent>
        </Card>
      )}

      {result && (
        <Card className="border-emerald-200">
          <CardContent className="pt-4 flex flex-wrap items-center gap-3 text-sm">
            <CheckCircle2 className="size-5 text-emerald-600" />
            <span><b>{result.added}</b> added, <b>{result.updated}</b> updated{result.problems ? <>, <b>{result.problems}</b> problem row{result.problems === 1 ? '' : 's'} left out</> : null}.</span>
            <span className="flex-1" />
            <Button size="sm" variant="outline" onClick={() => reset()}>Import another file</Button>
          </CardContent>
        </Card>
      )}

      {/* 3. Preview */}
      {preview && def && (
        <Card>
          <CardContent className="pt-4 flex flex-col gap-4">
            <div className="flex flex-wrap items-center gap-2">
              <FileSpreadsheet className="size-4 text-muted-foreground" />
              <span className="text-sm font-medium">{file?.name}</span>
              {preview.sheets.length > 1 && (
                <Select value={preview.sheet} onValueChange={(s) => remap(preview.mapping, s)}>
                  <SelectTrigger className="h-7 w-44" aria-label="Sheet"><SelectValue /></SelectTrigger>
                  <SelectContent>{preview.sheets.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}</SelectContent>
                </Select>
              )}
              <span className="flex-1" />
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => reset()}><X className="size-3.5" /> Start over</Button>
            </div>

            <div>
              <p className="text-sm font-medium mb-2">3. Match the columns</p>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-1.5">
                {preview.headers.map((h, i) => h ? (
                  <div key={i} className="flex items-center gap-2 text-sm">
                    <span className="w-44 truncate" title={h}>{h}</span>
                    <span className="text-muted-foreground">→</span>
                    <Select value={preview.mapping[i] ?? IGNORE} disabled={busy}
                      onValueChange={(v) => { const m = [...preview.mapping]; const val = v === IGNORE ? null : v; m.forEach((x, j) => { if (val && x === val) m[j] = null }); m[i] = val; remap(m) }}>
                      <SelectTrigger className="h-7 w-48" aria-label={`Field for ${h}`}><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value={IGNORE}>Don’t import</SelectItem>
                        {def.fields.map((f) => <SelectItem key={f.key} value={f.key}>{f.label}{f.required ? ' *' : ''}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </div>
                ) : null)}
              </div>
              {unknown.length > 0 && <p className="mt-2 text-xs text-muted-foreground">Not imported: {unknown.join(', ')}.</p>}
              {preview.missing.length > 0 && (
                <p className="mt-2 text-sm text-rose-700 flex gap-1.5"><AlertTriangle className="size-4 shrink-0 mt-0.5" /> Match a column to {preview.missing.join(', ')} — it’s required.</p>
              )}
            </div>

            <div>
              <p className="text-sm font-medium mb-2">4. Check the rows</p>
              <div className="flex flex-wrap gap-2 mb-2">
                {(['all', 'new', 'update', 'same', 'problem'] as const).map((s) => (
                  <button key={s} type="button" onClick={() => { setFilter(s); setShown(PAGE) }}
                    className={`rounded-full border px-3 py-1 text-xs tabular-nums ${filter === s ? 'border-primary bg-primary/5 font-medium' : 'border-border'}`}>
                    {s === 'all' ? `All ${preview.rows.length}` : `${STATUS[s].label} ${preview.counts[s]}`}
                  </button>
                ))}
                {preview.counts.problem > 0 && (
                  <Button size="xs" variant="outline" onClick={downloadProblems}><Download /> Problem rows as CSV</Button>
                )}
              </div>
              <div className="rounded-md border border-border divide-y divide-border max-h-[480px] overflow-y-auto">
                {rows.length === 0 && <p className="p-4 text-sm text-muted-foreground">No rows here.</p>}
                {rows.slice(0, shown).map((r) => <RowLine key={r.n} r={r} />)}
                {rows.length > shown && (
                  <button type="button" className="w-full p-2 text-xs text-primary hover:underline" onClick={() => setShown(shown + PAGE)}>Show {Math.min(PAGE, rows.length - shown)} more</button>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <Button disabled={busy || writes === 0 || preview.missing.length > 0} onClick={confirm}>
                {busy && stage === 'Importing…' ? <Loader2 className="size-3.5 animate-spin" /> : null}
                {writes === 0 ? 'Nothing to import' : `Import ${preview.counts.new} new${preview.counts.update ? ` and ${preview.counts.update} update${preview.counts.update === 1 ? '' : 's'}` : ''}`}
              </Button>
              {stage && <span className="text-sm text-muted-foreground">{stage}</span>}
              {preview.counts.problem > 0 && writes > 0 && <span className="text-xs text-muted-foreground">{preview.counts.problem} problem row{preview.counts.problem === 1 ? '' : 's'} will be left out; fix and upload them later.</span>}
            </div>
          </CardContent>
        </Card>
      )}

      <History history={history} isOwner={isOwner} />
    </div>
  )
}

function RowLine({ r }: { r: PlanRow }) {
  return (
    <div className="px-3 py-2 text-sm flex gap-3">
      <span className="w-12 shrink-0 text-xs text-muted-foreground tabular-nums pt-0.5">Row {r.n}</span>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <Badge variant="outline" className={STATUS[r.status].tone}>{STATUS[r.status].label}</Badge>
          <span className="truncate">{r.label}</span>
        </div>
        {r.problems.map((p, i) => <p key={i} className="text-xs text-rose-700 mt-0.5">{p}</p>)}
        {r.warnings.map((p, i) => <p key={i} className="text-xs text-amber-700 mt-0.5">{p}</p>)}
        {r.changes.length > 0 && (
          <ul className="mt-0.5 text-xs text-muted-foreground">
            {r.changes.map((c, i) => <li key={i}>{c.field}: <span className="line-through">{c.from}</span> → <span className="text-foreground">{c.to}</span></li>)}
          </ul>
        )}
      </div>
    </div>
  )
}

function History({ history, isOwner }: { history: ImportRecord[]; isOwner: boolean }) {
  const router = useRouter()
  const [busy, start] = useTransition()
  if (history.length === 0) return null
  return (
    <Card>
      <CardContent className="pt-4 flex flex-col gap-2">
        <p className="text-sm font-medium">Past imports</p>
        <ul className="divide-y divide-border">
          {history.map((h) => (
            <li key={h.id} className="py-2 text-sm flex flex-wrap items-start gap-x-3 gap-y-1">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="font-medium">{kindDef(h.kind)?.label ?? h.kind}</span>
                  <span className="text-muted-foreground truncate">{h.file_name}</span>
                  {h.status !== 'done' && <Badge variant="outline">{h.status === 'undone' ? 'Undone' : 'Partly undone'}</Badge>}
                </div>
                <p className="text-xs text-muted-foreground">
                  {h.created_by_name} · {new Date(h.created_at).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}
                  {' · '}{h.counts.new ?? 0} added, {h.counts.update ?? 0} updated, {h.counts.same ?? 0} unchanged, {h.counts.problem ?? 0} problems
                </p>
                {h.undo_report && h.undo_report.kept.length > 0 && (
                  <p className="text-xs text-amber-700">Left as they are: {h.undo_report.kept.slice(0, 5).map((k) => `row ${k.row ?? '?'} (${k.why})`).join('; ')}{h.undo_report.kept.length > 5 ? ` and ${h.undo_report.kept.length - 5} more` : ''}.</p>
                )}
              </div>
              {h.can_undo && (
                <Button size="xs" variant="outline" disabled={busy} onClick={() => {
                  if (!confirm('Undo this import? Records it added are removed and records it changed go back, unless someone has used or changed them since.')) return
                  start(async () => {
                    const r = await undoImport(h.id)
                    if ('error' in r) { toast.error(r.error); return }
                    toast.success(r.kept.length ? `Undone, except ${r.kept.length} record${r.kept.length === 1 ? '' : 's'} used or changed since` : 'Import undone')
                    router.refresh()
                  })
                }}><RotateCcw /> Undo</Button>
              )}
            </li>
          ))}
        </ul>
        {isOwner && <p className="text-xs text-muted-foreground">Imports can be undone for 7 days, as long as what they added hasn’t been used or changed since.</p>}
      </CardContent>
    </Card>
  )
}
