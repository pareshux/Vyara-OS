/**
 * /owner — Owner Dashboard (Blueprint INT-014).
 *
 * Admin-only executive surface. Sections 1 (Business Health) + 2 (Attention
 * Centre) + AI Owner Brief in Slice 1. Slices 2 (Finance depth) + 3 (Revenue
 * + Ops) + 4 (Field + People) have also shipped. INT-014 is now complete at
 * Slices 1–4; the originally-planned Slice 5 (drill-down filters, saved views,
 * Quick Actions) was dropped — the conversational agent (INT-009) is the
 * stronger drill-down path on this surface (filters force operating the
 * dashboard; chat lets the owner interrogate it). The trimmed brief's action
 * chips (Slice 3.1) cover the Quick-Actions need.
 *
 * Architectural rule (mirrors customer-360, project-progress, field-day): the
 * page is a dumb consumer of one assembled object. New sections extend the
 * read-model with one query each, never read tables directly here.
 */
import { Suspense } from 'react'
import { redirect } from 'next/navigation'
import { requestClient, requestUser } from '@/lib/supabase/request'
import { getOwnerOverview, type OwnerPeriod } from '@/lib/read-models/owner-overview'
import { OwnerKpiStrip } from './owner-kpi-strip'
import { AttentionCentre } from './attention-centre'
import { OwnerBriefCard, OwnerBriefSkeleton } from './owner-brief-card'
import { PeriodSelector } from './period-selector'
import { FinanceAgeing } from './finance-ageing'
import { FinanceDebtors } from './finance-debtors'
import { FinanceCashMovement } from './finance-cash-movement'
import { FinancePtpCoverage } from './finance-ptp-coverage'
import { RevenueFunnel } from './revenue-funnel'
import { WinRate } from './win-rate'
import { TopReps } from './top-reps'
import { Operations } from './operations'
import { FieldToday } from './field-today'
import { TeamRoster } from './team-roster'
import { RepScorecards } from './rep-scorecards'
import { Sparkles } from 'lucide-react'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'

export const dynamic = 'force-dynamic'

const tab = 'rounded-none pb-3 px-3 sm:px-4 shrink-0'

function Block({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-3">
      <div className="flex items-baseline justify-between gap-2 flex-wrap">
        <h3 className="text-sm font-medium text-foreground">{title}</h3>
        {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
      </div>
      {children}
    </section>
  )
}

const VALID_PERIODS: OwnerPeriod[] = ['today', 'week', 'month', 'quarter', 'year']

function parsePeriod(raw: string | undefined): OwnerPeriod {
  if (raw && (VALID_PERIODS as string[]).includes(raw)) return raw as OwnerPeriod
  return 'month'
}

export default async function OwnerPage({
  searchParams,
}: {
  searchParams: Promise<{ period?: string }>
}) {
  const supabase = await requestClient()
  const user = await requestUser()
  if (!user) redirect('/login')

  const { data: profile } = await supabase
    .from('user_profile')
    .select('full_name, tenant_id, role')
    .eq('id', user.id)
    .single()

  // Admin-only surface per INT-014 spec. Non-admins bounce back to the
  // general /dashboard which is role-neutral.
  if (!profile || profile.role !== 'admin') {
    redirect('/dashboard')
  }

  const sp = await searchParams
  const period = parsePeriod(sp.period)
  const overview = await getOwnerOverview(period)
  const firstName = (profile.full_name as string | null)?.split(' ')[0] ?? 'there'

  return (
    <div className="p-4 md:p-6 flex flex-col gap-6 max-w-6xl">
      {/* Header */}
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-3">
          <div className="flex size-10 items-center justify-center rounded-xl bg-primary/10 text-primary shrink-0">
            <Sparkles className="size-5" />
          </div>
          <div>
            <h1 className="text-lg font-semibold leading-tight">
              {firstName ? `Good day, ${firstName}` : 'Owner Dashboard'}
            </h1>
            <p className="text-sm text-muted-foreground">{overview.tenant_name}</p>
          </div>
        </div>
        <PeriodSelector value={period} />
      </div>

      {/* AI Owner Brief — async, suspended */}
      <Suspense fallback={<OwnerBriefSkeleton />}>
        <OwnerBriefCard />
      </Suspense>

      {/* STAB-18: what needs the owner comes first, then the numbers, then
          the detail in tabs — it used to be 14 sections in one long scroll
          with the action list at the very bottom. */}
      <section className="flex flex-col gap-3">
        <h2 className="text-sm font-semibold text-foreground">Needs your attention</h2>
        <AttentionCentre items={overview.attention} />
      </section>

      <section className="flex flex-col gap-3">
        <div className="flex items-baseline justify-between gap-2">
          <h2 className="text-sm font-semibold text-foreground">Business health</h2>
          <p className="text-xs text-muted-foreground tabular-nums">
            {overview.health.current_range.start_date} → {overview.health.current_range.end_date}
          </p>
        </div>
        <OwnerKpiStrip health={overview.health} />
      </section>

      <Tabs defaultValue="money" className="flex flex-col gap-4">
        <TabsList variant="line" className="w-full justify-start border-b border-border rounded-none h-auto pb-0 gap-0 overflow-x-auto scrollbar-none">
          <TabsTrigger value="money" className={tab}>Money in</TabsTrigger>
          <TabsTrigger value="sales" className={tab}>Sales</TabsTrigger>
          <TabsTrigger value="delivery" className={tab}>Delivery</TabsTrigger>
          <TabsTrigger value="team" className={tab}>Team</TabsTrigger>
        </TabsList>

        <TabsContent value="money" className="flex flex-col gap-6">
          <Block title="Who owes what" hint="Click a bucket to open Collections">
            <FinanceAgeing ageing={overview.ageing} />
          </Block>
          <Block title="Biggest amounts due" hint="Click a customer to open them">
            <FinanceDebtors debtors={overview.top_debtors} />
          </Block>
          <Block title="Payments received" hint="Last 30 days">
            <FinanceCashMovement cash={overview.cash_movement} />
          </Block>
          <Block title="Promises to pay" hint="How much of what's overdue has a promise against it">
            <FinancePtpCoverage ptp={overview.ptp_coverage} />
          </Block>
        </TabsContent>

        <TabsContent value="sales" className="flex flex-col gap-6">
          <Block title="Pipeline" hint="In the period chosen above">
            <RevenueFunnel funnel={overview.funnel} />
          </Block>
          <Block title="Win rate" hint="Quotes won and lost, days to close, why we lose">
            <WinRate win={overview.win_rate} />
          </Block>
          <Block title="Top sales people" hint="By value won in the period">
            <TopReps reps={overview.top_reps} />
          </Block>
        </TabsContent>

        <TabsContent value="delivery" className="flex flex-col gap-6">
          <Block title="Dispatches" hint="In the period chosen above">
            <Operations ops={overview.operations} />
          </Block>
        </TabsContent>

        <TabsContent value="team" className="flex flex-col gap-6">
          <Block title="Today in the field">
            <FieldToday today={overview.field_today} />
          </Block>
          <Block title="Who's on today" hint="Click a person for their day">
            <TeamRoster roster={overview.roster} />
          </Block>
          <Block title="Most active in the field" hint="Finished visits in the period">
            <RepScorecards scorecards={overview.rep_scorecards} />
          </Block>
        </TabsContent>
      </Tabs>
    </div>
  )
}
