'use client'
// Capability: Platform (attachments) — open a stored file in a new tab.
// The link is signed on click (files are private), so it never goes stale.
import { useState, type ReactNode } from 'react'
import { toast } from 'sonner'
import { getSignedAttachmentUrl } from '@/lib/actions/attachments'
import { cn } from '@/lib/utils'

export function OpenFile({ id, children, className, title }: { id: string; children: ReactNode; className?: string; title?: string }) {
  const [busy, setBusy] = useState(false)
  return (
    <button type="button" title={title} disabled={busy} className={cn('text-left hover:underline disabled:opacity-60', className)}
      onClick={async () => {
        // Open the tab first so the browser doesn't treat it as a pop-up.
        const tab = window.open('', '_blank')
        setBusy(true)
        const r = await getSignedAttachmentUrl(id).finally(() => setBusy(false))
        if (!r.ok) { tab?.close(); toast.error(r.error === 'Sign URL failed' || r.error.includes('not found') ? 'That file isn’t in storage yet.' : r.error); return }
        if (tab) tab.location.href = r.url
        else window.location.href = r.url
      }}>
      {children}
    </button>
  )
}
