import { notFound, redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { PrintButton } from './print-button'

function formatINR(n: number) {
  return '₹ ' + n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

function formatDate(s: string | null) {
  if (!s) return '—'
  return new Date(s).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })
}

type CompanyInfo = {
  name: string
  address: string
  city: string | null
  state: string | null
  gstin: string | null
  quote_terms: string | null
}

export default async function BOQPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const supabase = await createClient()

  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')

  // Pull current user's tenant to render company header dynamically.
  // Falls back to a generic "Your Company" if tenant lookup fails — the
  // BOQ should still render even on a profile/settings hiccup.
  const { data: profile } = await supabase
    .from('user_profile')
    .select('tenant_id')
    .eq('id', user.id)
    .single()

  let company: CompanyInfo = { name: 'Your Company', address: '', city: null, state: null, gstin: null, quote_terms: null }
  if (profile?.tenant_id) {
    const { data: tenant } = await supabase
      .from('tenant')
      .select('name, settings')
      .eq('id', profile.tenant_id)
      .single()
    if (tenant) {
      const c = (tenant.settings as { company?: Partial<CompanyInfo> } | null)?.company ?? {}
      company = {
        // STAB-09: the legal name from Company settings, else the display name.
        name: ((c as { name?: string | null }).name || tenant.name) as string,
        address: c.address ?? '',
        city: c.city ?? null,
        state: c.state ?? null,
        gstin: c.gstin ?? null,
        quote_terms: (c as { quote_terms?: string | null }).quote_terms ?? null,
      }
    }
  }

  const { data: quote } = await supabase
    .from('quotation')
    .select(`
      id, quotation_number, status, total, valid_until, notes, created_at,
      project:project_id(
        name, city,
        buyer_firm:buyer_firm_id(name),
        architect_firm:architect_firm_id(name)
      ),
      lead:lead_id(title, city, contact_name_raw, buyer_firm:buyer_firm_id(name)),
      sent_to:sent_to_contact_id(full_name, firm:firm_id(name)),
      lines:quotation_line(
        id, quantity, unit, unit_price, line_total, notes,
        product:product_id(name, sku_code, hsn_code, default_tax_rate_id)
      )
    `)
    .eq('id', id)
    .is('deleted_at', null)
    .single()

  if (!quote) notFound()

  const project = (quote.project as unknown) as {
    name: string
    city: string | null
    buyer_firm: { name: string } | null
    architect_firm: { name: string } | null
  } | null

  const lines = (quote.lines as unknown) as Array<{
    id: string
    quantity: number
    unit: string | null
    unit_price: number
    line_total: number
    notes: string | null
    product: { name: string; sku_code: string; hsn_code: string | null; default_tax_rate_id: string | null } | null
  }>

  // STAB-17d: who it's for and what it's for — the project, else the lead
  // (quotes are usually made while it is still a lead).
  const one = <T,>(x: T | T[] | null | undefined): T | null => (Array.isArray(x) ? x[0] ?? null : x ?? null)
  const lead = one(quote.lead as never) as { title: string; city: string | null; contact_name_raw: string | null; buyer_firm: { name: string } | { name: string }[] | null } | null
  const sentTo = one(quote.sent_to as never) as { full_name: string; firm: { name: string } | { name: string }[] | null } | null
  const toName = project?.buyer_firm?.name ?? one(lead?.buyer_firm)?.name ?? one(sentTo?.firm)?.name ?? null
  const attn = sentTo?.full_name ?? lead?.contact_name_raw ?? null
  const forName = project?.name ?? lead?.title ?? null
  const forCity = project?.city ?? lead?.city ?? null

  // STAB-17d: GST per item — the product's rate, else the company default.
  const { data: rates } = await supabase.from('tax_rate').select('id, rate_pct, is_default').eq('is_active', true).is('deleted_at', null)
  const rateById = new Map((rates ?? []).map((r) => [r.id as string, Number(r.rate_pct)]))
  const defaultRate = Number((rates ?? []).find((r) => r.is_default)?.rate_pct ?? 18)
  const rateOf = (l: (typeof lines)[number]) => (l.product?.default_tax_rate_id ? rateById.get(l.product.default_tax_rate_id) ?? defaultRate : defaultRate)
  const subtotal = lines.reduce((s, l) => s + Number(l.line_total), 0) || Number(quote.total ?? 0)
  const gstByRate = new Map<number, number>()
  for (const l of lines) gstByRate.set(rateOf(l), (gstByRate.get(rateOf(l)) ?? 0) + Number(l.line_total) * rateOf(l) / 100)
  const gstRows = Array.from(gstByRate.entries()).sort((a, b) => a[0] - b[0]).map(([pct, amt]) => ({ pct, amt: Math.round(amt * 100) / 100 }))
  const gstAmount = gstRows.reduce((s, r) => s + r.amt, 0)
  const grandTotal = subtotal + gstAmount
  const terms = (company.quote_terms ?? '').split('\n').map((t) => t.trim()).filter(Boolean)
  const termsShown = terms.length ? terms : [
    'Prices are exclusive of GST, charged as shown above.',
    'Delivery subject to stock at the time of order confirmation.',
    'Payment as per agreed terms.',
  ]

  return (
    <>
        <title>BOQ — {quote.quotation_number}</title>
        <style>{`
          *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
          body { font-family: 'Segoe UI', Arial, sans-serif; font-size: 13px; color: #1C1B19; background: #fff; }
          .page { max-width: 900px; margin: 0 auto; padding: 40px 48px; }
          .print-btn {
            position: fixed; top: 20px; right: 24px;
            background: #1F5E55; color: #fff;
            border: none; border-radius: 8px;
            padding: 10px 20px; font-size: 14px; font-weight: 500;
            cursor: pointer; z-index: 99;
          }
          .print-btn:hover { background: #18504A; }

          /* Header */
          .header { display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 32px; }
          .company-name { font-size: 22px; font-weight: 700; color: #1F5E55; letter-spacing: -0.3px; }
          .company-sub { font-size: 11px; color: #6B6862; margin-top: 2px; }
          .doc-title { text-align: right; }
          .doc-title h1 { font-size: 18px; font-weight: 700; letter-spacing: 1px; color: #1C1B19; }
          .doc-title .ref { font-size: 12px; color: #6B6862; margin-top: 4px; }

          /* Divider */
          .divider { border: none; border-top: 2px solid #1F5E55; margin: 0 0 24px 0; }
          .divider-light { border: none; border-top: 1px solid #E5E2DC; margin: 20px 0; }

          /* Meta grid */
          .meta-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 24px; margin-bottom: 28px; }
          .meta-block dt { font-size: 10px; text-transform: uppercase; letter-spacing: 0.5px; color: #9A968E; margin-bottom: 3px; }
          .meta-block dd { font-size: 13px; color: #1C1B19; font-weight: 500; }
          .meta-block dd.muted { font-weight: 400; color: #6B6862; }

          /* Table */
          table { width: 100%; border-collapse: collapse; margin-bottom: 24px; font-size: 12.5px; }
          thead tr { background: #1F5E55; color: #fff; }
          thead th { padding: 9px 12px; text-align: left; font-weight: 600; font-size: 11px; letter-spacing: 0.3px; }
          thead th.right { text-align: right; }
          tbody tr { border-bottom: 1px solid #E5E2DC; }
          tbody tr:last-child { border-bottom: none; }
          tbody tr:nth-child(even) { background: #FAF9F7; }
          td { padding: 9px 12px; vertical-align: top; }
          td.right { text-align: right; font-variant-numeric: tabular-nums; }
          td.center { text-align: center; }
          .sku { font-family: 'Courier New', monospace; font-size: 10px; color: #9A968E; }
          .line-note { font-size: 10px; color: #9A968E; margin-top: 2px; }

          /* Totals */
          .totals { display: flex; justify-content: flex-end; }
          .totals-table { width: 320px; border: 1px solid #E5E2DC; border-radius: 6px; overflow: hidden; }
          .totals-row { display: flex; justify-content: space-between; padding: 8px 14px; font-size: 13px; border-bottom: 1px solid #E5E2DC; }
          .totals-row:last-child { border-bottom: none; }
          .totals-row.grand { background: #1F5E55; color: #fff; font-weight: 700; font-size: 14px; }
          .totals-label { color: inherit; }
          .totals-value { font-variant-numeric: tabular-nums; font-weight: 600; }

          /* Terms */
          .terms { margin-top: 32px; padding: 16px; background: #FAF9F7; border: 1px solid #E5E2DC; border-radius: 6px; }
          .terms h3 { font-size: 11px; text-transform: uppercase; letter-spacing: 0.5px; color: #6B6862; margin-bottom: 8px; }
          .terms ul { padding-left: 16px; }
          .terms li { font-size: 11.5px; color: #6B6862; margin-bottom: 4px; line-height: 1.5; }
          .terms .quote-note { font-size: 11.5px; color: #6B6862; margin-top: 6px; }

          /* Signature */
          .signature { display: flex; justify-content: space-between; margin-top: 48px; }
          .sig-block { width: 200px; }
          .sig-line { border-top: 1px solid #1C1B19; padding-top: 6px; font-size: 11px; color: #6B6862; }

          /* Footer */
          .footer { margin-top: 40px; text-align: center; font-size: 10px; color: #9A968E; border-top: 1px solid #E5E2DC; padding-top: 12px; }

          @media print {
            .print-btn, button { display: none !important; }
            body { print-color-adjust: exact; -webkit-print-color-adjust: exact; }
            .page { padding: 20px 28px; }
            thead tr { background: #1F5E55 !important; color: #fff !important; }
            .totals-row.grand { background: #1F5E55 !important; color: #fff !important; }
          }
        `}</style>

        <PrintButton />

        <div className="page">
          {/* Header */}
          <div className="header">
            <div>
              <div className="company-name">{company.name}</div>
              <div className="company-sub">
                {company.address || (company.city && company.state ? `${company.city}, ${company.state}` : '—')}
                {company.gstin ? ` · GST: ${company.gstin}` : ''}
              </div>
            </div>
            <div className="doc-title">
              <h1>BILL OF QUANTITIES</h1>
              <div className="ref">Quotation Ref: {quote.quotation_number}</div>
            </div>
          </div>

          <hr className="divider" />

          {/* Meta */}
          <div className="meta-grid">
            <dl>
              <div className="meta-block" style={{ marginBottom: 14 }}>
                <dt>To</dt>
                <dd>{toName ?? attn ?? '—'}</dd>
                {toName && attn && <dd className="muted">Attn: {attn}</dd>}
              </div>
              <div className="meta-block">
                <dt>Project</dt>
                <dd>{forName ?? '—'}</dd>
                {forCity && <dd className="muted">{forCity}</dd>}
              </div>
            </dl>
            <dl style={{ textAlign: 'right' }}>
              <div className="meta-block" style={{ marginBottom: 14 }}>
                <dt>Date</dt>
                <dd>{formatDate(quote.created_at)}</dd>
              </div>
              <div className="meta-block" style={{ marginBottom: 14 }}>
                <dt>Valid Until</dt>
                <dd>{formatDate(quote.valid_until)}</dd>
              </div>
              {project?.architect_firm && (
                <div className="meta-block">
                  <dt>Architect / Specifier</dt>
                  <dd className="muted">{project.architect_firm.name}</dd>
                </div>
              )}
            </dl>
          </div>

          {/* Line items table */}
          <table>
            <thead>
              <tr>
                <th style={{ width: 36 }}>Sr.</th>
                <th>Item Description</th>
                <th style={{ width: 110 }}>SKU / HSN</th>
                <th style={{ width: 60 }} className="right">Unit</th>
                <th style={{ width: 80 }} className="right">Qty</th>
                <th style={{ width: 100 }} className="right">Rate (₹)</th>
                <th style={{ width: 110 }} className="right">Amount (₹)</th>
              </tr>
            </thead>
            <tbody>
              {lines.map((line, i) => (
                <tr key={line.id}>
                  <td className="center" style={{ color: '#9A968E' }}>{i + 1}</td>
                  <td>
                    <div style={{ fontWeight: 500 }}>{line.product?.name ?? '—'}</div>
                    {line.notes && <div className="line-note">{line.notes}</div>}
                  </td>
                  <td><span className="sku">{line.product?.sku_code ?? '—'}{line.product?.hsn_code ? ` · ${line.product.hsn_code}` : ''}</span></td>
                  <td className="right" style={{ color: '#6B6862' }}>{line.unit ?? ''}</td>
                  <td className="right">{line.quantity.toLocaleString('en-IN')}</td>
                  <td className="right">{formatINR(line.unit_price)}</td>
                  <td className="right" style={{ fontWeight: 600 }}>{formatINR(line.line_total)}</td>
                </tr>
              ))}
            </tbody>
          </table>

          {/* Totals */}
          <div className="totals">
            <div className="totals-table">
              <div className="totals-row">
                <span className="totals-label" style={{ color: '#6B6862' }}>Subtotal (excl. GST)</span>
                <span className="totals-value">{formatINR(subtotal)}</span>
              </div>
              {gstRows.map((g) => (
                <div className="totals-row" key={g.pct}>
                  <span className="totals-label" style={{ color: '#6B6862' }}>GST @ {g.pct}%</span>
                  <span className="totals-value">{formatINR(g.amt)}</span>
                </div>
              ))}
              <div className="totals-row grand">
                <span className="totals-label">Grand Total</span>
                <span className="totals-value">{formatINR(grandTotal)}</span>
              </div>
            </div>
          </div>

          {/* Quote notes */}
          {quote.notes && (
            <>
              <hr className="divider-light" />
              <p style={{ fontSize: 12, color: '#6B6862', fontStyle: 'italic' }}>{quote.notes}</p>
            </>
          )}

          {/* Terms */}
          <div className="terms">
            <h3>Terms &amp; Conditions</h3>
            <ul>
              {termsShown.map((t, i) => <li key={i}>{t}</li>)}
            </ul>
            {quote.valid_until && (
              <p className="quote-note">
                This quotation is valid until <strong>{formatDate(quote.valid_until)}</strong>. Please confirm your order before this date to lock in the above rates.
              </p>
            )}
          </div>

          {/* Signature blocks */}
          <div className="signature">
            <div className="sig-block">
              <div className="sig-line">Prepared by · {company.name}</div>
            </div>
            <div className="sig-block">
              <div className="sig-line">Accepted by · {toName ?? 'Customer'}</div>
            </div>
          </div>

          {/* Footer */}
          <div className="footer">
            {company.name}
            {company.city && company.state ? ` · ${company.city}, ${company.state}` : ''}
            {' · Computer-generated document'}
          </div>
        </div>
      </>
  )
}
