// Capability: Platform (tenancy) — PLAT-032: every customer company, with
// its products, trial status and owner.
import Link from 'next/link'
import { Plus } from 'lucide-react'
import { listCustomers } from '@/lib/staff/customers'
import { productLabel } from '@/lib/products/catalog'
import { CustomerStatus } from '@/components/staff/status'
import { Card, CardContent } from '@/components/ui/card'

export const dynamic = 'force-dynamic'

export default async function StaffCustomersPage({ searchParams }: { searchParams: Promise<{ show?: string }> }) {
  const { show } = await searchParams
  const all = await listCustomers()
  const trials = all.filter((c) => c.accountType === 'trial')
  const rows = show === 'trials' ? trials : show === 'locked' ? all.filter((c) => c.access.state === 'locked') : all
  const chip = (key: string | undefined, label: string, n: number) => (
    <Link
      href={key ? `/staff?show=${key}` : '/staff'}
      className={`rounded-full border px-3 py-1 text-sm ${show === key ? 'border-primary bg-primary/10 text-primary' : 'hover:bg-muted'}`}
    >
      {label} <span className="tabular-nums text-muted-foreground">{n}</span>
    </Link>
  )

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex-1">
          <h1 className="text-lg font-semibold">Customers</h1>
          <p className="text-sm text-muted-foreground">Create a company, choose its products, run a trial and invite the owner.</p>
        </div>
        <Link href="/staff/new" className="inline-flex h-9 items-center gap-1.5 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary/90">
          <Plus className="size-4" /> New customer
        </Link>
      </div>

      <div className="flex flex-wrap gap-2">
        {chip(undefined, 'All', all.length)}
        {chip('trials', 'On trial', trials.length)}
        {chip('locked', 'Locked', all.filter((c) => c.access.state === 'locked').length)}
      </div>

      <Card>
        <CardContent className="p-0">
          {rows.length === 0 ? (
            <p className="p-6 text-sm text-muted-foreground">No companies here yet. Use “New customer” to add one.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="border-b bg-muted/40 text-left text-xs text-muted-foreground">
                  <tr>
                    <th className="px-4 py-2 font-medium">Company</th>
                    <th className="px-4 py-2 font-medium">Status</th>
                    <th className="px-4 py-2 font-medium">Products</th>
                    <th className="px-4 py-2 font-medium">Owner</th>
                    <th className="px-4 py-2 font-medium text-right">People</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((c) => {
                    const o = c.owners[0]
                    return (
                      <tr key={c.id} className="border-b last:border-0 hover:bg-muted/30">
                        <td className="px-4 py-3">
                          <Link href={`/staff/${c.id}`} className="font-medium hover:underline">{c.name}</Link>
                          <p className="text-xs text-muted-foreground">Added {new Date(c.createdAt).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric' })}</p>
                        </td>
                        <td className="px-4 py-3"><CustomerStatus access={c.access} accountType={c.accountType} trialEndsAt={c.trialEndsAt} /></td>
                        <td className="px-4 py-3 text-muted-foreground">{c.products ? c.products.map(productLabel).join(', ') : 'All products'}</td>
                        <td className="px-4 py-3">
                          {o ? (
                            <>
                              <p>{o.name}</p>
                              <p className="text-xs text-muted-foreground">{o.email ?? '—'} · {o.signedIn ? 'signed in' : 'not signed in yet'}</p>
                            </>
                          ) : <span className="text-muted-foreground">—</span>}
                        </td>
                        <td className="px-4 py-3 text-right tabular-nums">{c.people}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
