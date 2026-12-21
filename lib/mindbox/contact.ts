/**
 * lib/mindbox/contact.ts — PLAT-032: how customers reach Mindbox (trial
 * banner, locked page, emails). Server env can override; defaults are the
 * company's public contact details. Plain module.
 */
export const MINDBOX_CONTACT = {
  email: process.env.NEXT_PUBLIC_MINDBOX_CONTACT_EMAIL || 'contact@mindboxtech.agency',
  whatsapp: process.env.NEXT_PUBLIC_MINDBOX_CONTACT_WHATSAPP || '+91 97267 80138',
}

/** wa.me link for the WhatsApp number (digits only). */
export function whatsappLink(text?: string): string {
  const digits = MINDBOX_CONTACT.whatsapp.replace(/\D/g, '')
  return `https://wa.me/${digits}${text ? `?text=${encodeURIComponent(text)}` : ''}`
}
