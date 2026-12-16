import { notFound, redirect } from 'next/navigation'
import Link from 'next/link'
import { createClient } from '@/lib/supabase/server'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Card, CardContent } from '@/components/ui/card'
import { StageStepper } from '@/components/projects/stage-stepper'
import { ProjectHeader, inr } from '@/components/projects/project-header'
import { ProjectAside } from '@/components/projects/project-aside'
import { ProjectActivity, type ActivityItem } from '@/components/projects/project-activity'
import { ArchiveProjectButton } from './archive-button'
import { ProjectGates } from '@/components/projects/project-gates'
import { getProjectProgress } from '@/lib/read-models/project-progress'
import { getProjectStageWork } from '@/lib/read-models/stage-work'
import { StageWorkPanel } from '@/components/projects/stage-work-panel'
import { SpecificationsTab } from './specifications-tab'
import { TasksTab } from './tasks-tab'
import { SamplesTab } from './samples-tab'
import { QuotesTab } from './quotes-tab'
import { OrdersTab } from './orders-tab'
import { StakeholdersTab } from './stakeholders-tab'
import { visibleStages } from '@/lib/pipelines/stages'
import { ChevronRight } from 'lucide-react'

const TIMELINE_LIMIT = 200

type Content = Record<string, unknown> | null
const str = (v: unknown) => (typeof v === 'string' ? v : null)
const num = (v: unknown) => (v == null || v === '' ? null : Number(v))

/**
 * STAB-18: a project timeline row, in words, for the Activity tab. Project
 * stage moves come from stage history when the stage is tracked, so they are
 * left out here unless `stageTracked` is false.
 */
function activityItem(
  a: { id: string; type: string; content: unknown; created_at: string },
  who: string | null, projectName: string, photos: Map<string, number>, stageTracked: boolean,
): ActivityItem | null {
  const c = (a.content ?? null) as Content
  const base = { id: `a-${a.id}`, at: a.created_at, who }
  const money = (v: unknown) => { const n = num(v); return n != null && n > 0 ? inr(n) : null }
  const trimProject = (t: string | null) => (t ?? '').replace(` — ${projectName}`, '')
  switch (a.type) {
    case 'created': return { ...base, key: true, text: 'Project created' }
    case 'note': return { ...base, key: true, text: str(c?.note) ?? 'Note' }
    case 'call': case 'lead_meeting': return { ...base, key: true, text: a.type === 'call' ? 'Call' : 'Meeting', detail: str(c?.note) }
    case 'visit': case 'visit_completed': {
      const vid = str(c?.visit_id)
      const n = vid ? photos.get(vid) ?? 0 : 0
      return { ...base, key: true, text: 'Site visit', detail: str(c?.notes), who: who ?? str(c?.actor_name), visitId: vid,
        href: vid ? `/field/visits/${vid}` : null, hrefLabel: n > 0 ? `${n} photo${n === 1 ? '' : 's'} · open visit` : 'Open visit' }
    }
    case 'quote_created': return { ...base, key: false, text: `Quote ${str(c?.quotation_number) ?? ''} drafted` }
    case 'quote_sent': return { ...base, key: true, text: `Quote ${str(c?.quotation_number) ?? ''} sent${money(c?.total) ? ` · ${money(c?.total)}` : ''}` }
    case 'quote_won': case 'quote_accepted': return { ...base, key: true, text: `Quote ${str(c?.quotation_number) ?? ''} won` }
    case 'invoice_created': return { ...base, key: false, text: `Invoice ${str(c?.invoice_number) ?? ''} drafted` }
    case 'invoice_sent': return { ...base, key: true, text: `Invoice ${str(c?.invoice_number) ?? ''} issued${money(c?.total) ? ` · ${money(c?.total)}` : ''}` }
    case 'payment_received': return { ...base, key: true, text: `Payment received${money(c?.amount) ? ` · ${money(c?.amount)}` : ''}`,
      detail: [str(c?.mode)?.toUpperCase(), str(c?.reference)].filter(Boolean).join(' · ') || null }
    case 'ptp_recorded': return { ...base, key: true, text: `Promise to pay${money(c?.amount) ? ` ${money(c?.amount)}` : ''}${str(c?.promise_date) ? ` by ${str(c?.promise_date)}` : ''}` }
    case 'dispatch_scheduled': return { ...base, key: false, text: `Dispatch ${str(c?.dispatch_number) ?? ''} scheduled` }
    case 'dispatch_delivered': return { ...base, key: true, text: `Dispatch ${str(c?.dispatch_number) ?? ''} delivered` }
    case 'stage_changed':
      if (str(c?.order_number)) return { ...base, key: false, text: `Order ${str(c?.order_number)} moved on` }
      if (str(c?.dispatch_number)) return { ...base, key: false, text: `Dispatch ${str(c?.dispatch_number)} moved on` }
      if (c?.invoice_id) return { ...base, key: false, text: 'Payment follow-up moved on' }
      return stageTracked ? null : { ...base, key: true, text: 'Stage changed', detail: str(c?.remark) }
    case 'task_created': return { ...base, key: false, text: `Task: ${trimProject(str(c?.title))}` }
    case 'task_done': return { ...base, key: false, text: `Task done: ${trimProject(str(c?.title))}` }
    default:
      return { ...base, key: a.type.startsWith('sample'), text: str(c?.note) ?? a.type.replace(/_/g, ' ') }
  }
}

export default async function ProjectDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const supabase = await createClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) redirect('/login')

  const [
    { data: project },
    { data: allStages },
    { data: stakeholders },
    { data: specifications },
    { data: activities },
    { data: products },
    { data: tasks },
    { data: samples },
    { data: quotes },
    { data: profile },
    { data: contacts },
  ] = await Promise.all([
    supabase
      .from('project')
      .select(
        `id, tenant_id, name, segment, city, estimated_value, order_value, created_at,
         current_stage:current_stage_id(id, label, color, is_paving_stage),
         owner:owner_id(full_name),
         buyer_firm:buyer_firm_id(id, name),
         architect_firm:architect_firm_id(id, name)`
      )
      .eq('id', id)
      .is('deleted_at', null)
      .single(),
    supabase
      .from('pipeline_stage')
      .select('id, label, color, order_index, is_terminal, segment, tenant_id, is_active')
      .order('order_index'),
    supabase
      .from('project_stakeholder')
      .select('role, is_primary, contact:contact_id(full_name, role_title, phone, email, firm:firm_id(name))')
      .eq('project_id', id),
    supabase
      .from('specification')
      .select('id, finish, quantity, unit, is_confirmed, product:product_id(name, sku_code)')
      .eq('project_id', id)
      .is('deleted_at', null)
      .order('created_at'),
    supabase
      .from('activity')
      .select('id, type, content, created_at, actor_id')
      .eq('project_id', id)
      .order('created_at', { ascending: false })
      // STAB-08 (DLY-08): was 20, so a busy site lost its history in days.
      .limit(TIMELINE_LIMIT),
    supabase
      .from('product')
      .select('id, sku_code, name, unit, category, base_price')
      .is('deleted_at', null)
      .order('name'),
    supabase
      .from('task')
      .select('id, title, type, priority, is_done, due_at')
      .eq('project_id', id)
      .is('deleted_at', null)
      .order('is_done', { ascending: true })
      .order('due_at', { ascending: true }),
    supabase
      .from('sample_request')
      .select('id, status, quantity, notes, outcome_notes, created_at, dispatched_at, delivered_at, product:product_id(name, sku_code), contact:contact_id(full_name)')
      .eq('project_id', id)
      .is('deleted_at', null)
      .order('created_at', { ascending: false }),
    supabase
      .from('quotation')
      .select('id, quotation_number, status, total, valid_until, notes, sent_at, created_at, created_by, lines:quotation_line(id, quantity, unit_price, line_total, notes, product:product_id(name, sku_code))')
      .eq('project_id', id)
      .is('deleted_at', null)
      .order('created_at', { ascending: false }),
    supabase
      .from('user_profile')
      .select('role')
      .eq('id', user.id)
      .single(),
    supabase
      .from('contact')
      .select('id, full_name, role_title, firm:firm_id(name)')
      .is('deleted_at', null)
      .order('full_name'),
  ])

  // Slice 2: Orders module — read for the project's Orders tab
  const [{ data: ordersRaw }, { data: orderQuotesRaw }] = await Promise.all([
    supabase
      .from('sales_order')
      .select(
        `id, order_number, value, expected_delivery_at,
         stage:current_stage_id(id, label, color)`
      )
      .eq('project_id', id)
      .is('deleted_at', null)
      .order('created_at', { ascending: false }),
    supabase
      .from('quotation')
      .select('id, quotation_number, status, total')
      .eq('project_id', id)
      .is('deleted_at', null)
      .order('created_at', { ascending: false }),
  ])

  if (!project) notFound()

  // Enrich activities with actor names (actor_id → user_profile, which is in public schema)
  const actorIds = [...new Set((activities ?? []).map((a) => (a as { actor_id: string | null }).actor_id).filter(Boolean))] as string[]
  const { data: actorProfiles } = actorIds.length > 0
    ? await supabase.from('user_profile').select('id, full_name').in('id', actorIds)
    : { data: [] as Array<{ id: string; full_name: string }> }
  const actorNameById = new Map((actorProfiles ?? []).map((p) => [p.id, p.full_name]))
  // STAB-08 (DLY-08): site updates showed only the word "visit". Count the
  // photos on each update so the timeline can show them with the notes.
  const visitIds = (activities ?? [])
    .map((a) => ((a as { content: { visit_id?: string } | null }).content?.visit_id))
    .filter((v): v is string => !!v)
  const photoCountByVisit = new Map<string, number>()
  if (visitIds.length) {
    const { data: photos } = await supabase
      .from('attachment')
      .select('entity_id')
      .eq('entity_type', 'field_visit')
      .in('entity_id', visitIds)
      .is('deleted_at', null)
    for (const p of photos ?? []) photoCountByVisit.set(p.entity_id as string, (photoCountByVisit.get(p.entity_id as string) ?? 0) + 1)
  }

  // Read-model: one server-side assembler for the scannable header.
  // The component itself never touches Order/Dispatch/Invoice tables.
  const [progress, stageWork] = await Promise.all([getProjectProgress(id), getProjectStageWork(id)])

  const currentStage = (project.current_stage as unknown) as { id: string; label: string; color: string; is_paving_stage: boolean } | null
  // STAB-10: the company's own stages; retired ones only if the project is on one.
  const specificStages = visibleStages((allStages ?? []).filter((s) => s.segment === project.segment), [currentStage?.id])
  const segmentStages = specificStages.length > 0
    ? specificStages
    : visibleStages((allStages ?? []).filter((s) => s.segment === 'generic'))
  const { data: pipelineRow } = await supabase.from('pipeline').select('name').eq('key', project.segment).maybeSingle()
  const pipelineName = (pipelineRow?.name as string | undefined) ?? (project.segment === 'dealer' ? 'Dealer orders' : project.segment)

  const owner = (project.owner as unknown) as { full_name: string } | null
  const buyerFirm = (project.buyer_firm as unknown) as { id: string; name: string } | null
  const architectFirm = (project.architect_firm as unknown) as { id: string; name: string } | null

  const activityItems = (activities ?? [])
    .map((a) => activityItem(
      a as { id: string; type: string; content: unknown; created_at: string },
      (a as { actor_id: string | null }).actor_id ? actorNameById.get((a as { actor_id: string }).actor_id) ?? null : null,
      project.name, photoCountByVisit, !!stageWork,
    ))
    .filter((x): x is ActivityItem => !!x)

  const canArchive = profile?.role === 'admin' || profile?.role === 'manager'
  const openTasks = (tasks ?? []).filter((t) => !t.is_done).length
  const advance = segmentStages.length > 0 && currentStage
    ? <StageStepper stages={segmentStages} currentStageId={currentStage.id} projectId={project.id} displayMode="advance-only" />
    : null
  const gates = <ProjectGates projectId={project.id} tenantId={project.tenant_id} compact />
  const count = (n: number) => n > 0 ? <span className="ml-1.5 tabular-nums text-xs text-muted-foreground">{n}</span> : null
  const tab = 'rounded-none pb-3 px-3 sm:px-4 shrink-0'

  return (
    <div className="p-4 md:p-6 flex flex-col gap-5 max-w-6xl">
      <nav className="flex items-center gap-1.5 text-sm text-muted-foreground" aria-label="Breadcrumb">
        <Link href="/projects" className="hover:text-foreground transition-colors">Projects</Link>
        <ChevronRight className="size-3.5" />
        <span className="text-foreground font-medium truncate">{project.name}</span>
      </nav>

      <ProjectHeader
        name={project.name}
        buyer={buyerFirm}
        city={project.city}
        value={(project.order_value ?? project.estimated_value) as number | null}
        valueIsEstimate={project.order_value == null}
        ownerName={owner?.full_name ?? null}
        progress={progress}
        stageWork={stageWork?.stages ?? []}
        currentStageLabel={currentStage?.label ?? null}
        actions={canArchive ? <ArchiveProjectButton projectId={id} /> : undefined}
      />

      {/* STAB-18: Now card first; the side column sits beside it on a wide
          screen and under it on a phone; the tabs follow. */}
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_300px] lg:items-start">
        <div className="min-w-0 lg:col-start-1 lg:row-start-1">
          {stageWork ? (
            <StageWorkPanel data={stageWork} gates={gates} advance={advance} />
          ) : (
            <Card>
              <CardContent className="pt-4 flex flex-col gap-4">
                <p className="text-sm text-muted-foreground">This project’s stage isn’t tracked yet.</p>
                {gates}
                {advance}
              </CardContent>
            </Card>
          )}
        </div>

        <div className="lg:col-start-2 lg:row-start-1 lg:row-span-2 lg:sticky lg:top-4">
          <ProjectAside
            progress={progress}
            pipelineName={pipelineName}
            orderValue={project.order_value as number | null}
            estimatedValue={project.estimated_value as number | null}
            ownerName={owner?.full_name ?? null}
            buyer={buyerFirm}
            architect={architectFirm}
            createdAt={project.created_at as string}
          />
        </div>

      <Tabs defaultValue="activity" className="min-w-0 lg:col-start-1 lg:row-start-2">
        <TabsList variant="line" className="w-full justify-start border-b border-border rounded-none h-auto pb-0 gap-0 overflow-x-auto scrollbar-none">
          <TabsTrigger value="activity" className={tab}>Activity</TabsTrigger>
          <TabsTrigger value="tasks" className={tab}>Tasks{count(openTasks)}</TabsTrigger>
          <TabsTrigger value="quotes" className={tab}>Quotes{count((quotes ?? []).length)}</TabsTrigger>
          <TabsTrigger value="orders" className={tab}>Orders{count((ordersRaw ?? []).length)}</TabsTrigger>
          <TabsTrigger value="stakeholders" className={tab}>People{count((stakeholders ?? []).length)}</TabsTrigger>
          <TabsTrigger value="specifications" className={tab}>Specifications{count((specifications ?? []).length)}</TabsTrigger>
          <TabsTrigger value="samples" className={tab}>Samples{count((samples ?? []).length)}</TabsTrigger>
        </TabsList>

        <TabsContent value="activity" className="mt-4">
          <ProjectActivity stageData={stageWork} items={activityItems} projectId={project.id} noteBox={!stageWork} />
          {(activities ?? []).length >= TIMELINE_LIMIT && (
            <p className="mt-2 text-xs text-muted-foreground">Timeline shows the latest {TIMELINE_LIMIT} entries.</p>
          )}
        </TabsContent>

        <TabsContent value="stakeholders" className="mt-4">
          <StakeholdersTab
            projectId={project.id}
            stakeholders={(stakeholders ?? []) as unknown as {
              role: string
              is_primary: boolean
              contact: { full_name: string; role_title: string | null; phone: string | null; firm: { name: string } | null } | null
            }[]}
            contacts={(contacts ?? []) as unknown as {
              id: string
              full_name: string
              role_title: string | null
              firm: { name: string } | null
            }[]}
          />
        </TabsContent>

        <TabsContent value="specifications" className="mt-4">
          <SpecificationsTab
            projectId={project.id}
            specs={(specifications ?? []) as unknown as {
              id: string
              finish: string | null
              quantity: number | null
              unit: string | null
              is_confirmed: boolean
              product: { name: string; sku_code: string } | null
            }[]}
            products={(products ?? []) as {
              id: string
              sku_code: string
              name: string
              unit: string
              category: string | null
            }[]}
          />
        </TabsContent>

        <TabsContent value="tasks" className="mt-4">
          <TasksTab
            projectId={project.id}
            tasks={(tasks ?? []) as {
              id: string
              title: string
              type: string | null
              priority: string | null
              is_done: boolean
              due_at: string | null
            }[]}
          />
        </TabsContent>

        <TabsContent value="samples" className="mt-4">
          <SamplesTab
            projectId={project.id}
            samples={(samples ?? []) as unknown as {
              id: string
              status: string
              quantity: number
              notes: string | null
              outcome_notes: string | null
              created_at: string
              dispatched_at: string | null
              delivered_at: string | null
              product: { name: string; sku_code: string } | null
              contact: { full_name: string } | null
            }[]}
            products={(products ?? []) as {
              id: string
              name: string
              sku_code: string
              unit: string
              base_price: number | null
            }[]}
            contacts={(contacts ?? []) as unknown as {
              id: string
              full_name: string
              role_title: string | null
              firm: { name: string } | null
            }[]}
          />
        </TabsContent>

        <TabsContent value="orders" className="mt-4">
          <OrdersTab
            projectId={project.id}
            orders={((ordersRaw ?? []) as unknown as Array<{
              id: string
              order_number: string
              value: number
              expected_delivery_at: string | null
              stage: { id: string; label: string; color: string } | { id: string; label: string; color: string }[] | null
            }>).map((o) => ({
              id: o.id,
              order_number: o.order_number,
              value: o.value,
              expected_delivery_at: o.expected_delivery_at,
              stage: Array.isArray(o.stage) ? (o.stage[0] ?? null) : o.stage,
            }))}
            quotes={(orderQuotesRaw ?? []) as { id: string; quotation_number: string; status: string; total: number | null }[]}
          />
        </TabsContent>

        <TabsContent value="quotes" className="mt-4">
          <QuotesTab
            projectId={project.id}
            quotes={(quotes ?? []) as unknown as {
              id: string
              quotation_number: string
              status: string
              total: number | null
              valid_until: string | null
              notes: string | null
              sent_at: string | null
              created_at: string
              created_by: string | null
              lines: {
                id: string
                quantity: number
                unit_price: number
                line_total: number
                notes: string | null
                product: { name: string; sku_code: string } | null
              }[]
            }[]}
            products={(products ?? []) as {
              id: string
              name: string
              sku_code: string
              unit: string
              base_price: number | null
            }[]}
            contacts={(contacts ?? []) as unknown as { id: string; full_name: string; role_title: string | null; firm: { name: string } | null }[]}
            userRole={profile?.role ?? undefined}
            currentUserId={user.id}
          />
        </TabsContent>
      </Tabs>
      </div>
    </div>
  )
}
