// Capability: Platform — STAB-14: each company's own units.
import { redirect } from 'next/navigation'
import Link from 'next/link'
import { ChevronRight, Ruler } from 'lucide-react'
import { listUnits } from '@/lib/actions/units'
import { UnitsEditor } from './units-editor'

export const dynamic = 'force-dynamic'

export default async function UnitsPage() {
  const r = await listUnits()
  if ('error' in r) redirect('/login')
  return (
    <div className="p-4 md:p-6 flex flex-col gap-4 max-w-2xl">
      <div className="flex items-center gap-1.5 text-sm text-muted-foreground">
        <Link href="/admin" className="hover:text-foreground">Settings</Link>
        <ChevronRight className="size-3.5" />
        <span className="text-foreground">Units</span>
      </div>
      <div className="flex items-start gap-3">
        <Ruler className="size-5 mt-0.5 text-muted-foreground" />
        <div>
          <h1 className="text-lg font-semibold">Units</h1>
          <p className="text-sm text-muted-foreground">The units your products are sold in. A unit products use can be retired but not renamed or deleted.</p>
        </div>
      </div>
      <UnitsEditor units={r.units} canEdit={r.canEdit} />
    </div>
  )
}
