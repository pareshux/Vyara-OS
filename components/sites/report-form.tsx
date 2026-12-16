'use client'
// Capability: Revenue (projects) + Field Operations — STAB-24.
// The daily site report, made for a phone: what was done (the only thing
// required), people on site, material received and used, hold-ups,
// tomorrow's plan, photos. Saving again the same day replaces the report.
import { useMemo, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { toast } from 'sonner'
import { Loader2, Plus, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { AttachmentUploadButton } from '@/components/attachment/upload-button'
import { saveSiteReport } from '@/lib/actions/site-reports'
import type { SiteBlock, SiteReport } from '@/lib/read-models/sites'
import { BlockList } from '@/components/sites/site-parts'
import { cn } from '@/lib/utils'

type Item = { item: string; unit: string | null; product_id: string | null }
type Line = { key: number; kind: 'received' | 'used'; item: string; qty: string; unit: string; product_id: string | null }
type Photo = { id: string; url: string | null; title: string | null }

let seq = 0

export function SiteReportForm({ tenantId, projectId, projectName, day, isToday, existing, items, blocks }: {
  tenantId: string
  projectId: string
  projectName: string
  day: string
  isToday: boolean
  existing: SiteReport | null
  items: Item[]
  blocks: SiteBlock[]
}) {
  const router = useRouter()
  const [pending, start] = useTransition()
  const [work, setWork] = useState(existing?.work_done ?? '')
  const [people, setPeople] = useState(existing?.people_on_site != null ? String(existing.people_on_site) : '')
  const [plan, setPlan] = useState(existing?.tomorrow_plan ?? '')
  const [holdup, setHoldup] = useState(existing?.holdup ?? '')
  const [photos, setPhotos] = useState<Photo[]>(existing?.photos ?? [])
  const [lines, setLines] = useState<Line[]>(() => (existing?.materials ?? []).map((m) => ({
    key: ++seq, kind: m.kind, item: m.item, qty: String(m.qty), unit: m.unit ?? '', product_id: m.product_id,
  })))
  const [error, setError] = useState<string | null>(null)
  const byName = useMemo(() => new Map(items.map((i) => [i.item.toLowerCase().trim(), i])), [items])

  const add = (kind: Line['kind']) => setLines((l) => [...l, { key: ++seq, kind, item: '', qty: '', unit: '', product_id: null }])
  const set = (key: number, patch: Partial<Line>) => setLines((l) => l.map((x) => {
    if (x.key !== key) return x
    const next = { ...x, ...patch }
    if (patch.item !== undefined) {
      const hit = byName.get(patch.item.toLowerCase().trim())
      next.product_id = hit?.product_id ?? null
      if (hit?.unit && !x.unit) next.unit = hit.unit
    }
    return next
  }))
  const peopleBad = people.trim() !== '' && !/^\d{1,3}$/.test(people.trim())
  const lineBad = lines.some((l) => (l.item.trim() || l.qty.trim()) && (!l.item.trim() || !/^\d+(\.\d+)?$/.test(l.qty.trim().replace(/,/g, '')) || Number(l.qty.replace(/,/g, '')) <= 0))
  const canSave = work.trim().length > 0 && !peopleBad && !lineBad && !pending

  function save() {
    setError(null)
    start(async () => {
      const res = await saveSiteReport({
        project_id: projectId, date: day, work_done: work, people_on_site: people, tomorrow_plan: plan, holdup,
        photo_ids: photos.map((p) => p.id),
        materials: lines.filter((l) => l.item.trim() || l.qty.trim()).map((l) => ({ kind: l.kind, item: l.item.trim(), qty: l.qty.trim(), unit: l.unit.trim(), product_id: l.product_id })),
      })
      if ('error' in res) { setError(res.error); toast.error(res.error); return }
      toast.success(existing ? 'Report updated' : 'Report sent')
      router.push(isToday ? `/sites/${projectId}` : `/sites/${projectId}?day=${day}`)
      router.refresh()
    })
  }

  return (
    <div className="flex flex-col gap-5">
      {existing && (
        <p className="rounded-md bg-muted px-3 py-2 text-sm">You already sent a report for this site {isToday ? 'today' : 'on this day'}. Saving again replaces it.</p>
      )}

      <div className="flex flex-col gap-1.5">
        <Label htmlFor="work">What was done on site <span className="text-red-700">*</span></Label>
        <Textarea id="work" value={work} onChange={(e) => setWork(e.target.value)} rows={4} maxLength={2000}
          placeholder="e.g. FCU hanging done on floor 3 east wing (24 of 40). Chilled-water header welding at the plant room." />
      </div>

      <div className="flex flex-col gap-1.5">
        <Label htmlFor="people">People on site today</Label>
        <Input id="people" inputMode="numeric" value={people} onChange={(e) => setPeople(e.target.value)} className="w-28" placeholder="e.g. 8" aria-invalid={peopleBad} />
        <p className={cn('text-xs', peopleBad ? 'text-red-700' : 'text-muted-foreground')}>
          {peopleBad ? 'A whole number, 0 to 500.' : 'Optional. Your own team and subcontractor workers together.'}
        </p>
      </div>

      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-sm font-medium">Material</legend>
        {lines.length === 0 && <p className="text-xs text-muted-foreground">Add what arrived at site today and what was used.</p>}
        <datalist id="site-items">{items.map((i) => <option key={i.item} value={i.item} />)}</datalist>
        {lines.map((l) => (
          <div key={l.key} className="flex flex-col gap-2 rounded-lg border p-2 sm:flex-row sm:items-center">
            <div className="inline-flex shrink-0 rounded-md border p-0.5 text-xs" role="group" aria-label="Received or used">
              {(['received', 'used'] as const).map((k) => (
                <button key={k} type="button" onClick={() => set(l.key, { kind: k })}
                  className={cn('rounded px-2 py-1', l.kind === k ? 'bg-primary text-primary-foreground' : 'text-muted-foreground')}>
                  {k === 'received' ? 'Received' : 'Used'}
                </button>
              ))}
            </div>
            <Input list="site-items" value={l.item} onChange={(e) => set(l.key, { item: e.target.value })} placeholder="Item" className="min-w-0 flex-1" aria-label="Item" />
            <div className="flex items-center gap-2">
              <Input inputMode="decimal" value={l.qty} onChange={(e) => set(l.key, { qty: e.target.value })} placeholder="Qty" className="w-24" aria-label="Quantity" />
              <Input value={l.unit} onChange={(e) => set(l.key, { unit: e.target.value })} placeholder="Unit" className="w-20" aria-label="Unit" maxLength={20} />
              <button type="button" onClick={() => setLines((x) => x.filter((y) => y.key !== l.key))} className="rounded p-1 text-muted-foreground hover:bg-muted" aria-label="Remove line">
                <X className="size-4" />
              </button>
            </div>
          </div>
        ))}
        {lineBad && <p className="text-xs text-red-700">Each material line needs an item and a quantity above 0.</p>}
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" size="sm" onClick={() => add('received')}><Plus className="size-4" /> Material received</Button>
          <Button type="button" variant="outline" size="sm" onClick={() => add('used')}><Plus className="size-4" /> Material used</Button>
        </div>
      </fieldset>

      <div className="flex flex-col gap-1.5">
        <Label htmlFor="holdup">Hold-ups</Label>
        {blocks.length > 0 && (
          <div className="rounded-md bg-red-50/60 px-2 py-1.5">
            <p className="mb-1 text-xs text-muted-foreground">Already marked blocked on this project:</p>
            <BlockList blocks={blocks} compact />
          </div>
        )}
        <Textarea id="holdup" value={holdup} onChange={(e) => setHoldup(e.target.value)} rows={2} maxLength={1000}
          placeholder="Anything that stopped or slowed work — material, drawings, the customer, labour, power…" />
        <p className="text-xs text-muted-foreground">
          To hold a stage until it’s sorted, mark it blocked on the <Link href={`/projects/${projectId}`} className="text-primary hover:underline">project</Link> — the person it waits on is told.
        </p>
      </div>

      <div className="flex flex-col gap-1.5">
        <Label htmlFor="plan">Plan for tomorrow</Label>
        <Textarea id="plan" value={plan} onChange={(e) => setPlan(e.target.value)} rows={2} maxLength={1000} placeholder="e.g. Start insulation on floor 3; pressure test riser 2." />
      </div>

      <div className="flex flex-col gap-2">
        <Label>Photos</Label>
        {photos.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {photos.map((p) => (
              <div key={p.id} className="relative size-20 overflow-hidden rounded-md border bg-muted">
                {p.url
                  // eslint-disable-next-line @next/next/no-img-element
                  ? <img src={p.url} alt={p.title ?? 'Site photo'} className="size-full object-cover" />
                  : <span className="flex size-full items-center justify-center p-1 text-center text-[10px] text-muted-foreground">{p.title ?? 'Photo'}</span>}
                <button type="button" onClick={() => setPhotos((x) => x.filter((y) => y.id !== p.id))}
                  className="absolute right-0.5 top-0.5 rounded-full bg-background/90 p-0.5" aria-label="Remove photo">
                  <X className="size-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}
        {photos.length < 12 && (
          <AttachmentUploadButton tenantId={tenantId} entityType="project" entityId={projectId} kind="photo" label="Add photo" size="sm"
            className="self-start" metadata={{ site_report: true, report_date: day }}
            onUploaded={(a, file) => setPhotos((x) => [...x, { id: a.id, url: URL.createObjectURL(file), title: a.title }])} />
        )}
      </div>

      {error && <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p>}
      <div className="flex items-center gap-3 border-t pt-4">
        <Button onClick={save} disabled={!canSave}>
          {pending && <Loader2 className="size-4 animate-spin" />}{existing ? 'Save changes' : 'Send report'}
        </Button>
        <span className="text-xs text-muted-foreground">{projectName}</span>
      </div>
    </div>
  )
}
