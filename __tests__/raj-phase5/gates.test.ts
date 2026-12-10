/**
 * Unit tests for lib/gates.ts (Raj demo Phase 5a).
 */
import { vi, describe, it, expect } from 'vitest'

const { sb, push } = vi.hoisted(() => {
  const queue: { data: unknown; error: { message: string } | null }[] = []
  const pop = () => queue.shift() ?? { data: null, error: null }
  const push = (d: unknown, e: { message: string } | null = null) => queue.push({ data: d, error: e })
  const b: Record<string, unknown> = {
    then: (resolve: (v: unknown) => void, reject: (e: unknown) => void) =>
      Promise.resolve(pop()).then(resolve, reject),
    single: () => Promise.resolve(pop()),
  }
  const chain = () => b
  ;['select','insert','update','delete','upsert','eq','neq','is','in','or','not','filter','limit','order','gte','lte','head'].forEach(k => { b[k] = chain })
  const sb = { from: () => b }
  return { sb, push }
})

import { evaluateGatesForStage, nextStageOf, stagesCrossed, evaluateGateRow } from '@/lib/gates'

describe('evaluateGatesForStage', () => {
  it('returns empty array when no gates configured', async () => {
    push([])  // gate_requirement query returns no rows
    // @ts-expect-error our minimal mock matches the interface enough for the call
    const r = await evaluateGatesForStage(sb, 'stage-1', { project_id: 'p-1', fields: {} })
    expect(r.ok).toBe(true)
    if (r.ok) expect(r.data).toEqual([])
  })

  it('marks document gate satisfied when attachment present with matching type_key', async () => {
    push([{ id: 'g-1', label: 'Drawing pack', is_hard: true, required_document_type: 'drawing_approval_pack', required_field_name: null }])
    // attachment query
    push([{ entity_id: 'p-1', kind: 'document', metadata: { type_key: 'drawing_approval_pack' } }])
    // @ts-expect-error minimal mock
    const r = await evaluateGatesForStage(sb, 'stage-1', { project_id: 'p-1', fields: {} })
    expect(r.ok).toBe(true)
    if (r.ok) {
      expect(r.data).toHaveLength(1)
      expect(r.data[0].satisfied).toBe(true)
      expect(r.data[0].kind).toBe('document')
    }
  })

  it('marks document gate unsatisfied when no matching attachment', async () => {
    push([{ id: 'g-1', label: 'Drawing pack', is_hard: true, required_document_type: 'drawing_approval_pack', required_field_name: null }])
    push([])  // no attachments
    // @ts-expect-error minimal mock
    const r = await evaluateGatesForStage(sb, 'stage-1', { project_id: 'p-1', fields: {} })
    expect(r.ok).toBe(true)
    if (r.ok) expect(r.data[0].satisfied).toBe(false)
  })

  it('marks field gate satisfied when project field present', async () => {
    push([{ id: 'g-2', label: 'Order value captured', is_hard: true, required_document_type: null, required_field_name: 'order_value' }])
    // @ts-expect-error minimal mock
    const r = await evaluateGatesForStage(sb, 'stage-1', { project_id: 'p-1', fields: { order_value: 1500000 } })
    expect(r.ok).toBe(true)
    if (r.ok) {
      expect(r.data[0].satisfied).toBe(true)
      expect(r.data[0].kind).toBe('field')
    }
  })

  it('marks field gate unsatisfied when field null/empty', async () => {
    push([{ id: 'g-2', label: 'Order value', is_hard: true, required_document_type: null, required_field_name: 'order_value' }])
    // @ts-expect-error minimal mock
    const r = await evaluateGatesForStage(sb, 'stage-1', { project_id: 'p-1', fields: { order_value: null } })
    expect(r.ok).toBe(true)
    if (r.ok) expect(r.data[0].satisfied).toBe(false)
  })

  it('handles mixed document + field gates in same stage', async () => {
    push([
      { id: 'g-1', label: 'Drawing pack', is_hard: true,  required_document_type: 'drawing_approval_pack', required_field_name: null },
      { id: 'g-2', label: 'Order value',  is_hard: false, required_document_type: null, required_field_name: 'order_value' },
    ])
    push([{ entity_id: 'p-1', kind: 'document', metadata: { type_key: 'drawing_approval_pack' } }])
    // @ts-expect-error minimal mock
    const r = await evaluateGatesForStage(sb, 'stage-1', { project_id: 'p-1', fields: { order_value: 100 } })
    expect(r.ok).toBe(true)
    if (r.ok) {
      expect(r.data).toHaveLength(2)
      expect(r.data.every((g) => g.satisfied)).toBe(true)
    }
  })
})


// STAB-07 (FIL-03, FIL-04, PRJ-08): one shared notion of "next stage" and
// "stages crossed", used by Advance, the gate card, the header and the list.
describe('next stage and stages crossed', () => {
  const st = [
    { id: 'a', stage_key: 'lead', label: 'Lead', order_index: 1 },
    { id: 'b', stage_key: 'quoted', label: 'Quoted', order_index: 2 },
    { id: 'lost', stage_key: 'lost', label: 'Lost', order_index: 3 },
    { id: 'c', stage_key: 'won', label: 'Won', order_index: 4 },
    { id: 'd', stage_key: 'done', label: 'Done', order_index: 5, is_terminal: true },
  ]
  it('next stage skips the off-pipeline Lost stage', () => {
    expect(nextStageOf(st, 'b')?.id).toBe('c')
  })
  it('no next stage after a terminal stage', () => {
    expect(nextStageOf(st, 'd')).toBeNull()
  })
  it('jumping ahead crosses every stage in between', () => {
    expect(stagesCrossed(st, 'a', 'c').map((s) => s.id)).toEqual(['b', 'c'])
  })
  it('moving back crosses nothing (no gates)', () => {
    expect(stagesCrossed(st, 'c', 'a')).toEqual([])
  })
})

describe('evaluateGateRow', () => {
  const facts = { attachedTypes: new Set<string>(), fields: { order_value: 0 }, allDeliveredHavePod: true, finalRaBillIssued: false, paidInFull: false }
  it('POD gate comes from dispatch records and is not uploadable', () => {
    const g = evaluateGateRow({ id: 'g', label: 'POD', is_hard: true, required_document_type: 'pod', required_field_name: null }, facts)
    expect(g.satisfied).toBe(true)
    expect(g.uploadable).toBe(false)
  })
  it('a zero order value does not count as captured', () => {
    const g = evaluateGateRow({ id: 'g', label: 'Order value', is_hard: true, required_document_type: null, required_field_name: 'order_value' }, facts)
    expect(g.satisfied).toBe(false)
  })
})
