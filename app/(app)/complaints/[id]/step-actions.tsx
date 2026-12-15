'use client'

/**
 * STAB-07 (SRV-01) — complaint step buttons and the resolution form.
 *
 * The step buttons used to be plain server-action forms: if the server
 * refused a step (wrong role, missing notes) nothing visible happened.
 * They now show the reason. The resolution form replaces the old
 * "record notes via the action API" developer note, so whoever did the
 * work can record what was fixed and mark the complaint resolved.
 */

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { advanceComplaintStage, recordComplaintResolution } from '@/lib/actions/complaints'

export function StepButton({
  caption,
  label,
  variant,
  action,
  successMessage,
  confirmText,
}: {
  caption: string
  label: string
  variant: 'outline' | 'default' | 'destructive-ghost'
  /** Server action: returns an error message, or null on success. */
  action: () => Promise<string | null>
  successMessage: string
  confirmText?: string
}) {
  const router = useRouter()
  const [pending, startTransition] = useTransition()
  const btnProps = variant === 'destructive-ghost'
    ? { variant: 'ghost' as const, className: 'text-destructive hover:bg-destructive/10' }
    : { variant: variant as 'outline' | 'default' }

  function run() {
    if (confirmText && !window.confirm(confirmText)) return
    startTransition(async () => {
      const err = await action()
      if (err) {
        toast.error(err)
        return
      }
      toast.success(successMessage)
      router.refresh()
    })
  }

  return (
    <div className="flex items-center justify-between gap-3 flex-wrap">
      <p className="text-sm text-muted-foreground flex-1 min-w-0">{caption}</p>
      <Button type="button" size="sm" onClick={run} disabled={pending} {...btnProps}>
        {pending ? 'Saving…' : `${label} →`}
      </Button>
    </div>
  )
}

export function ResolveForm({ complaintId }: { complaintId: string }) {
  const router = useRouter()
  const [notes, setNotes] = useState('')
  const [rootCause, setRootCause] = useState('')
  const [pending, startTransition] = useTransition()

  function submit() {
    if (!notes.trim()) {
      toast.error('Write what was done to fix it')
      return
    }
    startTransition(async () => {
      const r = await recordComplaintResolution({
        complaint_id: complaintId,
        resolution_notes: notes,
        root_cause: rootCause || undefined,
      })
      if (!r.ok) {
        toast.error(r.error)
        return
      }
      toast.success('Marked resolved')
      router.refresh()
    })
  }

  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-muted-foreground">
        Record what was done. Saving marks the complaint resolved; a manager closes it once the customer confirms.
      </p>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="resolution-notes" className="text-xs">What was done *</Label>
        <Textarea
          id="resolution-notes"
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          rows={3}
          placeholder="e.g. Replaced the capacitor on the outdoor unit; tested 30 min, cooling normal"
        />
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="root-cause" className="text-xs">Root cause (optional)</Label>
        <Input
          id="root-cause"
          value={rootCause}
          onChange={(e) => setRootCause(e.target.value)}
          placeholder="e.g. Voltage fluctuation"
        />
      </div>
      <div className="flex justify-end">
        <Button size="sm" onClick={submit} disabled={pending}>
          {pending ? 'Saving…' : 'Save and mark resolved →'}
        </Button>
      </div>
    </div>
  )
}

/** STAB-16: put a complaint on hold while waiting for the customer (stops its clock). */
export function HoldForm({ complaintId }: { complaintId: string }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [reason, setReason] = useState('')
  const [pending, startTransition] = useTransition()
  if (!open) {
    return (
      <div className="flex flex-col gap-1">
        <p className="text-xs text-muted-foreground">Waiting for the customer (access to site, a part they’re buying, their go-ahead)? Put it on hold — the response-time clock stops until you resume.</p>
        <div><Button variant="outline" size="sm" onClick={() => setOpen(true)}>Put on hold…</Button></div>
      </div>
    )
  }
  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor="hold-reason" className="text-xs">What are you waiting for from the customer? *</Label>
      <Input id="hold-reason" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Site closed till Monday; customer to give access" disabled={pending} />
      <div className="flex gap-2">
        <Button size="sm" disabled={pending || !reason.trim()} onClick={() => startTransition(async () => {
          const r = await advanceComplaintStage({ complaint_id: complaintId, to_stage_key: 'on_hold', remark: reason })
          if (!r.ok) { toast.error(r.error); return }
          toast.success('On hold'); setOpen(false); router.refresh()
        })}>Put on hold</Button>
        <Button size="sm" variant="ghost" disabled={pending} onClick={() => setOpen(false)}>Cancel</Button>
      </div>
    </div>
  )
}
