// Capability: Platform — STAB-09: company details + document numbering.
import { redirect } from 'next/navigation'
import Link from 'next/link'
import { Building2, ChevronRight } from 'lucide-react'
import { createClient } from '@/lib/supabase/server'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { parseTenantSettings } from '@/lib/tenants/settings-schema'
import { DOC_KINDS } from '@/lib/codes/templates'
import { stateCodeFor } from '@/lib/gst/states'
import { CompanyDetailsForm } from './details-form'
import { NumberingForm } from './numbering-form'

export const dynamic = 'force-dynamic'

export default async function CompanySettingsPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')
  const { data: profile } = await supabase.from('user_profile').select('role').eq('id', user.id).single()
  if (profile?.role !== 'admin' && profile?.role !== 'manager') redirect('/dashboard')
  const canEdit = profile.role === 'admin'

  const { data: tenant } = await supabase.from('tenant').select('name, settings').single()
  const { settings } = parseTenantSettings(tenant?.settings)
  const company = settings.company

  // What the next number of each kind will be (owner only — the function refuses others).
  const next: Record<string, string> = {}
  if (canEdit) {
    const { data } = await supabase.rpc('peek_doc_numbers' as never)
    for (const r of (data ?? []) as { kind: string; next_number: string }[]) next[r.kind] = r.next_number
  }

  const rows = DOC_KINDS.map((k) => ({
    kind: k.kind,
    label: k.label,
    group: k.group,
    template: settings.codes[k.kind] ?? k.defaultTemplate,
    isDefault: !settings.codes[k.kind],
    next: next[k.kind] ?? null,
  }))

  return (
    <div className="p-4 md:p-6 flex flex-col gap-4 max-w-3xl">
      <div className="flex items-center gap-1.5 text-sm text-muted-foreground">
        <Link href="/admin" className="hover:text-foreground">Settings</Link>
        <ChevronRight className="size-3.5" />
        <span className="text-foreground font-medium">Company</span>
      </div>
      <div className="flex items-center gap-3">
        <div className="flex size-10 items-center justify-center rounded-xl bg-primary/10 text-primary">
          <Building2 className="size-5" />
        </div>
        <div>
          <h1 className="text-lg font-semibold">Company details and numbering</h1>
          <p className="text-sm text-muted-foreground">
            Printed on quotes, orders, invoices and purchase orders. The state decides whether a purchase is
            charged IGST or CGST + SGST.
          </p>
        </div>
      </div>

      <Card>
        <CardHeader><CardTitle className="text-base">Company details</CardTitle></CardHeader>
        <CardContent>
          <CompanyDetailsForm
            canEdit={canEdit}
            initial={{
              name: company.name ?? tenant?.name ?? '',
              gstin: company.gstin ?? '',
              pan: company.pan ?? '',
              address: company.address ?? '',
              city: company.city ?? '',
              pincode: company.pincode ?? '',
              state_code: company.state_code ?? stateCodeFor(company.state) ?? '',
              phone: company.phone ?? '',
              email: company.email ?? '',
              quote_terms: (company as { quote_terms?: string | null }).quote_terms ?? '',
            }}
          />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Document numbering</CardTitle>
          <p className="text-sm text-muted-foreground">
            Each document type counts on its own, for this company only. Use <code className="font-mono">{'{fy}'}</code> to
            restart the count every financial year (April–March).
          </p>
        </CardHeader>
        <CardContent>
          <NumberingForm canEdit={canEdit} rows={rows} />
        </CardContent>
      </Card>
    </div>
  )
}
