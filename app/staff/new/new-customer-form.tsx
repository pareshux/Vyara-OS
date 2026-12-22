'use client'
// Capability: Platform (tenancy) — PLAT-031/032: create a customer company,
// choose its products, trial or customer, and invite the owner.
import { useState, useTransition } from 'react'
import Link from 'next/link'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { PRODUCTS, type ProductKey } from '@/lib/products/catalog'
import { createCustomer } from '@/lib/actions/staff-customers'
import { InviteResult } from '@/components/staff/invite-result'

type Done = { tenantId: string; company: string; email: string; emailSent: boolean; link?: string; emailError?: string }

export function NewCustomerForm() {
  const [company, setCompany] = useState('')
  const [firstName, setFirstName] = useState('')
  const [lastName, setLastName] = useState('')
  const [email, setEmail] = useState('')
  const [phone, setPhone] = useState('')
  const [products, setProducts] = useState<Set<ProductKey>>(new Set(['site']))
  const [accountType, setAccountType] = useState<'trial' | 'customer'>('trial')
  const [days, setDays] = useState('7')
  const [pack, setPack] = useState<'hvac' | 'generic' | 'none'>('hvac')
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<Done | null>(null)
  const [busy, start] = useTransition()

  const toggle = (k: ProductKey) => { const n = new Set(products); if (n.has(k)) n.delete(k); else n.add(k); setProducts(n) }
  const daysNum = Number(days)
  const ready = company.trim().length >= 2 && firstName.trim() && /\S+@\S+\.\S+/.test(email) && products.size > 0
    && (accountType === 'customer' || (Number.isInteger(daysNum) && daysNum >= 1 && daysNum <= 90))

  function submit(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    start(async () => {
      const r = await createCustomer({
        company, firstName, lastName, email, phone,
        products: Array.from(products), accountType, trialDays: daysNum, starterPack: pack,
      })
      if ('error' in r) { setError(r.error); return }
      setDone({ tenantId: r.tenant_id, company: company.trim(), email: email.trim().toLowerCase(), emailSent: r.email_sent, link: r.setup_link, emailError: r.email_error })
    })
  }

  if (done) {
    return (
      <Card>
        <CardHeader><CardTitle>{done.company} is set up</CardTitle></CardHeader>
        <CardContent className="flex flex-col gap-4">
          <InviteResult email={done.email} emailSent={done.emailSent} link={done.link} emailError={done.emailError} />
          <div className="flex flex-wrap gap-2">
            <Link href={`/staff/${done.tenantId}`} className="inline-flex h-9 items-center rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary/90">Open {done.company}</Link>
            <Link href="/staff" className="inline-flex h-9 items-center rounded-md border px-4 text-sm hover:bg-muted">All customers</Link>
          </div>
        </CardContent>
      </Card>
    )
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      <Card>
        <CardHeader><CardTitle className="text-base">Company and owner</CardTitle></CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2">
          <div className="grid gap-1.5 sm:col-span-2">
            <Label htmlFor="c-name">Company name</Label>
            <Input id="c-name" value={company} onChange={(e) => setCompany(e.target.value)} placeholder="e.g. Shree Aircon Engineers Pvt Ltd" required />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="c-first">Owner&rsquo;s first name</Label>
            <Input id="c-first" value={firstName} onChange={(e) => setFirstName(e.target.value)} required />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="c-last">Last name</Label>
            <Input id="c-last" value={lastName} onChange={(e) => setLastName(e.target.value)} />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="c-email">Owner&rsquo;s email</Label>
            <Input id="c-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
            <p className="text-xs text-muted-foreground">The invite goes here. They fill in their details and choose a password.</p>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="c-phone">Mobile <span className="font-normal text-muted-foreground">(optional)</span></Label>
            <Input id="c-phone" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="98xxxxxxxx" />
            <p className="text-xs text-muted-foreground">They can fill or correct it when they sign up.</p>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle className="text-base">Products</CardTitle></CardHeader>
        <CardContent className="grid gap-2 sm:grid-cols-2">
          {PRODUCTS.map((p) => (
            <label key={p.key} className={`flex cursor-pointer gap-3 rounded-lg border p-3 ${products.has(p.key) ? 'border-primary bg-primary/5' : 'hover:bg-muted/40'}`}>
              <input type="checkbox" checked={products.has(p.key)} onChange={() => toggle(p.key)} className="mt-0.5 size-4 accent-[var(--primary)]" />
              <span>
                <span className="block text-sm font-medium">{p.label}</span>
                <span className="block text-xs text-muted-foreground">{p.blurb}</span>
              </span>
            </label>
          ))}
          <p className="text-xs text-muted-foreground sm:col-span-2">Only these products show in their menu and Settings. You can change this later.</p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle className="text-base">Trial or customer</CardTitle></CardHeader>
        <CardContent className="flex flex-col gap-4">
          <div className="grid gap-2 sm:grid-cols-2">
            {([
              ['trial', 'Trial', 'Sign-in locks automatically when it ends, and the owner and Mindbox get an email. Data is kept.'],
              ['customer', 'Onboarding customer', 'No end date.'],
            ] as const).map(([v, label, hint]) => (
              <label key={v} className={`flex cursor-pointer gap-3 rounded-lg border p-3 ${accountType === v ? 'border-primary bg-primary/5' : 'hover:bg-muted/40'}`}>
                <input type="radio" name="acct" checked={accountType === v} onChange={() => setAccountType(v)} className="mt-0.5 size-4 accent-[var(--primary)]" />
                <span>
                  <span className="block text-sm font-medium">{label}</span>
                  <span className="block text-xs text-muted-foreground">{hint}</span>
                </span>
              </label>
            ))}
          </div>
          {accountType === 'trial' && (
            <div className="grid max-w-xs gap-1.5">
              <Label htmlFor="c-days">Trial length (days)</Label>
              <Input id="c-days" type="number" min={1} max={90} value={days} onChange={(e) => setDays(e.target.value)} className="tabular-nums" />
              <p className="text-xs text-muted-foreground">Ends at 11:59 pm India time on the last day.</p>
            </div>
          )}
          <div className="grid max-w-xs gap-1.5">
            <Label htmlFor="c-pack">Starter setup</Label>
            <select id="c-pack" value={pack} onChange={(e) => setPack(e.target.value as typeof pack)} className="h-9 rounded-md border bg-background px-3 text-sm">
              <option value="hvac">HVAC / MEP contractor</option>
              <option value="generic">General</option>
              <option value="none">None — empty company</option>
            </select>
            <p className="text-xs text-muted-foreground">Project stages, departments, units and lists to start with. The owner can change them.</p>
          </div>
        </CardContent>
      </Card>

      {error && <p className="rounded-lg border border-destructive/20 bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</p>}
      <div>
        <Button type="submit" disabled={!ready || busy}>{busy ? 'Setting up…' : 'Create and send invite'}</Button>
      </div>
    </form>
  )
}
