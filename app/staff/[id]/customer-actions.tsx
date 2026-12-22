'use client'
// Capability: Platform (tenancy) — PLAT-031/032: change a customer's
// products, extend or end a trial, pause/resume, re-send the owner's invite.
import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { PRODUCTS, type ProductKey } from '@/lib/products/catalog'
import { convertToCustomer, extendTrial, resendOwnerInvite, setLocked, setProducts } from '@/lib/actions/staff-customers'
import { InviteResult } from '@/components/staff/invite-result'
import type { CustomerOwner } from '@/lib/staff/customers'

export function ProductsCard({ tenantId, current }: { tenantId: string; current: ProductKey[] | null }) {
  const router = useRouter()
  const [sel, setSel] = useState<Set<ProductKey>>(new Set(current ?? PRODUCTS.map((p) => p.key)))
  const [busy, start] = useTransition()
  const changed = JSON.stringify(Array.from(sel).sort()) !== JSON.stringify((current ?? PRODUCTS.map((p) => p.key)).slice().sort())
  const toggle = (k: ProductKey) => { const n = new Set(sel); if (n.has(k)) n.delete(k); else n.add(k); setSel(n) }
  return (
    <Card>
      <CardHeader><CardTitle className="text-base">Products</CardTitle></CardHeader>
      <CardContent className="flex flex-col gap-3">
        {current === null && <p className="text-xs text-muted-foreground">This company has every product (set up before products existed). Saving a selection limits its menu.</p>}
        <div className="grid gap-2 sm:grid-cols-2">
          {PRODUCTS.map((p) => (
            <label key={p.key} className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={sel.has(p.key)} onChange={() => toggle(p.key)} className="size-4 accent-[var(--primary)]" />
              {p.label}
            </label>
          ))}
        </div>
        <div>
          <Button size="sm" disabled={!changed || sel.size === 0 || busy} onClick={() => start(async () => {
            const r = await setProducts(tenantId, Array.from(sel))
            if ('error' in r) { toast.error(r.error); return }
            toast.success('Products saved — their menu and Settings now follow them')
            router.refresh()
          })}>{busy ? 'Saving…' : 'Save products'}</Button>
        </div>
      </CardContent>
    </Card>
  )
}

export function AccessCard({ tenantId, company, accountType, trialLocked, manualLocked }: {
  tenantId: string; company: string; accountType: 'trial' | 'customer'; trialLocked: boolean; manualLocked: boolean
}) {
  const router = useRouter()
  const [days, setDays] = useState('7')
  const [busy, start] = useTransition()
  const n = Number(days)
  const run = (fn: () => Promise<{ error: string } | object>, ok: string) => start(async () => {
    const r = await fn()
    if ('error' in r) { toast.error((r as { error: string }).error); return }
    toast.success(ok)
    router.refresh()
  })
  return (
    <Card>
      <CardHeader><CardTitle className="text-base">Trial and access</CardTitle></CardHeader>
      <CardContent className="flex flex-col gap-4">
        <div className="flex flex-wrap items-end gap-2">
          <div className="grid gap-1.5">
            <label htmlFor="ext-days" className="text-sm font-medium">{accountType === 'trial' ? 'Extend the trial by' : 'Start a trial of'}</label>
            <div className="flex items-center gap-2">
              <Input id="ext-days" type="number" min={1} max={90} value={days} onChange={(e) => setDays(e.target.value)} className="w-24 tabular-nums" />
              <span className="text-sm text-muted-foreground">days</span>
            </div>
          </div>
          <Button size="sm" variant="outline" disabled={busy || !Number.isInteger(n) || n < 1 || n > 90}
            onClick={() => run(() => extendTrial(tenantId, n), trialLocked ? 'Trial extended — sign-in is open again' : 'Trial extended')}>
            {accountType === 'trial' ? 'Extend trial' : 'Start trial'}
          </Button>
        </div>
        {accountType === 'trial' && (
          <div className="flex flex-wrap items-center gap-3">
            <Button size="sm" disabled={busy} onClick={() => {
              if (!confirm(`Switch ${company} to a customer? The trial end date is removed${trialLocked ? ' and sign-in opens again' : ''}.`)) return
              run(() => convertToCustomer(tenantId), `${company} is now a customer`)
            }}>Switch to customer</Button>
            <span className="text-xs text-muted-foreground">No end date; nothing is charged automatically.</span>
          </div>
        )}
        <div className="flex flex-wrap items-center gap-3 border-t pt-4">
          {manualLocked ? (
            <Button size="sm" variant="outline" disabled={busy} onClick={() => run(() => setLocked(tenantId, false), 'Sign-in is open again')}>Resume access</Button>
          ) : (
            <Button size="sm" variant="outline" disabled={busy || trialLocked} onClick={() => {
              if (!confirm(`Pause ${company}? Nobody there can sign in until you resume it. Their data is kept.`)) return
              run(() => setLocked(tenantId, true), `${company} is paused`)
            }}>Pause access</Button>
          )}
          <span className="text-xs text-muted-foreground">Pausing locks sign-in for everyone at the company; data is kept.</span>
        </div>
      </CardContent>
    </Card>
  )
}

export function OwnerInvite({ tenantId, owner }: { tenantId: string; owner: CustomerOwner }) {
  const [busy, start] = useTransition()
  const [result, setResult] = useState<{ emailSent: boolean; link?: string; emailError?: string } | null>(null)
  if (owner.signedIn) return <span className="text-xs text-emerald-700">Signed in</span>
  return (
    <div className="flex flex-col gap-2">
      <div>
        <Button size="sm" variant="outline" disabled={busy} onClick={() => start(async () => {
          const r = await resendOwnerInvite(tenantId, owner.id)
          if ('error' in r) { toast.error(r.error); return }
          setResult({ emailSent: r.email_sent, link: r.setup_link, emailError: r.email_error })
        })}>{busy ? 'Sending…' : 'Send a new invite'}</Button>
      </div>
      {result && owner.email && <InviteResult email={owner.email} emailSent={result.emailSent} link={result.link} emailError={result.emailError} />}
    </div>
  )
}
