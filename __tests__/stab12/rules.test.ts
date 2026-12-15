// STAB-12: the Advance rule and labels.
import { describe, expect, it } from 'vitest'
import { decideAdvance, formatMinutes, isOpen } from '@/lib/stage-work/rules'

const base = { stageLabel: 'Survey', substageRule: 'remind' as const, openSubstages: [] as string[], confirmed: false }

describe('decideAdvance', () => {
  it('lets anyone move on from a Done stage', () => {
    expect(decideAdvance({ ...base, isManager: false, stageStatus: 'done' })).toEqual({ kind: 'ok' })
  })
  it('lets anyone move on from a skipped or untracked stage', () => {
    expect(decideAdvance({ ...base, isManager: false, stageStatus: 'skipped' }).kind).toBe('ok')
    expect(decideAdvance({ ...base, isManager: false, stageStatus: null }).kind).toBe('ok')
  })
  it('refuses a rep when the stage is not Done', () => {
    for (const s of ['not_started', 'in_progress', 'blocked', 'reopened'] as const) {
      const d = decideAdvance({ ...base, isManager: false, stageStatus: s })
      expect(d.kind).toBe('refuse')
      expect(d.kind === 'refuse' && d.message).toContain('Mark Survey Done first')
    }
  })
  it('asks a manager to confirm, then lets them through', () => {
    const d = decideAdvance({ ...base, isManager: true, stageStatus: 'in_progress' })
    expect(d.kind).toBe('confirm')
    expect(d.kind === 'confirm' && d.message).toContain('isn’t marked Done (in progress)')
    expect(decideAdvance({ ...base, isManager: true, stageStatus: 'in_progress', confirmed: true }).kind).toBe('ok')
  })
  it('block rule refuses everyone while sub-stages are open, even confirmed', () => {
    const d = decideAdvance({ ...base, isManager: true, stageStatus: 'done', substageRule: 'block', openSubstages: ['Measure'], confirmed: true })
    expect(d).toEqual({ kind: 'refuse', message: 'Finish the sub-stages of Survey first: Measure' })
  })
  it('remind rule asks once about open sub-stages, even for a Done stage', () => {
    const d = decideAdvance({ ...base, isManager: false, stageStatus: 'done', openSubstages: ['A', 'B'] })
    expect(d.kind === 'confirm' && d.message).toBe('Sub-stages still open: A, B. Move on anyway?')
    expect(decideAdvance({ ...base, isManager: false, stageStatus: 'done', openSubstages: ['A'], confirmed: true }).kind).toBe('ok')
  })
  it('none rule ignores open sub-stages', () => {
    expect(decideAdvance({ ...base, isManager: false, stageStatus: 'done', substageRule: 'none', openSubstages: ['A'] }).kind).toBe('ok')
  })
  it('manager confirm lists both notes together', () => {
    const d = decideAdvance({ ...base, isManager: true, stageStatus: 'blocked', openSubstages: ['A'] })
    expect(d.kind === 'confirm' && d.message).toBe('Survey isn’t marked Done (blocked). Sub-stages still open: A. Move on anyway?')
  })
})

describe('helpers', () => {
  it('isOpen', () => {
    expect(isOpen('blocked')).toBe(true)
    expect(isOpen('done')).toBe(false)
    expect(isOpen('skipped')).toBe(false)
  })
  it('formatMinutes', () => {
    expect(formatMinutes(45)).toBe('45 min')
    expect(formatMinutes(90)).toBe('1 h')
    expect(formatMinutes(60 * 24)).toBe('1 d')
    expect(formatMinutes(60 * 28)).toBe('1 d 4 h')
  })
})
