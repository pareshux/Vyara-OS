/**
 * lib/escalation/targets.ts — STAB-16: the response-time targets the owner
 * can change, with their defaults (must match stab16_target_defaults() in
 * migration 0093). Capability: Platform. Pure.
 */
export type TargetKey =
  | 'stage_take_days'
  | 'blocked_days_customer' | 'blocked_days_material' | 'blocked_days_drawings' | 'blocked_days_payment' | 'blocked_days_other'
  | 'complaint_response_critical_hours' | 'complaint_response_high_days' | 'complaint_response_medium_days' | 'complaint_response_low_days'
  | 'complaint_fix_critical_days' | 'complaint_fix_high_days' | 'complaint_fix_medium_days' | 'complaint_fix_low_days'
  | 'approval_days' | 'lead_contact_days'
  | 'escalate_manager_days' | 'escalate_owner_days' | 'critical_manager_hours' | 'critical_owner_hours'

export const TARGET_DEFAULTS: Record<TargetKey, number> = {
  stage_take_days: 1,
  blocked_days_customer: 3, blocked_days_material: 2, blocked_days_drawings: 2, blocked_days_payment: 2, blocked_days_other: 2,
  complaint_response_critical_hours: 4, complaint_response_high_days: 1, complaint_response_medium_days: 2, complaint_response_low_days: 3,
  complaint_fix_critical_days: 1, complaint_fix_high_days: 3, complaint_fix_medium_days: 5, complaint_fix_low_days: 10,
  approval_days: 1, lead_contact_days: 1,
  escalate_manager_days: 1, escalate_owner_days: 2, critical_manager_hours: 2, critical_owner_hours: 4,
}

export type TargetGroup = { title: string; note?: string; rows: { key: TargetKey; label: string; unit: 'working days' | 'hours' }[] }

export const TARGET_GROUPS: TargetGroup[] = [
  { title: 'Project stages', note: 'A stage in progress uses its own days, set in Pipelines and stages. Blocked time doesn’t count against it.', rows: [
    { key: 'stage_take_days', label: 'A department takes a stage that arrives for it', unit: 'working days' },
  ] },
  { title: 'Blocked stages — by what they’re waiting for', rows: [
    { key: 'blocked_days_customer', label: 'Waiting for the customer', unit: 'working days' },
    { key: 'blocked_days_material', label: 'Waiting for material', unit: 'working days' },
    { key: 'blocked_days_drawings', label: 'Waiting for drawings', unit: 'working days' },
    { key: 'blocked_days_payment', label: 'Waiting for payment', unit: 'working days' },
    { key: 'blocked_days_other', label: 'Something else', unit: 'working days' },
  ] },
  { title: 'Complaints — first response (taken and started)', note: 'Counted from when the complaint is logged. Critical is in clock hours, day or night.', rows: [
    { key: 'complaint_response_critical_hours', label: 'Critical', unit: 'hours' },
    { key: 'complaint_response_high_days', label: 'High', unit: 'working days' },
    { key: 'complaint_response_medium_days', label: 'Medium', unit: 'working days' },
    { key: 'complaint_response_low_days', label: 'Low', unit: 'working days' },
  ] },
  { title: 'Complaints — fixed', note: 'Time on hold (waiting for the customer) doesn’t count.', rows: [
    { key: 'complaint_fix_critical_days', label: 'Critical', unit: 'working days' },
    { key: 'complaint_fix_high_days', label: 'High', unit: 'working days' },
    { key: 'complaint_fix_medium_days', label: 'Medium', unit: 'working days' },
    { key: 'complaint_fix_low_days', label: 'Low', unit: 'working days' },
  ] },
  { title: 'Approvals and leads', note: 'A lead follow-up is due on the date set on the lead; a promise to pay on its promised date.', rows: [
    { key: 'approval_days', label: 'An approval is decided (each step)', unit: 'working days' },
    { key: 'lead_contact_days', label: 'A new lead is first contacted', unit: 'working days' },
  ] },
  { title: 'Who is told, and when', note: 'At the target the person holding it is reminded. Then the person they report to, then the owner.', rows: [
    { key: 'escalate_manager_days', label: 'Their manager, after the target', unit: 'working days' },
    { key: 'escalate_owner_days', label: 'The owner, after the target', unit: 'working days' },
    { key: 'critical_manager_hours', label: 'Critical complaints: their manager, after the target', unit: 'hours' },
    { key: 'critical_owner_hours', label: 'Critical complaints: the owner, after the target', unit: 'hours' },
  ] },
]

export function readTargets(raw: unknown): Record<TargetKey, number> {
  const out = { ...TARGET_DEFAULTS }
  if (raw && typeof raw === 'object') {
    for (const k of Object.keys(TARGET_DEFAULTS) as TargetKey[]) {
      const v = Number((raw as Record<string, unknown>)[k])
      if (Number.isFinite(v) && v >= 0 && v <= 365) out[k] = v
    }
  }
  return out
}

export function validTarget(v: number): boolean {
  return Number.isFinite(v) && v >= 0 && v <= 365 && Math.round(v * 2) === v * 2 // whole or half
}
