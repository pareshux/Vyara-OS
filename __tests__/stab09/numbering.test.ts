import { describe, it, expect } from 'vitest'
import { renderCode } from '@/lib/tenants/render-code'
import { templateProblem, DOC_KINDS, GST_INVOICE_MAX } from '@/lib/codes/templates'
import { gstinProblem, gstinCheckChar, panProblem, stateCodeFor } from '@/lib/gst/states'
import { parseTenantSettings } from '@/lib/tenants/settings-schema'

// India dates: 18:30 UTC on 31 Mar is 00:00 on 1 Apr in India.
const d = (iso: string) => new Date(iso)

describe('renderCode (mirror of render_doc_number in 0087)', () => {
  it('financial year runs April to March', () => {
    expect(renderCode('INV/{fy}/{nnnn}', 1, d('2026-12-15T06:00:00Z'))).toBe('INV/2026-27/0001')
    expect(renderCode('INV/{fy}/{nnnn}', 1, d('2027-03-31T06:00:00Z'))).toBe('INV/2026-27/0001')
    expect(renderCode('INV/{fy}/{nnnn}', 1, d('2027-04-01T06:00:00Z'))).toBe('INV/2027-28/0001')
  })
  it('uses the India calendar date, not UTC', () => {
    expect(renderCode('{fy}', 1, d('2027-03-31T18:45:00Z'))).toBe('2027-28')
  })
  it('short year, calendar and month tokens', () => {
    expect(renderCode('X{fyy}-{yyyy}-{yy}{mm}-{nnnnn}', 7, d('2026-04-01T06:00:00Z'))).toBe('X26-27-2026-2604-00007')
    expect(renderCode('A/{nnn}', 42)).toBe('A/042')
  })
  it('century boundary pads the second year', () => {
    expect(renderCode('{fy}', 1, d('2099-06-01T06:00:00Z'))).toBe('2099-00')
  })
})

describe('templateProblem (mirror of doc_template_ok)', () => {
  it.each(['INV/{fy}/{nnnn}', 'DLR-{nnnn}', 'RA-INV-{yyyy}-{nnnn}', 'X{nnn}'])('accepts %s', (t) => {
    expect(templateProblem(t)).toBeNull()
  })
  it.each([
    ['INV/{fy}', /running number/],
    ['INV/{nnnn}/{nnn}', /only one/],
    ['INV/{xx}/{nnnn}', /isn’t a known part/],
    ['#{nnnn}', /#/],
    ['ABC{n', /running number/],
    ['{n', /Too short/],
  ])('refuses %s', (t, re) => {
    expect(templateProblem(t)).toMatch(re)
  })
  it('every default template is valid and the invoice one fits GST', () => {
    for (const k of DOC_KINDS) expect(templateProblem(k.defaultTemplate)).toBeNull()
    const inv = DOC_KINDS.find((k) => k.kind === 'invoice')!
    expect(renderCode(inv.defaultTemplate, 1).length).toBeLessThanOrEqual(GST_INVOICE_MAX)
  })
})

describe('GSTIN / PAN / state', () => {
  it('accepts published sample GSTINs', () => {
    expect(gstinProblem('27AAPFU0939F1ZV')).toBeNull()
    expect(gstinProblem('29AAGCB7383J1Z4')).toBeNull()
  })
  it('catches a typo in the last character', () => {
    expect(gstinProblem('27AAPFU0939F1ZX')).toMatch(/doesn’t match/)
    expect(gstinCheckChar('27AAPFU0939F1Z')).toBe('V')
  })
  it('catches the wrong state', () => {
    expect(gstinProblem('27AAPFU0939F1ZV', '24')).toMatch(/Maharashtra/)
  })
  it('catches bad shape', () => {
    expect(gstinProblem('24ABC')).toMatch(/15 characters/)
  })
  it('PAN shape', () => {
    expect(panProblem('AAPFU0939F')).toBeNull()
    expect(panProblem('AAPF0939F')).not.toBeNull()
  })
  it('state names, old names and case', () => {
    expect(stateCodeFor('Gujarat')).toBe('24')
    expect(stateCodeFor(' gujarat ')).toBe('24')
    expect(stateCodeFor('Orissa')).toBe('21')
    expect(stateCodeFor('Atlantis')).toBeNull()
  })
})

describe('company settings parse', () => {
  it('blank fields saved as null do not throw away the rest of the settings', () => {
    const { settings, warnings } = parseTenantSettings({
      field: { auto_approve_threshold_rupees: 900 },
      codes: { invoice: 'AC/{fy}/{nnnn}' },
      company: { name: 'Acme', phone: null, email: null },
    })
    expect(warnings).toEqual([])
    expect(settings.field.auto_approve_threshold_rupees).toBe(900)
    expect(settings.codes.invoice).toBe('AC/{fy}/{nnnn}')
    expect(settings.company.name).toBe('Acme')
  })
})
