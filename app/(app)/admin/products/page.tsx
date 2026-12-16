// Capability: Revenue (catalog) — STAB-17a: add and edit products one at a time.
import { redirect } from 'next/navigation'
import Link from 'next/link'
import { ChevronRight, Package } from 'lucide-react'
import { listProducts } from '@/lib/actions/products'
import { ProductsEditor } from './products-editor'

export const dynamic = 'force-dynamic'

export default async function ProductsPage() {
  const r = await listProducts()
  if ('error' in r) redirect('/login')
  return (
    <div className="p-4 md:p-6 flex flex-col gap-4 max-w-5xl">
      <div className="flex items-center gap-1.5 text-sm text-muted-foreground">
        <Link href="/admin" className="hover:text-foreground">Settings</Link>
        <ChevronRight className="size-3.5" />
        <span className="text-foreground">Products</span>
      </div>
      <div className="flex items-start gap-3">
        <Package className="size-5 mt-0.5 text-muted-foreground" />
        <div>
          <h1 className="text-lg font-semibold">Products and services</h1>
          <p className="text-sm text-muted-foreground">
            What you sell. Goods are kept in stock, reserved and dispatched; services (installation, commissioning, AMC)
            go on quotes, orders and invoices but are never dispatched. For many at once, use{' '}
            <Link href="/admin/import" className="underline">Import data</Link>.
          </p>
        </div>
      </div>
      <ProductsEditor products={r.products} masters={r.masters} canEdit={r.canEdit} />
    </div>
  )
}
