/**
 * lib/alerts/events.ts — STAB-15: every kind of alert, who can mute it, and
 * the WhatsApp template it uses. Capability: Platform (notifications).
 *
 * The database writes `notification.event` with one of these codes (see
 * migration 0092); the sender looks the code up here. Pure module.
 *
 * Templates: one approved Meta template per event, sent through AiSensy as a
 * "campaign". Every template takes the same four values, in order:
 *   {{1}} first name · {{2}} what happened (the alert title)
 *   {{3}} link to open it · {{4}} company name
 * The text below is what the owner submits to Meta. A template must not
 * start or end with a value, so each ends with fixed words.
 */

export type AlertGroup = 'stages' | 'service' | 'approvals' | 'sales' | 'money' | 'stock' | 'targets'

export type AlertEvent = {
  code: string
  label: string
  group: AlertGroup
  /** WhatsApp on by default (the owner can change it per company). */
  whatsapp: boolean
  /** A person may mute it (things assigned to them and escalations can't be muted). */
  mutable: boolean
  campaign: string
  template: string
}

const T = (lead: string) => `Hi {{1}}, ${lead} {{2}}. Open it here: {{3}} — {{4}} work alerts.`

export const ALERT_EVENTS: AlertEvent[] = [
  { code: 'stage_assigned', label: 'Stage is now yours', group: 'stages', whatsapp: true, mutable: false,
    campaign: 'mos_stage_assigned', template: T('you have new work on a project stage.') },
  { code: 'stage_to_take', label: 'Stage waiting for your department to take', group: 'stages', whatsapp: true, mutable: false,
    campaign: 'mos_stage_to_take', template: T('a stage is waiting for your team to take it.') },
  { code: 'stage_blocked', label: 'Stage blocked', group: 'stages', whatsapp: true, mutable: false,
    campaign: 'mos_stage_blocked', template: T('a stage you look after is blocked.') },
  { code: 'stage_unblocked', label: 'Stage unblocked', group: 'stages', whatsapp: false, mutable: true,
    campaign: 'mos_stage_unblocked', template: T('a stage can carry on again.') },
  { code: 'stage_waiting_on_you', label: 'A blocked stage is waiting on you or your department', group: 'stages', whatsapp: true, mutable: false,
    campaign: 'mos_stage_waiting_on_you', template: T('a stage is waiting on you.') },
  { code: 'stage_moved', label: 'Stage moved back or reopened', group: 'stages', whatsapp: true, mutable: false,
    campaign: 'mos_stage_moved', template: T('a stage came back to you.') },
  { code: 'stage_helper', label: 'Added as a helper on a stage', group: 'stages', whatsapp: false, mutable: true,
    campaign: 'mos_stage_helper', template: T('you were added to help on a stage.') },
  { code: 'stage_overdue', label: 'Stage overdue', group: 'stages', whatsapp: true, mutable: false,
    campaign: 'mos_stage_overdue', template: T('a stage is past its days.') },
  { code: 'stage_nobody', label: 'Stage came to you (nobody in the department)', group: 'stages', whatsapp: false, mutable: true,
    campaign: 'mos_stage_nobody', template: T('a stage came to you because nobody was free to take it.') },
  { code: 'drawing_decided', label: 'Drawing approved or rejected', group: 'stages', whatsapp: false, mutable: true,
    campaign: 'mos_drawing_decided', template: T('a drawing has a decision.') },
  { code: 'site_day_summary', label: 'Evening summary of the day\'s sites (owners)', group: 'stages', whatsapp: true, mutable: true,
    campaign: 'mos_site_day_summary', template: T('here is how your sites did today:') },
  { code: 'project_followup', label: 'Project reached a follow-up stage', group: 'stages', whatsapp: false, mutable: true,
    campaign: 'mos_project_followup', template: T('a project needs your follow-up.') },
  { code: 'complaint_assigned', label: 'Complaint assigned to you', group: 'service', whatsapp: true, mutable: false,
    campaign: 'mos_complaint_assigned', template: T('a complaint is assigned to you.') },
  { code: 'complaint_urgent', label: 'High or critical complaint logged', group: 'service', whatsapp: true, mutable: false,
    campaign: 'mos_complaint_urgent', template: T('an urgent complaint needs an engineer.') },
  { code: 'complaint_reopened', label: 'Complaint reopened', group: 'service', whatsapp: false, mutable: true,
    campaign: 'mos_complaint_reopened', template: T('a complaint is open again.') },
  { code: 'approval_waiting', label: 'Approval waiting for you', group: 'approvals', whatsapp: true, mutable: false,
    campaign: 'mos_approval_waiting', template: T('something is waiting for your approval.') },
  { code: 'approval_decided', label: 'Your request approved or rejected', group: 'approvals', whatsapp: false, mutable: true,
    campaign: 'mos_approval_decided', template: T('your request has a decision.') },
  { code: 'lead_assigned', label: 'Lead assigned to you', group: 'sales', whatsapp: true, mutable: false,
    campaign: 'mos_lead_assigned', template: T('a lead is assigned to you.') },
  { code: 'lead_followup', label: 'Lead follow-up due today', group: 'sales', whatsapp: false, mutable: true,
    campaign: 'mos_lead_followup', template: T('a lead follow-up is due today.') },
  { code: 'quote_won', label: 'Quote won', group: 'sales', whatsapp: false, mutable: true,
    campaign: 'mos_quote_won', template: T('a quote was won.') },
  { code: 'order_created', label: 'Order created', group: 'sales', whatsapp: false, mutable: true,
    campaign: 'mos_order_created', template: T('a new order was created.') },
  { code: 'payment_received', label: 'Payment received', group: 'money', whatsapp: false, mutable: true,
    campaign: 'mos_payment_received', template: T('a payment came in.') },
  { code: 'ptp_missed', label: 'Promise to pay missed', group: 'money', whatsapp: false, mutable: true,
    campaign: 'mos_ptp_missed', template: T('a customer missed a promised payment.') },
  { code: 'due_reminder', label: 'Something you hold is past its target', group: 'targets', whatsapp: true, mutable: false,
    campaign: 'mos_due_reminder', template: T('something you hold is past its target.') },
  { code: 'escalation', label: 'Escalated to you', group: 'targets', whatsapp: true, mutable: false,
    campaign: 'mos_escalation', template: T('something has been escalated to you.') },
  { code: 'escalation_note', label: 'Something you hold was escalated', group: 'targets', whatsapp: false, mutable: true,
    campaign: 'mos_escalation_note', template: T('something you hold was escalated.') },
  { code: 'stock_low', label: 'Stock below minimum', group: 'stock', whatsapp: false, mutable: true,
    campaign: 'mos_stock_low', template: T('stock is running low.') },
]

export const BUNDLE_CAMPAIGN = 'mos_bundle'
export const BUNDLE_TEMPLATE = 'Hi {{1}}, you have {{2}} new work alerts: {{3}}. Open them here: {{4}} — {{5}} work alerts.'
export const SUMMARY_CAMPAIGN = 'mos_morning_summary'
export const SUMMARY_TEMPLATE = 'Good morning {{1}}. On your plate today: {{2}}. Open your work here: {{3}} — {{4}} work alerts.'

export const GROUP_LABEL: Record<AlertGroup, string> = {
  stages: 'Projects and stages', service: 'Service', approvals: 'Approvals', sales: 'Sales', money: 'Money', stock: 'Stock',
  targets: 'Past target and escalation',
}

const BY_CODE = new Map(ALERT_EVENTS.map((e) => [e.code, e]))
export function alertEvent(code: string | null | undefined): AlertEvent | undefined {
  return code ? BY_CODE.get(code) : undefined
}
export const MUTABLE_EVENTS = ALERT_EVENTS.filter((e) => e.mutable).map((e) => e.code)

/** Where an alert opens in the app. */
export function alertPath(entityType: string | null, entityId: string | null, event?: string | null): string {
  if (event === 'approval_waiting' || event === 'approval_decided' || entityType === 'approval_request') return '/approvals'
  if (event === 'site_day_summary' || entityType === 'site_summary') return '/sites'
  if (!entityType || !entityId) return '/notifications'
  switch (entityType) {
    case 'project': return `/projects/${entityId}`
    case 'complaint': return `/complaints/${entityId}`
    case 'lead': return `/leads/${entityId}`
    case 'invoice': return `/invoices/${entityId}`
    case 'sales_order': return `/orders/${entityId}`
    case 'collection': return '/collections'
    case 'stock': return '/inventory'
    default: return '/notifications'
  }
}
