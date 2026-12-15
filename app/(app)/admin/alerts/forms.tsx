'use client'
// Capability: Platform (notifications) — STAB-15: Settings → Alerts forms.
import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Copy, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import {
  addHoliday, removeHoliday, saveAisensyKey, saveAlertSettings, sendTestAlert,
} from '@/lib/actions/alerts'
import type { AlertSettings } from '@/lib/alerts/settings'
import { GROUP_LABEL, BUNDLE_TEMPLATE, SUMMARY_TEMPLATE, type AlertGroup } from '@/lib/alerts/events'

const DAYS = [
  { n: 1, l: 'Mon' }, { n: 2, l: 'Tue' }, { n: 3, l: 'Wed' }, { n: 4, l: 'Thu' },
  { n: 5, l: 'Fri' }, { n: 6, l: 'Sat' }, { n: 7, l: 'Sun' },
]

type EventRow = { code: string; label: string; group: AlertGroup; mutable: boolean; template: string; defaultCampaign: string }

export function AlertSettingsForm({ canEdit, initial, events }: { canEdit: boolean; initial: AlertSettings; events: EventRow[] }) {
  const router = useRouter()
  const [busy, start] = useTransition()
  const [enabled, setEnabled] = useState(initial.enabled)
  const [startT, setStartT] = useState(initial.hours.start)
  const [endT, setEndT] = useState(initial.hours.end)
  const [days, setDays] = useState<number[]>(initial.hours.days)
  const [ev, setEv] = useState(initial.events)
  const [summary, setSummary] = useState(initial.summaryCampaign)
  const [bundle, setBundle] = useState(initial.bundleCampaign)
  const [showTemplates, setShowTemplates] = useState(false)

  function save(nextEnabled = enabled) {
    start(async () => {
      const r = await saveAlertSettings({
        enabled: nextEnabled, hours: { start: startT, end: endT, days }, events: ev,
        summaryCampaign: summary, bundleCampaign: bundle,
      })
      if ('error' in r) { toast.error(r.error); return }
      setEnabled(nextEnabled)
      toast.success(nextEnabled !== initial.enabled ? (nextEnabled ? 'WhatsApp alerts switched on' : 'WhatsApp alerts switched off') : 'Alert settings saved')
      router.refresh()
    })
  }

  const groups = [...new Set(events.map((e) => e.group))]
  const copy = (text: string) => { navigator.clipboard?.writeText(text); toast.success('Copied') }

  return (
    <>
      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-base">WhatsApp alerts</CardTitle></CardHeader>
        <CardContent className="flex flex-col gap-4 text-sm">
          <p>
            Status:{' '}
            <span className={enabled ? 'font-medium text-emerald-700' : 'font-medium text-muted-foreground'}>{enabled ? 'On' : 'Off'}</span>
          </p>
          <div className="flex flex-col gap-2">
            <Label>Working hours (India time)</Label>
            <div className="flex flex-wrap items-center gap-2">
              <Input type="time" value={startT} onChange={(e) => setStartT(e.target.value)} disabled={!canEdit || busy} className="w-32" aria-label="Start" />
              <span className="text-muted-foreground">to</span>
              <Input type="time" value={endT} onChange={(e) => setEndT(e.target.value)} disabled={!canEdit || busy} className="w-32" aria-label="End" />
            </div>
            <div className="flex flex-wrap gap-1.5">
              {DAYS.map((d) => {
                const on = days.includes(d.n)
                return (
                  <button key={d.n} type="button" disabled={!canEdit || busy}
                    onClick={() => setDays(on ? days.filter((x) => x !== d.n) : [...days, d.n])}
                    className={`h-9 min-w-12 rounded-md border px-2 text-sm ${on ? 'border-primary bg-primary/10 text-primary font-medium' : 'text-muted-foreground'}`}
                    aria-pressed={on}>{d.l}</button>
                )
              })}
            </div>
            <p className="text-xs text-muted-foreground">
              Outside these hours WhatsApp alerts wait and go in the next morning summary. Critical complaints are sent straight away.
              Everyone with something on their plate gets a summary at the start of the working day; owners also see company totals.
            </p>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-base">Which alerts go on WhatsApp</CardTitle></CardHeader>
        <CardContent className="flex flex-col gap-4 text-sm">
          <p className="text-xs text-muted-foreground">
            Every alert shows in the app. Ticked ones also go on WhatsApp. &ldquo;Can mute&rdquo; alerts can be turned off by each person;
            work assigned to someone and escalations can&apos;t be muted.
            {' '}<button type="button" className="underline" onClick={() => setShowTemplates(!showTemplates)}>
              {showTemplates ? 'Hide campaigns and template text' : 'Show campaigns and template text'}
            </button>
          </p>
          {groups.map((g) => (
            <div key={g} className="flex flex-col gap-1">
              <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{GROUP_LABEL[g]}</p>
              <ul className="divide-y rounded-md border">
                {events.filter((e) => e.group === g).map((e) => (
                  <li key={e.code} className="flex flex-col gap-2 px-3 py-2">
                    <label className="flex items-center gap-3 min-h-9">
                      <input type="checkbox" className="size-4" disabled={!canEdit || busy}
                        checked={ev[e.code]?.whatsapp ?? false}
                        onChange={(x) => setEv({ ...ev, [e.code]: { ...ev[e.code], whatsapp: x.target.checked } })} />
                      <span className="flex-1">{e.label}</span>
                      {e.mutable && <span className="text-xs text-muted-foreground">Can mute</span>}
                    </label>
                    {showTemplates && (
                      <div className="flex flex-col gap-1.5 pl-7">
                        <Input value={ev[e.code]?.campaign ?? e.defaultCampaign} disabled={!canEdit || busy} aria-label={`Campaign for ${e.label}`}
                          onChange={(x) => setEv({ ...ev, [e.code]: { ...ev[e.code], campaign: x.target.value } })} className="font-mono text-xs" />
                        <TemplateText text={e.template} onCopy={copy} />
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          ))}
          {showTemplates && (
            <div className="flex flex-col gap-3 rounded-md border p-3">
              <div className="flex flex-col gap-1.5">
                <Label>Morning summary campaign</Label>
                <Input value={summary} onChange={(e) => setSummary(e.target.value)} disabled={!canEdit || busy} className="font-mono text-xs" />
                <TemplateText text={SUMMARY_TEMPLATE} onCopy={copy} />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label>Several alerts at once campaign</Label>
                <Input value={bundle} onChange={(e) => setBundle(e.target.value)} disabled={!canEdit || busy} className="font-mono text-xs" />
                <TemplateText text={BUNDLE_TEMPLATE} onCopy={copy} />
              </div>
              <p className="text-xs text-muted-foreground">
                More than three alerts for one person within 15 minutes go as one message. Nobody gets more than 10 WhatsApp alerts a day
                (escalations and critical complaints excepted); the rest stay in the app.
              </p>
            </div>
          )}
          {canEdit ? (
            <div className="flex flex-wrap gap-2">
              <Button onClick={() => save()} disabled={busy} variant={enabled ? 'default' : 'outline'}>Save</Button>
              {enabled
                ? <Button variant="destructive" onClick={() => save(false)} disabled={busy}>Switch WhatsApp alerts off</Button>
                : <Button onClick={() => save(true)} disabled={busy}>Save and switch WhatsApp alerts on</Button>}
            </div>
          ) : <p className="text-xs text-muted-foreground">Only the owner can change this.</p>}
        </CardContent>
      </Card>
    </>
  )
}

function TemplateText({ text, onCopy }: { text: string; onCopy: (t: string) => void }) {
  return (
    <div className="flex items-start gap-2 rounded bg-muted/50 px-2 py-1.5 text-xs">
      <span className="flex-1">{text}</span>
      <button type="button" onClick={() => onCopy(text)} aria-label="Copy template text" className="text-muted-foreground hover:text-foreground">
        <Copy className="size-3.5" />
      </button>
    </div>
  )
}

export function KeyForm({ connected }: { connected: boolean }) {
  const router = useRouter()
  const [busy, start] = useTransition()
  const [key, setKey] = useState('')
  function run(value: string | null) {
    start(async () => {
      const r = await saveAisensyKey(value)
      if ('error' in r) toast.error(r.error)
      else { toast.success(value ? 'WhatsApp account connected' : 'WhatsApp account disconnected'); setKey(''); router.refresh() }
    })
  }
  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor="aisensy-key">{connected ? 'Replace AiSensy API key' : 'AiSensy API key'}</Label>
      <div className="flex flex-wrap gap-2">
        <Input id="aisensy-key" type="password" autoComplete="off" value={key} onChange={(e) => setKey(e.target.value)}
          placeholder="Paste the key from AiSensy → Manage → API key" className="flex-1 min-w-60" disabled={busy} />
        <Button onClick={() => run(key)} disabled={busy || !key.trim()}>{connected ? 'Replace' : 'Connect'}</Button>
        {connected && <Button variant="outline" onClick={() => run(null)} disabled={busy}>Disconnect</Button>}
      </div>
      <p className="text-xs text-muted-foreground">Stored on the server and never shown again — only its last four characters.</p>
    </div>
  )
}

export function TestButton() {
  const [busy, start] = useTransition()
  return (
    <div>
      <Button variant="outline" size="sm" disabled={busy} onClick={() => start(async () => {
        const r = await sendTestAlert()
        if ('error' in r) toast.error(r.error); else toast.success('Test sent to your mobile')
      })}>Send me a test message</Button>
    </div>
  )
}

export function HolidayEditor({ canEdit, holidays }: { canEdit: boolean; holidays: Array<{ id: string; date: string; name: string; past: boolean }> }) {
  const router = useRouter()
  const [busy, start] = useTransition()
  const [date, setDate] = useState('')
  const [name, setName] = useState('')
  const upcoming = holidays.filter((h) => !h.past)
  const fmt = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })
  return (
    <div className="flex flex-col gap-3">
      {upcoming.length === 0 ? <p className="text-muted-foreground">No upcoming holidays.</p> : (
        <ul className="divide-y rounded-md border">
          {upcoming.map((h) => (
            <li key={h.id} className="flex items-center gap-3 px-3 py-2">
              <span className="w-36 tabular-nums">{fmt(h.date)}</span>
              <span className="flex-1">{h.name}</span>
              {canEdit && (
                <button type="button" aria-label={`Remove ${h.name}`} disabled={busy} className="text-muted-foreground hover:text-red-700"
                  onClick={() => start(async () => {
                    const r = await removeHoliday(h.id)
                    if ('error' in r) toast.error(r.error); else router.refresh()
                  })}><Trash2 className="size-4" /></button>
              )}
            </li>
          ))}
        </ul>
      )}
      {canEdit && (
        <div className="flex flex-wrap gap-2">
          <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="w-44" aria-label="Holiday date" disabled={busy} />
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Diwali" className="flex-1 min-w-40" aria-label="Holiday name" disabled={busy} />
          <Button variant="outline" disabled={busy || !date || !name.trim()} onClick={() => start(async () => {
            const r = await addHoliday(date, name)
            if ('error' in r) toast.error(r.error); else { setDate(''); setName(''); toast.success('Holiday added'); router.refresh() }
          })}>Add holiday</Button>
        </div>
      )}
    </div>
  )
}
