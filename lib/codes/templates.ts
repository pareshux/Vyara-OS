/**
 * Document numbering — kinds, defaults and template rules.
 * Capability: Platform · STAB-09 (BIL-04/24).
 *
 * The database allocates every number (migration 0087,
 * `allocate_doc_number`): one counter per company, document kind and
 * period. This module is the app-side mirror used by the Company
 * settings screen to validate and preview templates. Keep KINDS and
 * DEFAULT templates in step with `doc_number_kind()` in 0087.
 *
 * Plain module (no 'use server') so client components can import it.
 */

export type DocKind =
  | 'quotation' | 'sales_order' | 'invoice' | 'dispatch' | 'dealer' | 'lead'
  | 'stock_transfer' | 'purchase_order' | 'goods_receipt_note' | 'return_to_vendor'
  | 'vendor_bill' | 'vendor_payment' | 'purchase_requisition' | 'rfq'
  | 'blanket_po' | 'job_work_challan' | 'complaint' | 'amc'

export type DocKindInfo = {
  kind: DocKind
  label: string
  group: 'Sales' | 'Delivery' | 'Purchase' | 'Service'
  defaultTemplate: string
}

export const DOC_KINDS: readonly DocKindInfo[] = [
  { kind: 'invoice',              label: 'Tax invoice',          group: 'Sales',    defaultTemplate: 'INV/{fy}/{nnnn}' },
  { kind: 'quotation',            label: 'Quotation',            group: 'Sales',    defaultTemplate: 'QT/{fy}/{nnnn}' },
  { kind: 'sales_order',          label: 'Sales order',          group: 'Sales',    defaultTemplate: 'SO/{fy}/{nnnn}' },
  { kind: 'lead',                 label: 'Lead',                 group: 'Sales',    defaultTemplate: 'LD/{fy}/{nnnn}' },
  { kind: 'dealer',               label: 'Dealer code',          group: 'Sales',    defaultTemplate: 'DLR-{nnnn}' },
  { kind: 'dispatch',             label: 'Delivery challan',     group: 'Delivery', defaultTemplate: 'DC/{fy}/{nnnn}' },
  { kind: 'stock_transfer',       label: 'Stock transfer',       group: 'Delivery', defaultTemplate: 'ST/{fy}/{nnnn}' },
  { kind: 'purchase_requisition', label: 'Purchase requisition', group: 'Purchase', defaultTemplate: 'PR/{fy}/{nnnn}' },
  { kind: 'rfq',                  label: 'Request for quotation',group: 'Purchase', defaultTemplate: 'RFQ/{fy}/{nnnn}' },
  { kind: 'purchase_order',       label: 'Purchase order',       group: 'Purchase', defaultTemplate: 'PO/{fy}/{nnnn}' },
  { kind: 'blanket_po',           label: 'Blanket PO',           group: 'Purchase', defaultTemplate: 'BPO/{fy}/{nnnn}' },
  { kind: 'goods_receipt_note',   label: 'Goods receipt (GRN)',  group: 'Purchase', defaultTemplate: 'GRN/{fy}/{nnnn}' },
  { kind: 'return_to_vendor',     label: 'Return to vendor',     group: 'Purchase', defaultTemplate: 'RTV/{fy}/{nnnn}' },
  { kind: 'vendor_bill',          label: 'Vendor bill',          group: 'Purchase', defaultTemplate: 'VB/{fy}/{nnnn}' },
  { kind: 'vendor_payment',       label: 'Vendor payment',       group: 'Purchase', defaultTemplate: 'PAY/{fy}/{nnnn}' },
  { kind: 'job_work_challan',     label: 'Job work challan',     group: 'Purchase', defaultTemplate: 'JWC/{fy}/{nnnn}' },
  { kind: 'complaint',            label: 'Complaint',            group: 'Service',  defaultTemplate: 'CMP/{fy}/{nnnn}' },
  { kind: 'amc',                  label: 'Service contract (AMC)', group: 'Service', defaultTemplate: 'AMC/{fy}/{nnnn}' },
] as const

export const DOC_KIND_SET: ReadonlySet<string> = new Set(DOC_KINDS.map((k) => k.kind))

export const TEMPLATE_TOKENS = ['fy', 'fyy', 'yyyy', 'yy', 'mm', 'nnnnn', 'nnnn', 'nnn'] as const

/** GST allows at most 16 characters in a tax invoice number. */
export const GST_INVOICE_MAX = 16

/**
 * Why a template can't be used, or null if it's fine. Same rules as
 * `doc_template_ok()` in migration 0087.
 */
export function templateProblem(tpl: string): string | null {
  const t = tpl.trim()
  if (t.length < 3) return 'Too short.'
  if (t.length > 40) return 'Too long (40 characters at most).'
  if (t.includes('#')) return 'Can’t contain #.'
  const tokens = t.match(/\{([^}]*)\}/g) ?? []
  const unknown = tokens.find((x) => !(TEMPLATE_TOKENS as readonly string[]).includes(x.slice(1, -1)))
  if (unknown) return `${unknown} isn’t a known part.`
  const seq = tokens.filter((x) => /^\{n{3,5}\}$/.test(x)).length
  if (seq === 0) return 'Needs a running number: {nnn}, {nnnn} or {nnnnn}.'
  if (seq > 1) return 'Use only one running number.'
  return null
}
