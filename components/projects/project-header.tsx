// Capability: Revenue (projects) — STAB-18. The project page's header:
// who and what, one health line, and where the project is in its pipeline
// ("Stage 12 of 16") with the full stage list one click away.
// Server component; reads only what the page already assembled.

import Link from 'next/link'
import { AlertTriangle, CheckCircle2, ChevronDown, Circle, ShieldAlert, ShieldCheck, SkipForward } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { ProjectProgress, Health } from '@/lib/read-models/project-progress'
import type { StageWork } from '@/lib/read-models/stage-work'

const HEALTH: Record<Health, { label: string; tone: string; bar: string; icon: React.ReactNode }> = {
  on_track: { label: 'On track', tone: 'text-emerald-700', bar: 'bg-emerald-500', icon: <ShieldCheck className="size-4 shrink-0" /> },
  needs_attention: { label: 'Needs attention', tone: 'text-amber-800', bar: 'bg-amber-500', icon: <AlertTriangle className="size-4 shrink-0" /> },
  blocked: { label: 'Blocked', tone: 'text-red-700', bar: 'bg-red-500', icon: <ShieldAlert className="size-4 shrink-0" /> },
}

const fmtDay = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric' })

export function inr(n: number): string {
  if (n >= 1e7) return `₹${(n / 1e7).toFixed(2).replace(/\.?0+$/, '')} Cr`
  if (n >= 1e5) return `₹${(n / 1e5).toFixed(2).replace(/\.?0+$/, '')} L`
  return `₹${n.toLocaleString('en-IN')}`
}

export function ProjectHeader({
  name, buyer, city, value, valueIsEstimate, ownerName, progress, stageWork, currentStageLabel, actions, linkCustomers = true,
}: {
  name: string
  buyer: { id: string; name: string } | null
  city: string | null
  value: number | null
  valueIsEstimate: boolean
  ownerName: string | null
  progress: ProjectProgress | null
  /** Stage work for every stage the project has touched (STAB-12), for the stage list. */
  stageWork: StageWork[]
  currentStageLabel: string | null
  actions?: React.ReactNode
  /** PLAT-031: false when the company has no customer pages. */
  linkCustomers?: boolean
}) {
  const stages = progress?.macro_stages ?? []
  const currentIdx = stages.findIndex((s) => s.id === progress?.current_stage?.id)
  const health = progress ? HEALTH[progress.health] : null
  const workByStage = new Map(stageWork.map((w) => [w.stage_id, w]))
  const next = currentIdx >= 0 ? stages[currentIdx + 1] : undefined

  return (
    <header className="flex flex-col gap-3">
      <div className="flex items-start justify-between gap-3">
        <div className="flex flex-col gap-1 min-w-0">
          <h1 className="text-xl font-semibold leading-tight text-foreground">{name}</h1>
          <p className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-sm text-muted-foreground">
            {buyer && (linkCustomers
              ? <Link href={`/customers/${buyer.id}`} className="text-foreground hover:text-primary">{buyer.name}</Link>
              : <span className="text-foreground">{buyer.name}</span>
            )}
            {city && <><span aria-hidden>·</span><span>{city}</span></>}
            {value != null && value > 0 && (
              <>
                <span aria-hidden>·</span>
                <span className="tabular-nums text-foreground" title={valueIsEstimate ? 'Estimated value' : 'Order value'}>
                  {inr(value)}{valueIsEstimate && <span className="text-muted-foreground"> est.</span>}
                </span>
              </>
            )}
            {ownerName && <><span aria-hidden>·</span><span>Owner {ownerName}</span></>}
          </p>
        </div>
        {actions}
      </div>

      {progress && health && (
        <div className={cn('flex items-start gap-1.5 text-sm', health.tone)}>
          {health.icon}
          <p className="min-w-0">
            <span className="font-medium">{health.label}</span>
            {progress.health !== 'on_track' && progress.health_reason && (
              <span className="text-foreground/80"> — {progress.health_reason}</span>
            )}
          </p>
        </div>
      )}

      {stages.length > 0 && currentIdx >= 0 && (
        <div className="flex flex-col gap-1.5">
          {/* One segment per stage: done · here · still to come. Labels are in the list below. */}
          <div className="flex gap-0.5" aria-hidden>
            {stages.map((s, i) => (
              <span key={s.id} title={s.label}
                className={cn('h-1.5 flex-1 rounded-full',
                  i < currentIdx ? 'bg-primary/70' : i === currentIdx ? (health?.bar ?? 'bg-primary') : 'bg-muted')} />
            ))}
          </div>
          <details className="group">
            <summary className="flex cursor-pointer list-none flex-wrap items-center gap-x-1.5 text-sm [&::-webkit-details-marker]:hidden">
              <span className="text-muted-foreground tabular-nums">Stage {currentIdx + 1} of {stages.length}</span>
              <span aria-hidden className="text-muted-foreground">·</span>
              <span className="font-medium">{currentStageLabel ?? stages[currentIdx].label}</span>
              {next && <span className="text-muted-foreground">→ next: {next.label}</span>}
              <span className="ml-1 inline-flex items-center gap-0.5 text-xs text-primary">
                All stages <ChevronDown className="size-3 transition-transform group-open:rotate-180" />
              </span>
            </summary>
            <ol className="mt-2 grid gap-x-6 gap-y-1 rounded-lg border p-3 sm:grid-cols-2">
              {stages.map((s, i) => {
                const w = workByStage.get(s.id)
                const isCurrent = i === currentIdx
                const skipped = w?.status === 'skipped'
                const detail = isCurrent
                  ? (w?.responsible_name ?? 'now')
                  : skipped ? 'skipped'
                  : i < currentIdx
                    ? (w?.done_at ? fmtDay.format(new Date(w.done_at)) : w?.before_tracking ? 'before tracking' : 'done')
                    : ''
                return (
                  <li key={s.id} className={cn('flex items-center gap-2 text-sm', isCurrent && 'font-medium')}>
                    {skipped ? <SkipForward className="size-3.5 shrink-0 text-muted-foreground" />
                      : i < currentIdx ? <CheckCircle2 className="size-3.5 shrink-0 text-primary/70" />
                      : isCurrent ? <span className={cn('size-2.5 shrink-0 rounded-full mx-0.5', health?.bar ?? 'bg-primary')} />
                      : <Circle className="size-3.5 shrink-0 text-muted-foreground/40" />}
                    <span className={cn('truncate', i > currentIdx && 'text-muted-foreground')}>
                      <span className="tabular-nums text-muted-foreground">{i + 1}.</span> {s.label}
                    </span>
                    {detail && <span className="ml-auto shrink-0 text-xs text-muted-foreground tabular-nums">{detail}</span>}
                  </li>
                )
              })}
            </ol>
          </details>
        </div>
      )}
    </header>
  )
}
