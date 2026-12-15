'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Archive, Plus, RotateCcw, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent } from '@/components/ui/card'
import { addUnit, deleteUnit, setUnitActive, type Unit } from '@/lib/actions/units'

export function UnitsEditor({ units, canEdit }: { units: Unit[]; canEdit: boolean }) {
  const router = useRouter()
  const [code, setCode] = useState('')
  const [busy, start] = useTransition()
  const run = (fn: () => Promise<{ error?: string } | { success: true }>, ok: string) => start(async () => {
    const r = await fn() as { error?: string }
    if (r.error) { toast.error(r.error); return }
    toast.success(ok); router.refresh()
  })
  return (
    <div className="flex flex-col gap-3">
      {canEdit && (
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); const c = code; run(async () => { const r = await addUnit(c); if (!('error' in r)) setCode(''); return r }, `${c.trim()} added`) }}>
          <Input value={code} onChange={(e) => setCode(e.target.value)} placeholder="New unit, e.g. bag, set, ltr, mtr" className="h-8 w-64" maxLength={20} aria-label="New unit" />
          <Button size="sm" type="submit" disabled={busy || !code.trim()}><Plus className="size-3.5" /> Add unit</Button>
        </form>
      )}
      <Card>
        <CardContent className="p-0">
          <ul className="divide-y divide-border">
            {units.map((u) => (
              <li key={u.id} className="flex items-center gap-3 px-4 py-2">
                <span className={u.is_active ? 'font-mono text-sm' : 'font-mono text-sm text-muted-foreground line-through'}>{u.code}</span>
                {!u.is_active && <Badge variant="outline">Retired</Badge>}
                <span className="text-xs text-muted-foreground tabular-nums">{u.products} product{u.products === 1 ? '' : 's'}</span>
                <span className="flex-1" />
                {canEdit && (u.is_active
                  ? <Button size="icon-xs" variant="ghost" aria-label={`Retire ${u.code}`} disabled={busy} onClick={() => run(() => setUnitActive(u.id, false), `${u.code} retired`)}><Archive /></Button>
                  : <Button size="xs" variant="ghost" disabled={busy} onClick={() => run(() => setUnitActive(u.id, true), `${u.code} is back`)}><RotateCcw /> Bring back</Button>)}
                {canEdit && u.products === 0 && (
                  <Button size="icon-xs" variant="ghost" aria-label={`Delete ${u.code}`} disabled={busy} onClick={() => run(() => deleteUnit(u.id), `${u.code} deleted`)}><Trash2 /></Button>
                )}
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>
      {!canEdit && <p className="text-xs text-muted-foreground">Only an owner changes units.</p>}
    </div>
  )
}
