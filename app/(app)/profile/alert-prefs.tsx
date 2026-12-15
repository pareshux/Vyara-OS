'use client'
// Capability: Platform (notifications) — STAB-15: my WhatsApp alerts and mutes.
import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { setMyAlertMutes, setMyWhatsAppAlerts } from '@/lib/actions/alerts'

export function AlertPrefs({ companyOn, whatsapp, hasPhone, mutable, muted }: {
  companyOn: boolean
  whatsapp: boolean | null
  hasPhone: boolean
  mutable: Array<{ code: string; label: string }>
  muted: string[]
}) {
  const router = useRouter()
  const [busy, start] = useTransition()
  const [mute, setMute] = useState<string[]>(muted)
  const answer = (yes: boolean) => start(async () => {
    const r = await setMyWhatsAppAlerts(yes)
    if ('error' in r) toast.error(r.error); else { toast.success(yes ? 'WhatsApp alerts on' : 'WhatsApp alerts off'); router.refresh() }
  })
  const saveMutes = () => start(async () => {
    const r = await setMyAlertMutes(mute)
    if ('error' in r) toast.error(r.error); else { toast.success('Saved'); router.refresh() }
  })
  return (
    <div className="flex flex-col gap-3 text-sm">
      <p className="font-medium">Work alerts</p>
      {!companyOn ? (
        <p className="text-muted-foreground">Your alerts show in the app. Your company hasn&apos;t switched on WhatsApp alerts.</p>
      ) : (
        <div className="flex flex-col gap-2">
          <p>
            WhatsApp:{' '}
            <span className="font-medium">{whatsapp === true ? 'On' : whatsapp === false ? 'Off' : 'Not answered'}</span>
            {!hasPhone && <span className="block text-xs text-amber-700">Add your mobile number above to get alerts on WhatsApp.</span>}
          </p>
          <div className="flex gap-2">
            {whatsapp !== true && <Button size="sm" disabled={busy || !hasPhone} onClick={() => answer(true)}>Get alerts on WhatsApp</Button>}
            {whatsapp !== false && <Button size="sm" variant="outline" disabled={busy} onClick={() => answer(false)}>App only</Button>}
          </div>
        </div>
      )}
      <div className="flex flex-col gap-1.5 border-t pt-3">
        <p className="text-muted-foreground text-xs">
          Mute these on WhatsApp (they still show in the app). Work given to you and escalations can&apos;t be muted.
        </p>
        <ul className="flex flex-col">
          {mutable.map((m) => (
            <li key={m.code}>
              <label className="flex min-h-10 items-center gap-3">
                <input type="checkbox" className="size-4" checked={mute.includes(m.code)} disabled={busy}
                  onChange={(e) => setMute(e.target.checked ? [...mute, m.code] : mute.filter((c) => c !== m.code))} />
                {m.label}
              </label>
            </li>
          ))}
        </ul>
        <div><Button size="sm" variant="outline" disabled={busy} onClick={saveMutes}>Save mutes</Button></div>
      </div>
    </div>
  )
}
