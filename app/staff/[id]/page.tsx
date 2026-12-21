// Capability: Platform (tenancy) — PLAT-031/032: one customer company.
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { ChevronRight } from 'lucide-react'
import { getCustomer } from '@/lib/staff/customers'
import { productLabel } from '@/lib/products/catalog'
import { istDate } from '@/lib/tenants/access'
import { createTrustedClient } from '@/lib/supabase/trusted'
import { CustomerStatus } from '@/components/staff/status'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { AccessCard, OwnerInvite, ProductsCard } from './customer-actions'

export const dynamic = 'force-dynamic'

const ACTION_LABEL: Record<string, string> = {
  customer_created: 'Company created',
  owner_reinvited: 'New invite sent',
  trial_extended: 'Trial extended',
  converted_to_customer: 'Switched to customer',
  customer_locked: 'Paused',
  customer_unlocked: 'Resumed',
  products_changed: 'Products changed',
  trial_ended: 'Trial ended — sign-in locked',
}

export default async function StaffCustomerPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const c = await getCustomer(id)
  if (!c) notFound()
  const { data: log } = await createTrustedClient().from('audit_log')
    .select('id, action, created_at, new_value, metadata')
    .eq('tenant_id', id).eq('entity_type', 'tenant').eq('entity_id', id)
    .in('action', Object.keys(ACTION_LABEL))
    .order('created_at', { ascending: false }).limit(20)

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-1.5 text-sm text-muted-foreground">
        <Link href="/staff" className="hover:text-foreground">Customers</Link>
        <ChevronRight className="size-3.5" />
        <span className="text-foreground">{c.name}</span>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-lg font-semibold">{c.name}</h1>
        <CustomerStatus access={c.access} accountType={c.accountType} trialEndsAt={c.trialEndsAt} />
      </div>
      <p className="-mt-2 text-sm text-muted-foreground">
        {c.products ? c.products.map(productLabel).join(', ') : 'All products'}
        {c.accountType === 'trial' && c.trialEndsAt ? ` · trial ends ${istDate(c.trialEndsAt)}, 11:59 pm` : ''}
        {` · ${c.people} ${c.people === 1 ? 'person' : 'people'}`}
      </p>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader><CardTitle className="text-base">Owner</CardTitle></CardHeader>
          <CardContent className="flex flex-col gap-4">
            {c.owners.length === 0 && <p className="text-sm text-muted-foreground">No owner login.</p>}
            {c.owners.map((o) => (
              <div key={o.id} className="flex flex-col gap-2">
                <div>
                  <p className="font-medium">{o.name}</p>
                  <p className="text-sm text-muted-foreground">{o.email ?? '—'}{o.phone ? ` · ${o.phone}` : ''}</p>
                </div>
                <OwnerInvite tenantId={c.id} owner={o} />
              </div>
            ))}
          </CardContent>
        </Card>
        <AccessCard
          tenantId={c.id}
          company={c.name}
          accountType={c.accountType}
          trialLocked={c.access.state === 'locked' && c.access.reason === 'trial_ended'}
          manualLocked={c.lockReason === 'manual'}
        />
        <ProductsCard tenantId={c.id} current={c.products} />
        <Card>
          <CardHeader><CardTitle className="text-base">History</CardTitle></CardHeader>
          <CardContent>
            {(log ?? []).length === 0 ? <p className="text-sm text-muted-foreground">Nothing yet.</p> : (
              <ul className="flex flex-col gap-2 text-sm">
                {(log ?? []).map((l) => (
                  <li key={l.id as string} className="flex justify-between gap-3">
                    <span>{ACTION_LABEL[l.action as string] ?? (l.action as string)}</span>
                    <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                      {new Date(l.created_at as string).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}
                      {(l.metadata as { staff_email?: string } | null)?.staff_email ? ` · ${(l.metadata as { staff_email: string }).staff_email}` : ''}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
