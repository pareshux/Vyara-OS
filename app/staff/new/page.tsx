// Capability: Platform (tenancy) — PLAT-031/032: new customer.
import Link from 'next/link'
import { ChevronRight } from 'lucide-react'
import { NewCustomerForm } from './new-customer-form'

export default function NewCustomerPage() {
  return (
    <div className="flex max-w-3xl flex-col gap-4">
      <div className="flex items-center gap-1.5 text-sm text-muted-foreground">
        <Link href="/staff" className="hover:text-foreground">Customers</Link>
        <ChevronRight className="size-3.5" />
        <span className="text-foreground">New customer</span>
      </div>
      <h1 className="text-lg font-semibold">New customer</h1>
      <NewCustomerForm />
    </div>
  )
}
