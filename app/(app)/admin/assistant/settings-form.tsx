'use client'
// Capability: Intelligence (assistant) — INT-009: owner switches the assistant
// on or off and sets the daily question limits.
import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { saveAssistantSettings } from '@/lib/actions/assistant'
import type { AssistantSettings } from '@/lib/assistant/settings'
import { TIER_LABEL, type ModelTier } from '@/lib/assistant/models'

export function AssistantSettingsForm({ initial }: { initial: AssistantSettings }) {
  const router = useRouter()
  const [busy, start] = useTransition()
  const [enabled, setEnabled] = useState(initial.enabled)
  const [model, setModel] = useState<ModelTier>(initial.model)
  const [person, setPerson] = useState(String(initial.person_daily_limit))
  const [company, setCompany] = useState(String(initial.company_daily_limit))
  const ok = (v: string) => /^\d+$/.test(v.trim()) && Number(v) <= 5000
  const bad = !ok(person) || !ok(company) || Number(person) > Number(company)
  const changed = enabled !== initial.enabled || model !== initial.model || Number(person) !== initial.person_daily_limit || Number(company) !== initial.company_daily_limit
  const save = () => start(async () => {
    const r = await saveAssistantSettings({ enabled, model, person_daily_limit: Number(person), company_daily_limit: Number(company) })
    if ('error' in r) toast.error(r.error); else { toast.success('Assistant settings saved'); router.refresh() }
  })
  return (
    <Card>
      <CardHeader className="pb-2"><CardTitle className="text-base">Settings</CardTitle></CardHeader>
      <CardContent className="flex flex-col gap-4 text-sm">
        <label className="flex items-start gap-3">
          <input type="checkbox" className="mt-0.5 size-4" checked={enabled} disabled={busy} onChange={(e) => setEnabled(e.target.checked)} />
          <span>
            <span className="font-medium">Show the Ask button</span>
            <span className="block text-xs text-muted-foreground">For owners and managers, on every page. Off hides it and refuses questions.</span>
          </span>
        </label>
        <fieldset className="flex flex-col gap-2">
          <legend className="font-medium">Model</legend>
          {(['fast', 'strong'] as const).map((t) => (
            <label key={t} className="flex items-start gap-3">
              <input type="radio" name="a-model" className="mt-0.5 size-4" checked={model === t} disabled={busy} onChange={() => setModel(t)} />
              <span>
                <span>{TIER_LABEL[t]}</span>
                <span className="block text-xs text-muted-foreground">
                  {t === 'fast'
                    ? 'About ₹0.10 a question. If it gets into trouble (a lookup fails or it can’t finish) the stronger model answers instead.'
                    : 'About ₹2 a question. Use it if the test below shows the fast model getting answers wrong.'}
                </span>
              </span>
            </label>
          ))}
        </fieldset>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="a-person">Questions per person per day</Label>
            <Input id="a-person" inputMode="numeric" value={person} disabled={busy} onChange={(e) => setPerson(e.target.value)} aria-invalid={!ok(person)} className="w-28 tabular-nums" />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="a-company">Questions for the whole company per day</Label>
            <Input id="a-company" inputMode="numeric" value={company} disabled={busy} onChange={(e) => setCompany(e.target.value)} aria-invalid={!ok(company)} className="w-28 tabular-nums" />
          </div>
        </div>
        {bad && <p className="text-xs text-rose-700">Use whole numbers from 0 to 5,000; one person&apos;s limit can&apos;t be more than the company&apos;s.</p>}
        <div><Button onClick={save} disabled={busy || bad || !changed}>Save</Button></div>
      </CardContent>
    </Card>
  )
}
