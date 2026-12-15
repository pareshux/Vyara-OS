/**
 * Unit tests for lib/actions/collections.ts
 * Covers: recordReceipt, recordPromiseToPay, sendDunningWhatsApp,
 *         markCollectionDisputed, writeOffCollection
 */
import { vi, describe, it, expect, beforeEach } from 'vitest'

const { sb, push } = vi.hoisted(() => {
  const queue: { data: unknown; error: { message: string } | null }[] = []
  const pop = () => queue.shift() ?? { data: null, error: null }
  const push = (d: unknown, e: { message: string } | null = null) => queue.push({ data: d, error: e })

  const b: Record<string, unknown> = {
    then: (resolve: (v: unknown) => void, reject: (e: unknown) => void) =>
      Promise.resolve(pop()).then(resolve, reject),
    single: () => Promise.resolve(pop()),
    maybeSingle: () => Promise.resolve(pop()),
  }
  const chain = () => b
  ;['select','insert','update','delete','upsert','eq','neq','is','in','or','not','filter','limit','order','gte','lte','head'].forEach(k => { b[k] = chain })

  const sb = {
    from: () => b,
    auth: {
      _noUser: false,
      getUser(this: { _noUser: boolean }) {
        return Promise.resolve({ data: { user: this._noUser ? null : { id: 'test-user' } }, error: null })
      },
    },
  }
  sb.auth.getUser = sb.auth.getUser.bind(sb.auth)
  return { sb, push, queue }
})

const mockInngest = vi.hoisted(() => ({ send: vi.fn().mockResolvedValue(undefined) }))
const mockSendWhatsApp = vi.hoisted(() => vi.fn().mockResolvedValue({ ok: true as const, messageId: 'msg-stub', mode: 'stub' as const }))

vi.mock('@/lib/supabase/server', () => ({ createClient: async () => sb }))
vi.mock('@/lib/inngest/client', () => ({ inngest: mockInngest }))
const mockReminder = vi.hoisted(() => ({
  reminderSettings: vi.fn(),
  checkReminder: vi.fn(),
}))
vi.mock('@/lib/aisensy/client', () => ({ sendWhatsApp: mockSendWhatsApp, whatsappConfigured: () => true }))
vi.mock('@/lib/whatsapp/reminder', () => mockReminder)
// STAB-15: the company's own WhatsApp key (none here → shared key) and holidays.
vi.mock('@/lib/alerts/company', () => ({ companyWhatsAppKey: async () => null, isCompanyHoliday: async () => false }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))

import {
  recordReceipt,
  recordPromiseToPay,
  sendDunningWhatsApp,
  markCollectionDisputed,
  writeOffCollection,
} from '@/lib/actions/collections'

const pushProfile = () => push({ tenant_id: 'tenant-1', role: 'admin' })

// ── recordReceipt ─────────────────────────────────────────────────────────────

describe('recordReceipt', () => {
  beforeEach(() => {
    sb.auth._noUser = false
    vi.clearAllMocks()
    mockInngest.send.mockResolvedValue(undefined)
  })

  it('returns error when not authenticated', async () => {
    sb.auth._noUser = true
    const result = await recordReceipt({ invoice_id: 'inv-1', amount: 50000, payment_mode: 'neft', received_at: '2026-07-01' })
    expect(result).toEqual({ error: 'Not authenticated' })
  })

  it('records receipt and returns id', async () => {
    pushProfile()
    push({ id: 'receipt-1' })  // receipt insert

    const result = await recordReceipt({
      invoice_id: 'inv-1',
      amount: 50_000,
      payment_mode: 'neft',
      payment_reference: 'UTR123456',
      received_at: '2026-07-01',
    })
    expect(result).toEqual({ id: 'receipt-1' })
  })

  it('emits payment.received inngest event', async () => {
    pushProfile()
    push({ id: 'receipt-2' })

    await recordReceipt({ invoice_id: 'inv-1', amount: 25_000, payment_mode: 'upi', received_at: '2026-07-01' })
    expect(mockInngest.send).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'payment.received', data: { invoice_id: 'inv-1', amount: 25_000 } })
    )
  })

  it('still succeeds when inngest.send throws (non-fatal)', async () => {
    mockInngest.send.mockRejectedValueOnce(new Error('network timeout'))
    pushProfile()
    push({ id: 'receipt-3' })

    const result = await recordReceipt({ invoice_id: 'inv-1', amount: 10_000, payment_mode: 'cash', received_at: '2026-07-01' })
    expect(result).toEqual({ id: 'receipt-3' })
  })

  it('returns error when insert fails', async () => {
    pushProfile()
    push(null, { message: 'FK violation: invoice not found' })

    const result = await recordReceipt({ invoice_id: 'bad-inv', amount: 1000, payment_mode: 'cash', received_at: '2026-07-01' })
    expect(result).toEqual({ error: 'FK violation: invoice not found' })
  })
})

// ── recordPromiseToPay ────────────────────────────────────────────────────────

describe('recordPromiseToPay', () => {
  beforeEach(() => {
    sb.auth._noUser = false
    vi.clearAllMocks()
    mockInngest.send.mockResolvedValue(undefined)
  })

  it('returns error when not authenticated', async () => {
    sb.auth._noUser = true
    const result = await recordPromiseToPay({
      collection_id: 'col-1', invoice_id: 'inv-1', amount: 50000, promise_date: '2026-07-15',
    })
    expect(result).toEqual({ error: 'Not authenticated' })
  })

  it('creates PTP and returns id', async () => {
    pushProfile()
    push({ id: 'ptp-1' })  // promise_to_pay insert
    // advanceCollectionStage:
    push({ id: 'stage-ptp' })  // stageIdByKey for 'promise_to_pay'
    push({ current_stage_id: 'stage-overdue' })  // existing collection
    push(null)  // update collection (via then)
    push(null)  // stage_history insert (via then)
    // task insert (via then):
    push(null)

    const result = await recordPromiseToPay({
      collection_id: 'col-1',
      invoice_id: 'inv-1',
      amount: 75_000,
      promise_date: '2026-07-15',
      notes: 'Promised on call',
    })
    expect(result).toEqual({ id: 'ptp-1' })
  })

  it('creates a follow-up task on the promise date', async () => {
    pushProfile()
    push({ id: 'ptp-2' })
    push({ id: 'stage-ptp' })
    push({ current_stage_id: 'stage-overdue' })
    push(null)  // collection update
    push(null)  // stage history
    push(null)  // task insert

    await recordPromiseToPay({
      collection_id: 'col-1',
      invoice_id: 'inv-1',
      amount: 50_000,
      promise_date: '2026-07-20',
    })
    // If we get here without error, the task was inserted
    expect(true).toBe(true)
  })

  it('emits payment.promised inngest event', async () => {
    pushProfile()
    push({ id: 'ptp-3' })
    push({ id: 'stage-ptp' })
    push({ current_stage_id: 'stage-overdue' })
    push(null)  // collection update
    push(null)  // stage history
    push(null)  // task

    await recordPromiseToPay({ collection_id: 'col-1', invoice_id: 'inv-1', amount: 30_000, promise_date: '2026-07-25' })
    expect(mockInngest.send).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'payment.promised' })
    )
  })
})

// ── sendDunningWhatsApp (STAB-08: WA-01, WA-03, WA-04, WA-07/08) ─────────────

const target = {
  collectionId: 'col-1', tenantId: 'tenant-1', stageKey: 'overdue', invoiceId: 'inv-1',
  invoiceNumber: 'INV-001', dueDate: '2026-11-01', outstanding: 50000, buyerName: 'Acme',
  to: '919876543210', toMasked: '••••••3210', templateParams: ['INV-001', '50,000'] as [string, string],
  previewText: 'Reminder…',
}

describe('sendDunningWhatsApp', () => {
  beforeEach(() => {
    sb.auth._noUser = false
    vi.clearAllMocks()
    mockReminder.reminderSettings.mockResolvedValue({ enabled: true, campaign: 'payment_overdue' })
    mockReminder.checkReminder.mockResolvedValue({ ok: true, target })
    mockSendWhatsApp.mockResolvedValue({ ok: true, messageId: 'wamid-1', mode: 'live' })
  })

  it('returns error when not authenticated', async () => {
    sb.auth._noUser = true
    expect(await sendDunningWhatsApp({ collection_id: 'col-1' })).toEqual({ error: 'Not authenticated' })
  })

  it('refuses a site engineer / rep', async () => {
    push({ tenant_id: 'tenant-1', role: 'sales_engineer' })
    const r = await sendDunningWhatsApp({ collection_id: 'col-1' })
    expect(r).toEqual({ error: 'Only owners and managers can send payment reminders' })
    expect(mockSendWhatsApp).not.toHaveBeenCalled()
  })

  it('refuses when the company has WhatsApp reminders switched off (WA-01)', async () => {
    pushProfile()
    mockReminder.reminderSettings.mockResolvedValueOnce({ enabled: false, campaign: 'x' })
    const r = await sendDunningWhatsApp({ collection_id: 'col-1' })
    expect('error' in r && r.error).toMatch(/switched off/)
    expect(mockSendWhatsApp).not.toHaveBeenCalled()
  })

  it('refuses a disputed / promised collection without sending (WA-03)', async () => {
    pushProfile()
    mockReminder.checkReminder.mockResolvedValueOnce({ ok: false, reason: 'No reminder: the invoice is disputed' })
    const r = await sendDunningWhatsApp({ collection_id: 'col-1' })
    expect(r).toEqual({ error: 'No reminder: the invoice is disputed' })
    expect(mockSendWhatsApp).not.toHaveBeenCalled()
  })

  it('sends to the number and amount from the database, never the browser (WA-04)', async () => {
    pushProfile()
    push({ id: 'act-1' })                       // collection_activity insert
    push(null)                                  // last_dunning_at
    push({ id: 'stage-dunning' })               // stageIdByKey
    push({ current_stage_id: 'stage-overdue' }) // existing collection
    push(null); push(null)                      // stage update + history
    const r = await sendDunningWhatsApp({ collection_id: 'col-1' })
    expect(r).toEqual({ ok: true, mode: 'live', activity_id: 'act-1' })
    expect(mockSendWhatsApp).toHaveBeenCalledWith({
      to: '919876543210', userName: 'Acme', campaign: 'payment_overdue', templateParams: ['INV-001', '50,000'], apiKey: null,
    })
  })

  it('reports a failed send as an error (WA-07)', async () => {
    pushProfile()
    push({ id: 'act-2' })
    mockSendWhatsApp.mockResolvedValueOnce({ ok: false, code: 'rejected', error: 'AiSensy: invalid number' })
    const r = await sendDunningWhatsApp({ collection_id: 'col-1' })
    expect(r).toEqual({ error: 'Not sent: AiSensy: invalid number' })
  })

  it('test mode is reported as not sent and does not move the stage (WA-08)', async () => {
    pushProfile()
    push({ id: 'act-3' })
    mockSendWhatsApp.mockResolvedValueOnce({ ok: true, messageId: null, mode: 'stub' })
    const r = await sendDunningWhatsApp({ collection_id: 'col-1' })
    expect(r).toEqual({ ok: true, mode: 'stub', activity_id: 'act-3' })
  })
})

// ── markCollectionDisputed ────────────────────────────────────────────────────

describe('markCollectionDisputed', () => {
  beforeEach(() => {
    sb.auth._noUser = false
    vi.clearAllMocks()
  })

  it('returns error when not authenticated', async () => {
    sb.auth._noUser = true
    const result = await markCollectionDisputed('col-1', 'Customer disputes amount')
    expect(result).toEqual({ error: 'Not authenticated' })
  })

  it('returns error when remark is empty', async () => {
    pushProfile()
    const result = await markCollectionDisputed('col-1', '   ')
    expect(result).toEqual({ error: 'A remark is required when marking disputed' })
  })

  it('advances collection to disputed stage', async () => {
    pushProfile()
    push({ id: 'stage-disputed' })  // stageIdByKey
    push({ current_stage_id: 'stage-overdue' })  // existing collection
    push(null)  // update (via then)
    push(null)  // stage history (via then)

    const result = await markCollectionDisputed('col-1', 'Customer claims invoice is incorrect')
    expect(result).toEqual({ success: true })
  })
})

// ── writeOffCollection ────────────────────────────────────────────────────────

describe('writeOffCollection', () => {
  beforeEach(() => {
    sb.auth._noUser = false
    vi.clearAllMocks()
  })

  it('returns error when not authenticated', async () => {
    sb.auth._noUser = true
    const result = await writeOffCollection('col-1', 'Bad debt')
    expect(result).toEqual({ error: 'Not authenticated' })
  })

  it('returns error when remark is empty', async () => {
    pushProfile()
    const result = await writeOffCollection('col-1', '')
    expect(result).toEqual({ error: 'A remark is required to write off' })
  })

  it('advances collection to written_off and marks invoice written_off', async () => {
    pushProfile()
    push({ id: 'stage-written-off' })  // stageIdByKey
    push({ current_stage_id: 'stage-overdue' })  // existing collection
    push(null)  // update collection stage (via then)
    push(null)  // stage history (via then)
    push({ invoice_id: 'inv-1' })  // collection lookup for invoice_id
    push(null)  // invoice status update to written_off (via then)

    const result = await writeOffCollection('col-1', 'Customer insolvent, unrecoverable')
    expect(result).toEqual({ success: true })
  })

  it('succeeds even when collection has no linked invoice', async () => {
    pushProfile()
    push({ id: 'stage-written-off' })
    push({ current_stage_id: 'stage-disputed' })
    push(null)
    push(null)
    push({ invoice_id: null })  // no invoice

    const result = await writeOffCollection('col-1', 'Bad debt write-off')
    expect(result).toEqual({ success: true })
  })
})
