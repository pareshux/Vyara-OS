'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Archive } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog'
import { archiveProject } from '@/lib/actions/projects'

export function ArchiveProjectButton({ projectId }: { projectId: string }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [reason, setReason] = useState('')
  const [busy, startTransition] = useTransition()

  function confirm() {
    startTransition(async () => {
      const res = await archiveProject(projectId, reason)
      if ('error' in res) { toast.error(res.error); return }
      toast.success('Project archived')
      setOpen(false)
      router.push('/projects')
    })
  }

  return (
    <>
      <Button size="sm" variant="ghost" onClick={() => setOpen(true)} className="text-muted-foreground">
        <Archive className="size-3.5 mr-1.5" /> Archive
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Archive this project?</DialogTitle>
            <DialogDescription>
              It disappears from project lists and the dashboard. Its quotes, orders and history are kept.
            </DialogDescription>
          </DialogHeader>
          <Textarea
            rows={3}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Why are you archiving it? (e.g. duplicate, customer dropped the project)"
          />
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setOpen(false)} disabled={busy}>Cancel</Button>
            <Button variant="destructive" onClick={confirm} disabled={busy || !reason.trim()}>
              {busy ? 'Archiving…' : 'Archive project'}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  )
}
