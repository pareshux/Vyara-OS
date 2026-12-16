'use client'

// STAB-17d: a draft expense (receipt step closed before submitting) can be
// submitted later from here, with or without a receipt.

import { useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { submitExpense } from '@/lib/actions/expenses'

export function SubmitDraftButton({ expenseId }: { expenseId: string }) {
  const router = useRouter()
  const [busy, start] = useTransition()
  return (
    <Button size="xs" variant="outline" disabled={busy} onClick={() => start(async () => {
      const r = await submitExpense(expenseId)
      if (!r.ok) { toast.error(r.error); return }
      toast.success(r.status === 'approved' ? 'Expense approved' : r.status === 'submitted' ? 'Expense submitted for approval' : 'Expense saved')
      router.refresh()
    })}>
      {busy ? 'Submitting…' : 'Submit'}
    </Button>
  )
}
