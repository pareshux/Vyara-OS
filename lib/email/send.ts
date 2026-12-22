/**
 * lib/email/send.ts — PLAT-032: transactional email through Resend.
 * Capability: Platform (notifications).
 *
 * Server env:
 *   RESEND_API_KEY  — Resend API key (required to send).
 *   EMAIL_FROM      — "MindboxOS <hello@mindboxtech.agency>" by default; the
 *                     domain must be verified in Resend.
 *   EMAIL_REPLY_TO  — replies go here; defaults to the Mindbox contact email.
 *   EMAIL_OUTBOX_FILE — local testing only: write each email to this file as
 *                     a JSON line instead of sending (ignored in production).
 *
 * Without a key nothing is sent and the caller is told (`not_configured`), so
 * invites fall back to a setup link Mindbox staff can share.
 * Never import from client code.
 */
import { appendFile } from 'node:fs/promises'
import { MINDBOX_CONTACT } from '@/lib/mindbox/contact'

export type EmailMessage = { to: string | string[]; subject: string; html: string; text: string; replyTo?: string }
export type EmailResult =
  | { ok: true; id: string }
  | { ok: false; reason: 'not_configured' | 'failed'; error: string }

const RESEND_URL = 'https://api.resend.com/emails'

export function emailConfigured(): boolean {
  return !!process.env.RESEND_API_KEY || (!!process.env.EMAIL_OUTBOX_FILE && process.env.NODE_ENV !== 'production')
}

export async function sendEmail(msg: EmailMessage): Promise<EmailResult> {
  const from = process.env.EMAIL_FROM || 'MindboxOS <hello@mindboxtech.agency>'
  const replyTo = msg.replyTo || process.env.EMAIL_REPLY_TO || MINDBOX_CONTACT.email
  const to = Array.isArray(msg.to) ? msg.to : [msg.to]

  const outbox = process.env.EMAIL_OUTBOX_FILE
  if (outbox && process.env.NODE_ENV !== 'production' && !process.env.RESEND_API_KEY) {
    await appendFile(outbox, JSON.stringify({ at: new Date().toISOString(), from, to, replyTo, subject: msg.subject, text: msg.text }) + '\n')
    return { ok: true, id: `outbox-${Date.now()}` }
  }

  const key = process.env.RESEND_API_KEY
  if (!key) return { ok: false, reason: 'not_configured', error: 'Email sending is not set up (RESEND_API_KEY missing).' }

  try {
    const res = await fetch(RESEND_URL, {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from, to, reply_to: replyTo, subject: msg.subject, html: msg.html, text: msg.text }),
      signal: AbortSignal.timeout(10_000),
    })
    const body = (await res.json().catch(() => ({}))) as { id?: string; message?: string }
    if (!res.ok || !body.id) {
      return { ok: false, reason: 'failed', error: body.message || `Email service answered ${res.status}` }
    }
    return { ok: true, id: body.id }
  } catch (e) {
    return { ok: false, reason: 'failed', error: e instanceof Error ? e.message : 'Email could not be sent' }
  }
}
