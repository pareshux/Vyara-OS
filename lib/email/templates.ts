/**
 * lib/email/templates.ts — PLAT-032: the invite and trial-ended emails.
 * Plain module; every value is escaped before it goes into HTML.
 */
import { MINDBOX_CONTACT } from '@/lib/mindbox/contact'
import { istDate } from '@/lib/tenants/access'
import { productLabel } from '@/lib/products/catalog'

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')
}

function frame(inner: string): string {
  return `<!doctype html><html><body style="margin:0;background:#FAF9F7;font-family:Inter,Arial,sans-serif;color:#1C1B19">
<div style="max-width:520px;margin:0 auto;padding:32px 20px">
<div style="background:#fff;border:1px solid #E5E2DC;border-radius:12px;padding:28px">${inner}</div>
<p style="font-size:12px;color:#9A968E;margin-top:16px">MindboxOS · Mindbox Tech LLP, Surat · ${esc(MINDBOX_CONTACT.email)} · WhatsApp ${esc(MINDBOX_CONTACT.whatsapp)}</p>
</div></body></html>`
}

function button(href: string, label: string): string {
  return `<a href="${esc(href)}" style="display:inline-block;background:#1F5E55;color:#fff;text-decoration:none;font-weight:600;padding:12px 20px;border-radius:8px">${esc(label)}</a>`
}

export function inviteEmail(p: {
  firstName: string
  company: string
  link: string
  products: string[] | null
  trialEndsAt: string | null
}) {
  const what = p.products && p.products.length > 0 ? p.products.map(productLabel).join(', ') : 'MindboxOS'
  const trial = p.trialEndsAt ? `Your free trial runs until ${istDate(p.trialEndsAt)}.` : ''
  const subject = `Your MindboxOS account for ${p.company}`
  const text = [
    `Hi ${p.firstName},`,
    '',
    `Your MindboxOS account for ${p.company} is ready (${what}). ${trial}`.trim(),
    '',
    'Open this link to fill in your details and choose a password:',
    p.link,
    '',
    'The link works once and stops working after 24 hours. If it has expired, reply to this email and we will send a new one.',
    '',
    `Questions? Reply here or WhatsApp us on ${MINDBOX_CONTACT.whatsapp}.`,
    '— Team Mindbox',
  ].join('\n')
  const html = frame(`
<h1 style="font-size:20px;margin:0 0 12px">Welcome to MindboxOS</h1>
<p style="margin:0 0 12px">Hi ${esc(p.firstName)},</p>
<p style="margin:0 0 12px">Your MindboxOS account for <b>${esc(p.company)}</b> is ready: ${esc(what)}.${trial ? ` ${esc(trial)}` : ''}</p>
<p style="margin:0 0 20px">Fill in your details and choose a password to get started.</p>
<p style="margin:0 0 20px">${button(p.link, 'Set up my account')}</p>
<p style="font-size:13px;color:#6B6862;margin:0 0 8px">The link works once and stops working after 24 hours. If it has expired, reply to this email and we&rsquo;ll send a new one.</p>
<p style="font-size:13px;color:#6B6862;margin:0">Questions? Reply here or WhatsApp us on ${esc(MINDBOX_CONTACT.whatsapp)}.</p>`)
  return { subject, text, html }
}

export function trialEndedEmail(p: { firstName: string; company: string; endedAt: string }) {
  const subject = `Your MindboxOS trial for ${p.company} has ended`
  const text = [
    `Hi ${p.firstName},`,
    '',
    `Your MindboxOS free trial for ${p.company} ended on ${istDate(p.endedAt)}, so sign-in is paused for your team.`,
    'Everything your team entered is saved. Reply to this email or WhatsApp us and we will switch it back on, and you will pick up where you left off.',
    '',
    `WhatsApp: ${MINDBOX_CONTACT.whatsapp}`,
    '— Team Mindbox',
  ].join('\n')
  const html = frame(`
<h1 style="font-size:20px;margin:0 0 12px">Your free trial has ended</h1>
<p style="margin:0 0 12px">Hi ${esc(p.firstName)},</p>
<p style="margin:0 0 12px">Your MindboxOS free trial for <b>${esc(p.company)}</b> ended on ${esc(istDate(p.endedAt))}, so sign-in is paused for your team.</p>
<p style="margin:0 0 20px">Everything your team entered is saved. Reply to this email or WhatsApp us and we&rsquo;ll switch it back on &mdash; you&rsquo;ll pick up where you left off.</p>
<p style="margin:0">${button(`https://wa.me/${MINDBOX_CONTACT.whatsapp.replace(/\D/g, '')}`, 'WhatsApp Mindbox')}</p>`)
  return { subject, text, html }
}

/** To Mindbox: a customer's trial just ended. */
export function trialEndedStaffEmail(p: { company: string; owner: string; ownerEmail: string | null; endedAt: string; consoleUrl: string }) {
  const subject = `Trial ended: ${p.company}`
  const text = `${p.company}'s trial ended on ${istDate(p.endedAt)} and sign-in is now locked (data kept).\nOwner: ${p.owner}${p.ownerEmail ? ` <${p.ownerEmail}>` : ''}\nExtend the trial or switch them to Customer: ${p.consoleUrl}`
  const html = frame(`
<h1 style="font-size:18px;margin:0 0 12px">Trial ended: ${esc(p.company)}</h1>
<p style="margin:0 0 12px">The trial ended on ${esc(istDate(p.endedAt))} and sign-in is now locked. Their data is kept.</p>
<p style="margin:0 0 20px">Owner: ${esc(p.owner)}${p.ownerEmail ? ` &lt;${esc(p.ownerEmail)}&gt;` : ''}</p>
<p style="margin:0">${button(p.consoleUrl, 'Extend or switch to Customer')}</p>`)
  return { subject, text, html }
}
