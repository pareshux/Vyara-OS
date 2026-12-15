// Capability: Revenue (projects) + Platform (tasks) — STAB-12.
// "My stages": the stage work I'm responsible for or helping on, stages my
// department can take, and — for managers — what needs attention (blocked,
// overdue, nobody has taken it, the responsible person has left).
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { AlertOctagon, ChevronRight, Hand, ListChecks } from 'lucide-react'
import { Card, CardContent } from '@/components/ui/card'
import { getMyStages, type MyStageRow } from '@/lib/read-models/stage-work'
import { BLOCK_REASON_LABEL, formatMinutes, type BlockReason } from '@/lib/stage-work/rules'
import { StatusPill } from '@/components/projects/stage-work-panel'
import { RowActions } from './row-actions'

export const dynamic = 'force-dynamic'

export default async function MyStagesPage() {
  const data = await getMyStages()
  if (!data) redirect('/login')

  return (
    <div className="p-4 md:p-6 flex flex-col gap-5 max-w-3xl">
      <div className="flex items-center gap-3">
        <div className="flex size-10 items-center justify-center rounded-xl bg-primary/10 text-primary"><ListChecks className="size-5" /></div>
        <div>
          <h1 className="text-lg font-semibold">My stages</h1>
          <p className="text-sm text-muted-foreground">Project stages you’re responsible for or helping on.</p>
        </div>
      </div>

      {data.me.is_manager && data.attention.length > 0 && (
        <Section title="Needs attention" count={data.attention.length} tone="danger">
          {data.attention.map((r) => <Row key={`a-${r.id}`} r={r} meId={data.me.id} />)}
        </Section>
      )}

      {data.waiting_on_me.length > 0 && (
        <Section title="Waiting on you" count={data.waiting_on_me.length} tone="danger">
          {data.waiting_on_me.map((r) => <Row key={`w-${r.id}`} r={r} meId={data.me.id} />)}
        </Section>
      )}

      <Section title="Mine" count={data.mine.length}>
        {data.mine.length === 0
          ? <p className="p-3 text-sm text-muted-foreground">Nothing on you right now. Stages you’re put on show up here.</p>
          : data.mine.map((r) => <Row key={`m-${r.id}`} r={r} meId={data.me.id} />)}
      </Section>

      {data.to_take.length > 0 && (
        <Section title={`For ${data.me.department_name} to take`} count={data.to_take.length}>
          {data.to_take.map((r) => <Row key={`t-${r.id}`} r={r} meId={data.me.id} />)}
        </Section>
      )}
    </div>
  )
}

function Section({ title, count, tone, children }: { title: string; count: number; tone?: 'danger'; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h2 className={`text-sm font-semibold flex items-center gap-2 ${tone === 'danger' ? 'text-red-800' : ''}`}>
        {tone === 'danger' && <AlertOctagon className="size-4" />}{title}
        <span className="text-xs font-normal text-muted-foreground tabular-nums">{count}</span>
      </h2>
      <Card><CardContent className="p-0 divide-y">{children}</CardContent></Card>
    </section>
  )
}

function Row({ r }: { r: MyStageRow; meId?: string }) {
  const days = Math.floor((Date.now() - new Date(r.arrived_at).getTime()) / 86_400_000)
  return (
    <div className="p-3 flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <Link href={`/projects/${r.project_id}`} className="font-medium hover:underline">{r.project_name}</Link>
        <ChevronRight className="size-3.5 text-muted-foreground" />
        <span className="text-sm">{r.substage_label ? `${r.stage_label} · ${r.substage_label}` : r.stage_label}</span>
        <StatusPill status={r.status} />
        {r.overdue && <span className="rounded-full bg-red-50 border border-red-200 px-2 py-0.5 text-xs text-red-800">Overdue</span>}
      </div>
      {r.escalation && <span className="text-xs font-medium text-red-800">{r.escalation}</span>}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
        <span className="tabular-nums">{days === 0 ? 'Arrived today' : `${days} day${days === 1 ? '' : 's'} here`}{r.sla_days ? ` of ${r.sla_days}` : ''}</span>
        {r.why === 'helping' && <span>You’re helping{r.responsible_name ? ` ${r.responsible_name}` : ''}</span>}
        {r.why === 'attention' && <span className="text-red-800">{r.attention}{r.responsible_name ? ` · ${r.responsible_name}` : ''}</span>}
        {r.why === 'waiting_on_me' && <span className="text-red-800">{r.responsible_name ?? 'Someone'} is waiting on {r.waiting_on_kind === 'department' ? r.waiting_on ?? 'your department' : 'you'}</span>}
        {r.why === 'to_take' && <span className="inline-flex items-center gap-1"><Hand className="size-3" /> Anyone in {r.department_name} can take it</span>}
        {r.status === 'blocked' && (
          <span className="text-red-800">
            {BLOCK_REASON_LABEL[r.block_reason as BlockReason]}{r.waiting_on && r.why !== 'waiting_on_me' ? ` · waiting on ${r.waiting_on}` : ''}{r.block_note ? ` — ${r.block_note}` : ''}
            {r.blocked_since ? ` · for ${formatMinutes(Math.round((Date.now() - new Date(r.blocked_since).getTime()) / 60000))}` : ''}
          </span>
        )}
      </div>
      <RowActions workId={r.id} version={r.version} status={r.status} why={r.why} projectId={r.project_id}
        label={r.substage_label ?? r.stage_label} canWork={r.why !== 'waiting_on_me'} />
    </div>
  )
}
