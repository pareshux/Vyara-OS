'use server'

/**
 * lib/actions/imports.ts — STAB-14 / PLAT-025: import lists from Excel or CSV.
 * Capability: Platform (data import).
 *
 * The browser uploads the file to storage (<company>/import/<user>/…); these
 * actions read it there, work out every row (lib/import/plan.ts), and on
 * confirm run the same plan again and hand it to stab14_apply(), which writes
 * it in one transaction. Owners and managers only; undo is owner-only.
 */
import { revalidatePath } from 'next/cache'
import { createClient } from '@/lib/supabase/server'
import { createTrustedClient } from '@/lib/supabase/trusted'
import { autoMap, kindDef, MAX_BYTES, MAX_ROWS, type ImportKind } from '@/lib/import/kinds'
import { readWorkbook } from '@/lib/import/read'
import { buildPlan, type PlanRow, type RowStatus } from '@/lib/import/plan'

const BUCKET = 'ai-uploads'

async function actor() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return null
  const { data: p } = await supabase.from('user_profile').select('tenant_id, role, is_active').eq('id', user.id).single()
  if (!p || !p.is_active || (p.role !== 'admin' && p.role !== 'manager')) return null
  return { userId: user.id, tenantId: p.tenant_id as string, role: p.role as string }
}

export type Preview = {
  kind: ImportKind
  sheets: string[]
  sheet: string
  headers: string[]
  mapping: (string | null)[]
  missing: string[]
  rows: PlanRow[]
  counts: Record<RowStatus, number>
  hash: string
}

type Input = { kind: ImportKind; path: string; fileName: string; sheet?: string; mapping?: (string | null)[] }

async function load(ctx: { tenantId: string; userId: string }, input: Input) {
  const def = kindDef(input.kind)
  if (!def) return { error: 'Choose what you’re importing' }
  const prefix = `${ctx.tenantId}/import/${ctx.userId}/`
  if (!input.path.startsWith(prefix) || input.path.includes('..')) return { error: 'Upload the file again' }
  const { data: blob, error } = await createTrustedClient().storage.from(BUCKET).download(input.path)
  if (error || !blob) return { error: 'The file did not finish uploading. Try again.' }
  if (blob.size > MAX_BYTES) return { error: 'The file is over 5 MB — split it into smaller files.' }
  const wb = await readWorkbook(Buffer.from(await blob.arrayBuffer()), input.fileName)
  if ('error' in wb) return wb
  const sheet = wb.sheets.find((s) => s.name === input.sheet) ?? wb.sheets.find((s) => s.rows.length > 0) ?? wb.sheets[0]
  if (sheet.rows.length < 2) return { error: `"${sheet.name}" has no rows under the headings.` }
  const headers = sheet.rows[0].map((h) => h.trim())
  const width = Math.max(...sheet.rows.map((r) => r.length))
  while (headers.length < width) headers.push('')
  const data = sheet.rows.slice(1)
  if (data.length > MAX_ROWS) return { error: `This sheet has ${data.length.toLocaleString('en-IN')} rows; the limit is ${MAX_ROWS.toLocaleString('en-IN')}. Split the file.` }
  const keys = new Set(def.fields.map((f) => f.key))
  let mapping = input.mapping && input.mapping.length === headers.length
    ? input.mapping.map((m) => (m && keys.has(m) ? m : null))
    : autoMap(input.kind, headers)
  // A field mapped twice keeps its first column.
  const used = new Set<string>()
  mapping = mapping.map((m) => { if (!m || used.has(m)) return null; used.add(m); return m })
  const missing = def.fields.filter((f) => f.required && !mapping.includes(f.key)).map((f) => f.label)
  return { def, sheets: wb.sheets.map((s) => s.name), sheet: sheet.name, headers, data, rowNos: sheet.rowNos.slice(1), mapping, missing }
}

export async function previewImport(input: Input): Promise<Preview | { error: string }> {
  const ctx = await actor()
  if (!ctx) return { error: 'Only owners and managers can import' }
  const l = await load(ctx, input)
  if ('error' in l) return { error: l.error as string }
  try {
    const plan = await buildPlan(ctx, input.kind, l.mapping, l.data, l.rowNos)
    return { kind: input.kind, sheets: l.sheets, sheet: l.sheet, headers: l.headers, mapping: l.mapping, missing: l.missing, rows: plan.rows, counts: plan.counts, hash: plan.hash }
  } catch (e) {
    return { error: e instanceof Error ? e.message : 'Could not read the file' }
  }
}

export async function confirmImport(input: Input & { hash: string }): Promise<
  { importId: string; added: number; updated: number; problems: number } | { changed: Preview } | { error: string }
> {
  const ctx = await actor()
  if (!ctx) return { error: 'Only owners and managers can import' }
  const l = await load(ctx, input)
  if ('error' in l) return { error: l.error as string }
  if (l.missing.length) return { error: `Match a column to: ${l.missing.join(', ')}` }
  const plan = await buildPlan(ctx, input.kind, l.mapping, l.data, l.rowNos)
  const preview = (): Preview => ({ kind: input.kind, sheets: l.sheets, sheet: l.sheet, headers: l.headers, mapping: l.mapping, missing: l.missing, rows: plan.rows, counts: plan.counts, hash: plan.hash })
  // Something changed since the preview (another import, someone editing): show the new preview instead.
  if (plan.hash !== input.hash) return { changed: preview() }
  if (plan.ops.length === 0) return { error: 'Nothing to add or change — every row is the same or has a problem.' }
  const { data, error } = await createTrustedClient().rpc('stab14_apply', {
    p_actor: ctx.userId,
    p_import: { kind: input.kind, file_name: input.fileName.slice(0, 200), file_path: input.path, counts: plan.counts },
    p_ops: plan.ops,
  })
  if (error) {
    if (/STALE/.test(error.message)) {
      const again = await buildPlan(ctx, input.kind, l.mapping, l.data, l.rowNos)
      return { changed: { ...preview(), rows: again.rows, counts: again.counts, hash: again.hash } }
    }
    const row = error.message.match(/Row (\d+)/)
    return { error: row ? `Nothing was imported — row ${row[1]}: ${error.message.replace(/^.*?Row \d+:\s*/, '')}` : `Nothing was imported: ${error.message}` }
  }
  const res = data as { import_id: string; added: number; updated: number }
  for (const p of ['/firms', '/contacts', '/inventory', '/leads', '/invoices', '/collections', '/admin/import']) revalidatePath(p)
  return { importId: res.import_id, added: res.added, updated: res.updated, problems: plan.counts.problem }
}

export type ImportRecord = {
  id: string; kind: ImportKind; file_name: string; created_at: string; created_by_name: string
  counts: Record<string, number>; status: 'done' | 'undone' | 'partly_undone'
  undone_at: string | null; undo_report: { undone: number; kept: { row: number | null; why: string }[] } | null
  can_undo: boolean
}

export async function listImports(): Promise<{ imports: ImportRecord[]; isOwner: boolean } | { error: string }> {
  const ctx = await actor()
  if (!ctx) return { error: 'Only owners and managers can import' }
  const trusted = createTrustedClient()
  const { data } = await trusted.from('data_import')
    .select('id, kind, file_name, created_at, counts, status, undone_at, undo_report, created_by, who:created_by(full_name)')
    .eq('tenant_id', ctx.tenantId).order('created_at', { ascending: false }).limit(50)
  const weekAgo = Date.now() - 7 * 86_400_000
  void cleanupOldFiles(ctx.tenantId)
  return {
    isOwner: ctx.role === 'admin',
    imports: (data ?? []).map((d) => {
      const who = (Array.isArray(d.who) ? d.who[0] : d.who) as { full_name?: string } | null
      return {
        id: d.id, kind: d.kind as ImportKind, file_name: d.file_name, created_at: d.created_at,
        created_by_name: who?.full_name ?? 'Someone', counts: (d.counts ?? {}) as Record<string, number>,
        status: d.status as ImportRecord['status'], undone_at: d.undone_at,
        undo_report: d.undo_report as ImportRecord['undo_report'],
        can_undo: ctx.role === 'admin' && d.status === 'done' && new Date(d.created_at).getTime() > weekAgo,
      }
    }),
  }
}

export async function undoImport(id: string): Promise<{ undone: number; kept: { row: number | null; why: string }[] } | { error: string }> {
  const ctx = await actor()
  if (!ctx) return { error: 'Only owners and managers can import' }
  if (ctx.role !== 'admin') return { error: 'Only an owner can undo an import' }
  const { data, error } = await createTrustedClient().rpc('stab14_undo', { p_actor: ctx.userId, p_import: id })
  if (error) return { error: error.message.replace(/^.*?ERROR:\s*/, '') }
  for (const p of ['/firms', '/contacts', '/inventory', '/leads', '/invoices', '/collections', '/admin/import']) revalidatePath(p)
  return data as { undone: number; kept: { row: number | null; why: string }[] }
}

/** Uploaded files are kept 30 days (named <timestamp>-<name>), then removed. Best effort. */
async function cleanupOldFiles(tenantId: string) {
  try {
    const trusted = createTrustedClient()
    const cutoff = Date.now() - 30 * 86_400_000
    const { data: folders } = await trusted.storage.from(BUCKET).list(`${tenantId}/import`, { limit: 200 })
    for (const f of folders ?? []) {
      const { data: files } = await trusted.storage.from(BUCKET).list(`${tenantId}/import/${f.name}`, { limit: 500 })
      const old = (files ?? []).filter((x) => { const t = Number(x.name.split('-')[0]); return Number.isFinite(t) && t < cutoff })
        .map((x) => `${tenantId}/import/${f.name}/${x.name}`)
      if (old.length) await trusted.storage.from(BUCKET).remove(old)
    }
  } catch { /* best effort */ }
}
