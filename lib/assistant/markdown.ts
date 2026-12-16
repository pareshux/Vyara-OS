/**
 * A tiny markdown reader for assistant answers (INT-009): paragraphs, bullet
 * and numbered lists, simple tables and **bold**. Nothing else is
 * interpreted (no links, no HTML) — answers render as plain text otherwise.
 * Pure; safe on server and client.
 */
export type Inline = { text: string; bold: boolean }[]
export type Block =
  | { type: 'p'; inline: Inline }
  | { type: 'ul'; items: Inline[] }
  | { type: 'ol'; items: Inline[] }
  | { type: 'table'; head: Inline[]; rows: Inline[][] }

export function inline(text: string): Inline {
  const out: Inline = []
  const parts = text.split('**')
  // An unmatched ** is shown as typed.
  if (parts.length % 2 === 0) return [{ text: text.replace(/`/g, ''), bold: false }]
  parts.forEach((p, i) => { if (p) out.push({ text: p.replace(/`/g, ''), bold: i % 2 === 1 }) })
  return out
}

const cells = (line: string) => line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim())
const isDivider = (line: string) => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(line)

export function parseAnswer(text: string): Block[] {
  const lines = text.replace(/\r/g, '').split('\n')
  const blocks: Block[] = []
  let para: string[] = []
  const flush = () => { if (para.length) { blocks.push({ type: 'p', inline: inline(para.join(' ')) }); para = [] } }
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const t = line.trim()
    if (!t) { flush(); continue }
    if (/^#{1,6}\s+/.test(t)) { flush(); blocks.push({ type: 'p', inline: [{ text: t.replace(/^#{1,6}\s+/, ''), bold: true }] }); continue }
    if (t.startsWith('|') && i + 1 < lines.length && isDivider(lines[i + 1])) {
      flush()
      const head = cells(t).map(inline)
      const rows: Inline[][] = []
      i += 2
      while (i < lines.length && lines[i].trim().startsWith('|')) { rows.push(cells(lines[i]).map(inline)); i++ }
      i--
      blocks.push({ type: 'table', head, rows })
      continue
    }
    const ul = /^[-*•]\s+(.*)$/.exec(t)
    const ol = /^\d+[.)]\s+(.*)$/.exec(t)
    if (ul || ol) {
      flush()
      const type = ul ? 'ul' : 'ol'
      const prev = blocks[blocks.length - 1]
      const item = inline((ul ?? ol)![1])
      if (prev && prev.type === type) prev.items.push(item)
      else blocks.push({ type, items: [item] } as Block)
      continue
    }
    para.push(t)
  }
  flush()
  return blocks
}
