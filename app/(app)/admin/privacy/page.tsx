// Capability: Platform — PLAT-030 / INT-016: Settings → Privacy & AI.
// The owner decides whether anything is sent to an AI model and, if so,
// whether the AI sees real names and amounts or placeholders. Managers read.
import { redirect } from 'next/navigation'
import { ShieldCheck } from 'lucide-react'
import { createClient } from '@/lib/supabase/server'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { currentAIPolicy } from '@/lib/ai/policy'
import { AIPolicyForm } from './policy-form'

export const dynamic = 'force-dynamic'

const FEATURES: { name: string; what: string; privacy: 'placeholders' | 'off' }[] = [
  { name: 'Assistant (Ask button)', what: 'Your question and the results of the lookups it runs', privacy: 'placeholders' },
  { name: 'Daily digest', what: 'The day’s counts and totals', privacy: 'placeholders' },
  { name: 'Owner brief', what: 'Business totals, top debtors, stuck items', privacy: 'placeholders' },
  { name: 'Customer brief', what: 'That customer’s projects, quotes, invoices and recent activity', privacy: 'placeholders' },
  { name: 'Visit prep brief', what: 'The customer or project being visited and its recent history', privacy: 'placeholders' },
  { name: 'Team day summary', what: 'The team’s visits, calls and km for the day', privacy: 'placeholders' },
  { name: 'Reading invoice, business-card, odometer and dispatch-diary photos', what: 'The photo itself', privacy: 'off' },
  { name: 'Reading voice notes after a visit', what: 'The words of the note', privacy: 'off' },
  { name: 'Reading a pasted WhatsApp payment promise', what: 'The pasted message', privacy: 'off' },
]

export default async function PrivacyPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')
  const { data: profile } = await supabase.from('user_profile').select('role').eq('id', user.id).single()
  if (profile?.role !== 'admin' && profile?.role !== 'manager') redirect('/admin')
  const policy = await currentAIPolicy()
  const isOwner = profile.role === 'admin'

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-4 p-4 md:p-6">
      <div>
        <h1 className="flex items-center gap-2 text-xl font-semibold"><ShieldCheck className="size-5" /> Privacy & AI</h1>
        <p className="text-sm text-muted-foreground">Decide whether anything from your company is sent to an AI model, and what it gets to see.</p>
      </div>

      <AIPolicyForm initial={policy} readOnly={!isOwner} />

      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-base">What each feature sends</CardTitle></CardHeader>
        <CardContent className="text-sm">
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead className="text-xs text-muted-foreground">
                <tr className="border-b">
                  <th className="py-1.5 pr-3 text-left font-medium">Feature</th>
                  <th className="py-1.5 pr-3 text-left font-medium">What goes to the AI</th>
                  <th className="py-1.5 text-left font-medium">In privacy mode</th>
                </tr>
              </thead>
              <tbody>
                {FEATURES.map((f) => (
                  <tr key={f.name} className="border-b last:border-0 align-top">
                    <td className="py-1.5 pr-3">{f.name}</td>
                    <td className="py-1.5 pr-3 text-muted-foreground">{f.what}</td>
                    <td className="py-1.5">{f.privacy === 'placeholders' ? 'Placeholders instead of names, notes and amounts' : 'Off — needs the real content'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="mt-3 flex flex-col gap-1 text-xs text-muted-foreground">
            <p>When AI is off, none of these run and nothing is sent. Everything else in the app works the same; details are typed in by hand.</p>
            <p>The AI model is Anthropic’s Claude, through its paid API. Under Anthropic’s commercial terms what is sent isn’t used to train its models.</p>
            <p>Privacy mode isn’t encryption: a model has to read what it works on. Instead, names, notes, document numbers and amounts are swapped for placeholders like “[[N4]]” before anything leaves, and the app puts the real values back in the answer. Dates, stage names, statuses and counts are sent as they are. A name typed into a question that the app doesn’t recognise as one of your customers, projects or people is sent as typed.</p>
          </div>
        </CardContent>
      </Card>
    </div>
  )
}
