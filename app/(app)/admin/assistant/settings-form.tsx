'use client'
// Capability: Intelligence (assistant) — INT-009: the owner switches the
// assistant on or off and sets how many questions one person can ask a day.
// What the plan includes (questions a month, the model) is set by Mindbox —
// see PlanForm, shown to Mindbox staff only.
import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { saveAssistantPlan, saveAssistantSettings } from '@/lib/actions/assistant'
import type { AssistantPlan, AssistantSettings } from '@/lib/assistant/settings'
import { TIER_LABEL, type ModelTier } from '@/lib/assistant/models'

export function AssistantSettingsForm({ initial, companyDaily }: { initial: AssistantSettings; companyDaily: number }) {
  const router = useRouter()
  const [busy, start] = useTransition()
  const [enabled, setEnabled] = useState(initial.enabled)
  const [person, setPerson] = useState(String(initial.person_daily_limit))
  const okNum = /^\d+$/.test(person.trim()) && Number(person) <= companyDaily
  const changed = enabled !== initial.enabled || Number(person) !== initial.person_daily_limit
  const save = () => start(async () => {
    const r = await saveAssistantSettings({ enabled, person_daily_limit: Number(person) })
    if ('error' in r) toast.error(r.error); else { toast.success('Assistant settings saved'); router.refresh() }
  })
  return (
    <Card>
      <CardHeader className="pb-2"><CardTitle className="text-base">Settings</CardTitle></CardHeader>
      <CardContent className="flex flex-col gap-4 text-sm">
        <label className="flex items-start gap-3">
          <input type="checkbox" className="mt-0.5 size-4" checked={enabled} disabled={busy} onChange={(e) => setEnabled(e.target.checked)} />
          <span>
            <span className="font-medium">Show Ask Mindbox</span>
            <span className="block text-xs text-muted-foreground">For owners and managers, on every page. Off hides the button and refuses questions.</span>
          </span>
        </label>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="a-person">Questions one person can ask a day</Label>
          <Input id="a-person" inputMode="numeric" value={person} disabled={busy} onChange={(e) => setPerson(e.target.value)} aria-invalid={!okNum} className="w-28 tabular-nums" />
          <p className={okNum ? 'text-xs text-muted-foreground' : 'text-xs text-rose-700'}>
            {okNum ? 'So one person can’t use up the month’s questions.' : `A whole number up to ${companyDaily.toLocaleString('en-IN')} (your plan’s daily limit).`}
          </p>
        </div>
        <div><Button onClick={save} disabled={busy || !okNum || !changed}>Save</Button></div>
      </CardContent>
    </Card>
  )
}

/** Mindbox staff only: what this company's plan includes. */
export function PlanForm({ initial }: { initial: AssistantPlan }) {
  const router = useRouter()
  const [busy, start] = useTransition()
  const [monthly, setMonthly] = useState(String(initial.monthly_limit))
  const [daily, setDaily] = useState(String(initial.company_daily_limit))
  const [model, setModel] = useState<ModelTier>(initial.model)
  const ok = (v: string) => /^\d+$/.test(v.trim())
  const changed = Number(monthly) !== initial.monthly_limit || Number(daily) !== initial.company_daily_limit || model !== initial.model
  const save = () => start(async () => {
    const r = await saveAssistantPlan({ monthly_limit: Number(monthly), company_daily_limit: Number(daily), model })
    if ('error' in r) toast.error(r.error); else { toast.success('Plan saved'); router.refresh() }
  })
  return (
    <div className="flex flex-col gap-3 text-sm">
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="p-month">Questions a month (plan)</Label>
          <Input id="p-month" inputMode="numeric" value={monthly} disabled={busy} onChange={(e) => setMonthly(e.target.value)} aria-invalid={!ok(monthly)} className="w-32 tabular-nums" />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="p-day">Questions a day, whole company</Label>
          <Input id="p-day" inputMode="numeric" value={daily} disabled={busy} onChange={(e) => setDaily(e.target.value)} aria-invalid={!ok(daily)} className="w-32 tabular-nums" />
        </div>
      </div>
      <fieldset className="flex flex-col gap-1.5">
        <legend className="mb-1 font-medium">Model</legend>
        {(['fast', 'strong'] as const).map((t) => (
          <label key={t} className="flex items-start gap-2">
            <input type="radio" name="p-model" className="mt-0.5 size-4" checked={model === t} disabled={busy} onChange={() => setModel(t)} />
            <span>{TIER_LABEL[t]}<span className="block text-xs text-muted-foreground">{t === 'fast' ? 'About ₹0.10 a question; retries on the stronger model when it gets into trouble.' : 'About ₹2 a question.'}</span></span>
          </label>
        ))}
      </fieldset>
      <div><Button size="sm" onClick={save} disabled={busy || !ok(monthly) || !ok(daily) || !changed}>Save plan</Button></div>
    </div>
  )
}
