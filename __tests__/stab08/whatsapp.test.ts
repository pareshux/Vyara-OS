import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { normaliseIndianMobile } from '@/lib/whatsapp/phone'
import { sendWhatsApp } from '@/lib/aisensy/client'

describe('phone cleaning (WA-06)', () => {
  it.each([
    ['98250 12345', '919825012345'],
    ['+91-98250-12345', '919825012345'],
    ['09825012345', '919825012345'],
    ['919825012345', '919825012345'],
    ['(982) 501-2345', '919825012345'],
    ['98250 12345 / 98790 54321', '919825012345'],
    ['0261 2345678 / 98790 54321', '919879054321'], // landline first, mobile second
  ])('%s → %s', (raw, want) => {
    const r = normaliseIndianMobile(raw)
    expect(r.ok && r.e164).toBe(want)
  })

  it.each([[''], ['   '], [null], ['abc'], ['0261 2345678'], ['12345'], ['5825012345']])(
    'refuses %s', (raw) => {
      expect(normaliseIndianMobile(raw as string | null).ok).toBe(false)
    })
})

describe('AiSensy client', () => {
  const env = { ...process.env }
  const call = () => sendWhatsApp({ to: '919825012345', userName: 'Acme', campaign: 'c', templateParams: ['INV-1', '100'] })
  beforeEach(() => { vi.useFakeTimers({ shouldAdvanceTime: true }) })
  afterEach(() => { process.env = { ...env }; vi.restoreAllMocks(); vi.useRealTimers() })

  it('no key and no test mode → not configured, nothing pretends to be sent (WA-08)', async () => {
    delete process.env.AISENSY_API_KEY; delete process.env.AISENSY_STUB
    const r = await call()
    expect(r).toEqual({ ok: false, code: 'not_configured', error: expect.any(String) })
  })

  it('test mode is explicit and returns no message id', async () => {
    delete process.env.AISENSY_API_KEY; process.env.AISENSY_STUB = '1'
    expect(await call()).toEqual({ ok: true, messageId: null, mode: 'stub' })
  })

  it('sends userName and template values in order (WA-16)', async () => {
    process.env.AISENSY_API_KEY = 'k'
    const f = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ success: 'true', submitted_message_id: 'm1' })))
    const r = await call()
    expect(r).toEqual({ ok: true, messageId: 'm1', mode: 'live' })
    const body = JSON.parse((f.mock.calls[0][1] as RequestInit).body as string)
    expect(body).toMatchObject({ destination: '919825012345', userName: 'Acme', campaignName: 'c', templateParams: ['INV-1', '100'] })
  })

  it('HTTP 200 that says it failed is a failure, with no invented id (WA-07)', async () => {
    process.env.AISENSY_API_KEY = 'k'
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ success: false, message: 'Campaign not live' })))
    const r = await call()
    expect(r).toMatchObject({ ok: false, code: 'rejected' })
  })

  it('retries on 5xx then succeeds (WA-13)', async () => {
    process.env.AISENSY_API_KEY = 'k'
    const f = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response('busy', { status: 503 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ submitted_message_id: 'm2' })))
    const p = call()
    await vi.advanceTimersByTimeAsync(5_000)
    expect(await p).toEqual({ ok: true, messageId: 'm2', mode: 'live' })
    expect(f).toHaveBeenCalledTimes(2)
  })

  it('a 4xx is not retried', async () => {
    process.env.AISENSY_API_KEY = 'k'
    const f = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('bad number', { status: 400 }))
    expect(await call()).toMatchObject({ ok: false, code: 'rejected' })
    expect(f).toHaveBeenCalledTimes(1)
  })

  it('gives up after retries on network errors', async () => {
    process.env.AISENSY_API_KEY = 'k'
    const f = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('ECONNRESET'))
    const p = call()
    await vi.advanceTimersByTimeAsync(10_000)
    expect(await p).toMatchObject({ ok: false, code: 'network', error: 'ECONNRESET' })
    expect(f).toHaveBeenCalledTimes(3)
  })
})
