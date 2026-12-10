/**
 * lib/billing/live.ts — what counts as a "live" invoice in totals.
 * Capability: Finance.
 *
 * STAB-07 (OWN-03, rule R13): the owner page and the finance page summed
 * every invoice, including drafts and cancelled ones, and used the
 * GST-inclusive amount as revenue (₹24.2L shown vs ₹14.75L true). A draft
 * isn't billed yet and a cancelled invoice never happened; written-off
 * invoices were billed (the loss shows separately), so they stay.
 *
 * Plain module (no 'use server').
 */

/** Invoice statuses that are NOT counted in revenue, billing or DSO. */
export const NOT_LIVE_INVOICE_STATUSES = ['draft', 'cancelled'] as const

/** PostgREST filter value for `.not('status', 'in', NOT_LIVE_INVOICE_FILTER)`. */
export const NOT_LIVE_INVOICE_FILTER = `(${NOT_LIVE_INVOICE_STATUSES.join(',')})`

export function isLiveInvoice(status: string | null | undefined): boolean {
  return !!status && !(NOT_LIVE_INVOICE_STATUSES as readonly string[]).includes(status)
}
