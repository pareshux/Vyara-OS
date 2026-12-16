/**
 * lib/import/kinds.ts — STAB-14: the lists that can be imported and their columns.
 * Capability: Platform (data import). Pure — used by the screen, the template
 * download, the server rules and the tests.
 */
import { headerKey } from './values'

export type ImportKind =
  | 'firms' | 'contacts' | 'products' | 'vendors' | 'price_list_entries'
  | 'opening_stock' | 'leads' | 'opening_receivables'

export type Field = {
  key: string
  label: string
  required?: boolean
  help: string
  example: [string, string]
  /** Other headings people use for this column. */
  aliases?: string[]
}

export type KindDef = {
  kind: ImportKind
  label: string
  blurb: string
  fields: Field[]
}

export const KINDS: KindDef[] = [
  {
    kind: 'firms', label: 'Firms',
    blurb: 'Customers, architects, contractors, dealers and other organisations. Matched by GSTIN, else name and city.',
    fields: [
      { key: 'name', label: 'Name', required: true, help: 'Firm name as you want it shown.', example: ['Shah Builders', 'Mehta Associates'], aliases: ['firm', 'firm name', 'company', 'company name', 'customer', 'customer name', 'party', 'party name'] },
      { key: 'type', label: 'Type', help: 'Needed for new firms: one of your relationship types, e.g. Customer, Architect, Contractor, Developer, Dealer, Consultant, Government. Can be left blank when updating a firm.', example: ['Contractor', 'Architect'], aliases: ['firm type', 'relationship', 'category'] },
      { key: 'city', label: 'City', help: 'City.', example: ['Surat', 'Ahmedabad'] },
      { key: 'state', label: 'State', help: 'State name. Filled from the GSTIN when left blank.', example: ['Gujarat', ''] },
      { key: 'gstin', label: 'GSTIN', help: '15 characters; format, state and check digit are checked.', example: ['24AAACS1234B1Z5', ''], aliases: ['gst', 'gst no', 'gst number', 'gstin no'] },
      { key: 'phone', label: 'Phone', help: 'Office or mobile number.', example: ['98250 12345', ''], aliases: ['mobile', 'contact no', 'phone number'] },
      { key: 'email', label: 'Email', help: 'Email address.', example: ['accounts@shahbuilders.in', ''], aliases: ['email id', 'e-mail', 'mail'] },
      { key: 'website', label: 'Website', help: 'Website address.', example: ['', 'mehta-associates.in'] },
      { key: 'payment_terms', label: 'Payment terms', help: 'One of your payment terms, by name (e.g. "30 days").', example: ['30 days', ''], aliases: ['credit days', 'terms'] },
      { key: 'notes', label: 'Notes', help: 'Anything else.', example: ['', 'Referred by Kiran'] },
    ],
  },
  {
    kind: 'contacts', label: 'Contacts',
    blurb: 'People at your firms. Matched by mobile, else email, else name and firm. Import firms first.',
    fields: [
      { key: 'full_name', label: 'Full name', required: true, help: 'Person’s name.', example: ['Rajesh Shah', 'Priya Mehta'], aliases: ['name', 'contact', 'contact name', 'person'] },
      { key: 'firm', label: 'Firm', help: 'Firm name exactly as in the app, or its GSTIN.', example: ['Shah Builders', 'Mehta Associates'], aliases: ['firm name', 'company', 'company name'] },
      { key: 'role_title', label: 'Role / title', help: 'Their role, e.g. Purchase head.', example: ['Director', 'Principal architect'], aliases: ['designation', 'role', 'title'] },
      { key: 'phone', label: 'Mobile', help: 'Indian mobile; cleaned to +91. Landlines kept as typed.', example: ['98250 12345', '+91 99090 11223'], aliases: ['mobile', 'phone', 'contact no', 'whatsapp'] },
      { key: 'email', label: 'Email', help: 'Email address.', example: ['rajesh@shahbuilders.in', ''], aliases: ['email id', 'e-mail'] },
      { key: 'city', label: 'City', help: 'City.', example: ['Surat', 'Ahmedabad'] },
      { key: 'notes', label: 'Notes', help: 'Anything else.', example: ['', ''] },
    ],
  },
  {
    kind: 'products', label: 'Products',
    blurb: 'Your catalogue. Matched by SKU code.',
    fields: [
      { key: 'sku_code', label: 'SKU code', required: true, help: 'Your item code; always read as text, leading zeros kept.', example: ['PVR-80-GRY', 'CBL-LT-150'], aliases: ['sku', 'code', 'item code', 'product code'] },
      { key: 'name', label: 'Name', required: true, help: 'Item name.', example: ['Paver 80mm grey', 'LT cable 150 sq mm'], aliases: ['product', 'product name', 'item', 'item name', 'description'] },
      { key: 'category', label: 'Category', help: 'Any grouping you use (up to 40 characters).', example: ['Paver', 'Cable'] },
      { key: 'unit', label: 'Unit', help: 'One of your units (Settings → Units), e.g. nos, sqft, rmt, kg.', example: ['sqft', 'rmt'], aliases: ['uom', 'unit of measure'] },
      { key: 'base_price', label: 'Base price', help: 'Price before GST, ₹.', example: ['52', '1850'], aliases: ['price', 'rate', 'selling price'] },
      { key: 'mrp', label: 'MRP', help: 'Maximum retail price, ₹.', example: ['60', ''] },
      { key: 'gst_rate', label: 'GST %', help: 'One of your GST rates, e.g. 18.', example: ['18', '18'], aliases: ['gst', 'tax', 'tax rate', 'gst rate'] },
      { key: 'hsn_code', label: 'HSN / SAC', help: 'HSN code for goods or SAC code for services, 4 to 8 digits.', example: ['6810', '8544'], aliases: ['hsn', 'sac', 'hsn code', 'sac code', 'hsn/sac'] },
      { key: 'stocked', label: 'Kept in stock', help: 'Yes for goods you stock and dispatch; No for services such as installation or AMC. Blank = Yes for new items.', example: ['Yes', 'Yes'], aliases: ['stocked', 'stock item', 'is stocked', 'service'] },
      { key: 'description', label: 'Description', help: 'Longer description.', example: ['', ''] },
      { key: 'active', label: 'Active', help: 'Yes or No. A retired product comes back only with Yes.', example: ['Yes', 'Yes'], aliases: ['status'] },
    ],
  },
  {
    kind: 'vendors', label: 'Vendors',
    blurb: 'Suppliers, contractors and service providers. Matched by vendor code, else GSTIN. Bank details are added one at a time by the owner.',
    fields: [
      { key: 'code', label: 'Vendor code', required: true, help: 'Your short code for the vendor.', example: ['V-CEM-01', 'V-CBL-02'], aliases: ['code', 'vendor id'] },
      { key: 'name', label: 'Name', required: true, help: 'Vendor name.', example: ['Ambuja Cement', 'Polycab'], aliases: ['vendor', 'vendor name', 'supplier', 'supplier name'] },
      { key: 'vendor_type', label: 'Type', help: 'Supplier, Contractor, Service or Other. New vendors default to Supplier.', example: ['Supplier', 'Supplier'], aliases: ['vendor type'] },
      { key: 'gstin', label: 'GSTIN', help: '15 characters; checked.', example: ['24AAACA1234B1Z5', ''], aliases: ['gst', 'gst no'] },
      { key: 'pan', label: 'PAN', help: '10 characters; checked.', example: ['AAACA1234B', ''] },
      { key: 'msme_status', label: 'MSME', help: 'Not MSME, Micro, Small or Medium.', example: ['Not MSME', 'Small'] },
      { key: 'msme_udyam_no', label: 'Udyam no.', help: 'Udyam registration number.', example: ['', 'UDYAM-GJ-22-0012345'], aliases: ['udyam'] },
      { key: 'contact_name', label: 'Contact person', help: 'Who you deal with.', example: ['Sanjay', ''], aliases: ['contact'] },
      { key: 'phone', label: 'Phone', help: 'Phone or mobile.', example: ['98250 12345', ''], aliases: ['mobile'] },
      { key: 'email', label: 'Email', help: 'Email address.', example: ['', 'sales@polycab.com'] },
      { key: 'address', label: 'Address', help: 'Full address.', example: ['', ''] },
      { key: 'payment_terms_days', label: 'Payment days', help: 'Days to pay, e.g. 30.', example: ['45', '30'], aliases: ['credit days', 'payment terms'] },
      { key: 'active', label: 'Active', help: 'Yes or No.', example: ['Yes', 'Yes'] },
    ],
  },
  {
    kind: 'price_list_entries', label: 'Price list entries',
    blurb: 'Prices per price list. Matched by price list, SKU and minimum quantity. The price list and products must exist.',
    fields: [
      { key: 'price_list', label: 'Price list', required: true, help: 'Price list code or name.', example: ['STD-2026', 'STD-2026'], aliases: ['price list code', 'list'] },
      { key: 'sku_code', label: 'SKU code', required: true, help: 'Product SKU code.', example: ['PVR-80-GRY', 'PVR-80-GRY'], aliases: ['sku', 'item code'] },
      { key: 'unit_price', label: 'Price', required: true, help: 'Price per unit, ₹.', example: ['52', '48'], aliases: ['rate', 'unit price'] },
      { key: 'min_qty', label: 'Minimum quantity', help: 'From this quantity up. Blank = 0.', example: ['', '1000'], aliases: ['min qty', 'moq'] },
      { key: 'valid_from', label: 'Valid from', help: 'Date, e.g. 01/04/2026.', example: ['01/04/2026', '01/04/2026'] },
      { key: 'valid_to', label: 'Valid to', help: 'Date.', example: ['31/03/2027', '31/03/2027'] },
    ],
  },
  {
    kind: 'opening_stock', label: 'Opening stock',
    blurb: 'Starting quantities per warehouse, entered in the stock ledger as opening balances. Items that already have stock are left for a stock adjustment.',
    fields: [
      { key: 'warehouse', label: 'Warehouse', required: true, help: 'Warehouse code or name.', example: ['MAIN', 'MAIN'], aliases: ['warehouse code', 'store', 'location'] },
      { key: 'sku_code', label: 'SKU code', required: true, help: 'Product SKU code.', example: ['PVR-80-GRY', 'CBL-LT-150'], aliases: ['sku', 'item code'] },
      { key: 'quantity', label: 'Quantity', required: true, help: 'Quantity in the product’s unit; more than 0.', example: ['1200', '350'], aliases: ['qty', 'stock', 'opening qty', 'opening stock'] },
      { key: 'min_level', label: 'Minimum level', help: 'Reorder level.', example: ['200', ''], aliases: ['min', 'reorder level'] },
      { key: 'max_level', label: 'Maximum level', help: 'Maximum to hold.', example: ['', ''], aliases: ['max'] },
    ],
  },
  {
    kind: 'leads', label: 'Leads',
    blurb: 'Open enquiries. Each starts at the first lead stage with your next lead number. Always added, never matched (a likely duplicate is flagged).',
    fields: [
      { key: 'title', label: 'Title', required: true, help: 'What the enquiry is.', example: ['Township paving — Vesu', 'Factory HVAC — Sachin'], aliases: ['lead', 'lead name', 'enquiry', 'enquiry title', 'requirement', 'subject'] },
      { key: 'firm', label: 'Firm', help: 'Firm name exactly as in the app, or GSTIN. Leave blank for a new party and fill contact name + mobile.', example: ['Shah Builders', ''], aliases: ['customer', 'company', 'party'] },
      { key: 'contact_name', label: 'Contact name', help: 'Person to talk to.', example: ['Rajesh Shah', 'Amit Patel'], aliases: ['contact', 'name'] },
      { key: 'contact_phone', label: 'Contact mobile', help: 'Indian mobile.', example: ['98250 12345', '99090 11223'], aliases: ['mobile', 'phone'] },
      { key: 'contact_email', label: 'Contact email', help: 'Email.', example: ['', ''], aliases: ['email'] },
      { key: 'source', label: 'Source', help: 'One of your lead sources, by name.', example: ['Referral', 'Website'], aliases: ['lead source'] },
      { key: 'estimated_value', label: 'Estimated value', help: '₹.', example: ['850000', '2400000'], aliases: ['value', 'amount', 'budget'] },
      { key: 'expected_close_at', label: 'Expected close', help: 'Date.', example: ['31/01/2027', ''], aliases: ['close date', 'expected close date', 'expected date', 'closing date'] },
      { key: 'owner_email', label: 'Owner email', help: 'Login email of who owns it. Blank = you.', example: ['', 'sales@yourcompany.in'], aliases: ['owner', 'assigned to', 'salesperson', 'sales person'] },
      { key: 'city', label: 'City', help: 'City.', example: ['Surat', 'Surat'] },
      { key: 'notes', label: 'Notes', help: 'Anything else.', example: ['', ''] },
    ],
  },
  {
    kind: 'opening_receivables', label: 'Opening receivables',
    blurb: 'Money customers owe you today, one row per unpaid invoice. Each opens in Collections. The customer firm must exist.',
    fields: [
      { key: 'firm', label: 'Customer', required: true, help: 'Firm name exactly as in the app, or its GSTIN.', example: ['Shah Builders', 'Mehta Associates'], aliases: ['customer name', 'party', 'firm', 'firm name', 'debtor'] },
      { key: 'invoice_no', label: 'Invoice no.', required: true, help: 'Your invoice number as issued.', example: ['VT/25-26/1184', 'VT/25-26/1201'], aliases: ['invoice', 'invoice number', 'bill no', 'bill number'] },
      { key: 'invoice_date', label: 'Invoice date', required: true, help: 'Date.', example: ['12/09/2026', '03/10/2026'], aliases: ['date', 'bill date'] },
      { key: 'due_date', label: 'Due date', required: true, help: 'Date payment was due.', example: ['12/10/2026', '02/11/2026'] },
      { key: 'amount', label: 'Invoice amount', required: true, help: 'Total including GST, ₹.', example: ['354000', '118000'], aliases: ['invoice amount', 'bill amount', 'total'] },
      { key: 'received', label: 'Already received', help: 'Part paid so far, ₹. Blank = 0.', example: ['100000', ''], aliases: ['paid', 'amount received', 'received amount'] },
      { key: 'notes', label: 'Notes', help: 'Anything else.', example: ['', ''] },
    ],
  },
]

export function kindDef(kind: string): KindDef | undefined {
  return KINDS.find((k) => k.kind === kind)
}

/** Heading in the file → field key, or null. */
// Words people put in front of a heading ("Lead title", "Product SKU", "Party GSTIN").
const LEADING = ['lead', 'firm', 'company', 'product', 'item', 'vendor', 'supplier', 'contact', 'customer', 'party', 'invoice']

export function autoMap(kind: ImportKind, headers: string[]): (string | null)[] {
  const def = kindDef(kind)!
  const used = new Set<string>()
  const find = (k: string) => def.fields.find((f) => !used.has(f.key) &&
    [f.key, f.label, ...(f.aliases ?? [])].some((a) => headerKey(a) === k))
  // Exact headings first, so "Firm" doesn't lose to "Firm GSTIN" stripped to "GSTIN".
  const out: (string | null)[] = headers.map((h) => {
    const f = headerKey(h) ? find(headerKey(h)) : undefined
    if (!f) return null
    used.add(f.key)
    return f.key
  })
  headers.forEach((h, i) => {
    if (out[i]) return
    const words = h.trim().toLowerCase().split(/\s+/)
    if (words.length < 2 || !LEADING.includes(words[0].replace(/[^a-z]/g, ''))) return
    const f = find(headerKey(words.slice(1).join(' ')))
    if (f) { used.add(f.key); out[i] = f.key }
  })
  return out
}

export const MAX_ROWS = 5000
export const MAX_BYTES = 5 * 1024 * 1024
