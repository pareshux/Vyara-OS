import { describe, it, expect } from 'vitest'
import { preferOwnStages, activeStages, visibleStages } from '@/lib/pipelines/stages'
import { slugKey, gateDescription, GATE_CHOICES } from '@/lib/pipelines/editor'
import { nextStageOf, stagesCrossed, type StageRef } from '@/lib/gates'

const T = 'tenant-1'
const st = (id: string, order: number, extra: Partial<StageRef & { segment: string }> = {}) =>
  ({ id, stage_key: id, label: id, order_index: order, segment: 'hvac', tenant_id: T, is_active: true, ...extra })

describe('preferOwnStages', () => {
  it('drops shared stages for a pipeline the company has its own copy of', () => {
    const rows = [
      st('own1', 1), st('own2', 2),
      st('sys1', 1, { tenant_id: null }),
      st('dealer', 1, { tenant_id: null, segment: 'dealer' }),
    ]
    expect(preferOwnStages(rows).map((r) => r.id)).toEqual(['own1', 'own2', 'dealer'])
  })
})

describe('activeStages / visibleStages', () => {
  const rows = [st('a', 1), st('b', 2, { is_active: false }), st('c', 3)]
  it('hides retired stages', () => {
    expect(activeStages(rows).map((r) => r.id)).toEqual(['a', 'c'])
  })
  it('keeps a retired stage a project is sitting on', () => {
    expect(visibleStages(rows, ['b']).map((r) => r.id)).toEqual(['a', 'b', 'c'])
  })
})

describe('moving past retired stages', () => {
  const rows: StageRef[] = [st('a', 1), st('b', 2, { is_active: false }), st('c', 3), st('d', 4, { is_terminal: true })]
  it('next stage skips a retired one', () => {
    expect(nextStageOf(rows, 'a')?.id).toBe('c')
  })
  it('from a retired stage, next is the following active one', () => {
    expect(nextStageOf(rows, 'b')?.id).toBe('c')
  })
  it('gates of a retired stage being jumped over are not required', () => {
    expect(stagesCrossed(rows, 'a', 'd').map((s) => s.id)).toEqual(['c', 'd'])
  })
  it('nothing after a final stage', () => {
    expect(nextStageOf(rows, 'd')).toBeNull()
  })
})

describe('slugKey', () => {
  it.each([
    ['Site survey & BOQ', 'site_survey_boq'],
    ['  Testing / commissioning ', 'testing_commissioning'],
    ['2nd inspection', 'p_2nd_inspection'],
    ['A', 'a_x'],
  ])('%s → %s', (name, key) => {
    expect(slugKey(name)).toBe(key)
    expect(key).toMatch(/^[a-z][a-z0-9_]{1,39}$/)
  })
  it('caps at 40 characters', () => {
    expect(slugKey('x'.repeat(60)).length).toBe(40)
  })
})

describe('gate choices', () => {
  it('describe stored gates in words', () => {
    expect(gateDescription({ required_document_type: 'pod', required_field_name: null, label: 'x' })).toMatch(/Proof of delivery/)
    expect(gateDescription({ required_document_type: 'heat_load_sheet', required_field_name: null, label: 'Heat load sheet' })).toBe('Upload: Heat load sheet')
    expect(gateDescription({ required_document_type: null, required_field_name: 'paid_in_full', label: 'x' })).toBe('Fully paid')
  })
  it('every non-upload choice maps to exactly one document or field', () => {
    for (const c of GATE_CHOICES.filter((g) => g.value !== 'upload')) {
      expect(Boolean(c.document) !== Boolean(c.field)).toBe(true)
    }
  })
})
