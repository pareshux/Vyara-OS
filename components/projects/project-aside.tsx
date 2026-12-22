// Capability: Revenue (projects) — STAB-18. The project page's side column:
// next action, how far delivery and billing have got, and the project's
// details and people. Server component; reads the project-progress read-model
// and the project row only.

import Link from 'next/link'
import { Calendar, Package, Truck, User, Wallet } from 'lucide-react'
import type { ProjectProgress } from '@/lib/read-models/project-progress'

const fmtDay = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric' })

function timeUntil(due: string | null): string {
  if (!due) return ''
  const days = Math.round((new Date(due).getTime() - Date.now()) / 86_400_000)
  if (days < 0) return `${Math.abs(days)} days overdue`
  if (days === 0) return 'due today'
  if (days === 1) return 'due tomorrow'
  return `due in ${days} days`
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-2.5 rounded-xl border bg-card p-4">
      <h2 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{title}</h2>
      {children}
    </section>
  )
}

function Bar({ icon, label, pct, done, total, suffix }: {
  icon: React.ReactNode; label: string; pct: number; done: string; total: string; suffix?: string
}) {
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center justify-between text-sm">
        <span className="flex items-center gap-1.5 text-muted-foreground">{icon}{label}</span>
        <span className="tabular-nums text-xs text-muted-foreground">
          <span className="font-medium text-foreground">{done}</span> of {total}{suffix ? ` ${suffix}` : ''}
        </span>
      </div>
      <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label={label}>
        <div className="h-full bg-primary" style={{ width: `${pct}%` }} />
      </div>
    </div>
  )
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 text-sm">
      <dt className="text-muted-foreground shrink-0">{label}</dt>
      <dd className="text-right min-w-0">{children}</dd>
    </div>
  )
}

export function ProjectAside({
  progress, pipelineName, orderValue, estimatedValue, ownerName, buyer, architect, createdAt, linkCustomers = true,
}: {
  progress: ProjectProgress | null
  pipelineName: string
  orderValue: number | null
  estimatedValue: number | null
  ownerName: string | null
  buyer: { id: string; name: string } | null
  architect: { id: string; name: string } | null
  createdAt: string
  /** PLAT-031: false when the company has no customer pages. */
  linkCustomers?: boolean
}) {
  const p = progress
  const hasBars = !!(p && (p.reservation || p.dispatch || p.billing))
  return (
    <aside className="flex flex-col gap-4" aria-label="Project summary">
      {p?.next_action && (
        <section className="flex gap-3 rounded-xl border border-primary/20 bg-primary/5 p-4">
          <Calendar className="size-4 text-primary shrink-0 mt-0.5" />
          <div className="min-w-0">
            <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Next action</p>
            <p className="text-sm font-medium mt-0.5">{p.next_action.title}</p>
            <p className="mt-0.5 flex flex-wrap gap-x-2 text-xs text-muted-foreground">
              {p.next_action.assignee_name && <span className="inline-flex items-center gap-1"><User className="size-3" />{p.next_action.assignee_name}</span>}
              {p.next_action.due_at && <span className="tabular-nums" suppressHydrationWarning>{timeUntil(p.next_action.due_at)}</span>}
            </p>
          </div>
        </section>
      )}

      {hasBars && (
        <Section title="Delivery and billing">
          {p!.reservation && <Bar icon={<Package className="size-3.5" />} label="Stock reserved" pct={p!.reservation.pct} done={p!.reservation.formatted_done} total={p!.reservation.formatted_total} suffix="lines" />}
          {p!.dispatch && <Bar icon={<Truck className="size-3.5" />} label="Dispatched" pct={p!.dispatch.pct} done={p!.dispatch.formatted_done} total={p!.dispatch.formatted_total} />}
          {p!.billing && <Bar icon={<Wallet className="size-3.5" />} label="Billed" pct={p!.billing.pct} done={p!.billing.formatted_done} total={p!.billing.formatted_total} />}
        </Section>
      )}

      <Section title="Details">
        <dl className="flex flex-col gap-2">
          <Row label="Customer">
            {buyer ? (linkCustomers ? <Link href={`/customers/${buyer.id}`} className="hover:text-primary">{buyer.name}</Link> : buyer.name) : '—'}
          </Row>
          <Row label="Architect / consultant">
            {architect ? (linkCustomers ? <Link href={`/customers/${architect.id}`} className="hover:text-primary">{architect.name}</Link> : architect.name) : '—'}
          </Row>
          <Row label="Owner">{ownerName ?? '—'}</Row>
          <Row label="Order value"><span className="tabular-nums">{orderValue != null ? `₹${orderValue.toLocaleString('en-IN')}` : '—'}</span></Row>
          {estimatedValue != null && estimatedValue !== orderValue && (
            <Row label="Estimated"><span className="tabular-nums text-muted-foreground">₹{estimatedValue.toLocaleString('en-IN')}</span></Row>
          )}
          <Row label="Pipeline">{pipelineName}</Row>
          <Row label="Created"><span className="tabular-nums">{fmtDay.format(new Date(createdAt))}</span></Row>
        </dl>
      </Section>
    </aside>
  )
}
