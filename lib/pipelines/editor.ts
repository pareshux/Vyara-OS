/**
 * Stage editor vocabulary — what a stage gate can require, and key slugs.
 * Capability: Platform (pipelines) · STAB-10. Plain module (client-safe).
 *
 * Gate kinds match what lib/gates.ts evaluates:
 *   document 'pod' / 'final_ra_bill' are worked out from records;
 *   any other document key = a file uploaded with that type;
 *   fields are project fields ('paid_in_full' is worked out from invoices).
 */

export type GateChoice = {
  value: string
  label: string
  hint: string
  document?: string
  field?: string
}

export const GATE_CHOICES: readonly GateChoice[] = [
  { value: 'upload', label: 'A document is uploaded', hint: 'Name it, e.g. “Customer-approved drawings”. Upload from the project page.' },
  { value: 'pod', label: 'Proof of delivery on every delivered dispatch', hint: 'Worked out from dispatches.', document: 'pod' },
  { value: 'final_ra_bill', label: 'Final bill issued', hint: 'Worked out from invoices.', document: 'final_ra_bill' },
  { value: 'order_value', label: 'Order value entered', hint: 'The project’s order value is filled in.', field: 'order_value' },
  { value: 'estimated_value', label: 'Estimated value entered', hint: 'The project’s estimated value is filled in.', field: 'estimated_value' },
  { value: 'won_quote_id', label: 'A quote is won', hint: 'The project has a won quote.', field: 'won_quote_id' },
  { value: 'paid_in_full', label: 'Fully paid', hint: 'Every invoice on the project is paid.', field: 'paid_in_full' },
] as const

/** "Site survey & BOQ" → "site_survey_boq" (2–40 chars, starts with a letter). */
export function slugKey(name: string): string {
  let k = name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '')
  if (!/^[a-z]/.test(k)) k = `p_${k}`
  if (k.length < 2) k = `${k}_x`
  return k.slice(0, 40).replace(/_+$/, '')
}

/** What a gate row asks for, in words. */
export function gateDescription(g: { required_document_type: string | null; required_field_name: string | null; label: string }): string {
  const c = GATE_CHOICES.find((x) =>
    (x.document && x.document === g.required_document_type) || (x.field && x.field === g.required_field_name))
  if (c) return c.label
  if (g.required_document_type) return `Upload: ${g.label}`
  return g.label
}
