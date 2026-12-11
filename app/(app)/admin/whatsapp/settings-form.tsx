'use client'
import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { saveWhatsAppReminderSettings } from '@/lib/actions/whatsapp-settings'

export function WhatsAppSettingsForm({ enabled, campaign, canEdit }: { enabled: boolean; campaign: string; canEdit: boolean }) {
  const router = useRouter()
  const [name, setName] = useState(campaign)
  const [busy, start] = useTransition()

  function save(nextEnabled: boolean) {
    start(async () => {
      const r = await saveWhatsAppReminderSettings({ enabled: nextEnabled, campaign: name })
      if ('error' in r) toast.error(r.error)
      else { toast.success(nextEnabled ? 'WhatsApp reminders switched on' : 'WhatsApp reminders switched off'); router.refresh() }
    })
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="wa-campaign">AiSensy campaign name</Label>
        <Input id="wa-campaign" value={name} onChange={(e) => setName(e.target.value)} disabled={!canEdit || busy} />
        <p className="text-xs text-muted-foreground">
          The approved API campaign in your AiSensy account. Its template gets two values: the invoice number and the amount due.
        </p>
      </div>
      {canEdit ? (
        <div className="flex gap-2">
          {enabled ? (
            <>
              <Button variant="outline" onClick={() => save(true)} disabled={busy}>Save campaign</Button>
              <Button variant="destructive" onClick={() => save(false)} disabled={busy}>Switch off</Button>
            </>
          ) : (
            <Button onClick={() => save(true)} disabled={busy}>Switch on</Button>
          )}
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">Only the owner can change this.</p>
      )}
    </div>
  )
}
