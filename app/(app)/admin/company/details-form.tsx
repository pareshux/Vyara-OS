'use client'
import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { saveCompanyDetails } from '@/lib/actions/company-settings'
import { GST_STATES, gstinProblem } from '@/lib/gst/states'

type Details = {
  name: string; gstin: string; pan: string; address: string; city: string
  pincode: string; state_code: string; phone: string; email: string; quote_terms: string
}

export function CompanyDetailsForm({ initial, canEdit }: { initial: Details; canEdit: boolean }) {
  const router = useRouter()
  const [d, setD] = useState<Details>(initial)
  const [busy, start] = useTransition()
  const set = (k: keyof Details) => (v: string) => setD((p) => ({ ...p, [k]: v }))

  const gstinHint = d.gstin.trim().length === 15 ? gstinProblem(d.gstin.toUpperCase(), d.state_code || null) : null

  function onGstin(v: string) {
    const g = v.toUpperCase().replace(/\s/g, '')
    setD((p) => ({
      ...p,
      gstin: g,
      // The first two digits are the state; fill it in if not chosen yet.
      state_code: p.state_code || (GST_STATES.some((s) => s.code === g.slice(0, 2)) ? g.slice(0, 2) : ''),
      pan: p.pan || (g.length >= 12 ? g.slice(2, 12) : ''),
    }))
  }

  function save() {
    start(async () => {
      const r = await saveCompanyDetails(d)
      if ('error' in r) toast.error(r.error)
      else { toast.success('Company details saved'); router.refresh() }
    })
  }

  const off = !canEdit || busy
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <div className="flex flex-col gap-1.5 sm:col-span-2">
        <Label htmlFor="c-name">Legal name *</Label>
        <Input id="c-name" value={d.name} onChange={(e) => set('name')(e.target.value)} disabled={off} />
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="c-gstin">GSTIN</Label>
        <Input id="c-gstin" className="font-mono" maxLength={15} value={d.gstin}
          onChange={(e) => onGstin(e.target.value)} disabled={off} placeholder="24AABCV1234F1Z5" />
        {gstinHint && <p className="text-xs text-destructive">{gstinHint}</p>}
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="c-pan">PAN</Label>
        <Input id="c-pan" className="font-mono" maxLength={10} value={d.pan}
          onChange={(e) => set('pan')(e.target.value.toUpperCase())} disabled={off} />
      </div>
      <div className="flex flex-col gap-1.5 sm:col-span-2">
        <Label htmlFor="c-addr">Registered address</Label>
        <Textarea id="c-addr" rows={2} value={d.address} onChange={(e) => set('address')(e.target.value)} disabled={off} />
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="c-city">City</Label>
        <Input id="c-city" value={d.city} onChange={(e) => set('city')(e.target.value)} disabled={off} />
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="c-pin">PIN code</Label>
        <Input id="c-pin" inputMode="numeric" maxLength={6} value={d.pincode}
          onChange={(e) => set('pincode')(e.target.value.replace(/\D/g, ''))} disabled={off} />
      </div>
      <div className="flex flex-col gap-1.5">
        <Label>State *</Label>
        <Select value={d.state_code || undefined} onValueChange={set('state_code')} disabled={off}>
          <SelectTrigger className="w-full"><SelectValue placeholder="Choose state…" /></SelectTrigger>
          <SelectContent>
            {GST_STATES.map((s) => (
              <SelectItem key={s.code} value={s.code}>{s.name} ({s.code})</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="c-phone">Phone</Label>
        <Input id="c-phone" value={d.phone} onChange={(e) => set('phone')(e.target.value)} disabled={off} />
      </div>
      <div className="flex flex-col gap-1.5 sm:col-span-2">
        <Label htmlFor="c-email">Email for documents</Label>
        <Input id="c-email" type="email" value={d.email} onChange={(e) => set('email')(e.target.value)} disabled={off} />
      </div>
      <div className="flex flex-col gap-1.5 sm:col-span-2">
        <Label htmlFor="c-terms">Terms printed on quotes</Label>
        <Textarea id="c-terms" rows={5} value={d.quote_terms} onChange={(e) => set('quote_terms')(e.target.value)} disabled={off}
          placeholder={'One per line, e.g.\nPrices exclusive of GST.\n50% advance with order, balance before dispatch.\nDelivery 3–4 weeks from order.'} />
        <p className="text-xs text-muted-foreground">Blank: quotes print a short general set.</p>
      </div>
      <div className="sm:col-span-2">
        {canEdit
          ? <Button onClick={save} disabled={busy}>Save company details</Button>
          : <p className="text-xs text-muted-foreground">Only the owner can change these.</p>}
      </div>
    </div>
  )
}
