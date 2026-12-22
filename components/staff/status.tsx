// PLAT-032: one status line for a customer company, used on the list and detail.
import { istDate, type TenantAccess } from '@/lib/tenants/access'
import { cn } from '@/lib/utils'

export function CustomerStatus({ access, accountType, trialEndsAt }: { access: TenantAccess; accountType: 'trial' | 'customer'; trialEndsAt: string | null }) {
  let label: string
  let tone: string
  if (access.state === 'locked') {
    label = access.reason === 'trial_ended' ? `Trial ended${trialEndsAt ? ` ${istDate(trialEndsAt)}` : ''} · locked` : 'Paused by Mindbox'
    tone = 'bg-destructive/10 text-destructive'
  } else if (access.trial) {
    label = `Trial · ${access.daysLeft === 0 ? 'last day' : access.daysLeft === 1 ? '1 day left' : `${access.daysLeft} days left`}`
    tone = access.daysLeft <= 1 ? 'bg-amber-100 text-amber-900' : 'bg-sky-100 text-sky-900'
  } else {
    label = accountType === 'customer' ? 'Customer' : 'Open'
    tone = 'bg-emerald-100 text-emerald-900'
  }
  return <span className={cn('inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium', tone)}>{label}</span>
}
