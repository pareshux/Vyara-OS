import Link from 'next/link'
import { redirect } from 'next/navigation'
import { requestClient, requestUser } from '@/lib/supabase/request'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import {
  CheckSquare,
  FolderKanban,
  AlertCircle,
  ArrowRight,
  Layers,
  CalendarClock,
  UserPlus,
  Camera,
  ClipboardCheck,
} from 'lucide-react'
import { getLatestDigest } from '@/lib/actions/daily-digest'
import { DigestCard } from './digest-card'
import { visibleStages } from '@/lib/pipelines/stages'
import { getMyStages } from '@/lib/read-models/stage-work'
import { getSiteUpdates } from '@/lib/read-models/site-updates'
import { getMySitesToday } from '@/lib/read-models/sites'
import { YourWork, yourWorkCount } from '@/components/projects/your-work'
import { UpdateFeed } from '@/components/updates/update-feed'
import { todayIST } from '@/lib/dates/ist'
import { productPages, readProducts } from '@/lib/products/catalog'

const PRIORITY_STYLES: Record<string, string> = {
  high: 'bg-red-50 text-red-700',
  medium: 'bg-amber-50 text-amber-700',
  low: 'bg-muted text-muted-foreground',
}

// Where each department starts its day when it has no stage work waiting
// (STAB-23: anyone with stage work lands here, on "Your work").
const DEPT_HOME: Record<string, string> = {
  field_sales: '/field', procurement: '/procurement', accounts: '/invoices', service: '/complaints',
}

export default async function DashboardPage({ searchParams }: { searchParams: Promise<{ landing?: string }> }) {
  const supabase = await requestClient()
  const user = await requestUser()

  if (!user) redirect('/login')
  const { landing } = await searchParams

  // STAB-23: "Your work" and "Today from site" load with everything else.
  const myWorkP = getMyStages()
  const sinceToday = new Date(`${todayIST()}T00:00:00+05:30`).toISOString()
  const siteP = getSiteUpdates({ from: sinceToday, to: new Date(Date.now() + 60_000).toISOString(), limit: 60 })
  // STAB-24: the person's own sites and whether today's report is in.
  const mySitesP = getMySitesToday()

  const { data: profile } = await supabase
    .from('user_profile')
    .select('full_name, tenant_id, role, department')
    .eq('id', user.id)
    .single()

  // Right after sign-in, a department whose day is on another page goes
  // there — unless stage work is waiting on them, which they see here.
  // PLAT-031: only pages the company's products bring.
  const { data: tenantRow } = await supabase.from('tenant').select('products').maybeSingle()
  const pages = productPages(readProducts(tenantRow?.products))
  const showLeads = !pages || pages.includes('/leads')
  const dept = profile?.department
  if (landing && dept && DEPT_HOME[dept] && (!pages || pages.includes(DEPT_HOME[dept]))) {
    const mine = await myWorkP
    if (!mine || yourWorkCount(mine) === 0) redirect(DEPT_HOME[dept])
  }
  const isManager = profile?.role === 'admin' || profile?.role === 'manager'

  const firstName = profile?.full_name?.split(' ')[0] ?? 'there'
  const canManageDigest = profile?.role === 'admin' || profile?.role === 'manager'

  // STAB-18: the digest loads with everything else.
  const digestP = getLatestDigest()

  const todayEnd = new Date()
  todayEnd.setHours(23, 59, 59, 999)

  const [
    { count: pendingTaskCount },
    { data: pavingStagesRaw },
    { data: allProjects },
    { count: totalProjectCount },
    { data: stagesRaw },
    { data: todayTasksRaw },
    { data: openLeadsRaw },
    { data: pipelinesRaw },
    { data: blockedWorkRaw },
    latestDigest,
  ] = await Promise.all([
    supabase.from('task').select('*', { count: 'exact', head: true }).eq('is_done', false).is('deleted_at', null),
    supabase.from('pipeline_stage').select('id, label, color').eq('is_paving_stage', true),
    supabase
      .from('project')
      .select('id, name, city, segment, current_stage_id')
      .is('deleted_at', null)
      .not('current_stage_id', 'is', null)
      .limit(500),
    supabase
      .from('project')
      .select('*', { count: 'exact', head: true })
      .is('deleted_at', null),
    supabase
      .from('pipeline_stage')
      .select('id, label, color, order_index, segment, tenant_id, is_active')
      .order('order_index'),
    supabase
      .from('task')
      .select('id, title, priority, due_at, project:project_id(id, name)')
      .eq('assignee_id', user.id)   // STAB-23: the dashboard is the person's own day
      .eq('is_done', false)
      .is('deleted_at', null)
      .lte('due_at', todayEnd.toISOString())
      .order('due_at', { ascending: true })
      .limit(6),
    supabase
      .from('lead')
      .select(
        `id, lead_number, title, estimated_value, last_activity_at,
         stage:current_stage_id(label, color, is_terminal),
         owner:owner_id(full_name)`
      )
      .is('deleted_at', null)
      .order('estimated_value', { ascending: false, nullsFirst: false })
      .limit(50),
    supabase.from('pipeline').select('key, name, sort_order').order('sort_order'),
    // STAB-12: projects whose current stage (or a sub-stage of it) is blocked.
    supabase.from('project_stage_work').select('project_id, pipeline_stage_id').eq('status', 'blocked'),
    digestP,
  ])
  const [myWork, site, mySites] = await Promise.all([myWorkP, siteP, mySitesP])

  // --- Paving-stage projects ---
  type Project = { id: string; name: string; city: string | null; segment: string; current_stage_id: string | null }
  const projectRows = (allProjects ?? []) as Project[]
  const pavingStageIds = new Set((pavingStagesRaw ?? []).map((s) => s.id))
  const pavingStageMap = Object.fromEntries(
    (pavingStagesRaw ?? []).map((s) => [s.id, { label: s.label, color: s.color }])
  )

  const pavingStageProjects = projectRows.filter(
    (p) => p.current_stage_id && pavingStageIds.has(p.current_stage_id)
  )

  // --- Pipeline breakdown ---
  // STAB-18: one line per pipeline, in stage order, listing only the stages
  // that have projects (it was one tile per stage of every pipeline, mostly 0,
  // with two pipelines mixed together).
  const stages = visibleStages(stagesRaw ?? [], projectRows.map((p) => p.current_stage_id))
  const pipelineName = new Map((pipelinesRaw ?? []).map((pl) => [pl.key as string, pl.name as string]))
  const pipelineRows = [...new Set(stages.map((st) => st.segment as string))]
    .map((seg) => {
      const segStages = stages.filter((st) => st.segment === seg)
      const withProjects = segStages
        .map((st) => ({ ...st, count: projectRows.filter((p) => p.current_stage_id === st.id).length }))
        .filter((st) => st.count > 0)
      return { seg, name: pipelineName.get(seg) ?? seg.replace(/_/g, ' '), total: withProjects.reduce((n, st) => n + st.count, 0), stages: withProjects, allStages: segStages.length }
    })
    .filter((row) => row.total > 0)
  const blockedProjects = new Set(
    (blockedWorkRaw ?? [])
      .filter((w) => projectRows.some((p) => p.id === w.project_id && p.current_stage_id === w.pipeline_stage_id))
      .map((w) => w.project_id as string),
  )

  // --- Today's tasks ---
  type TodayTask = {
    id: string
    title: string
    priority: string | null
    due_at: string | null
    project: { id: string; name: string } | { id: string; name: string }[] | null
  }
  const todayTasks = (todayTasksRaw ?? []) as unknown as TodayTask[]

  // --- Leads ---
  type LeadRow = {
    id: string
    lead_number: string
    title: string
    estimated_value: number | null
    last_activity_at: string
    stage: { label: string; color: string; is_terminal: boolean } | { label: string; color: string; is_terminal: boolean }[] | null
    owner: { full_name: string } | { full_name: string }[] | null
  }
  const allLeads = (openLeadsRaw ?? []) as unknown as LeadRow[]
  const openLeads = allLeads.filter((l) => {
    const s = Array.isArray(l.stage) ? l.stage[0] : l.stage
    return s && !s.is_terminal
  })
  const pipelineValue = openLeads.reduce((s, l) => s + Number(l.estimated_value ?? 0), 0)
  const stalledLeads = openLeads.filter((l) => {
    const days = (Date.now() - new Date(l.last_activity_at).getTime()) / 86_400_000
    return days >= 7
  })
  const hotLeads = openLeads.slice(0, 5)

  // --- Greeting ---
  const hour = new Date().getHours()
  const greeting = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening'

  const hasFollowUpStage = pavingStageIds.size > 0
  const overdueToday = todayTasks.filter((t) => t.due_at && new Date(t.due_at) < new Date()).length
  /** Task titles end with " — <project name>"; the project is shown under it. */
  const taskTitle = (t: TodayTask, projectName: string | null) =>
    projectName ? t.title.replace(` — ${projectName}`, '') : t.title

  return (
    <div className="p-4 md:p-6 flex flex-col gap-6 max-w-5xl">
      <div>
        <h1 className="text-lg font-semibold text-foreground">{greeting}, {firstName}</h1>
        <p className="text-sm text-muted-foreground">Here&apos;s what needs your attention today.</p>
      </div>

      {/* AI-generated daily digest (managers + admins) */}
      <DigestCard digest={latestDigest} canGenerate={canManageDigest} />

      {/* STAB-23: Your work (was the My stages page) */}
      {myWork && (yourWorkCount(myWork) > 0 || !isManager) && (
        <section className="flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-foreground">Your work</h2>
            <Link href="/my-stages" className="text-xs text-primary hover:underline inline-flex items-center gap-1">
              See all <ArrowRight className="size-3" />
            </Link>
          </div>
          <YourWork data={myWork} limit={4} />
        </section>
      )}

      {/* STAB-24: today's site report for the person's own sites */}
      {mySites.length > 0 && (
        <section className="flex flex-col gap-2 rounded-xl border bg-card p-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-foreground flex items-center gap-2">
              <ClipboardCheck className="size-4 text-muted-foreground" /> Today&apos;s site report
            </h2>
            <Link href="/sites" className="text-xs text-primary hover:underline inline-flex items-center gap-1">
              Sites <ArrowRight className="size-3" />
            </Link>
          </div>
          <ul className="flex flex-col divide-y">
            {mySites.map((s) => (
              <li key={s.id} className="flex items-center justify-between gap-2 py-2 text-sm">
                <span className="min-w-0 truncate">{s.name}</span>
                {s.sent
                  ? <Link href={`/sites/report?project=${s.id}`} className="shrink-0 text-xs text-emerald-700 hover:underline">Sent ✓ · Edit</Link>
                  : <Link href={`/sites/report?project=${s.id}`} className="shrink-0 rounded-md bg-primary px-2.5 py-1 text-xs font-medium text-primary-foreground hover:bg-primary/90">Write report</Link>}
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* STAB-22: what the team posted today */}
      <section className="flex flex-col gap-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-foreground flex items-center gap-2">
            <Camera className="size-4 text-muted-foreground" /> Today from site
            {site.items.length > 0 && <span className="text-xs font-normal text-muted-foreground tabular-nums">{site.items.length}</span>}
          </h2>
          <Link href="/updates" className="text-xs text-primary hover:underline inline-flex items-center gap-1">
            All site updates <ArrowRight className="size-3" />
          </Link>
        </div>
        {site.items.length > 0
          ? <UpdateFeed items={site.items.slice(0, 5)} grouped={false} photoLimit={4} />
          : <p className="rounded-xl border border-dashed py-6 text-center text-sm text-muted-foreground">Nothing posted yet today. <Link href="/updates?week=1" className="text-primary hover:underline">See the last 7 days</Link></p>}
      </section>

      {isManager && (<>
      {/* KPI cards */}
      <div className={`grid grid-cols-2 gap-3 md:gap-4 ${showLeads ? 'md:grid-cols-4' : 'md:grid-cols-3'}`}>
        {showLeads && <Kpi href="/leads" icon={<UserPlus className="size-4" />} label="Open leads" value={openLeads.length}
          sub={<>₹{pipelineValue.toLocaleString('en-IN')} in pipeline{stalledLeads.length > 0 && <span className="text-amber-700"> · {stalledLeads.length} quiet 7+ days</span>}</>} />}
        <Kpi href="/tasks" icon={<CheckSquare className="size-4" />} label="Open tasks" value={pendingTaskCount ?? 0}
          sub={overdueToday > 0 ? <span className="text-destructive">{overdueToday} overdue</span> : 'none overdue'} />
        <Kpi href="/projects" icon={<Layers className="size-4" />} label="Projects" value={totalProjectCount ?? 0}
          sub={`${pipelineRows.length} pipeline${pipelineRows.length === 1 ? '' : 's'}`} />
        {hasFollowUpStage ? (
          <Kpi href="/projects" icon={<AlertCircle className="size-4" />} label="Follow-up stage" value={pavingStageProjects.length} sub="need a follow-up" />
        ) : (
          <Kpi href="/projects?work=blocked" icon={<AlertCircle className="size-4" />} label="Blocked" value={blockedProjects.size}
            sub={blockedProjects.size > 0 ? <span className="text-red-700">waiting on someone</span> : 'nothing blocked'} />
        )}
      </div>

      {/* Pipeline — one line per pipeline, only stages with projects */}
      {pipelineRows.length > 0 && (
        <section className="flex flex-col gap-3">
          <h2 className="text-sm font-semibold text-foreground">Where projects are</h2>
          <div className="flex flex-col divide-y rounded-xl border bg-card">
            {pipelineRows.map((row) => (
              <div key={row.seg} className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center sm:gap-4">
                <div className="sm:w-48 shrink-0">
                  <p className="text-sm font-medium">{row.name}</p>
                  <p className="text-xs text-muted-foreground tabular-nums">{row.total} project{row.total === 1 ? '' : 's'}</p>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {row.stages.map((st) => (
                    <Link key={st.id} href={`/projects?stage=${st.id}`}
                      className="inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-xs hover:bg-muted/50">
                      <span className="size-2 rounded-full" style={{ backgroundColor: st.color ?? 'var(--primary)' }} />
                      {st.label}
                      <span className="tabular-nums font-medium">{st.count}</span>
                    </Link>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      </>)}

      {/* Due today and overdue */}
      <section className="flex flex-col gap-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-foreground flex items-center gap-2">
            <CalendarClock className="size-4 text-muted-foreground" /> Your tasks due today
          </h2>
          <Link href="/tasks" className="text-xs text-primary hover:underline inline-flex items-center gap-1">
            All tasks <ArrowRight className="size-3" />
          </Link>
        </div>
        {todayTasks.length > 0 ? (
          <ul className="flex flex-col divide-y rounded-xl border bg-card">
            {todayTasks.map((task) => {
              const priority = task.priority ?? 'medium'
              const dueDate = task.due_at ? new Date(task.due_at) : null
              const isOverdue = dueDate && dueDate < new Date()
              const taskProject = Array.isArray(task.project) ? (task.project[0] ?? null) : task.project
              return (
                <li key={task.id} className="flex items-center gap-3 px-3 py-2.5">
                  <span className={`size-2 rounded-full shrink-0 ${priority === 'high' || priority === 'urgent' ? 'bg-red-500' : priority === 'medium' ? 'bg-amber-500' : 'bg-muted-foreground/40'}`}
                    aria-label={`${priority} priority`} />
                  <div className="flex-1 min-w-0">
                    <p className="text-sm text-foreground truncate">{taskTitle(task, taskProject?.name ?? null)}</p>
                    {taskProject && (
                      <Link href={`/projects/${taskProject.id}`} className="text-xs text-muted-foreground hover:text-primary truncate block">{taskProject.name}</Link>
                    )}
                  </div>
                  {dueDate && (
                    <span className={`text-xs tabular-nums shrink-0 ${isOverdue ? 'text-destructive font-medium' : 'text-muted-foreground'}`} suppressHydrationWarning>
                      {isOverdue ? `Overdue · ${dueDate.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' })}` : 'Today'}
                    </span>
                  )}
                </li>
              )
            })}
          </ul>
        ) : (
          <p className="rounded-xl border border-dashed py-6 text-center text-sm text-muted-foreground">Nothing due today. You&apos;re all caught up.</p>
        )}
      </section>

      {/* Follow-up stage — only for companies whose pipeline has one */}
      {hasFollowUpStage && pavingStageProjects.length > 0 && (
        <section className="flex flex-col gap-3">
          <h2 className="text-sm font-semibold text-foreground flex items-center gap-2">
            <AlertCircle className="size-4 text-amber-700" /> Follow-up stage — action needed
          </h2>
          <ul className="flex flex-col divide-y rounded-xl border bg-card">
            {pavingStageProjects.map((project) => {
              const stage = project.current_stage_id ? pavingStageMap[project.current_stage_id] : null
              return (
                <li key={project.id} className="flex items-center justify-between gap-4 px-3 py-2.5">
                  <div className="min-w-0">
                    <p className="text-sm font-medium truncate">{project.name}</p>
                    <p className="text-xs text-muted-foreground">{[stage?.label, project.city].filter(Boolean).join(' · ')}</p>
                  </div>
                  <Button size="sm" asChild>
                    <Link href={`/projects/${project.id}`}>Follow up <ArrowRight className="size-3.5 ml-1" /></Link>
                  </Button>
                </li>
              )
            })}
          </ul>
        </section>
      )}
    </div>
  )
}

function Kpi({ href, icon, label, value, sub }: { href: string; icon: React.ReactNode; label: string; value: number; sub: React.ReactNode }) {
  return (
    <Link href={href} className="block rounded-xl border bg-card p-4 hover:bg-muted/30 transition-colors">
      <div className="flex items-center gap-1.5 text-muted-foreground">
        {icon}
        <span className="text-xs font-medium">{label}</span>
      </div>
      <p className="mt-1 tabular-nums text-2xl font-semibold text-foreground">{value}</p>
      <p className="text-xs text-muted-foreground tabular-nums truncate">{sub}</p>
    </Link>
  )
}
