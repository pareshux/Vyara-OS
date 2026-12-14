// Capability: Finance (collections)
// Server-side helper (STAB-04d, BIL-16). Deliberately NOT in a 'use server'
// module: exported functions there become browser-callable actions.
import type { createTrustedClient } from '@/lib/supabase/trusted'

/** Close the open collection for an invoice (stage + closed_at + history). */
export async function closeCollectionForInvoice(
  trusted: ReturnType<typeof createTrustedClient>,
  tenantId: string,
  invoiceId: string,
  stageKey: 'paid' | 'written_off',
  actorId: string,
  remark: string,
): Promise<void> {
  const { data: stage } = await trusted
    .from('collection_stage')
    .select('id')
    .is('tenant_id', null)
    .eq('stage_key', stageKey)
    .maybeSingle()
  const { data: open } = await trusted
    .from('collection')
    .select('id, current_stage_id')
    .eq('tenant_id', tenantId)
    .eq('invoice_id', invoiceId)
    .is('closed_at', null)
  const nowIso = new Date().toISOString()
  for (const c of open ?? []) {
    await trusted
      .from('collection')
      .update({ current_stage_id: stage?.id ?? c.current_stage_id, closed_at: nowIso, updated_at: nowIso, updated_by: actorId })
      .eq('id', c.id)
      .eq('tenant_id', tenantId)
    if (stage?.id && stage.id !== c.current_stage_id) {
      await trusted.from('collection_stage_history').insert({
        tenant_id: tenantId,
        collection_id: c.id,
        from_stage_id: c.current_stage_id,
        to_stage_id: stage.id,
        actor_id: actorId,
        remark,
      })
    }
  }
}

/**
 * STAB-08 (BIL-15): open the collection for an invoice when it is issued.
 * Drafts don't get one any more. Does nothing if a live one already exists
 * (the invoice.synced job does the same check, so both may run safely).
 */
export async function openCollectionForInvoice(
  trusted: ReturnType<typeof createTrustedClient>,
  tenantId: string,
  invoiceId: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const { data: rows } = await trusted
    .from('collection')
    .select('id, deleted_at')
    .eq('tenant_id', tenantId)
    .eq('invoice_id', invoiceId)
  if ((rows ?? []).some((r) => r.deleted_at === null)) return { ok: true }
  const { data: due } = await trusted
    .from('collection_stage')
    .select('id')
    .is('tenant_id', null)
    .eq('stage_key', 'due')
    .maybeSingle()
  if (!due) return { ok: false, error: 'Collection stage "due" is missing' }
  const nowIso = new Date().toISOString()
  // One collection per invoice: a draft's collection set aside earlier
  // (migration 0086) is brought back rather than duplicated.
  const setAside = (rows ?? [])[0]
  const { error } = setAside
    ? await trusted.from('collection')
        .update({ deleted_at: null, closed_at: null, current_stage_id: due.id, last_dunning_at: null, updated_at: nowIso })
        .eq('id', setAside.id)
    : await trusted.from('collection').insert({ tenant_id: tenantId, invoice_id: invoiceId, current_stage_id: due.id })
  return error ? { ok: false, error: error.message } : { ok: true }
}
