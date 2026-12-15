// STAB-14: spreadsheet values, CSV reading, column matching, Excel reading.
import { describe, expect, it } from 'vitest'
import ExcelJS from 'exceljs'
import { csvLine, headerKey, isClear, parseAmount, parseBool, parseDate, parseEmail, safeCell, text } from '@/lib/import/values'
import { parseCsv, parseCsvWithLines } from '@/lib/import/csv'
import { autoMap, KINDS } from '@/lib/import/kinds'
import { readWorkbook } from '@/lib/import/read'

describe('values', () => {
  it('reads Indian dates day-first and refuses impossible ones', () => {
    expect(parseDate('05/12/2026')).toEqual({ ok: true, value: '2026-12-05' })
    expect(parseDate('5-12-26')).toEqual({ ok: true, value: '2026-12-05' })
    expect(parseDate('15 Dec 2026')).toEqual({ ok: true, value: '2026-12-15' })
    expect(parseDate('15-Sept-2026')).toEqual({ ok: true, value: '2026-09-15' })
    expect(parseDate('2026-12-15')).toEqual({ ok: true, value: '2026-12-15' })
    expect(parseDate('12/31/2026')).toEqual({ ok: false })
    expect(parseDate('31/02/2026')).toEqual({ ok: false })
    expect(parseDate('soon')).toEqual({ ok: false })
  })
  it('reads amounts with ₹ and Indian commas, refuses words', () => {
    expect(parseAmount('₹1,25,000.50')).toEqual({ ok: true, value: 125000.5 })
    expect(parseAmount('Rs. 360')).toEqual({ ok: true, value: 360 })
    expect(parseAmount('1.5 lakh')).toEqual({ ok: false })
  })
  it('blank leaves, dash clears', () => {
    expect(isClear('-')).toBe(true)
    expect(isClear('–')).toBe(true)
    expect(text('  -  ')).toBeNull()
    expect(text('  Shah   Builders ')).toBe('Shah Builders')
  })
  it('booleans and emails', () => {
    expect(parseBool('Yes')).toBe(true)
    expect(parseBool('retired')).toBe(false)
    expect(parseBool('maybe')).toBeNull()
    expect(parseEmail(' A@B.in ')).toEqual({ ok: true, value: 'a@b.in' })
    expect(parseEmail('a@b')).toEqual({ ok: false })
  })
  it('never writes a formula into a downloaded sheet', () => {
    expect(safeCell('=HYPERLINK("x")')).toBe(`'=HYPERLINK("x")`)
    expect(safeCell('-5')).toBe(`'-5`)
    expect(csvLine(['a,b', 'say "hi"', '@x'])).toBe(`"a,b","say ""hi""",'@x`)
  })
  it('header keys ignore case, dots and "No."', () => {
    expect(headerKey('Mobile No.')).toBe(headerKey('mobile'))
    expect(headerKey('GST IN')).toBe('gstin')
  })
})

describe('csv', () => {
  it('handles BOM, semicolons, quotes with commas and line breaks, blank lines', () => {
    const t = '﻿Name;City\r\n"Shah, Sons";Surat\r\n\r\n"Line\nbreak";"Va""pi"\r\n'
    expect(parseCsv(t)).toEqual([['Name', 'City'], ['Shah, Sons', 'Surat'], ['Line\nbreak', 'Va"pi']])
  })
  it('keeps true file line numbers past blank lines and multi-line cells', () => {
    const t = 'a,b\n1,2\n\n"x\ny",3\n4,5\n'
    expect(parseCsvWithLines(t).lines).toEqual([1, 2, 4, 6])
  })
  it('tab separated', () => {
    expect(parseCsv('a\tb\n1\t2')).toEqual([['a', 'b'], ['1', '2']])
  })
})

describe('autoMap', () => {
  it('matches common headings and never maps one field twice', () => {
    const m = autoMap('firms', ['Firm Name', 'GSTIN', 'City', 'Name', 'Something else'])
    expect(m[0]).toBe('name')
    expect(m[1]).toBe('gstin')
    expect(m[2]).toBe('city')
    expect(m[3]).toBeNull()
    expect(m[4]).toBeNull()
  })
  it('every kind has at least one required field and unique keys', () => {
    for (const k of KINDS) {
      expect(k.fields.some((f) => f.required)).toBe(true)
      expect(new Set(k.fields.map((f) => f.key)).size).toBe(k.fields.length)
    }
  })
})

describe('readWorkbook', () => {
  it('reads xlsx text: dates, long numbers, leading-zero codes, formulas; skips hidden sheets', async () => {
    const wb = new ExcelJS.Workbook()
    const ws = wb.addWorksheet('Firms')
    ws.addRow(['Name', 'Since', 'Mobile', 'Code', 'Total'])
    ws.addRow(['Shah', new Date(Date.UTC(2026, 11, 15)), 919825080591, '00042', { formula: 'B1', result: 12.5 }])
    ws.addRow([])
    ws.addRow(['Patel', '', '', '', ''])
    wb.addWorksheet('Hidden', { state: 'hidden' }).addRow(['x'])
    const buf = Buffer.from(await wb.xlsx.writeBuffer())
    const r = await readWorkbook(buf, 'firms.xlsx')
    if ('error' in r) throw new Error(r.error)
    expect(r.sheets.map((s) => s.name)).toEqual(['Firms'])
    expect(r.sheets[0].rows[1]).toEqual(['Shah', '2026-12-15', '919825080591', '00042', '12.5'])
    expect(r.sheets[0].rowNos).toEqual([1, 2, 4])
  })
  it('refuses .xls and junk', async () => {
    expect(await readWorkbook(Buffer.from('x'), 'a.xls')).toHaveProperty('error')
    expect(await readWorkbook(Buffer.from('not a zip'), 'a.xlsx')).toHaveProperty('error')
  })
})

describe('autoMap prefixes', () => {
  it('reads "Lead title" as Title and "Firm GSTIN" as GSTIN without stealing exact headings', () => {
    expect(autoMap('leads', ['Lead title', 'Firm', 'Expected close date'])).toEqual(['title', 'firm', 'expected_close_at'])
    expect(autoMap('firms', ['Firm', 'Firm GSTIN'])).toEqual(['name', 'gstin'])
  })
})
