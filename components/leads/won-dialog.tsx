'use client'

// STAB-17b: one "mark as won" dialog for the lead page and for winning a
// lead's quote. It makes sure the project gets a customer (the lead's firm,
// an existing one, or a new one named here) and says what will happen to
// the contact person and the accepted quote.

import { useEffect, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog'
import { getWonDialogData, markLeadWon } from '@/lib/actions/leads'

type Data = Exclude<Awaited<ReturnType<typeof getWonDialogData>>, { error: string }>

export function LeadWonDialog({
  leadId, open, onOpenChange, quoteId, title, onDone,
}: {
  leadId: string
  open: boolean
  onOpenChange: (v: boolean) => void
  /** When winning from a quote: that quote is the won one. */
  quoteId?: string
  title?: string
  onDone?: (projectId: string | null) => void
}) {
  const router = useRouter()
  const [data, setData] = useState<Data | null>(null)
  const [mode, setMode] = useState<'new' | 'existing'>('new')
  const [firmId, setFirmId] = useState('')
  const [name, setName] = useState('')
  const [type, setType] = useState('customer')
  const [remark, setRemark] = useState('')
  const [busy, start] = useTransition()

  useEffect(() => {
    if (!open) return
    let live = true
    getWonDialogData(leadId).then((r) => {
      if (!live) return
      if ('error' in r) { toast.error(r.error); onOpenChange(false); return }
      setData(r)
      setName(r.suggestedName)
      setMode('new')
    })
    return () => { live = false }
    // Load once each time the dialog opens (onOpenChange changes every render).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, leadId])

  function confirm() {
    if (!data) return
    const customer = data.firm ? undefined
      : mode === 'existing' ? { firm_id: firmId } : { new_firm_name: name, new_firm_type: type }
    if (!data.firm && mode === 'existing' && !firmId) { toast.error('Pick the customer'); return }
    if (!data.firm && mode === 'new' && !name.trim()) { toast.error('Type the customer’s company name'); return }
    start(async () => {
      const r = await markLeadWon(leadId, { remark: remark.trim() || undefined, create_project: true, customer, quote_id: quoteId ?? null })
      if ('error' in r) { toast.error(r.error); return }
      toast.success(r.project_id ? `Won — project created at ${r.stage_label}` : 'Won')
      onOpenChange(false)
      if (onDone) onDone(r.project_id)
      else router.refresh()
    })
  }

  const quote = data?.acceptedQuote
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader><DialogTitle>{title ?? 'Mark lead won'}</DialogTitle></DialogHeader>
        {!data ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : (
          <div className="flex flex-col gap-3 text-sm">
            {data.firm ? (
              <p>Customer: <span className="font-medium">{data.firm.name}</span></p>
            ) : (
              <div className="flex flex-col gap-2">
                <Label>Who is the customer?</Label>
                <div className="flex gap-2">
                  <Button type="button" size="sm" variant={mode === 'new' ? 'default' : 'outline'} onClick={() => setMode('new')}>New customer</Button>
                  <Button type="button" size="sm" variant={mode === 'existing' ? 'default' : 'outline'} onClick={() => setMode('existing')} disabled={data.firms.length === 0}>Existing customer</Button>
                </div>
                {mode === 'new' ? (
                  <div className="grid grid-cols-3 gap-2">
                    <Input className="col-span-2" value={name} onChange={(e) => setName(e.target.value)} placeholder="Company name" aria-label="Customer company name" maxLength={200} />
                    <select className="h-9 rounded-md border border-input bg-transparent px-2 text-sm" value={type} onChange={(e) => setType(e.target.value)} aria-label="Customer type">
                      {data.firmTypes.map((t) => <option key={t.code} value={t.code}>{t.label}</option>)}
                    </select>
                  </div>
                ) : (
                  <select className="h-9 rounded-md border border-input bg-transparent px-2 text-sm" value={firmId} onChange={(e) => setFirmId(e.target.value)} aria-label="Existing customer">
                    <option value="">Pick a customer…</option>
                    {data.firms.map((f) => <option key={f.id} value={f.id}>{f.name}{f.city ? ` · ${f.city}` : ''}</option>)}
                  </select>
                )}
              </div>
            )}
            {data.contact && !data.contact.existing && (
              <p className="text-muted-foreground">{data.contact.name}{data.contact.phone ? ` (${data.contact.phone})` : ''} is saved as a contact of the customer.</p>
            )}
            {quote ? (
              <p className="text-muted-foreground">Won quote {quote.number} — order value ₹{quote.total.toLocaleString('en-IN')} goes on the project.</p>
            ) : (
              <p className="text-muted-foreground">No accepted quote on this lead — the project’s order value is set when its order is created.</p>
            )}
            <div className="flex flex-col gap-1">
              <Label htmlFor="won-remark">Note (optional)</Label>
              <Textarea id="won-remark" rows={2} value={remark} onChange={(e) => setRemark(e.target.value)} placeholder="Who confirmed, PO number, anything for the record" />
            </div>
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>Cancel</Button>
          <Button onClick={confirm} disabled={busy || !data} className="bg-emerald-600 hover:bg-emerald-700 text-white">
            {busy ? 'Saving…' : 'Confirm won'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
