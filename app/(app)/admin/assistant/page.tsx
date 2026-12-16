// Capability: Intelligence (assistant) — INT-009: Settings → Ask Mindbox (owner).
// What the plan includes and how much of it is used, on/off and the daily
// limit per person, and the questions people asked — with the answers marked
// wrong and the ones that failed. Models, cost and the model test are for
// Mindbox staff only (MINDBOX_STAFF_EMAILS).
import { TIER_LABEL, type ModelTier } from '@/lib/assistant/models'
import { redirect } from 'next/navigation'
import Link from 'next/link'
import { ChevronRight, Sparkles, ThumbsDown, ThumbsUp } from 'lucide-react'
import { createClient } from '@/lib/supabase/server'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { isMindboxStaff, monthBounds, readAssistantPlan, readAssistantSettings } from '@/lib/assistant/settings'
import { TOOL_TITLES } from '@/lib/assistant/tools'
import { todayIST, addDays, istDayStartISO } from '@/lib/dates/ist'
import { AssistantSettingsForm, PlanForm } from './settings-form'
import { ModelTest } from './model-test'
import { cn } from '@/lib/utils'

export const dynamic = 'force-dynamic'

type Row = {
  id: string; user_id: string; question: string; answer: string | null; tools: { name: string; rows?: number; error?: string }[] | null
  cost_paise: number; latency_ms: number; model: string | null; tier: string | null; escalated_from: string | null; error: string | null; feedback: number | null; feedback_note: string | null
  cached_from: string | null; created_at: string; turn: number
}

const rupees = (paise: number) => `₹${(paise / 100).toLocaleString('en-IN', { maximumFractionDigits: 2, minimumFractionDigits: paise % 100 ? 2 : 0 })}`

export default async function AssistantSettingsPage({ searchParams }: { searchParams: Promise<{ view?: string }> }) {
  const { view } = await searchParams
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')
  const { data: profile } = await supabase.from('user_profile').select('tenant_id, role').eq('id', user.id).single()
  if (profile?.role !== 'admin') redirect('/admin')
  const { data: tenant } = await supabase.from('tenant').select('settings').eq('id', profile.tenant_id).single()
  const settings = readAssistantSettings(tenant?.settings)
  const plan = readAssistantPlan(tenant?.settings)
  const staff = isMindboxStaff(user.email)

  const today = todayIST()
  const month = monthBounds(today)
  const since30 = istDayStartISO(addDays(today, -29))
  const [{ count: monthUsed }, { count: todayUsed }] = await Promise.all([
    supabase.from('assistant_message').select('id', { count: 'exact', head: true }).gte('created_at', istDayStartISO(month.start)),
    supabase.from('assistant_message').select('id', { count: 'exact', head: true }).gte('created_at', istDayStartISO(today)),
  ])
  const used = monthUsed ?? 0
  const usedPct = plan.monthly_limit > 0 ? Math.min(100, Math.round((used / plan.monthly_limit) * 100)) : 100
  const resets = new Date(`${month.next}T12:00:00+05:30`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' })
  const { data } = await supabase.from('assistant_message')
    .select('id, user_id, question, answer, tools, cost_paise, latency_ms, model, tier, escalated_from, error, feedback, feedback_note, cached_from, created_at, turn')
    .gte('created_at', since30).order('created_at', { ascending: false }).limit(2000)
  const rows = (data ?? []) as Row[]
  const ids = [...new Set(rows.map((r) => r.user_id))]
  const { data: ppl } = ids.length ? await supabase.from('user_profile').select('id, full_name').in('id', ids) : { data: [] }
  const name = new Map((ppl ?? []).map((p) => [p.id, p.full_name as string]))

  const periodStats = (days: number) => {
    const start = istDayStartISO(addDays(today, -(days - 1)))
    const rs = rows.filter((r) => r.created_at >= start)
    return {
      questions: rs.length, people: new Set(rs.map((r) => r.user_id)).size,
      cost: rs.reduce((s, r) => s + (r.cost_paise ?? 0), 0),
      wrong: rs.filter((r) => r.feedback === -1).length, failed: rs.filter((r) => r.error).length,
    }
  }
  const stats = [{ label: 'Today', ...periodStats(1) }, { label: 'Last 7 days', ...periodStats(7) }, { label: 'Last 30 days', ...periodStats(30) }]
  const list = (view === 'wrong' ? rows.filter((r) => r.feedback === -1) : view === 'failed' ? rows.filter((r) => r.error) : rows).slice(0, 50)
  const tab = (v: string | undefined, label: string) => (
    <Link href={v ? `/admin/assistant?view=${v}` : '/admin/assistant'}
      className={cn('rounded-full border px-3 py-1 text-xs', (view ?? undefined) === v ? 'bg-primary text-primary-foreground border-primary' : 'hover:bg-muted')}>{label}</Link>
  )

  return (
    <div className="p-4 md:p-6 flex flex-col gap-4 max-w-4xl">
      <div className="flex items-center gap-1.5 text-sm text-muted-foreground">
        <Link href="/admin" className="hover:text-foreground">Settings</Link>
        <ChevronRight className="size-3.5" />
        <span className="text-foreground font-medium">Ask Mindbox</span>
      </div>
      <div className="flex items-center gap-3">
        <div className="flex size-10 items-center justify-center rounded-xl bg-primary/10 text-primary"><Sparkles className="size-5" /></div>
        <div>
          <h1 className="text-lg font-semibold">Ask Mindbox</h1>
          <p className="text-sm text-muted-foreground">
            Owners and managers ask about the business in plain words; answers come only from your records, read with that person&apos;s own access. It can&apos;t change anything.
          </p>
        </div>
      </div>

      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-base">Your plan</CardTitle></CardHeader>
        <CardContent className="flex flex-col gap-3 text-sm">
          <div>
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <p><span className="text-xl font-semibold tabular-nums">{used.toLocaleString('en-IN')}</span> <span className="text-muted-foreground">of {plan.monthly_limit.toLocaleString('en-IN')} questions used this month</span></p>
              <p className="text-xs text-muted-foreground">Resets on {resets}</p>
            </div>
            <div className="mt-2 h-2 overflow-hidden rounded-full bg-muted" aria-label={`${usedPct}% of the month's questions used`}>
              <div className={cn('h-full rounded-full', usedPct >= 90 ? 'bg-rose-500' : usedPct >= 75 ? 'bg-amber-500' : 'bg-primary')} style={{ width: `${usedPct}%` }} />
            </div>
          </div>
          <p className="text-xs text-muted-foreground tabular-nums">
            Today: {(todayUsed ?? 0).toLocaleString('en-IN')} of {plan.company_daily_limit.toLocaleString('en-IN')} questions for the whole company. To change your plan, contact Mindbox.
          </p>
        </CardContent>
      </Card>

      <AssistantSettingsForm initial={settings} companyDaily={plan.company_daily_limit} />

      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-base">Usage</CardTitle></CardHeader>
        <CardContent>
          <div className="grid gap-3 sm:grid-cols-3">
            {stats.map((s) => (
              <div key={s.label} className="rounded-lg border p-3 text-sm">
                <p className="text-xs text-muted-foreground">{s.label}</p>
                <p className="mt-1 text-xl font-semibold tabular-nums">{s.questions.toLocaleString('en-IN')} <span className="text-sm font-normal text-muted-foreground">questions</span></p>
                <p className="text-xs text-muted-foreground tabular-nums">{s.people} {s.people === 1 ? 'person' : 'people'}{staff && ` · about ${rupees(s.cost)}`}</p>
                {(s.wrong > 0 || s.failed > 0) && <p className="text-xs text-rose-700 tabular-nums">{s.wrong} marked wrong · {s.failed} failed</p>}
              </div>
            ))}
          </div>
          {staff && <p className="mt-2 text-xs text-muted-foreground">Cost is an estimate from the AI provider&apos;s list prices at ₹85 to the dollar. A repeated question within 5 minutes reuses the last answer at no cost.</p>}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2 flex flex-row flex-wrap items-center justify-between gap-2">
          <CardTitle className="text-base">Questions asked</CardTitle>
          <div className="flex gap-1.5">{tab(undefined, 'All')}{tab('wrong', 'Marked wrong')}{tab('failed', 'Failed')}</div>
        </CardHeader>
        <CardContent>
          {list.length === 0 ? (
            <p className="text-sm text-muted-foreground">{view ? 'Nothing here in the last 30 days.' : 'No questions in the last 30 days yet. Ask Mindbox is at the bottom right of every page.'}</p>
          ) : (
            <ul className="divide-y rounded-md border">
              {list.map((r) => (
                <li key={r.id} className="px-3 py-2 text-sm">
                  <details>
                    <summary className="cursor-pointer list-none">
                      <div className="flex flex-wrap items-baseline gap-x-2">
                        <span className="font-medium">{r.question}</span>
                        {r.feedback === -1 && <ThumbsDown className="size-3.5 text-rose-700" aria-label="Marked wrong" />}
                        {r.feedback === 1 && <ThumbsUp className="size-3.5 text-emerald-700" aria-label="Marked helpful" />}
                      </div>
                      <p className="text-xs text-muted-foreground tabular-nums">
                        {name.get(r.user_id) ?? 'Someone'} · {new Date(r.created_at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}
                        {r.turn > 1 && ' · follow-up'}
                        {staff && (r.cached_from ? ' · reused' : ` · ${(r.latency_ms / 1000).toFixed(1)} s · ${rupees(r.cost_paise)}`)}
                        {staff && r.tier && ` · ${TIER_LABEL[r.tier as ModelTier] ?? r.tier}`}{staff && r.escalated_from && ' (fast model had trouble)'}
                        {r.error && <span className="text-rose-700"> · failed</span>}
                      </p>
                    </summary>
                    <div className="mt-2 space-y-1.5 rounded-md bg-muted/40 p-2 text-xs">
                      {r.answer && <p className="whitespace-pre-wrap">{r.answer}</p>}
                      {r.error && <p className="text-rose-700">{r.error}</p>}
                      {r.feedback_note && <p className="text-rose-700">Their note: {r.feedback_note}</p>}
                      {!!r.tools?.length && (
                        <p className="text-muted-foreground">Looked up: {r.tools.map((t) => `${TOOL_TITLES[t.name] ?? t.name}${t.error ? ' (failed)' : ''}`).join(', ')}</p>
                      )}
                    </div>
                  </details>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
      {staff && (
        <Card className="border-dashed">
          <CardHeader className="pb-2">
            <CardTitle className="text-base">Mindbox staff only</CardTitle>
            <p className="text-xs text-muted-foreground">Customers don&apos;t see this section. Shown to the emails in MINDBOX_STAFF_EMAILS.</p>
          </CardHeader>
          <CardContent className="flex flex-col gap-6">
            <PlanForm initial={plan} />
            <ModelTest />
          </CardContent>
        </Card>
      )}
    </div>
  )
}
