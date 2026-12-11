/**
 * lib/whatsapp/phone.ts — turn whatever is in a firm's phone field into a
 * number WhatsApp can deliver to, or say why not.
 * Capability: Platform (notification transport).
 *
 * STAB-08 (WA-06): numbers were sent as typed — landlines, a leading 0,
 * "98250 12345 / 98790 54321" pairs, blanks and "abc" all went to AiSensy.
 *
 * Accepts Indian mobiles only (10 digits starting 6–9, with or without
 * +91 / 91 / 0 in front, any spaces, dashes, dots or brackets). Where the
 * field holds several numbers ("A / B", "A, B", "A; B"), the first mobile
 * among them is used. Returns 91XXXXXXXXXX (country code, no "+"), the
 * format AiSensy expects.
 */

export type PhoneResult =
  | { ok: true; e164: string; display: string }
  | { ok: false; reason: string }

function candidate(raw: string): string | null {
  let d = raw.replace(/[\s\-().]/g, '')
  if (d.startsWith('+')) d = d.slice(1)
  if (!/^\d+$/.test(d)) return null
  if (d.length === 12 && d.startsWith('91')) d = d.slice(2)
  else if (d.length === 11 && d.startsWith('0')) d = d.slice(1)
  else if (d.length === 13 && d.startsWith('091')) d = d.slice(3)
  if (d.length !== 10) return null
  if (!/^[6-9]/.test(d)) return null // landlines and junk
  return d
}

export function normaliseIndianMobile(raw: string | null | undefined): PhoneResult {
  const s = (raw ?? '').trim()
  if (!s) return { ok: false, reason: 'no phone number on the customer' }
  const parts = s.split(/[/,;|]|\bor\b/i).map((p) => p.trim()).filter(Boolean)
  for (const p of parts) {
    const d = candidate(p)
    if (d) return { ok: true, e164: `91${d}`, display: `+91 ${d.slice(0, 5)} ${d.slice(5)}` }
  }
  return { ok: false, reason: `"${s.slice(0, 40)}" is not an Indian mobile number` }
}

/** Last 4 digits only — for logs and records (WA-19). */
export function maskPhone(e164: string): string {
  return `••••••${e164.slice(-4)}`
}
