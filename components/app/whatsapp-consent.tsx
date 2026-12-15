'use client'
// Capability: Platform (notifications) — STAB-15: the one-time WhatsApp question.
// Shown once the company has WhatsApp alerts on and the person hasn't answered.
import { useTransition } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { MessageCircle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { setMyWhatsAppAlerts } from '@/lib/actions/alerts'

export function WhatsAppConsent({ hasPhone, phoneMasked }: { hasPhone: boolean; phoneMasked: string | null }) {
  const router = useRouter()
  const [busy, start] = useTransition()
  const answer = (yes: boolean) => start(async () => {
    const r = await setMyWhatsAppAlerts(yes)
    if ('error' in r) { toast.error(r.error); return }
    toast.success(yes ? 'You will get work alerts on WhatsApp' : 'Alerts will stay in the app')
    router.refresh()
  })
  return (
    <div role="region" aria-label="WhatsApp alerts" className="border-b bg-primary/5 px-4 py-3 md:px-6">
      <div className="flex flex-col gap-2 md:flex-row md:items-center md:gap-4">
        <MessageCircle className="hidden size-5 text-primary md:block" />
        <p className="flex-1 text-sm">
          Get work alerts — stages for you, complaints, approvals — on WhatsApp
          {hasPhone ? <> at <span className="tabular-nums font-medium">{phoneMasked}</span></> : null}?
          {' '}You can change this on your profile.
        </p>
        <div className="flex gap-2">
          {hasPhone
            ? <Button size="sm" disabled={busy} onClick={() => answer(true)}>Yes, on WhatsApp</Button>
            : <Button size="sm" asChild><Link href="/profile">Add my mobile first</Link></Button>}
          <Button size="sm" variant="outline" disabled={busy} onClick={() => answer(false)}>No, app only</Button>
        </div>
      </div>
    </div>
  )
}
