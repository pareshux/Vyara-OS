/**
 * AiSensy WhatsApp client — the only place that talks to AiSensy.
 * Capability: Platform (notification transport).
 *
 * STAB-08 changes:
 *  - WA-08: no API key used to mean "pretend it was sent" (a fake id was
 *    recorded as sent, for weeks). Now it returns `not_configured`. The
 *    test mode that logs instead of sending runs only when
 *    AISENSY_STUB=1 is set explicitly (local development), and callers
 *    record it as "logged — not sent", never as sent.
 *  - WA-07: a reply that says it failed (success:false, status "failed",
 *    an error field) is a failure even with HTTP 200, and we never invent
 *    a message id.
 *  - WA-13: 10-second timeout; up to 2 retries on network errors, 429 and
 *    5xx (1 s, then 3 s); at most ~4 sends a second from one server.
 *  - WA-16: AiSensy's required `userName` is sent; template values are an
 *    ordered array (they used to come from object key order).
 *  - The destination must already be normalised (lib/whatsapp/phone.ts).
 */

export type WhatsAppParams = {
  /** Country code + number, digits only, e.g. 919876543210 */
  to: string
  /** Name AiSensy shows for the contact (required by AiSensy) */
  userName: string
  /** AiSensy API campaign name */
  campaign: string
  /** Template values, in the template's order ({{1}}, {{2}}, …) */
  templateParams: Array<string | number>
  /** STAB-15: a company's own AiSensy key. Falls back to AISENSY_API_KEY. */
  apiKey?: string | null
}

export type WhatsAppResult =
  | { ok: true; messageId: string | null; mode: 'live' | 'stub' }
  | { ok: false; error: string; code: 'not_configured' | 'rejected' | 'network' }

const TIMEOUT_MS = 10_000
const RETRY_DELAYS = [1_000, 3_000]
const MIN_GAP_MS = 250

let lastSendAt = 0
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

export function whatsappConfigured(): boolean {
  return !!process.env.AISENSY_API_KEY || process.env.AISENSY_STUB === '1'
}

function failureFrom(data: Record<string, unknown>): string | null {
  const success = data.success
  if (success === false || success === 'false') return String(data.message ?? data.errorMessage ?? 'AiSensy reported failure')
  const status = typeof data.status === 'string' ? data.status.toLowerCase() : ''
  if (status && /fail|error|reject/.test(status)) return String(data.message ?? data.status)
  if (data.error || data.errorMessage) return String(data.errorMessage ?? data.error)
  return null
}

export async function sendWhatsApp(p: WhatsAppParams): Promise<WhatsAppResult> {
  const apiKey = p.apiKey || process.env.AISENSY_API_KEY
  const apiUrl = process.env.AISENSY_API_URL ?? 'https://backend.aisensy.com/campaign/t1/api/v2'

  if (!apiKey) {
    if (process.env.AISENSY_STUB === '1') {
      console.log('[aisensy:stub] not sent (test mode)', {
        to: `••••${p.to.slice(-4)}`, campaign: p.campaign, params: p.templateParams,
      })
      return { ok: true, messageId: null, mode: 'stub' }
    }
    return { ok: false, code: 'not_configured', error: 'WhatsApp is not set up (no AiSensy API key)' }
  }

  // Simple per-server throttle.
  const wait = lastSendAt + MIN_GAP_MS - Date.now()
  if (wait > 0) await sleep(wait)
  lastSendAt = Date.now()

  const body = JSON.stringify({
    apiKey,
    campaignName: p.campaign,
    destination: p.to,
    userName: (p.userName || 'Customer').slice(0, 60),
    templateParams: p.templateParams.map(String),
    source: 'crmos',
  })

  let lastError = 'AiSensy call failed'
  for (let attempt = 0; attempt <= RETRY_DELAYS.length; attempt++) {
    if (attempt > 0) await sleep(RETRY_DELAYS[attempt - 1])
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS)
    try {
      const res = await fetch(apiUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
        signal: ctrl.signal,
      })
      const text = await res.text().catch(() => '')
      if (res.status === 429 || res.status >= 500) {
        lastError = `AiSensy ${res.status}: ${text.slice(0, 200)}`
        continue // retry
      }
      if (!res.ok) {
        return { ok: false, code: 'rejected', error: `AiSensy ${res.status}: ${text.slice(0, 200)}` }
      }
      let data: Record<string, unknown> = {}
      try { data = JSON.parse(text) } catch { /* non-JSON 200 */ }
      const failed = failureFrom(data)
      if (failed) return { ok: false, code: 'rejected', error: `AiSensy: ${failed.slice(0, 200)}` }
      const id = data.submitted_message_id ?? data.messageId ?? data.message_id ?? data.id
      return { ok: true, messageId: id ? String(id) : null, mode: 'live' }
    } catch (e: unknown) {
      lastError = e instanceof Error && e.name === 'AbortError'
        ? `AiSensy did not answer within ${TIMEOUT_MS / 1000}s`
        : e instanceof Error ? e.message : 'AiSensy call failed'
    } finally {
      clearTimeout(timer)
    }
  }
  return { ok: false, code: 'network', error: lastError }
}
