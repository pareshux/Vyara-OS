// Capability: Platform (tenancy) — PLAT-032: a slim line under the top bar
// while the company is on a trial, so everyone knows when it ends.
import { Clock } from 'lucide-react'
import { istDate } from '@/lib/tenants/access'
import { MINDBOX_CONTACT, whatsappLink } from '@/lib/mindbox/contact'

export function TrialBanner({ daysLeft, endsAt }: { daysLeft: number; endsAt: string }) {
  const soon = daysLeft <= 1
  return (
    <div
      role="status"
      className={`flex flex-wrap items-center gap-x-3 gap-y-1 border-b px-4 py-2 text-sm md:px-6 ${soon ? 'bg-amber-50 text-amber-900' : 'bg-muted/50 text-muted-foreground'}`}
    >
      <Clock className="size-4 shrink-0" />
      <span>
        Free trial · <span className="font-medium text-foreground tabular-nums">{daysLeft === 0 ? 'last day today' : daysLeft === 1 ? '1 day left' : `${daysLeft} days left`}</span>
        {' '}(ends {istDate(endsAt)})
      </span>
      <a
        href={whatsappLink('Hi, we would like to continue with MindboxOS after our trial.')}
        target="_blank"
        rel="noreferrer"
        className="font-medium text-primary hover:underline"
      >
        Continue after the trial
      </a>
      <span className="hidden text-xs md:inline">or write to {MINDBOX_CONTACT.email}</span>
    </div>
  )
}
