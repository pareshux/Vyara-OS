'use client'

// STAB-17a: reserve stock for an order after the fact — stock that arrived
// after the order was created, or an order created before the reservation
// rule was fixed.

import { useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { PackageCheck } from 'lucide-react'
import { attemptReserveOrderLines } from '@/lib/actions/reservations'

export function ReserveStockButton({ orderId }: { orderId: string }) {
  const router = useRouter()
  const [pending, startTransition] = useTransition()

  function reserve() {
    startTransition(async () => {
      const res = await attemptReserveOrderLines(orderId)
      if ('error' in res) { toast.error(res.error); return }
      const lines = res.results.filter((r) => r.status !== 'service' && r.message !== 'Already dispatched')
      const reserved = lines.filter((r) => r.status === 'reserved' || r.status === 'partial')
      const short = lines.filter((r) => r.status === 'backorder' || r.status === 'partial')
      const failed = lines.filter((r) => r.status === 'error')
      if (failed.length) toast.error(`Couldn't reserve ${failed.map((f) => f.sku_code).join(', ')}: ${failed[0].message ?? 'error'}`)
      else if (short.length) toast.warning(`Reserved what's in stock. Short: ${short.map((r) => `${r.sku_code} (${r.requested - r.reserved})`).join(', ')}`)
      else if (reserved.length) toast.success('Stock reserved for this order')
      else toast.info('Nothing left to reserve')
      router.refresh()
    })
  }

  return (
    <Button size="sm" variant="outline" onClick={reserve} disabled={pending}>
      <PackageCheck className="size-3.5 mr-1" />
      {pending ? 'Reserving…' : 'Reserve stock'}
    </Button>
  )
}
