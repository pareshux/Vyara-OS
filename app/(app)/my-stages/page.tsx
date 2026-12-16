// Capability: Revenue (projects) + Platform (tasks) — STAB-12.
// "My stages": the stage work I'm responsible for or helping on, stages my
// department can take, and — for managers — what needs attention (blocked,
// overdue, nobody has taken it, the responsible person has left).
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { AlertOctagon, ListChecks } from 'lucide-react'
import { Card, CardContent } from '@/components/ui/card'
import { getMyStages, type MyStageRow } from '@/lib/read-models/stage-work'
import { BLOCK_REASON_LABEL, type BlockReason } from '@/lib/stage-work/rules'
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

// STAB-18: one short line for the reason (it said "Blocked — waiting on the
// customer" and then "Waiting for drawings · waiting on the customer" again),
// days against the target in words, actions beside the text.
function Row({ r }: { r: MyStageRow; meId?: string }) {
  const days = Math.floor((Date.now() - new Date(r.arrived_at).getTime()) / 86_400_000)
  const age = days === 0 ? 'Arrived today' : `${days} day${days === 1 ? '' : 's'} on this`
  const target = !r.sla_days ? null
    : days > r.sla_days ? `${days - r.sla_days} past the ${r.sla_days}-day target`
    : r.overdue ? `past the ${r.sla_days}-day target`
    : `target ${r.sla_days} days`
  const blocked = r.status === 'blocked'
    ? `${r.waiting_on ? `Waiting on ${r.waiting_on}` : BLOCK_REASON_LABEL[r.block_reason as BlockReason] ?? 'Blocked'}${r.block_note ? `: ${r.block_note}` : ''}`
    : null
  const why =
    r.why === 'helping' ? `You’re helping${r.responsible_name ? ` ${r.responsible_name}` : ''}`
    : r.why === 'waiting_on_me' ? `${r.responsible_name ?? 'Someone'} is waiting on ${r.waiting_on_kind === 'department' ? r.waiting_on ?? 'your department' : 'you'}`
    : r.why === 'to_take' ? `Anyone in ${r.department_name} can take it`
    : r.why === 'attention' && !blocked && r.attention !== 'Overdue' ? r.attention
    : null
  return (
    <div className="p-3 flex flex-col gap-2 sm:flex-row sm:items-start sm:gap-4">
      <div className="flex-1 min-w-0 flex flex-col gap-0.5">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <Link href={`/projects/${r.project_id}`} className="text-sm font-medium hover:underline">{r.project_name}</Link>
          {r.status !== 'in_progress' && <StatusPill status={r.status} />}
        </div>
        <p className="text-sm text-muted-foreground">
          {r.substage_label ? `${r.stage_label} · ${r.substage_label}` : r.stage_label}
          {r.why === 'attention' && r.responsible_name ? ` · ${r.responsible_name}` : ''}
        </p>
        {blocked && <p className="text-xs text-red-800">{blocked}</p>}
        {why && <p className={`text-xs ${r.why === 'attention' || r.why === 'waiting_on_me' ? 'text-red-800' : 'text-muted-foreground'}`}>{why}</p>}
        {r.escalation && <p className="text-xs font-medium text-red-800">{r.escalation}</p>}
        <p className={`text-xs tabular-nums ${r.overdue ? 'text-red-700' : 'text-muted-foreground'}`} suppressHydrationWarning>
          {age}{target ? ` · ${target}` : ''}
        </p>
      </div>
      <div className="shrink-0">
        <RowActions workId={r.id} version={r.version} status={r.status} why={r.why} projectId={r.project_id}
          label={r.substage_label ?? r.stage_label} canWork={r.why !== 'waiting_on_me'} />
      </div>
    </div>
  )
}
