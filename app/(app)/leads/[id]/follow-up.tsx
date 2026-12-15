'use client'
// Capability: Relationship (leads) — STAB-16: the next follow-up date.
import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { CalendarClock } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { setLeadFollowUp } from '@/lib/actions/leads'

export function FollowUpDate({ leadId, value, disabled }: { leadId: string; value: string | null; disabled?: boolean }) {
  const router = useRouter()
  const [date, setDate] = useState(value ?? '')
  const [busy, start] = useTransition()
  const save = (v: string | null) => start(async () => {
    const r = await setLeadFollowUp(leadId, v)
    if ('error' in r) { toast.error(r.error); return }
    toast.success(v ? 'Follow-up date saved' : 'Follow-up date cleared')
    router.refresh()
  })
  return (
    <div className="flex flex-col gap-1.5 border-t border-border pt-2">
      <label htmlFor="follow-up" className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <CalendarClock className="size-3.5" /> Next follow-up
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <Input id="follow-up" type="date" value={date} onChange={(e) => setDate(e.target.value)} className="h-8 w-40" disabled={busy || disabled} />
        <Button size="sm" variant="outline" disabled={busy || disabled || !date || date === value} onClick={() => save(date)}>Save</Button>
        {value && <Button size="sm" variant="ghost" disabled={busy || disabled} onClick={() => { setDate(''); save(null) }}>Clear</Button>}
      </div>
      <p className="text-xs text-muted-foreground">The lead owner is reminded that morning.</p>
    </div>
  )
}
