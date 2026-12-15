/**
 * lib/stage-work/rules.ts — STAB-12 labels and the Advance rule.
 * Capability: Revenue (projects) + Platform (pipelines).
 *
 * Plain module (not 'use server') so the page, the actions and the tests
 * share one copy. The database (migration 0089, stab12_act) enforces the
 * status rules; this file decides what the Advance button does when the
 * stage being left isn't finished.
 */

export type WorkStatus = 'not_started' | 'in_progress' | 'blocked' | 'done' | 'skipped' | 'reopened'
export type BlockReason = 'customer' | 'material' | 'drawings' | 'payment' | 'other'
export type SubstageRule = 'block' | 'remind' | 'none'

export const STATUS_LABEL: Record<WorkStatus, string> = {
  not_started: 'Not started',
  in_progress: 'In progress',
  blocked: 'Blocked',
  done: 'Done',
  skipped: 'Skipped',
  reopened: 'Reopened',
}

export const STATUS_TONE: Record<WorkStatus, string> = {
  not_started: 'bg-muted text-muted-foreground',
  in_progress: 'bg-sky-50 text-sky-800 border-sky-200',
  blocked: 'bg-red-50 text-red-800 border-red-200',
  done: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  skipped: 'bg-muted text-muted-foreground',
  reopened: 'bg-amber-50 text-amber-900 border-amber-200',
}

export const BLOCK_REASONS: { value: BlockReason; label: string }[] = [
  { value: 'customer', label: 'Waiting for the customer' },
  { value: 'material', label: 'Waiting for material' },
  { value: 'drawings', label: 'Waiting for drawings' },
  { value: 'payment', label: 'Waiting for payment' },
  { value: 'other', label: 'Something else' },
]

export const BLOCK_REASON_LABEL: Record<BlockReason, string> = Object.fromEntries(
  BLOCK_REASONS.map((r) => [r.value, r.label]),
) as Record<BlockReason, string>

export const SUBSTAGE_RULE_LABEL: Record<SubstageRule, string> = {
  block: 'Can’t be finished while sub-stages are open',
  remind: 'Remind about open sub-stages',
  none: 'Sub-stages are optional',
}

export const OPEN_STATUSES: WorkStatus[] = ['not_started', 'in_progress', 'blocked', 'reopened']
export const isOpen = (s: WorkStatus) => OPEN_STATUSES.includes(s)

export type AdvanceDecision =
  | { kind: 'ok' }
  | { kind: 'confirm'; message: string }
  | { kind: 'refuse'; message: string }

/**
 * Leaving a stage forwards. Rules agreed in the STAB-12 doc:
 *  - stage Done (or skipped, or never tracked) → go;
 *  - stage not Done → a manager/owner confirms; anyone else is refused;
 *  - open sub-stages: per-stage rule — 'block' refuses everyone,
 *    'remind' asks to confirm, 'none' says nothing.
 * Moving back is never checked here.
 */
export function decideAdvance(args: {
  isManager: boolean
  stageLabel: string
  stageStatus: WorkStatus | null
  substageRule: SubstageRule
  openSubstages: string[]
  confirmed: boolean
}): AdvanceDecision {
  const { isManager, stageLabel, stageStatus, substageRule, openSubstages, confirmed } = args
  if (openSubstages.length > 0 && substageRule === 'block') {
    return { kind: 'refuse', message: `Finish the sub-stages of ${stageLabel} first: ${openSubstages.join(', ')}` }
  }
  const notes: string[] = []
  const stageOpen = stageStatus !== null && isOpen(stageStatus)
  if (stageOpen) {
    if (!isManager) {
      return { kind: 'refuse', message: `Mark ${stageLabel} Done first — a manager can move it on without that.` }
    }
    notes.push(`${stageLabel} isn’t marked Done (${STATUS_LABEL[stageStatus!].toLowerCase()}).`)
  }
  if (openSubstages.length > 0 && substageRule === 'remind') {
    notes.push(`Sub-stages still open: ${openSubstages.join(', ')}.`)
  }
  if (notes.length === 0 || confirmed) return { kind: 'ok' }
  return { kind: 'confirm', message: `${notes.join(' ')} Move on anyway?` }
}

/** Minutes → "3 h", "2 d 4 h". */
export function formatMinutes(min: number): string {
  if (min < 60) return `${min} min`
  const h = Math.floor(min / 60)
  if (h < 24) return `${h} h`
  const d = Math.floor(h / 24)
  return h % 24 ? `${d} d ${h % 24} h` : `${d} d`
}
