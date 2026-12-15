/**
 * Unit tests for lib/inngest/collection-handlers.ts
 * Covers: onInvoiceSyncedCreateCollection, dailyCollectionCheck.
 * Rewritten for STAB-08 (WA-01, WA-03, WA-07, WA-11, WA-12, BIL-14, BIL-15).
 */
import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest'

// ── Hoisted mock state: a FIFO of Supabase responses ─────────────────────────
const { mockSb, push, queue } = vi.hoisted(() => {
  const queue: { data: unknown; error: { message: string } | null }[] = []
  const pop = () => queue.shift() ?? { data: null, error: null }
  const push = (d: unknown, e: { message: string } | null = null) => queue.push({ data: d, error: e })
  const b: Record<string, unknown> = {
    then: (resolve: (v: unknown) => void, reject: (e: unknown) => void) => Promise.resolve(pop()).then(resolve, reject),
    single: () => Promise.resolve(pop()),
    maybeSingle: () => Promise.resolve(pop()),
  }
  const chain = () => b
  ;['select','insert','update','delete','upsert','eq','neq','is','in','or','not','filter','limit','order','gte','lte','head'].forEach(k => { b[k] = chain })
  return { mockSb: { from: () => b }, push, queue }
})

const capturedHandlers = vi.hoisted(() => new Map<string, (...args: unknown[]) => Promise<unknown>>())
const mockInngest = vi.hoisted(() => ({
  createFunction: vi.fn().mockImplementation((meta: { id: string }, handler: (...args: unknown[]) => Promise<unknown>) => {
    capturedHandlers.set(meta.id, handler)
    return { id: meta.id }
  }),
  send: vi.fn().mockResolvedValue(undefined),
}))
const mockSendWhatsApp = vi.hoisted(() => vi.fn())
const mockReminder = vi.hoisted(() => ({
  reminderSettings: vi.fn(),
  checkReminder: vi.fn(),
  NO_REMINDER_STAGES: ['promise_to_pay', 'disputed', 'paid', 'written_off'],
}))
const mockOpen = vi.hoisted(() => vi.fn())

vi.mock('@supabase/supabase-js', () => ({ createClient: vi.fn(() => mockSb) }))
vi.mock('@/lib/inngest/client', () => ({ inngest: mockInngest }))
vi.mock('@/lib/aisensy/client', () => ({ sendWhatsApp: mockSendWhatsApp, whatsappConfigured: () => true }))
vi.mock('@/lib/whatsapp/reminder', () => mockReminder)
// STAB-15: the company's own WhatsApp key (none here → shared key) and holidays.
vi.mock('@/lib/alerts/company', () => ({ companyWhatsAppKey: async () => null, isCompanyHoliday: async () => false }))
vi.mock('@/lib/billing/close-collection', () => ({ openCollectionForInvoice: mockOpen }))

import '@/lib/inngest/collection-handlers'

const makeLogger = () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() })

// ── onInvoiceSyncedCreateCollection ───────────────────────────────────────────

describe('onInvoiceSyncedCreateCollection', () => {
  const run = (id = 'inv-1') =>
    capturedHandlers.get('collection-on-invoice-synced')!({ event: { data: { invoice_id: id, source: 'manual' } }, logger: makeLogger() })
  beforeEach(() => { vi.clearAllMocks(); queue.length = 0 })

  it('skips when a live collection already exists', async () => {
    push({ id: 'col-1' })
    expect(await run()).toEqual({ skipped: 'exists' })
    expect(mockOpen).not.toHaveBeenCalled()
  })

  it('skips when the invoice is not found', async () => {
    push(null); push(null)
    expect(await run()).toEqual({ skipped: 'no-invoice' })
  })

  it('does not open a collection for a draft (BIL-15)', async () => {
    push(null); push({ id: 'inv-1', tenant_id: 't-1', status: 'draft' })
    expect(await run()).toEqual({ skipped: 'draft' })
    expect(mockOpen).not.toHaveBeenCalled()
  })

  it('opens the collection for an issued invoice', async () => {
    push(null); push({ id: 'inv-1', tenant_id: 't-1', status: 'sent' })
    mockOpen.mockResolvedValueOnce({ ok: true })
    expect(await run()).toEqual({ created: true })
    expect(mockOpen).toHaveBeenCalledWith(mockSb, 't-1', 'inv-1')
  })

  it('reports an error when opening fails', async () => {
    push(null); push({ id: 'inv-1', tenant_id: 't-1', status: 'sent' })
    mockOpen.mockResolvedValueOnce({ ok: false, error: 'boom' })
    expect(await run()).toEqual({ error: 'boom' })
  })
})

// ── dailyCollectionCheck ──────────────────────────────────────────────────────

const STAGES = ['due', 'pre_due_reminder', 'overdue', 'dunning_whatsapp', 'ai_voice_escalation', 'promise_to_pay', 'paid', 'disputed', 'written_off']
  .map((k) => ({ id: `s-${k}`, stage_key: k }))

function row(o: { id?: string; stage?: string; due?: string; status?: string; billed?: number; paid?: number; last?: string | null }) {
  return {
    id: o.id ?? 'col-1', current_stage_id: `s-${o.stage ?? 'due'}`, tenant_id: 't-1', invoice_id: 'inv-1',
    last_dunning_at: o.last ?? null,
    invoice: { id: 'inv-1', invoice_number: `INV-${o.id ?? '1'}`, due_date: o.due ?? '2026-12-01', billed_amount: o.billed ?? 1000, paid_amount: o.paid ?? 0, status: o.status ?? 'sent' },
  }
}

describe('dailyCollectionCheck', () => {
  const run = () => capturedHandlers.get('collection-daily-check')!({ logger: makeLogger() }) as Promise<Record<string, unknown[]> & { error?: string }>
  beforeEach(() => {
    vi.clearAllMocks(); queue.length = 0
    vi.useFakeTimers(); vi.setSystemTime(new Date('2026-12-10T04:30:00Z')) // Thursday 10:00 IST
    mockReminder.reminderSettings.mockResolvedValue({ enabled: true, campaign: 'c' })
    mockReminder.checkReminder.mockResolvedValue({ ok: true, target: { to: '919825012345', toMasked: '••••2345', buyerName: 'Acme', templateParams: ['INV-1', '1,000'] } })
    mockSendWhatsApp.mockResolvedValue({ ok: true, messageId: 'm1', mode: 'live' })
  })
  afterEach(() => { vi.useRealTimers() })

  it('returns an error when stages are not seeded', async () => {
    push([])
    expect((await run()).error).toBe('stages-missing')
  })

  it('skips drafts, cancelled and fully paid invoices', async () => {
    push(STAGES)
    push([row({ id: 'a', status: 'draft' }), row({ id: 'b', status: 'cancelled' }), row({ id: 'c', paid: 1000 })])
    const r = await run()
    expect(r.advanced).toEqual([])
    expect(mockSendWhatsApp).not.toHaveBeenCalled()
    expect(queue.length).toBe(0)
  })

  it('leaves disputed and promise-to-pay collections alone (WA-03, BIL-14)', async () => {
    push(STAGES)
    push([row({ id: 'd', stage: 'disputed', due: '2026-11-01' }), row({ id: 'p', stage: 'promise_to_pay', due: '2026-11-01' })])
    const r = await run()
    expect(r.advanced).toEqual([])
    expect(mockReminder.checkReminder).not.toHaveBeenCalled()
    expect(mockInngest.send).not.toHaveBeenCalled()
  })

  it('moves a past-due collection to overdue once and fires the event (no reminder yet)', async () => {
    push(STAGES)
    push([row({ stage: 'due', due: '2026-12-09' })])
    push([{ id: 'col-1' }]) // guarded update matched
    push(null)              // history
    const r = await run()
    expect(r.advanced).toEqual([{ id: 'col-1', to: 'overdue' }])
    expect(mockInngest.send).toHaveBeenCalledTimes(1)
    expect(mockSendWhatsApp).not.toHaveBeenCalled() // only 1 day overdue
  })

  it('does not move a collection already in WhatsApp reminder back to overdue (WA-12)', async () => {
    push(STAGES)
    push([row({ stage: 'dunning_whatsapp', due: '2026-11-20', last: '2026-12-08T00:00:00Z' })])
    const r = await run()
    expect(r.advanced).toEqual([])
    expect(mockInngest.send).not.toHaveBeenCalled()
  })

  it('moves to pre-due when due within 3 days', async () => {
    push(STAGES)
    push([row({ stage: 'due', due: '2026-12-12' })])
    push([{ id: 'col-1' }]); push(null)
    expect((await run()).advanced).toEqual([{ id: 'col-1', to: 'pre_due_reminder' }])
  })

  it('sends nothing for a company with reminders off (WA-01)', async () => {
    push(STAGES)
    push([row({ stage: 'overdue', due: '2026-11-20' })])
    mockReminder.reminderSettings.mockResolvedValueOnce({ enabled: false, campaign: 'c' })
    const r = await run()
    expect(mockSendWhatsApp).not.toHaveBeenCalled()
    expect(r.dunningSkipped).toEqual(['INV-1: reminders off for this company'])
  })

  it('sends a reminder 3+ days overdue and records it as sent', async () => {
    push(STAGES)
    push([row({ stage: 'overdue', due: '2026-11-20' })])
    push(null); push(null); push(null) // activity, collection update, history
    const r = await run()
    expect(mockSendWhatsApp).toHaveBeenCalledWith({ to: '919825012345', userName: 'Acme', campaign: 'c', templateParams: ['INV-1', '1,000'], apiKey: null })
    expect(r.dunningSent).toEqual(['INV-1'])
  })

  it('skips when reminded in the last 5 days', async () => {
    push(STAGES)
    push([row({ stage: 'dunning_whatsapp', due: '2026-11-20', last: '2026-12-08T04:30:00Z' })])
    await run()
    expect(mockSendWhatsApp).not.toHaveBeenCalled()
  })

  it('a failed send is recorded as failed and does not move the stage (WA-07)', async () => {
    push(STAGES)
    push([row({ stage: 'overdue', due: '2026-11-20' })])
    push(null) // activity only
    mockSendWhatsApp.mockResolvedValueOnce({ ok: false, code: 'rejected', error: 'AiSensy: no' })
    const r = await run()
    expect(r.dunningFailed).toEqual(['INV-1: AiSensy: no'])
    expect(queue.length).toBe(0)
  })

  it('one failing row does not stop the run (WA-11)', async () => {
    push(STAGES)
    push([row({ id: 'x', stage: 'overdue', due: '2026-11-20' }), row({ id: 'y', stage: 'overdue', due: '2026-11-20' })])
    mockReminder.checkReminder.mockRejectedValueOnce(new Error('db down'))
    push(null); push(null); push(null) // second row: activity, update, history
    const r = await run()
    expect(r.rowErrors).toEqual(['x: db down'])
    expect(r.dunningSent).toEqual(['INV-y'])
  })

  it('sends no reminders on Sunday but still moves stages', async () => {
    vi.setSystemTime(new Date('2026-12-13T04:30:00Z')) // Sunday 10:00 IST
    push(STAGES)
    push([row({ stage: 'due', due: '2026-12-01' })])
    push([{ id: 'col-1' }]); push(null)
    const r = await run()
    expect(r.advanced).toEqual([{ id: 'col-1', to: 'overdue' }])
    expect(mockSendWhatsApp).not.toHaveBeenCalled()
  })
})
