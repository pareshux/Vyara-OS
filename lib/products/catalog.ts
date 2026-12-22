/**
 * lib/products/catalog.ts — PLAT-031: the MindboxOS products a company can
 * have, and the menu pages and Settings masters each one brings.
 * Capability: Platform (tenancy).
 *
 * tenant.products holds product keys; NULL means every product (companies
 * from before PLAT-031 keep their whole menu). A page or master shows when
 * any of the company's products lists it, or it is core. Department menus
 * (lib/team/menu.ts) then narrow it further per person.
 *
 * This hides links only. What someone may read or change is still decided by
 * the database.
 *
 * Plain module (no 'use server'): the layout, the sidebar, Settings, the team
 * editor, the staff console and the tests share it.
 */

export const PRODUCT_KEYS = ['site', 'sales', 'procurement', 'field', 'service', 'finance'] as const
export type ProductKey = (typeof PRODUCT_KEYS)[number]

export type Product = {
  key: ProductKey
  label: string
  blurb: string
  /** Menu pages (hrefs as in lib/team/menu.ts and the sidebar). */
  pages: string[]
  /** Settings sections (hrefs under /admin). */
  settings: string[]
  /** Module switches (tenant_feature codes) this product needs on. */
  features: string[]
}

export const PRODUCTS: Product[] = [
  {
    key: 'site',
    label: 'Site management',
    blurb: 'Daily site reports, every running site on one page, project stages and blockers, drawings, attendance.',
    // '/field' is where people check in and out; Attendance reads it.
    pages: ['/sites', '/updates', '/projects', '/my-stages', '/field', '/field/team/attendance'],
    settings: ['/admin/pipelines', '/admin/starter-pack', '/admin/units'],
    features: ['enable_field_sales'],
  },
  {
    key: 'sales',
    label: 'Sales',
    blurb: 'Leads, firms and dealers, quotes and orders.',
    pages: ['/leads', '/firms', '/contacts', '/customers', '/dealers', '/projects', '/my-stages', '/quotes', '/orders', '/owner'],
    settings: ['/admin/products', '/admin/price-lists', '/admin/taxes', '/admin/payment-terms', '/admin/dealer-tiers', '/admin/territories', '/admin/pipelines', '/admin/starter-pack', '/admin/units', '/admin/import'],
    features: ['enable_dealer_portal'],
  },
  {
    key: 'procurement',
    label: 'Purchase and stock',
    blurb: 'Requisitions, purchase orders, goods received, stock, warehouses and dispatches.',
    pages: ['/procurement', '/inventory', '/warehouses', '/warehouse', '/dispatches'],
    settings: ['/admin/vendors', '/admin/products', '/admin/units', '/admin/taxes', '/admin/import'],
    features: ['enable_inventory', 'enable_warehouse', 'enable_dispatches'],
  },
  {
    key: 'field',
    label: 'Field team',
    blurb: 'Visits, attendance, travel claims and expenses.',
    pages: ['/field', '/field/team/attendance', '/expenses'],
    settings: ['/admin/vehicles', '/admin/vehicle-types', '/admin/fuel-types', '/admin/vehicle-rates', '/admin/territories'],
    features: ['enable_field_sales'],
  },
  {
    key: 'service',
    label: 'Service',
    blurb: 'Complaints, AMC contracts and service history.',
    pages: ['/complaints', '/amc', '/projects', '/customers'],
    settings: ['/admin/products', '/admin/units'],
    features: [],
  },
  {
    key: 'finance',
    label: 'Finance',
    blurb: 'Invoices, collections, expenses and the money picture.',
    pages: ['/invoices', '/collections', '/finance', '/expenses', '/owner', '/customers'],
    settings: ['/admin/taxes', '/admin/payment-terms', '/admin/whatsapp', '/admin/import'],
    features: ['enable_collections', 'enable_finance'],
  },
]

/** Every company gets these, whatever its products. */
export const CORE_PAGES = ['/dashboard', '/tasks', '/approvals']
export const CORE_SETTINGS = ['/admin/team', '/admin/company', '/admin/privacy', '/admin/assistant', '/admin/alerts', '/admin/response-times']

/** Every module switch a product can turn on (the rest of FEATURE_CODES are left alone). */
export const PRODUCT_FEATURES = Array.from(new Set(PRODUCTS.flatMap((p) => p.features)))

export function isProductKey(v: unknown): v is ProductKey {
  return typeof v === 'string' && (PRODUCT_KEYS as readonly string[]).includes(v)
}

/** tenant.products as read from the database: null = all products. */
export function readProducts(v: unknown): ProductKey[] | null {
  if (!Array.isArray(v)) return null
  const keys = v.filter(isProductKey)
  return keys.length > 0 ? Array.from(new Set(keys)) : null
}

export function productLabel(key: string): string {
  return PRODUCTS.find((p) => p.key === key)?.label ?? key
}

/** Menu pages the company's products bring; null = no limit (all products). */
export function productPages(products: ProductKey[] | null): string[] | null {
  if (!products) return null
  const set = new Set(CORE_PAGES)
  for (const p of PRODUCTS) if (products.includes(p.key)) p.pages.forEach((h) => set.add(h))
  return Array.from(set)
}

/** Settings sections the company's products bring; null = no limit. */
export function productSettings(products: ProductKey[] | null): string[] | null {
  if (!products) return null
  const set = new Set(CORE_SETTINGS)
  for (const p of PRODUCTS) if (products.includes(p.key)) p.settings.forEach((h) => set.add(h))
  return Array.from(set)
}

/** Module switches for a company with these products: on if a product needs it, off otherwise. */
export function featureSwitches(products: ProductKey[]): Record<string, boolean> {
  const on = new Set(PRODUCTS.filter((p) => products.includes(p.key)).flatMap((p) => p.features))
  return Object.fromEntries(PRODUCT_FEATURES.map((code) => [code, on.has(code)]))
}
