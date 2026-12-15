'use client'
// Capability: Platform (notifications) — STAB-16: edit response-time targets.
import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { saveTargets } from '@/lib/actions/alerts'
import { TARGET_DEFAULTS, TARGET_GROUPS, validTarget, type TargetKey } from '@/lib/escalation/targets'

export function TargetsForm({ initial, canEdit }: { initial: Record<TargetKey, number>; canEdit: boolean }) {
  const router = useRouter()
  const [busy, start] = useTransition()
  const [vals, setVals] = useState<Record<TargetKey, string>>(
    Object.fromEntries(Object.entries(initial).map(([k, v]) => [k, String(v)])) as Record<TargetKey, string>)
  const bad = (Object.keys(vals) as TargetKey[]).filter((k) => !validTarget(Number(vals[k])) || vals[k].trim() === '')
  const save = () => start(async () => {
    const r = await saveTargets(Object.fromEntries(Object.entries(vals).map(([k, v]) => [k, Number(v)])))
    if ('error' in r) toast.error(r.error); else { toast.success('Response times saved'); router.refresh() }
  })
  return (
    <div className="flex flex-col gap-4">
      {TARGET_GROUPS.map((g) => (
        <Card key={g.title}>
          <CardHeader className="pb-2"><CardTitle className="text-base">{g.title}</CardTitle></CardHeader>
          <CardContent className="flex flex-col gap-2 text-sm">
            {g.note && <p className="text-xs text-muted-foreground">{g.note}</p>}
            <ul className="divide-y rounded-md border">
              {g.rows.map((r) => (
                <li key={r.key} className="flex flex-wrap items-center gap-3 px-3 py-2">
                  <label htmlFor={`t-${r.key}`} className="flex-1 min-w-48">{r.label}</label>
                  <Input id={`t-${r.key}`} inputMode="decimal" value={vals[r.key]} disabled={!canEdit || busy}
                    onChange={(e) => setVals({ ...vals, [r.key]: e.target.value })}
                    aria-invalid={bad.includes(r.key)}
                    className="h-8 w-20 text-right tabular-nums" />
                  <span className="w-24 text-xs text-muted-foreground">{r.unit}</span>
                  {Number(vals[r.key]) !== TARGET_DEFAULTS[r.key] && (
                    <span className="text-xs text-muted-foreground">default {TARGET_DEFAULTS[r.key]}</span>
                  )}
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      ))}
      {canEdit ? (
        <div className="flex flex-wrap items-center gap-2">
          <Button onClick={save} disabled={busy || bad.length > 0}>Save response times</Button>
          {bad.length > 0 && <span className="text-xs text-destructive">Use whole or half numbers from 0 to 365.</span>}
        </div>
      ) : <p className="text-xs text-muted-foreground">Only the owner can change these.</p>}
    </div>
  )
}
