/**
 * lib/import/read.ts — STAB-14: read an uploaded .xlsx or .csv into rows of text.
 * Capability: Platform (data import). Server only (exceljs).
 *
 * Every cell comes back as the text a person sees: dates as YYYY-MM-DD,
 * numbers without exponents or thousands separators, formulas as their
 * result, rich text joined. Codes keep leading zeros because Excel stores
 * them as text when typed that way.
 */
import ExcelJS from 'exceljs'
import { parseCsvWithLines } from './csv'

/** rowNos[i] = the spreadsheet row number of rows[i] (blank rows are skipped). */
export type Sheet = { name: string; rows: string[][]; rowNos: number[] }

function cellText(v: ExcelJS.CellValue): string {
  if (v === null || v === undefined) return ''
  if (v instanceof Date) {
    // Excel dates carry no time zone; exceljs reads them as UTC midnight.
    return v.toISOString().slice(0, 10)
  }
  if (typeof v === 'number') {
    if (Number.isInteger(v)) return BigInt(Math.round(v)).toString()
    return String(Math.round(v * 1e6) / 1e6)
  }
  if (typeof v === 'boolean') return v ? 'Yes' : 'No'
  if (typeof v === 'string') return v
  if (typeof v === 'object') {
    if ('result' in v) return cellText((v as ExcelJS.CellFormulaValue).result as ExcelJS.CellValue)
    if ('richText' in v) return (v as ExcelJS.CellRichTextValue).richText.map((r) => r.text).join('')
    if ('text' in v) return String((v as ExcelJS.CellHyperlinkValue).text ?? '')
    if ('error' in v) return ''
  }
  return String(v)
}

export async function readWorkbook(buf: Buffer, fileName: string): Promise<{ sheets: Sheet[] } | { error: string }> {
  const lower = fileName.toLowerCase()
  if (lower.endsWith('.csv') || lower.endsWith('.txt')) {
    const { rows, lines } = parseCsvWithLines(buf.toString('utf8'))
    return { sheets: [{ name: 'CSV', rows, rowNos: lines }] }
  }
  if (!lower.endsWith('.xlsx')) {
    return { error: lower.endsWith('.xls') ? 'Old .xls files aren’t supported — save as .xlsx or CSV in Excel.' : 'Upload an Excel (.xlsx) or CSV file.' }
  }
  const wb = new ExcelJS.Workbook()
  try {
    await wb.xlsx.load(buf as unknown as ArrayBuffer)
  } catch {
    return { error: 'This file couldn’t be read as an Excel workbook. Save it again as .xlsx or CSV.' }
  }
  const sheets: Sheet[] = []
  wb.eachSheet((ws) => {
    if (ws.state && ws.state !== 'visible') return
    const rows: string[][] = []
    const rowNos: number[] = []
    ws.eachRow({ includeEmpty: false }, (row, rowNumber) => {
      const cells: string[] = []
      const n = row.cellCount
      for (let c = 1; c <= n; c++) cells.push(cellText(row.getCell(c).value).trim())
      if (cells.some((x) => x !== '')) { rows.push(cells); rowNos.push(rowNumber) }
    })
    sheets.push({ name: ws.name, rows, rowNos })
  })
  if (sheets.length === 0) return { error: 'The workbook has no visible sheets.' }
  return { sheets }
}
