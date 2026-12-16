/**
 * lib/team/menu.ts — STAB-13: menu pages a department can see, and the
 * standard departments. Capability: Platform (people, permissions UI).
 *
 * A department's `menu` is a list of these page hrefs; NULL means "the whole
 * menu". Owners, and people with no department, always see the whole menu.
 * Pages in ALWAYS_VISIBLE are everyone's (their own work). Menu settings hide
 * links only — what a person can read or change is decided by the database.
 *
 * Plain module (no 'use server'): the sidebar, the editor, the onboarding
 * script and the tests share it.
 */

export type MenuArea = 'Relationship' | 'Revenue' | 'Delivery' | 'Field' | 'Customer success' | 'Finance' | 'Other'

export const MENU_PAGES: { href: string; label: string; area: MenuArea }[] = [
  { href: '/owner', label: 'Owner overview', area: 'Other' },
  { href: '/leads', label: 'Leads', area: 'Relationship' },
  { href: '/firms', label: 'Firms', area: 'Relationship' },
  { href: '/dealers', label: 'Dealers', area: 'Relationship' },
  { href: '/projects', label: 'Projects', area: 'Revenue' },
  { href: '/quotes', label: 'Quotes', area: 'Revenue' },
  { href: '/orders', label: 'Orders', area: 'Revenue' },
  { href: '/procurement', label: 'Procurement', area: 'Delivery' },
  { href: '/inventory', label: 'Inventory', area: 'Delivery' },
  { href: '/warehouses', label: 'Warehouses', area: 'Delivery' },
  { href: '/dispatches', label: 'Dispatches', area: 'Delivery' },
  { href: '/field', label: 'Field', area: 'Field' },
  { href: '/field/team/attendance', label: 'Attendance', area: 'Field' },
  { href: '/complaints', label: 'Complaints', area: 'Customer success' },
  { href: '/amc', label: 'AMC', area: 'Customer success' },
  { href: '/invoices', label: 'Invoices', area: 'Finance' },
  { href: '/collections', label: 'Collections', area: 'Finance' },
  { href: '/finance', label: 'Finance', area: 'Finance' },
  { href: '/approvals', label: 'Approvals', area: 'Other' },
  { href: '/admin', label: 'Settings (managers)', area: 'Other' },
]

/** Everyone's own work — never hidden by a department's menu. */
export const ALWAYS_VISIBLE = ['/dashboard', '/updates', '/sites', '/my-stages', '/expenses', '/tasks']

export const MENU_HREFS = new Set(MENU_PAGES.map((p) => p.href))

/**
 * The six departments the product started with, and the menus they had
 * (before STAB-13 these were hard-coded in the sidebar). Seeded for existing
 * companies from the departments their people have, and offered to new ones.
 */
export const STANDARD_DEPARTMENTS: { key: string; name: string; menu: string[]; can_bill?: boolean }[] = [
  { key: 'management', name: 'Management', menu: MENU_PAGES.map((p) => p.href) },
  { key: 'projects', name: 'Projects', menu: ['/leads', '/firms', '/dealers', '/projects', '/quotes', '/orders', '/procurement', '/inventory', '/dispatches', '/field', '/field/team/attendance', '/approvals'] },
  { key: 'field_sales', name: 'Field sales', menu: ['/leads', '/firms', '/dealers', '/projects', '/quotes', '/field', '/complaints'] },
  { key: 'procurement', name: 'Procurement', menu: ['/dealers', '/procurement', '/inventory', '/warehouses', '/dispatches', '/approvals'] },
  { key: 'accounts', name: 'Accounts', menu: ['/firms', '/dealers', '/orders', '/procurement', '/invoices', '/collections', '/finance', '/approvals'], can_bill: true },
  { key: 'service', name: 'Service', menu: ['/dealers', '/projects', '/field', '/complaints', '/amc'] },
]

/** Does this person see this menu page? `menu` = their department's list (null = all). */
export function canSeePage(href: string, opts: { role?: string | null; hasDepartment: boolean; menu: string[] | null }): boolean {
  if (opts.role === 'admin') return true
  if (ALWAYS_VISIBLE.includes(href)) return true
  if (!opts.hasDepartment || opts.menu === null) return true
  return opts.menu.includes(href)
}

/** "field_sales" from "Field sales". */
export function departmentKey(name: string): string {
  return name.trim().toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40)
}

export const ROLE_LABEL: Record<string, string> = {
  admin: 'Owner',
  manager: 'Manager',
  sales_engineer: 'Team member',
}
