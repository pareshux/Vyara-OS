'use client'

// STAB-17b: add a customer, architect, contractor… straight from Firms.

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog'
import { createFirm } from '@/lib/actions/contacts'
import { GST_STATES } from '@/lib/gst/states'

export function NewFirmButton({ types }: { types: Array<{ code: string; label: string }> }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [busy, start] = useTransition()
  const blank = { name: '', type: types.find((t) => t.code === 'customer')?.code ?? types[0]?.code ?? 'other', city: '', state: '', gstin: '', phone: '', email: '' }
  const [f, setF] = useState(blank)
  const set = (k: keyof typeof f, v: string) => setF((x) => ({ ...x, [k]: v }))

  function save() {
    start(async () => {
      const r = await createFirm({ name: f.name, type: f.type, city: f.city, state: f.state, gstin: f.gstin, phone: f.phone, email: f.email })
      if ('error' in r) { toast.error(r.error); return }
      toast.success(`${f.name.trim()} added`)
      setOpen(false); setF(blank)
      router.push(`/customers/${r.id}`)
    })
  }

  return (
    <>
      <Button size="sm" onClick={() => setOpen(true)}><Plus className="size-3.5" /> New firm</Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader><DialogTitle>New firm</DialogTitle></DialogHeader>
          <form className="grid grid-cols-2 gap-3" onSubmit={(e) => { e.preventDefault(); save() }}>
            <div className="col-span-2 flex flex-col gap-1">
              <Label htmlFor="nf-name">Name</Label>
              <Input id="nf-name" value={f.name} onChange={(e) => set('name', e.target.value)} maxLength={200} required />
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="nf-type">Type</Label>
              <select id="nf-type" className="h-9 rounded-md border border-input bg-transparent px-2 text-sm" value={f.type} onChange={(e) => set('type', e.target.value)}>
                {types.map((t) => <option key={t.code} value={t.code}>{t.label}</option>)}
              </select>
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="nf-gstin">GSTIN (optional)</Label>
              <Input id="nf-gstin" value={f.gstin} onChange={(e) => set('gstin', e.target.value.toUpperCase())} maxLength={15} placeholder="24AABCS1234F1Z5" />
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="nf-city">City</Label>
              <Input id="nf-city" value={f.city} onChange={(e) => set('city', e.target.value)} maxLength={80} />
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="nf-state">State</Label>
              <select id="nf-state" className="h-9 rounded-md border border-input bg-transparent px-2 text-sm" value={f.state} onChange={(e) => set('state', e.target.value)}>
                <option value="">{f.gstin.length >= 2 ? 'From the GSTIN' : '—'}</option>
                {GST_STATES.map((s) => <option key={s.code} value={s.name}>{s.name}</option>)}
              </select>
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="nf-phone">Phone</Label>
              <Input id="nf-phone" value={f.phone} onChange={(e) => set('phone', e.target.value)} maxLength={20} inputMode="tel" />
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="nf-email">Email</Label>
              <Input id="nf-email" type="email" value={f.email} onChange={(e) => set('email', e.target.value)} maxLength={120} />
            </div>
            <DialogFooter className="col-span-2">
              <Button type="button" variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
              <Button type="submit" disabled={busy || f.name.trim().length < 2}>{busy ? 'Saving…' : 'Add firm'}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  )
}
