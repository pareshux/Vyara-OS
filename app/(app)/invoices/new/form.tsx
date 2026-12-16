'use client'

import { useState, useTransition, useMemo, useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { createInvoiceManual, getInvoiceDefaults, getOrderLinesForInvoice, getSupplyForBuyer, type InvoiceDefaults, type InvoiceLineInput } from '@/lib/actions/invoices'
import { splitLines } from '@/lib/billing/gst'
import { Plus, Trash2 } from 'lucide-react'
import { logInvoicePhotoDecision } from '@/lib/actions/invoice-photo'
import { todayIST, addDays } from '@/lib/dates/ist'

const NONE = '__none__'

export type InvoiceAIPrefill = {
  external_invoice_number: string | null
  invoice_date: string | null
  project_id: string | null
  buyer_firm_id: string | null
  sales_order_id: string | null
  subtotal: number | null
  gst_pct: number | null
  retention_pct: number | null
  is_running_bill: boolean
  running_bill_seq: number | null
  is_final_bill: boolean
  notes: string | null
  // Audit trail
  extraction_id: string
  avg_confidence: number | null
  original_values: Record<string, unknown>
}

interface Props {
  projects: { id: string; name: string }[]
  firms: { id: string; name: string }[]
  orders: { id: string; order_number: string; value: number; project_id: string; buyer_firm_id: string | null }[]
  initialDefaults: InvoiceDefaults
  aiPrefill?: InvoiceAIPrefill | null
}


export function NewInvoiceForm({ projects, firms, orders, initialDefaults, aiPrefill }: Props) {
  const router = useRouter()
  const today = todayIST()

  // Snapshot-source state for the FK + microcopy. `null` if user has
  // overridden away from the suggested value.
  const [taxSource, setTaxSource] = useState<InvoiceDefaults['tax']>(initialDefaults.tax)
  const [ptSource, setPtSource] = useState<InvoiceDefaults['paymentTerm']>(initialDefaults.paymentTerm)

  const initialGst = initialDefaults.tax?.rate_pct ?? 18
  const initialDays = initialDefaults.paymentTerm?.days ?? 30
  const initialInvoiceDate = aiPrefill?.invoice_date ?? today

  const [orderId, setOrderId] = useState<string>(aiPrefill?.sales_order_id ?? NONE)
  const [projectId, setProjectId] = useState<string>(aiPrefill?.project_id ?? NONE)
  const [buyerId, setBuyerId] = useState<string>(aiPrefill?.buyer_firm_id ?? NONE)
  const [externalNum, setExternalNum] = useState(aiPrefill?.external_invoice_number ?? '')
  const [invoiceDate, setInvoiceDate] = useState(initialInvoiceDate)
  const [dueDate, setDueDate] = useState(addDays(initialInvoiceDate, initialDays))
  const [paymentTerms, setPaymentTerms] = useState(initialDays)
  // STAB-17c: what is billed, line by line, with HSN/SAC and GST per line.
  type FormLine = InvoiceLineInput & { left?: number }
  const blankLine = (): FormLine => ({ description: '', quantity: 1, unit_price: 0, gst_pct: initialGst, hsn_code: '', unit: 'nos' })
  const [lines, setLines] = useState<FormLine[]>(() =>
    aiPrefill?.subtotal
      ? [{ description: 'As per the invoice', quantity: 1, unit_price: aiPrefill.subtotal, gst_pct: aiPrefill.gst_pct ?? initialGst, hsn_code: '', unit: 'lot' }]
      : [blankLine()])
  const [intraState, setIntraState] = useState(true)
  const setLine = (i: number, patch: Partial<FormLine>) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)))
  const [retentionPct, setRetentionPct] = useState(aiPrefill?.retention_pct ?? 0)
  const [isRunningBill, setIsRunningBill] = useState(aiPrefill?.is_running_bill ?? false)
  const [billSeq, setBillSeq] = useState<number | ''>(aiPrefill?.running_bill_seq ?? '')
  const [isFinalBill, setIsFinalBill] = useState(aiPrefill?.is_final_bill ?? false)
  const [notes, setNotes] = useState(aiPrefill?.notes ?? '')

  const [busy, startTransition] = useTransition()
  const [err, setErr] = useState<string | null>(null)

  // When an order is picked, prefill project, buyer and the lines still to bill.
  useEffect(() => {
    if (orderId === NONE) return
    const o = orders.find((x) => x.id === orderId)
    if (!o) return
    setProjectId(o.project_id)
    setBuyerId(o.buyer_firm_id ?? NONE)
    let cancelled = false
    void getOrderLinesForInvoice(orderId).then((r) => {
      if (cancelled || 'error' in r) return
      setIntraState(r.intraState)
      const open = r.lines.filter((l) => l.quantity > 0)
      setLines(open.length ? open.map((l) => ({ ...l, left: l.quantity })) : [blankLine()])
      if (!open.length) toast.info('Everything on this order is already billed')
    })
    return () => { cancelled = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orderId])

  // CGST + SGST within the company's state, IGST otherwise.
  useEffect(() => {
    if (buyerId === NONE) { setIntraState(true); return }
    let cancelled = false
    void getSupplyForBuyer(buyerId).then((r) => { if (!cancelled) setIntraState(r.intraState) })
    return () => { cancelled = true }
  }, [buyerId])

  // When buyer firm changes, re-resolve payment-term (firm may have its own).
  // Only overrides the form if the current value still matches the previous source,
  // i.e. the user hasn't deviated manually — otherwise we'd clobber their edit.
  useEffect(() => {
    if (buyerId === NONE) return
    let cancelled = false
    void getInvoiceDefaults({ buyer_firm_id: buyerId }).then((res) => {
      if (cancelled || !('defaults' in res)) return
      const nextPt = res.defaults.paymentTerm
      if (!nextPt) return
      // Only adopt if user hasn't edited away from the prior suggestion
      if (ptSource && paymentTerms === ptSource.days) {
        setPaymentTerms(nextPt.days)
        setDueDate(addDays(invoiceDate, nextPt.days))
      }
      setPtSource(nextPt)
    })
    return () => { cancelled = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [buyerId])

  // Recompute due_date whenever invoice_date OR payment_terms changes.
  // The user can still hand-edit due_date afterwards — this is just the default.
  useEffect(() => {
    if (!invoiceDate || !(paymentTerms >= 0)) return
    setDueDate(addDays(invoiceDate, paymentTerms))
  }, [invoiceDate, paymentTerms])

  const money = useMemo(() => splitLines(lines.filter((l) => Number(l.quantity) > 0).map((l) => ({
    quantity: Number(l.quantity) || 0, unit_price: Number(l.unit_price) || 0, gst_pct: Number(l.gst_pct) || 0,
  })), intraState).totals, [lines, intraState])
  const subtotal = money.subtotal
  const gstPct = money.rates.length === 1 ? money.rates[0] : -1
  const total = money.total
  const retentionAmount = useMemo(() => Math.round((total * retentionPct) / 100 * 100) / 100, [total, retentionPct])
  const billedAmount = useMemo(() => Math.round((total - retentionAmount) * 100) / 100, [total, retentionAmount])

  // Did the user keep the suggested values? If yes, snapshot the FK.
  const useTaxFk = taxSource && Math.abs(gstPct - taxSource.rate_pct) < 0.005
  const usePtFk = ptSource && paymentTerms === ptSource.days

  function handleSubmit() {
    setErr(null)
    if (subtotal <= 0) { setErr('Add at least one line with a quantity and rate'); return }
    const over = lines.find((l) => l.left !== undefined && Number(l.quantity) > l.left)
    if (over) { setErr(`${over.description}: only ${over.left} left to bill on this order`); return }
    if (!invoiceDate || !dueDate) { setErr('Invoice date and due date are required'); return }
    if (isRunningBill && (typeof billSeq !== 'number' || billSeq <= 0)) {
      setErr('Running bill sequence is required (1, 2, 3 …)')
      return
    }
    startTransition(async () => {
      const res = await createInvoiceManual({
        project_id: projectId === NONE ? undefined : projectId,
        sales_order_id: orderId === NONE ? undefined : orderId,
        buyer_firm_id: buyerId === NONE ? undefined : buyerId,
        invoice_date: invoiceDate,
        due_date: dueDate,
        payment_terms_days: paymentTerms,
        external_invoice_number: externalNum.trim() || undefined,
        lines: lines.filter((l) => Number(l.quantity) > 0).map(({ left: _left, ...l }) => ({
          ...l, quantity: Number(l.quantity), unit_price: Number(l.unit_price), gst_pct: Number(l.gst_pct),
          hsn_code: l.hsn_code?.trim() || null,
        })),
        retention_pct: retentionPct,
        is_running_bill: isRunningBill,
        running_bill_seq: typeof billSeq === 'number' ? billSeq : undefined,
        is_final_bill: isFinalBill,
        notes: notes.trim() || undefined,
        tax_rate_id: useTaxFk ? taxSource!.id : null,
        payment_term_id: usePtFk ? ptSource!.id : null,
      })
      if ('error' in res) {
        setErr(res.error)
        toast.error(res.error)
      } else {
        // If this submission was AI-prefilled, log the decision (accepted/edited)
        // before navigating away. Non-blocking — we don't surface failures.
        if (aiPrefill) {
          const final_values = {
            external_invoice_number: externalNum,
            invoice_date: invoiceDate,
            project_id: projectId === NONE ? null : projectId,
            buyer_firm_id: buyerId === NONE ? null : buyerId,
            sales_order_id: orderId === NONE ? null : orderId,
            subtotal,
            gst_pct: gstPct,
            retention_pct: retentionPct,
            is_running_bill: isRunningBill,
            running_bill_seq: typeof billSeq === 'number' ? billSeq : null,
            is_final_bill: isFinalBill,
            notes,
          }
          const edited = wasInvoiceEdited(aiPrefill, final_values)
          void logInvoicePhotoDecision({
            extraction_id: aiPrefill.extraction_id,
            decision: edited ? 'edited' : 'accepted',
            original_values: aiPrefill.original_values,
            final_values,
            avg_confidence: aiPrefill.avg_confidence,
            target_invoice_id: res.id,
          })
        }
        toast.success(`Invoice ${res.invoice_number} created`)
        router.push(`/invoices/${res.id}`)
      }
    })
  }

  return (
    <form onSubmit={(e) => { e.preventDefault(); handleSubmit() }} className="flex flex-col gap-4">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div className="flex flex-col gap-1.5 col-span-1 sm:col-span-2">
          <Label>Linked sales order (optional)</Label>
          <Select value={orderId} onValueChange={setOrderId}>
            <SelectTrigger><SelectValue placeholder="Direct billing — no order" /></SelectTrigger>
            <SelectContent>
              <SelectItem value={NONE}>— Direct billing —</SelectItem>
              {orders.map((o) => (
                <SelectItem key={o.id} value={o.id}>
                  {o.order_number} — ₹{Number(o.value).toLocaleString('en-IN')}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="flex flex-col gap-1.5">
          <Label>Project</Label>
          <Select value={projectId} onValueChange={setProjectId}>
            <SelectTrigger><SelectValue placeholder="Pick a project" /></SelectTrigger>
            <SelectContent>
              <SelectItem value={NONE}>—</SelectItem>
              {projects.map((p) => (<SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>))}
            </SelectContent>
          </Select>
        </div>
        <div className="flex flex-col gap-1.5">
          <Label>Buyer (firm)</Label>
          <Select value={buyerId} onValueChange={setBuyerId}>
            <SelectTrigger><SelectValue placeholder="Pick a buyer" /></SelectTrigger>
            <SelectContent>
              <SelectItem value={NONE}>—</SelectItem>
              {firms.map((f) => (<SelectItem key={f.id} value={f.id}>{f.name}</SelectItem>))}
            </SelectContent>
          </Select>
        </div>

        <div className="flex flex-col gap-1.5 col-span-1 sm:col-span-2">
          <Label htmlFor="ext">External / Tally invoice number (optional)</Label>
          <Input id="ext" value={externalNum} onChange={(e) => setExternalNum(e.target.value)} placeholder="e.g. INV-2026-0042" />
        </div>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="idate">Invoice date</Label>
          <Input id="idate" type="date" value={invoiceDate} onChange={(e) => setInvoiceDate(e.target.value)} />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="due">Due date</Label>
          <Input id="due" type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
          {usePtFk && ptSource && (
            <p className="text-[10px] text-muted-foreground tabular-nums">
              Auto from <span className="font-mono text-foreground">{ptSource.code}</span> · invoice_date + {ptSource.days}d
            </p>
          )}
        </div>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="terms">Payment terms (days)</Label>
          <Input id="terms" type="number" min={0} value={paymentTerms} onChange={(e) => setPaymentTerms(Number(e.target.value))} />
          {ptSource && (
            <p className="text-[10px] text-muted-foreground tabular-nums flex items-center gap-1 flex-wrap">
              <span>
                From <span className="font-mono text-foreground">{ptSource.code}</span> · {ptSource.days}d
                {ptSource.source === 'firm' && <span className="text-emerald-700"> · buyer override</span>}
              </span>
              {!usePtFk && (
                <span className="text-amber-700">· manual</span>
              )}
            </p>
          )}
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="ret">Retention %</Label>
          <Input id="ret" type="number" min={0} max={20} step="0.5" value={retentionPct} onChange={(e) => setRetentionPct(Number(e.target.value))} />
        </div>
      </div>

      {/* Lines — STAB-17c */}
      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between">
          <Label>What you’re billing</Label>
          <span className="text-xs text-muted-foreground">{intraState ? 'Within your state — CGST + SGST' : 'Other state — IGST'}</span>
        </div>
        <div className="overflow-x-auto rounded-lg border border-border">
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-muted/50 text-left text-xs text-muted-foreground">
                <th className="px-2 py-1.5 font-medium">Item</th>
                <th className="px-2 py-1.5 font-medium w-24">HSN / SAC</th>
                <th className="px-2 py-1.5 font-medium w-20 text-right">Qty</th>
                <th className="px-2 py-1.5 font-medium w-28 text-right">Rate (₹)</th>
                <th className="px-2 py-1.5 font-medium w-16 text-right">GST %</th>
                <th className="px-2 py-1.5 font-medium w-28 text-right">Amount</th>
                <th className="w-8" />
              </tr>
            </thead>
            <tbody>
              {lines.map((l, i) => (
                <tr key={i} className="border-t border-border align-top">
                  <td className="px-2 py-1.5">
                    <Input value={l.description} onChange={(e) => setLine(i, { description: e.target.value })} className="h-8" aria-label={`Line ${i + 1} item`} placeholder="Description" />
                    {l.left !== undefined && <p className="text-[10px] text-muted-foreground mt-0.5">{l.left} {l.unit} left to bill{l.sku_code ? ` · ${l.sku_code}` : ''}</p>}
                  </td>
                  <td className="px-2 py-1.5"><Input value={l.hsn_code ?? ''} onChange={(e) => setLine(i, { hsn_code: e.target.value })} className="h-8 font-mono text-xs" inputMode="numeric" maxLength={8} aria-label={`Line ${i + 1} HSN`} /></td>
                  <td className="px-2 py-1.5"><Input type="number" min={0} step="0.01" value={l.quantity} onChange={(e) => setLine(i, { quantity: e.target.value === '' ? 0 : Number(e.target.value) })} className="h-8 text-right tabular-nums" aria-label={`Line ${i + 1} quantity`} /></td>
                  <td className="px-2 py-1.5"><Input type="number" min={0} step="0.01" value={l.unit_price} onChange={(e) => setLine(i, { unit_price: e.target.value === '' ? 0 : Number(e.target.value) })} className="h-8 text-right tabular-nums" aria-label={`Line ${i + 1} rate`} /></td>
                  <td className="px-2 py-1.5"><Input type="number" min={0} max={50} step="0.01" value={l.gst_pct} onChange={(e) => setLine(i, { gst_pct: e.target.value === '' ? 0 : Number(e.target.value) })} className="h-8 text-right tabular-nums" aria-label={`Line ${i + 1} GST`} /></td>
                  <td className="px-2 py-1.5 text-right tabular-nums pt-3">₹{(Math.round((Number(l.quantity) || 0) * (Number(l.unit_price) || 0) * 100) / 100).toLocaleString('en-IN')}</td>
                  <td className="px-1 py-1.5">
                    <Button type="button" size="sm" variant="ghost" onClick={() => setLines((ls) => ls.length > 1 ? ls.filter((_, j) => j !== i) : [blankLine()])} aria-label={`Remove line ${i + 1}`}><Trash2 className="size-3.5" /></Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div><Button type="button" size="sm" variant="outline" onClick={() => setLines((ls) => [...ls, blankLine()])}><Plus className="size-3.5" /> Add line</Button></div>
      </div>

      {/* Running-bill toggle */}
      <div className="flex flex-col gap-2 rounded-lg border border-border p-3 bg-muted/30">
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={isRunningBill} onChange={(e) => setIsRunningBill(e.target.checked)} />
          <span>This is a running-account bill (partial billing across a project)</span>
        </label>
        {isRunningBill && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-1">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="seq">Bill sequence (RA-Bill #)</Label>
              <Input id="seq" type="number" min={1} value={billSeq} onChange={(e) => {
                const v = e.target.value
                setBillSeq(v === '' ? '' : Number(v))
              }} />
            </div>
            <label className="flex items-center gap-2 text-sm mt-6">
              <input type="checkbox" checked={isFinalBill} onChange={(e) => setIsFinalBill(e.target.checked)} />
              <span>This is the final bill</span>
            </label>
          </div>
        )}
      </div>

      {/* Live totals */}
      <div className="rounded-lg border border-border p-3 bg-card">
        <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide mb-2">Computed</p>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-sm">
          <div className="flex justify-between"><span className="text-muted-foreground">Taxable value</span><span className="tabular-nums font-medium">₹{subtotal.toLocaleString('en-IN')}</span></div>
          {intraState ? (
            <>
              <div className="flex justify-between"><span className="text-muted-foreground">CGST</span><span className="tabular-nums font-medium">₹{money.cgst.toLocaleString('en-IN')}</span></div>
              <div className="flex justify-between"><span className="text-muted-foreground">SGST</span><span className="tabular-nums font-medium">₹{money.sgst.toLocaleString('en-IN')}</span></div>
            </>
          ) : (
            <div className="flex justify-between"><span className="text-muted-foreground">IGST</span><span className="tabular-nums font-medium">₹{money.igst.toLocaleString('en-IN')}</span></div>
          )}
          <div className="flex justify-between"><span className="text-muted-foreground">Total</span><span className="tabular-nums font-medium">₹{total.toLocaleString('en-IN')}</span></div>
          <div className="flex justify-between"><span className="text-muted-foreground">Retention held</span><span className="tabular-nums font-medium">₹{retentionAmount.toLocaleString('en-IN')}</span></div>
          <div className="flex justify-between"><span className="text-muted-foreground">Billed (due now)</span><span className="tabular-nums font-semibold text-primary">₹{billedAmount.toLocaleString('en-IN')}</span></div>
        </div>
      </div>

      <div className="flex flex-col gap-1.5">
        <Label htmlFor="notes">Notes (optional)</Label>
        <Textarea id="notes" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
      </div>

      {err && <p className="text-xs text-destructive">{err}</p>}

      <div className="flex gap-2 justify-end">
        <Button type="button" variant="ghost" onClick={() => router.back()} disabled={busy}>Cancel</Button>
        <Button type="submit" disabled={busy}>{busy ? 'Saving…' : 'Create invoice'}</Button>
      </div>
    </form>
  )
}

// True if the user changed any field that the AI also produced. Determines
// whether the decision is logged as 'accepted' vs 'edited'.
function wasInvoiceEdited(
  ai: InvoiceAIPrefill,
  final: Record<string, unknown>
): boolean {
  const compare: (keyof InvoiceAIPrefill)[] = [
    'external_invoice_number',
    'invoice_date',
    'project_id',
    'buyer_firm_id',
    'sales_order_id',
    'subtotal',
    'gst_pct',
    'retention_pct',
    'is_running_bill',
    'running_bill_seq',
    'is_final_bill',
  ]
  for (const k of compare) {
    if (ai[k] == null) continue
    if (ai[k] !== final[k]) return true
  }
  return false
}
