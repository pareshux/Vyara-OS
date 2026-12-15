// Capability: Platform (data import) — STAB-14: the Excel template for one list.
// Sheet 1: headings + two example rows (every column stored as text so codes keep
// leading zeros). Sheet 2: what each column takes, with this company's allowed values.
import { NextRequest, NextResponse } from 'next/server'
import ExcelJS from 'exceljs'
import { createClient } from '@/lib/supabase/server'
import { createTrustedClient } from '@/lib/supabase/trusted'
import { kindDef } from '@/lib/import/kinds'

export async function GET(req: NextRequest) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Not signed in' }, { status: 401 })
  const { data: p } = await supabase.from('user_profile').select('tenant_id, role').eq('id', user.id).single()
  if (!p || (p.role !== 'admin' && p.role !== 'manager')) return NextResponse.json({ error: 'Owners and managers only' }, { status: 403 })
  const def = kindDef(req.nextUrl.searchParams.get('kind') ?? '')
  if (!def) return NextResponse.json({ error: 'Unknown list' }, { status: 400 })

  const t = p.tenant_id as string
  const db = createTrustedClient()
  const or = `tenant_id.eq.${t},tenant_id.is.null`
  const allowed: Record<string, string> = {}
  const list = async (q: PromiseLike<{ data: Record<string, unknown>[] | null }>, f: (r: Record<string, unknown>) => string) =>
    ((await q).data ?? []).map(f).join(', ')
  const keys = new Set(def.fields.map((f) => f.key))
  if (def.kind === 'firms') {
    allowed.type = await list(db.from('relationship_type_master').select('code, label').or(or).eq('is_active', true).is('deleted_at', null), (r) => String(r.label))
    allowed.payment_terms = await list(db.from('payment_term').select('label').or(or).eq('is_active', true).is('deleted_at', null), (r) => String(r.label))
  }
  if (keys.has('unit')) allowed.unit = await list(db.from('product_unit').select('code').eq('tenant_id', t).eq('is_active', true).order('sort_order'), (r) => String(r.code))
  if (keys.has('gst_rate')) allowed.gst_rate = await list(db.from('tax_rate').select('rate_pct').or(or).eq('is_active', true).is('deleted_at', null).order('rate_pct'), (r) => `${Number(r.rate_pct)}`)
  if (def.kind === 'leads') allowed.source = await list(db.from('lead_source').select('label').or(or).eq('is_active', true).is('deleted_at', null), (r) => String(r.label))
  if (def.kind === 'price_list_entries') allowed.price_list = await list(db.from('price_list').select('code').eq('tenant_id', t).is('deleted_at', null), (r) => String(r.code))
  if (def.kind === 'opening_stock') allowed.warehouse = await list(db.from('warehouse').select('code').eq('tenant_id', t).eq('is_active', true).is('deleted_at', null), (r) => String(r.code))

  const wb = new ExcelJS.Workbook()
  const ws = wb.addWorksheet(def.label)
  ws.columns = def.fields.map((f) => ({ header: f.label + (f.required ? ' *' : ''), key: f.key, width: Math.max(14, f.label.length + 4), style: { numFmt: '@' } }))
  ws.getRow(1).font = { bold: true }
  ws.views = [{ state: 'frozen', ySplit: 1 }]
  for (const i of [0, 1]) ws.addRow(Object.fromEntries(def.fields.map((f) => [f.key, f.example[i]])))

  const help = wb.addWorksheet('How to fill')
  help.columns = [
    { header: 'Column', key: 'c', width: 24 }, { header: 'Required', key: 'r', width: 10 },
    { header: 'What to put', key: 'w', width: 70 }, { header: 'Your values', key: 'v', width: 60 },
  ]
  help.getRow(1).font = { bold: true }
  for (const f of def.fields) help.addRow({ c: f.label, r: f.required ? 'Yes' : '', w: f.help, v: allowed[f.key] ?? '' })
  help.addRow({})
  help.addRow({ c: 'Dates', w: 'Day first: 15/12/2026, 15-12-2026 or 15 Dec 2026.' })
  help.addRow({ c: 'Clearing a value', w: 'A blank cell leaves the saved value alone. Type a dash (-) to clear it.' })
  help.addRow({ c: 'Rows', w: 'Up to 5,000 rows per file. Keep the headings in row 1.' })
  help.getColumn('w').alignment = { wrapText: true, vertical: 'top' }
  help.getColumn('v').alignment = { wrapText: true, vertical: 'top' }

  const buf = await wb.xlsx.writeBuffer()
  return new NextResponse(buf as ArrayBuffer, {
    headers: {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="${def.kind}-template.xlsx"`,
    },
  })
}
