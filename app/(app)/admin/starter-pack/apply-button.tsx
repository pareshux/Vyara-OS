'use client'
import { useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { applyStarterPackForCompany } from '@/lib/actions/starter-pack'

export function ApplyPackButton({ packId, packName, disabled }: { packId: string; packName: string; disabled: boolean }) {
  const router = useRouter()
  const [busy, start] = useTransition()
  return (
    <Button
      className="self-start"
      disabled={disabled || busy}
      onClick={() => start(async () => {
        const r = await applyStarterPackForCompany(packId)
        if ('error' in r) { toast.error(r.error); return }
        const n = r.report.reduce((a, l) => a + l.add.length, 0)
        toast.success(n ? `Added ${n} item${n === 1 ? '' : 's'} from “${packName}”` : 'Nothing to add')
        router.refresh()
      })}
    >
      {busy ? 'Adding…' : 'Add what’s missing'}
    </Button>
  )
}
