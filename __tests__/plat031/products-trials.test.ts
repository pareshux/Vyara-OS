import { describe, it, expect } from 'vitest'
import { productPages, productSettings, readProducts, featureSwitches, PRODUCT_KEYS, CORE_PAGES } from '@/lib/products/catalog'
import { tenantAccess, trialEnd } from '@/lib/tenants/access'
import { MENU_HREFS } from '@/lib/team/menu'
import { inviteEmail } from '@/lib/email/templates'

describe('PLAT-031 products', () => {
  it('null products = no limit', () => {
    expect(readProducts(null)).toBeNull()
    expect(readProducts([])).toBeNull()
    expect(productPages(null)).toBeNull()
    expect(productSettings(null)).toBeNull()
  })

  it('drops unknown keys and duplicates', () => {
    expect(readProducts(['site', 'site', 'bogus'])).toEqual(['site'])
    expect(readProducts(['bogus'])).toBeNull()
  })

  it('site management shows only site pages plus core', () => {
    const pages = productPages(['site'])!
    for (const h of ['/sites', '/updates', '/projects', '/field', '/field/team/attendance', ...CORE_PAGES]) expect(pages).toContain(h)
    for (const h of ['/leads', '/quotes', '/orders', '/invoices', '/collections', '/procurement', '/inventory', '/complaints', '/owner', '/expenses', '/contacts', '/customers', '/firms']) expect(pages).not.toContain(h)
    const settings = productSettings(['site'])!
    for (const h of ['/admin/team', '/admin/company', '/admin/pipelines', '/admin/units']) expect(settings).toContain(h)
    for (const h of ['/admin/taxes', '/admin/price-lists', '/admin/vendors', '/admin/whatsapp', '/admin/ai-playground', '/admin/products']) expect(settings).not.toContain(h)
  })

  it('every product page is a real menu page or an always-visible one', () => {
    const known = new Set([...MENU_HREFS, '/dashboard', '/updates', '/sites', '/my-stages', '/expenses', '/tasks', '/contacts', '/customers', '/warehouse'])
    for (const k of PRODUCT_KEYS) for (const h of productPages([k])!) expect(known.has(h)).toBe(true)
  })

  it('module switches follow the products', () => {
    const s = featureSwitches(['site'])
    expect(s.enable_field_sales).toBe(true)
    expect(s.enable_collections).toBe(false)
    expect(s.enable_inventory).toBe(false)
    expect(s.enable_dealer_portal).toBe(false)
    expect(featureSwitches(['finance']).enable_collections).toBe(true)
  })
})

describe('PLAT-032 trial access', () => {
  const now = new Date('2026-12-21T10:00:00Z')
  it('customer is open', () => {
    expect(tenantAccess({ account_type: 'customer' }, now)).toEqual({ state: 'open', trial: false })
    expect(tenantAccess(null, now).state).toBe('open')
  })
  it('trial before its end is open with days left', () => {
    const a = tenantAccess({ account_type: 'trial', trial_ends_at: '2026-12-28T18:29:59Z' }, now)
    expect(a).toMatchObject({ state: 'open', trial: true, daysLeft: 7 })
  })
  it('last day reads 0', () => {
    expect(tenantAccess({ account_type: 'trial', trial_ends_at: '2026-12-21T18:29:59Z' }, now)).toMatchObject({ state: 'open', daysLeft: 0 })
  })
  it('trial past its end is locked even before the job runs', () => {
    expect(tenantAccess({ account_type: 'trial', trial_ends_at: '2026-12-21T09:59:59Z' }, now)).toEqual({ state: 'locked', reason: 'trial_ended', trial: true })
  })
  it('a manual lock wins', () => {
    expect(tenantAccess({ account_type: 'customer', locked_at: '2026-12-20T00:00:00Z', lock_reason: 'manual' }, now)).toMatchObject({ state: 'locked', reason: 'manual' })
  })
  it('a 7-day trial ends at 11:59 pm India time on the 7th day', () => {
    // 21 Dec 15:30 IST → ends 28 Dec 23:59:59 IST
    expect(trialEnd(7, now).toISOString()).toBe('2026-12-28T18:29:59.000Z')
    // just after midnight India time still counts from that India day
    expect(trialEnd(1, new Date('2026-12-21T18:40:00Z')).toISOString()).toBe('2026-12-23T18:29:59.000Z')
  })
})

describe('PLAT-032 invite email', () => {
  it('escapes names and carries the link', () => {
    const m = inviteEmail({ firstName: '<b>Ravi</b>', company: 'A & B', link: 'https://x.test/auth/set-password?token_hash=abc&type=invite', products: ['site'], trialEndsAt: '2026-12-28T18:29:59Z' })
    expect(m.html).not.toContain('<b>Ravi</b>')
    expect(m.html).toContain('&lt;b&gt;Ravi&lt;/b&gt;')
    expect(m.html).toContain('A &amp; B')
    expect(m.text).toContain('token_hash=abc')
    expect(m.text).toContain('Site management')
  })
})

describe('PLAT-031: Ask Mindbox scope', async () => {
  const { toolAllowed, scopeKinds, scopeResult, scopeLine, exampleQuestions } = await import('@/lib/assistant/products')
  const { TOOLS, KINDS } = await import('@/lib/assistant/tools')
  it('every lookup and search kind has a product rule', async () => {
    const { TOOL_PRODUCTS, KIND_PRODUCTS } = await import('@/lib/assistant/products')
    for (const t of TOOLS) expect(TOOL_PRODUCTS[t.name], t.name).toBeDefined()
    for (const k of KINDS) expect(KIND_PRODUCTS[k], k).toBeDefined()
  })
  it('site-only companies get site lookups, not money or leads', () => {
    const site = ['site'] as const
    expect(toolAllowed('project_status', [...site])).toBe(true)
    expect(toolAllowed('team_activity', [...site])).toBe(true)
    for (const t of ['payments_received', 'receivables', 'leads_report', 'complaints_report', 'bills_to_pay']) expect(toolAllowed(t, [...site])).toBe(false)
    expect(scopeKinds(undefined, KINDS, [...site])).toEqual(['customer', 'project', 'person'])
    expect(scopeKinds(['invoice', 'project'], KINDS, [...site])).toEqual(['project'])
  })
  it('null products keeps everything', () => {
    for (const t of TOOLS) expect(toolAllowed(t.name, null)).toBe(true)
    expect(scopeKinds(undefined, KINDS, null)).toEqual([...KINDS])
    expect(scopeLine(null)).toBeNull()
    expect(exampleQuestions(null)).toHaveLength(6)
  })
  it('project status drops billing and orders without finance or sales', () => {
    const out = { project: 'x', billing: 1, orders: [], dispatches: [], open_complaints: 2 }
    expect(Object.keys(scopeResult('project_status', out, ['site']))).toEqual(['project'])
    expect(scopeResult('project_status', out, ['site', 'finance'])).toHaveProperty('billing')
  })
  it('customer overview keeps only what the company has', () => {
    const out = { customer: 1, money: 1, open_invoices: [], last_payments: [], open_orders: [], open_complaints: [], projects: [], last_visit: null }
    expect(Object.keys(scopeResult('customer_overview', out, ['service'])).sort()).toEqual(['customer', 'last_visit', 'open_complaints', 'projects'])
  })
  it('prompt scope and examples follow the products', () => {
    expect(scopeLine(['site'])).toContain('Site management')
    expect(exampleQuestions(['site'])).toContain('Who checked in today, and where?')
    expect(exampleQuestions(['site']).some((q) => q.includes('leads') || q.includes('pay us'))).toBe(false)
  })
})
