/**
 * Starter packs — what a new company starts with.
 * Capability: Platform (configuration) · STAB-11 (R3).
 *
 * Plain data, no imports, so the onboarding script (tsx) and the app can
 * both use it. Applying a pack only ever ADDS what the company is missing
 * (lib/starter-packs/apply.ts); it never changes or removes anything.
 *
 * GST rates reflect the slabs in force since 22 Sep 2025: 0%, 5%, 18%, 40%.
 */

export type PackStage = {
  key: string
  label: string
  sla_days?: number
  final?: boolean
  /** STAB-17b: projects from won leads start on this stage. */
  won_entry?: boolean
  /** STAB-17b: department that works this stage by default (falls back to the project owner if the company has no such department). */
  dept?: string
  /** Checks needed to enter this stage. */
  gates?: Array<
    | { upload: string; key: string; blocking: boolean }
    | { field: 'order_value' | 'estimated_value' | 'won_quote_id' | 'paid_in_full'; label: string; blocking: boolean }
    | { document: 'pod' | 'final_ra_bill'; label: string; blocking: boolean }
  >
}

export type PackPipeline = { key: string; name: string; stages: PackStage[] }

export type ApprovalBand = {
  entity_type: 'purchase_order' | 'purchase_requisition' | 'vendor_bill' | 'expense'
  name: string
  min: number | null
  max: number | null
  /** Roles that approve, in order. */
  steps: Array<'manager' | 'admin'>
}

export type StarterPack = {
  id: 'hvac' | 'generic'
  name: string
  blurb: string
  pipelines: PackPipeline[]
  lead_sources: Array<[code: string, label: string]>
  loss_reasons: Array<[code: string, label: string]>
  payment_terms: Array<{ code: string; label: string; days: number; default?: boolean }>
  tax_rates: Array<{ code: string; label: string; rate: number; default?: boolean }>
  visit_outcomes: Array<{ code: string; label: string; positive: boolean; followup: boolean }>
  approvals: ApprovalBand[]
  warehouse: { code: string; name: string }
  /** STAB-17b: units products are sold in. */
  units: string[]
  /** STAB-17b: field travel — vehicle types, fuels and starting km rates (₹/km) the owner then edits. */
  travel: {
    vehicle_types: Array<[code: string, label: string]>
    fuel_types: Array<[code: string, label: string]>
    rates: Array<{ vehicle: string; fuel: string; per_km: number }>
  }
}

const LOSS: StarterPack['loss_reasons'] = [
  ['price', 'Price — competitor cheaper'],
  ['competitor_won', 'Competitor won the deal'],
  ['budget', 'Budget dropped or deferred'],
  ['timeline', 'Our timeline didn’t suit'],
  ['spec', 'Specification not met'],
  ['scope_changed', 'Scope changed / project cancelled'],
  ['no_response', 'Lead went silent'],
  ['other', 'Other'],
]

const TERMS: StarterPack['payment_terms'] = [
  { code: 'ADVANCE', label: 'Advance', days: 0 },
  { code: 'NET_15', label: 'Net 15', days: 15 },
  { code: 'NET_30', label: 'Net 30', days: 30, default: true },
  { code: 'NET_45', label: 'Net 45', days: 45 },
  { code: 'NET_60', label: 'Net 60', days: 60 },
]

const TAX: StarterPack['tax_rates'] = [
  { code: 'GST_0', label: 'GST 0% (nil / exempt)', rate: 0 },
  { code: 'GST_5', label: 'GST 5%', rate: 5 },
  { code: 'GST_18', label: 'GST 18%', rate: 18, default: true },
  { code: 'GST_40', label: 'GST 40%', rate: 40 },
]

const OUTCOMES: StarterPack['visit_outcomes'] = [
  { code: 'POSITIVE', label: 'Positive — proceed', positive: true, followup: false },
  { code: 'FOLLOWUP', label: 'Follow-up needed', positive: false, followup: true },
  { code: 'QUOTE', label: 'Quote requested', positive: true, followup: true },
  { code: 'WON', label: 'Order won / verbal commit', positive: true, followup: false },
  { code: 'LOST', label: 'Lost / no interest', positive: false, followup: false },
]

// Same bands the live companies use: under ₹50k needs no approval.
const BANDS = (entity: ApprovalBand['entity_type'], noun: string): ApprovalBand[] => [
  { entity_type: entity, name: `${noun} ₹50k–₹5L (manager)`, min: 50000, max: 500000, steps: ['manager'] },
  { entity_type: entity, name: `${noun} ₹5L–₹25L (manager → owner)`, min: 500000.01, max: 2500000, steps: ['manager', 'admin'] },
  { entity_type: entity, name: `${noun} over ₹25L (owner)`, min: 2500000.01, max: null, steps: ['admin'] },
]

// Field travel: starting ₹/km rates (owner edits them in Settings → Km rates).
const TRAVEL: StarterPack['travel'] = {
  vehicle_types: [['BIKE', 'Bike / Scooter'], ['CAR', 'Car']],
  fuel_types: [['PETROL', 'Petrol'], ['DIESEL', 'Diesel'], ['CNG', 'CNG'], ['EV', 'Electric']],
  rates: [
    { vehicle: 'BIKE', fuel: 'PETROL', per_km: 3.5 },
    { vehicle: 'BIKE', fuel: 'EV', per_km: 1.5 },
    { vehicle: 'CAR', fuel: 'PETROL', per_km: 9 },
    { vehicle: 'CAR', fuel: 'DIESEL', per_km: 8 },
    { vehicle: 'CAR', fuel: 'CNG', per_km: 6 },
    { vehicle: 'CAR', fuel: 'EV', per_km: 3 },
  ],
}

const APPROVALS: ApprovalBand[] = [
  ...BANDS('purchase_order', 'PO'),
  ...BANDS('purchase_requisition', 'Requisition'),
  ...BANDS('vendor_bill', 'Vendor bill'),
  { entity_type: 'expense', name: 'Expense ₹2k–₹9,999 (manager)', min: 2000, max: 9999.99, steps: ['manager'] },
  { entity_type: 'expense', name: 'Expense ₹10k and above (manager → owner)', min: 10000, max: null, steps: ['manager', 'admin'] },
]

export const STARTER_PACKS: readonly StarterPack[] = [
  {
    id: 'hvac',
    name: 'HVAC / MEP contractor',
    blurb: 'Survey → design & BOQ → quote → order → drawings → material → install → commissioning → handover.',
    pipelines: [{
      key: 'projects',
      name: 'Projects',
      stages: [
        { key: 'enquiry', label: 'Enquiry', sla_days: 3 },
        { key: 'site_survey', label: 'Site survey', sla_days: 7 },
        { key: 'design_boq', label: 'Design & BOQ', sla_days: 10 },
        { key: 'quotation', label: 'Quotation', sla_days: 14 },
        { key: 'order_won', label: 'Order won', won_entry: true, dept: 'projects', gates: [{ field: 'order_value', label: 'Order value entered', blocking: true }] },
        { key: 'drawings_approved', label: 'Drawings approved', sla_days: 14, dept: 'projects',
          gates: [{ upload: 'Customer-approved drawings', key: 'drawing_approval_pack', blocking: true }] },
        { key: 'material_at_site', label: 'Material at site', sla_days: 21, dept: 'projects' },
        { key: 'installation', label: 'Installation', sla_days: 30, dept: 'projects' },
        { key: 'testing_commissioning', label: 'Testing & commissioning', sla_days: 10, dept: 'projects' },
        { key: 'handover', label: 'Handover', final: true, dept: 'projects',
          gates: [{ upload: 'Testing & commissioning report', key: 'commissioning_report', blocking: true }] },
        { key: 'lost', label: 'Lost', final: true },
      ],
    }],
    lead_sources: [
      ['referral', 'Referral'], ['consultant', 'Consultant / architect'], ['builder', 'Builder / developer'],
      ['repeat', 'Existing customer'], ['website', 'Website'], ['online', 'IndiaMART / online'],
      ['exhibition', 'Exhibition'], ['cold_call', 'Cold call'], ['tender', 'Tender'],
    ],
    loss_reasons: LOSS,
    payment_terms: TERMS,
    tax_rates: TAX,
    visit_outcomes: [...OUTCOMES, { code: 'SURVEY_DONE', label: 'Site survey done', positive: true, followup: true }],
    approvals: APPROVALS,
    warehouse: { code: 'MAIN', name: 'Main store' },
    units: ['nos', 'set', 'mtr', 'rmt', 'kg', 'ltr', 'TR', 'lot'],
    travel: TRAVEL,
  },
  {
    id: 'generic',
    name: 'General',
    blurb: 'A simple enquiry → quote → order → delivery flow to change as you like.',
    pipelines: [{
      key: 'projects',
      name: 'Projects',
      stages: [
        { key: 'enquiry', label: 'Enquiry', sla_days: 3 },
        { key: 'quotation', label: 'Quotation', sla_days: 14 },
        { key: 'order_won', label: 'Order won', won_entry: true, gates: [{ field: 'order_value', label: 'Order value entered', blocking: true }] },
        { key: 'delivery', label: 'Delivery', sla_days: 30 },
        { key: 'closed', label: 'Closed', final: true },
        { key: 'lost', label: 'Lost', final: true },
      ],
    }],
    lead_sources: [
      ['referral', 'Referral'], ['repeat', 'Existing customer'], ['website', 'Website'], ['online', 'IndiaMART / online'],
      ['exhibition', 'Exhibition'], ['walk_in', 'Walk-in'], ['cold_call', 'Cold call'],
    ],
    loss_reasons: LOSS,
    payment_terms: TERMS,
    tax_rates: TAX,
    visit_outcomes: OUTCOMES,
    approvals: APPROVALS,
    warehouse: { code: 'MAIN', name: 'Main store' },
    units: ['nos', 'set', 'box', 'kg', 'mtr', 'sqft', 'ltr', 'lot'],
    travel: TRAVEL,
  },
]

export function starterPack(id: string): StarterPack | null {
  return STARTER_PACKS.find((p) => p.id === id) ?? null
}
