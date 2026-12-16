// Capability: Finance — STAB-17c: printable tax invoice (Print / Save PDF).
import { notFound, redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { PrintButton } from '../../../quotes/[id]/boq/print-button'
import { rupeesInWords } from '@/lib/billing/gst'
import { stateNameFor } from '@/lib/gst/states'

const inr = (n: number | null | undefined) => '₹ ' + Number(n ?? 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const date = (s: string | null) => (s ? new Date(s).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—')

export default async function InvoicePrintPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')
  const { data: profile } = await supabase.from('user_profile').select('tenant_id').eq('id', user.id).single()

  const [{ data: tenant }, { data: inv }] = await Promise.all([
    supabase.from('tenant').select('name, settings').eq('id', profile?.tenant_id ?? '').maybeSingle(),
    supabase.from('invoice').select(`
      id, invoice_number, external_invoice_number, invoice_date, due_date, status, notes,
      subtotal, gst_pct, gst_amount, cgst_amount, sgst_amount, igst_amount, place_of_supply,
      total, retention_pct, retention_amount, billed_amount, is_running_bill, running_bill_seq,
      project:project_id(name, city),
      order:sales_order_id(order_number, order_date),
      buyer:buyer_firm_id(name, gstin, city, state, phone, email),
      lines:invoice_line(id, description, sku_code, hsn_code, quantity, unit, unit_price, line_total, gst_pct, gst_amount, sort_order)
    `).eq('id', id).is('deleted_at', null).maybeSingle(),
  ])
  if (!inv) notFound()

  const c = ((tenant?.settings as { company?: Record<string, string | null> } | null)?.company) ?? {}
  const company = {
    name: (c.name || tenant?.name || 'Your company') as string,
    address: [c.address, [c.city, c.pincode].filter(Boolean).join(' '), c.state].filter(Boolean).join(', '),
    gstin: c.gstin ?? null, pan: c.pan ?? null, state_code: c.state_code ?? (c.gstin ? String(c.gstin).slice(0, 2) : null),
    phone: c.phone ?? null, email: c.email ?? null,
  }
  const one = <T,>(x: T | T[] | null): T | null => (Array.isArray(x) ? x[0] ?? null : x)
  const buyer = one(inv.buyer as never) as { name: string; gstin: string | null; city: string | null; state: string | null; phone: string | null; email: string | null } | null
  const project = one(inv.project as never) as { name: string; city: string | null } | null
  const order = one(inv.order as never) as { order_number: string; order_date: string | null } | null
  type L = { id: string; description: string; sku_code: string | null; hsn_code: string | null; quantity: number | null; unit: string | null; unit_price: number | null; line_total: number; gst_pct: number | null; gst_amount: number | null; sort_order: number }
  const lines = ((inv.lines ?? []) as L[]).sort((a, b) => a.sort_order - b.sort_order)
  const igst = Number(inv.igst_amount ?? 0) > 0
  const split = inv.cgst_amount != null || inv.igst_amount != null
  const pos = (inv.place_of_supply as string | null) ?? null
  const draft = inv.status === 'draft'

  return (
    <>
        <title>Tax invoice {inv.invoice_number}</title>
        <style>{`
          *{box-sizing:border-box;margin:0;padding:0}
          body{font-family:'Segoe UI',Arial,sans-serif;font-size:12px;color:#1C1B19;background:#fff}
          .page{max-width:900px;margin:0 auto;padding:36px 44px}
          .top{display:flex;justify-content:space-between;align-items:flex-start;gap:24px}
          .co{font-size:20px;font-weight:700;color:#1F5E55}
          .muted{color:#6B6862}
          .title{text-align:right}
          .title h1{font-size:18px;letter-spacing:1px}
          .draft{color:#B7791F;font-weight:700;font-size:12px;margin-top:4px}
          hr{border:none;border-top:2px solid #1F5E55;margin:16px 0}
          .grid{display:grid;grid-template-columns:1fr 1fr;gap:18px;margin-bottom:18px}
          .box{border:1px solid #E5E2DC;border-radius:6px;padding:10px 12px}
          .lbl{font-size:10px;text-transform:uppercase;letter-spacing:.5px;color:#9A968E;margin-bottom:3px}
          .b{font-weight:600}
          table{width:100%;border-collapse:collapse;font-size:11.5px;margin-bottom:14px}
          thead tr{background:#1F5E55;color:#fff}
          th{padding:7px 8px;text-align:left;font-weight:600;font-size:10.5px}
          td{padding:7px 8px;border-bottom:1px solid #E5E2DC;vertical-align:top}
          .r{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
          .tot{display:flex;justify-content:space-between;gap:24px}
          .words{flex:1;font-size:11.5px}
          .tt{width:330px;border:1px solid #E5E2DC;border-radius:6px;overflow:hidden}
          .tr{display:flex;justify-content:space-between;padding:6px 12px;border-bottom:1px solid #E5E2DC}
          .tr:last-child{border-bottom:none}
          .g{background:#1F5E55;color:#fff;font-weight:700}
          .sig{display:flex;justify-content:space-between;margin-top:48px}
          .sl{width:220px;border-top:1px solid #1C1B19;padding-top:6px;font-size:11px;color:#6B6862}
          .foot{margin-top:28px;text-align:center;font-size:10px;color:#9A968E}
          @media print{button{display:none!important}body{print-color-adjust:exact;-webkit-print-color-adjust:exact}.page{padding:16px 24px}}
        `}</style>

        <PrintButton />
        <div className="page">
          <div className="top">
            <div>
              <div className="co">{company.name}</div>
              <div className="muted">{company.address || '—'}</div>
              {company.gstin && <div>GSTIN: <span className="b">{company.gstin}</span>{company.pan ? ` · PAN: ${company.pan}` : ''}</div>}
              {(company.phone || company.email) && <div className="muted">{[company.phone, company.email].filter(Boolean).join(' · ')}</div>}
            </div>
            <div className="title">
              <h1>TAX INVOICE</h1>
              <div>No. <span className="b">{inv.invoice_number}</span></div>
              <div>Date {date(inv.invoice_date as string)}</div>
              {inv.is_running_bill && <div>RA bill {inv.running_bill_seq}</div>}
              {draft && <div className="draft">DRAFT — not issued</div>}
            </div>
          </div>
          <hr />
          <div className="grid">
            <div className="box">
              <div className="lbl">Bill to</div>
              <div className="b">{buyer?.name ?? '—'}</div>
              <div className="muted">{[buyer?.city, buyer?.state].filter(Boolean).join(', ')}</div>
              {buyer?.gstin ? <div>GSTIN: <span className="b">{buyer.gstin}</span></div> : <div className="muted">GSTIN: not registered</div>}
            </div>
            <div className="box">
              <div className="lbl">Details</div>
              <div>Place of supply: <span className="b">{pos ? `${stateNameFor(pos) ?? ''} (${pos})` : '—'}</span></div>
              {order && <div>Order: {order.order_number}{order.order_date ? ` · ${date(order.order_date)}` : ''}</div>}
              {project && <div>Project: {project.name}{project.city ? `, ${project.city}` : ''}</div>}
              <div>Due: {date(inv.due_date as string)}</div>
              {inv.external_invoice_number && <div className="muted">Ref: {inv.external_invoice_number}</div>}
            </div>
          </div>

          <table>
            <thead>
              <tr>
                <th style={{ width: 28 }}>#</th>
                <th>Description</th>
                <th style={{ width: 70 }}>HSN/SAC</th>
                <th className="r" style={{ width: 70 }}>Qty</th>
                <th className="r" style={{ width: 90 }}>Rate</th>
                <th className="r" style={{ width: 100 }}>Taxable</th>
                <th className="r" style={{ width: 50 }}>GST %</th>
                {split && !igst && <><th className="r" style={{ width: 80 }}>CGST</th><th className="r" style={{ width: 80 }}>SGST</th></>}
                {(!split || igst) && <th className="r" style={{ width: 90 }}>{igst ? 'IGST' : 'GST'}</th>}
              </tr>
            </thead>
            <tbody>
              {lines.length === 0 && (
                <tr><td>1</td><td>As per invoice</td><td /><td className="r">1</td><td className="r">{inr(inv.subtotal as number)}</td><td className="r">{inr(inv.subtotal as number)}</td><td className="r">{Number(inv.gst_pct)}</td>
                  {split && !igst ? <><td className="r">{inr(inv.cgst_amount as number)}</td><td className="r">{inr(inv.sgst_amount as number)}</td></> : <td className="r">{inr(inv.gst_amount as number)}</td>}</tr>
              )}
              {lines.map((l, i) => {
                const g = Number(l.gst_amount ?? 0)
                const cg = Math.round((g / 2) * 100) / 100
                return (
                  <tr key={l.id}>
                    <td className="muted">{i + 1}</td>
                    <td>{l.description}{l.sku_code ? <div className="muted" style={{ fontSize: 10 }}>{l.sku_code}</div> : null}</td>
                    <td>{l.hsn_code ?? ''}</td>
                    <td className="r">{Number(l.quantity ?? 0).toLocaleString('en-IN')} {l.unit ?? ''}</td>
                    <td className="r">{inr(l.unit_price)}</td>
                    <td className="r">{inr(l.line_total)}</td>
                    <td className="r">{l.gst_pct != null ? Number(l.gst_pct) : ''}</td>
                    {split && !igst ? <><td className="r">{inr(cg)}</td><td className="r">{inr(g - cg)}</td></> : <td className="r">{inr(g)}</td>}
                  </tr>
                )
              })}
            </tbody>
          </table>

          <div className="tot">
            <div className="words">
              <div className="lbl">Amount in words</div>
              <div className="b">{rupeesInWords(Number(inv.total))}</div>
              {inv.notes && <><div className="lbl" style={{ marginTop: 12 }}>Notes</div><div>{inv.notes}</div></>}
            </div>
            <div className="tt">
              <div className="tr"><span>Taxable value</span><span className="r">{inr(inv.subtotal as number)}</span></div>
              {split && !igst && <div className="tr"><span>CGST</span><span className="r">{inr(inv.cgst_amount as number)}</span></div>}
              {split && !igst && <div className="tr"><span>SGST</span><span className="r">{inr(inv.sgst_amount as number)}</span></div>}
              {(igst || !split) && <div className="tr"><span>{igst ? 'IGST' : `GST (${Number(inv.gst_pct)}%)`}</span><span className="r">{inr(inv.gst_amount as number)}</span></div>}
              <div className="tr g"><span>Invoice total</span><span className="r">{inr(inv.total as number)}</span></div>
              {Number(inv.retention_amount) > 0 && <>
                <div className="tr"><span>Retention held ({Number(inv.retention_pct)}%)</span><span className="r">− {inr(inv.retention_amount as number)}</span></div>
                <div className="tr"><span className="b">Payable now</span><span className="r b">{inr(inv.billed_amount as number)}</span></div>
              </>}
            </div>
          </div>

          <div className="sig">
            <div className="sl">Receiver’s signature</div>
            <div className="sl" style={{ textAlign: 'right' }}>For {company.name}<br /><br />Authorised signatory</div>
          </div>
          <div className="foot">This is a computer-generated invoice.</div>
        </div>
      </>
  )
}
