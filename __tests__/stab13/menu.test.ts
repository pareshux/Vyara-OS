import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { ALWAYS_VISIBLE, MENU_HREFS, MENU_PAGES, STANDARD_DEPARTMENTS, canSeePage, departmentKey } from '@/lib/team/menu'

describe('STAB-13 menu rules', () => {
  const projects = STANDARD_DEPARTMENTS.find((d) => d.key === 'projects')!.menu

  it('owners see every page whatever their department', () => {
    for (const p of MENU_PAGES) expect(canSeePage(p.href, { role: 'admin', hasDepartment: true, menu: [] })).toBe(true)
  })

  it('people with no department, or a whole-menu department, see everything', () => {
    expect(canSeePage('/finance', { role: 'sales_engineer', hasDepartment: false, menu: null })).toBe(true)
    expect(canSeePage('/finance', { role: 'sales_engineer', hasDepartment: true, menu: null })).toBe(true)
  })

  it('a department sees its own pages and everyone’s own work', () => {
    const o = { role: 'sales_engineer', hasDepartment: true, menu: projects }
    expect(canSeePage('/projects', o)).toBe(true)
    expect(canSeePage('/finance', o)).toBe(false)
    for (const h of ALWAYS_VISIBLE) expect(canSeePage(h, { ...o, menu: [] })).toBe(true)
  })

  it('managers see Settings only when it is in the menu', () => {
    expect(canSeePage('/admin', { role: 'manager', hasDepartment: true, menu: projects })).toBe(false)
    expect(canSeePage('/admin', { role: 'manager', hasDepartment: true, menu: STANDARD_DEPARTMENTS[0].menu })).toBe(true)
  })

  it('standard menus only name real menu pages', () => {
    for (const d of STANDARD_DEPARTMENTS) for (const h of d.menu) expect(MENU_HREFS.has(h)).toBe(true)
  })

  it('migration 0090 seeds the same menus as the app offers', () => {
    const sql = readFileSync(join(process.cwd(), 'supabase/migrations/0090_stab13_team.sql'), 'utf8')
    for (const d of STANDARD_DEPARTMENTS) {
      const m = sql.match(new RegExp(`\\('${d.key}', '${d.name}', ARRAY\\[([^\\]]*)\\]`))
      expect(m, d.key).not.toBeNull()
      const hrefs = m![1].split(',').map((x) => x.trim().replace(/'/g, ''))
      expect(new Set(hrefs)).toEqual(new Set(d.menu))
    }
  })

  it('makes a key from a name', () => {
    expect(departmentKey('Field sales')).toBe('field_sales')
    expect(departmentKey('  Stores & Spares ')).toBe('stores_spares')
    expect(departmentKey('QA/QC')).toBe('qa_qc')
    expect(departmentKey('Électrique')).toBe('electrique')
  })
})
