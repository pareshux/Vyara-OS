/**
 * lib/alerts/kick.ts — STAB-15: send waiting WhatsApp alerts right after an
 * action that raises them, instead of waiting for the next scheduled run.
 * Capability: Platform (notifications). Runs after the response is sent;
 * errors are logged, never shown to the person. At most once every 20 s per
 * server. Plain module (not 'use server') so the browser can't call it.
 */
import { after } from 'next/server'
import { processOutbox } from './sender'

let last = 0

export function kickAlerts(): void {
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) return
  const now = Date.now()
  if (now - last < 20_000) return
  last = now
  try {
    after(async () => {
      try { await processOutbox() } catch (e) { console.error('[alerts] send after action failed', e) }
    })
  } catch {
    // Outside a request (tests, scripts): the scheduled run picks it up.
  }
}
