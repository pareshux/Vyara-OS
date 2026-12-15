'use client'
import { useMemo, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { GST_INVOICE_MAX, templateProblem } from '@/lib/codes/templates'
import { renderCode } from '@/lib/tenants/render-code'
import { saveNumbering } from '@/lib/actions/company-settings'

type Row = {
  kind: string
  label: string
  group: string
  template: string
  isDefault: boolean
  next: string | null
}

export function NumberingForm({ rows, canEdit }: { rows: Row[]; canEdit: boolean }) {
  const router = useRouter()
  const [tpl, setTpl] = useState<Record<string, string>>(() => Object.fromEntries(rows.map((r) => [r.kind, r.template])))
  const [busy, start] = useTransition()

  const changed = useMemo(
    () => Object.fromEntries(rows.filter((r) => tpl[r.kind].trim() !== r.template).map((r) => [r.kind, tpl[r.kind].trim()])),
    [rows, tpl],
  )
  const problems = useMemo(() => {
    const out: Record<string, string> = {}
    for (const r of rows) {
      const p = templateProblem(tpl[r.kind])
      if (p) out[r.kind] = p
      else if (r.kind === 'invoice' && renderCode(tpl[r.kind], 1).length > GST_INVOICE_MAX) {
        out[r.kind] = `GST allows ${GST_INVOICE_MAX} characters at most.`
      }
    }
    return out
  }, [rows, tpl])

  function save() {
    start(async () => {
      const r = await saveNumbering(changed)
      if ('error' in r) toast.error(r.error)
      else { toast.success('Numbering saved'); router.refresh() }
    })
  }

  const groups = [...new Set(rows.map((r) => r.group))]
  const nChanged = Object.keys(changed).length

  return (
    <div className="flex flex-col gap-4">
      <p className="text-xs text-muted-foreground">
        Parts you can use: <code className="font-mono">{'{fy}'}</code> 2026-27 ·{' '}
        <code className="font-mono">{'{fyy}'}</code> 26-27 · <code className="font-mono">{'{yyyy}'}</code> ·{' '}
        <code className="font-mono">{'{yy}'}</code> · <code className="font-mono">{'{mm}'}</code> · and one running
        number <code className="font-mono">{'{nnnn}'}</code> (or <code className="font-mono">{'{nnn}'}</code> /{' '}
        <code className="font-mono">{'{nnnnn}'}</code>). Changing a pattern starts a new count from 1, unless numbers
        in that pattern already exist — then it carries on after the highest.
      </p>
      {groups.map((g) => (
        <div key={g} className="flex flex-col gap-1">
          <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{g}</p>
          <div className="divide-y rounded-lg border">
            {rows.filter((r) => r.group === g).map((r) => {
              const edited = tpl[r.kind].trim() !== r.template
              const problem = problems[r.kind]
              return (
                <div key={r.kind} className="grid gap-2 p-3 sm:grid-cols-[minmax(0,10rem)_minmax(0,1fr)_minmax(0,11rem)] sm:items-center">
                  <div className="text-sm font-medium">{r.label}</div>
                  <div className="flex flex-col gap-1">
                    <Input
                      aria-label={`${r.label} pattern`}
                      className="font-mono h-8"
                      value={tpl[r.kind]}
                      onChange={(e) => setTpl((p) => ({ ...p, [r.kind]: e.target.value }))}
                      disabled={!canEdit || busy}
                    />
                    {problem && <p className="text-xs text-destructive">{problem}</p>}
                  </div>
                  <div className="text-xs text-muted-foreground tabular-nums">
                    {problem ? '—' : edited
                      ? <>Looks like <span className="font-mono text-foreground">{renderCode(tpl[r.kind], 1)}</span></>
                      : r.next
                        ? <>Next: <span className="font-mono text-foreground">{r.next}</span></>
                        : <>Looks like <span className="font-mono text-foreground">{renderCode(tpl[r.kind], 1)}</span></>}
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      ))}
      {canEdit ? (
        <div className="flex items-center gap-3">
          <Button onClick={save} disabled={busy || nChanged === 0 || Object.keys(problems).length > 0}>
            {nChanged ? `Save ${nChanged} change${nChanged > 1 ? 's' : ''}` : 'Save numbering'}
          </Button>
          {nChanged > 0 && (
            <Button variant="ghost" disabled={busy}
              onClick={() => setTpl(Object.fromEntries(rows.map((r) => [r.kind, r.template])))}>
              Undo changes
            </Button>
          )}
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">Only the owner can change numbering.</p>
      )}
    </div>
  )
}
