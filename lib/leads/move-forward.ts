/**
 * lib/leads/move-forward.ts — STAB-17b.
 * Capability: Relationship (leads).
 *
 * Moves a lead forward to a stage when something happens that obviously
 * means it got there — a first call or visit (→ Contacted), a quote sent
 * (→ Quoted). Never moves a lead backwards, and never into Won or Lost
 * (those have their own actions). Not a server action: callers pass their
 * own client, so the person's access rules apply.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

export async function moveLeadForward(
  supabase: SupabaseClient,
  opts: { tenantId: string; userId: string; leadId: string; toKey: string; remark: string },
): Promise<string | null> {
  const { data: lead } = await supabase.from('lead')
    .select('id, current_stage_id, stage:current_stage_id(order_index, is_won, is_lost)')
    .eq('id', opts.leadId).maybeSingle()
  if (!lead) return null
  const cur = (Array.isArray(lead.stage) ? lead.stage[0] : lead.stage) as { order_index: number; is_won: boolean; is_lost: boolean } | null
  if (!cur || cur.is_won || cur.is_lost) return null
  const { data: target } = await supabase.from('lead_stage')
    .select('id, label, order_index, is_won, is_lost')
    .eq('stage_key', opts.toKey)
    .or(`tenant_id.eq.${opts.tenantId},tenant_id.is.null`)
    .order('tenant_id', { ascending: true, nullsFirst: false })
    .limit(1).maybeSingle()
  if (!target || target.is_won || target.is_lost || Number(target.order_index) <= Number(cur.order_index)) return null

  const nowIso = new Date().toISOString()
  const { error } = await supabase.from('lead')
    .update({ current_stage_id: target.id, last_activity_at: nowIso, updated_at: nowIso, updated_by: opts.userId })
    .eq('id', opts.leadId)
  if (error) return null
  await supabase.from('lead_stage_history').insert({
    tenant_id: opts.tenantId, lead_id: opts.leadId, from_stage_id: lead.current_stage_id,
    to_stage_id: target.id, actor_id: opts.userId, remark: opts.remark,
  })
  await supabase.from('activity').insert({
    tenant_id: opts.tenantId, entity_type: 'lead', entity_id: opts.leadId, project_id: null,
    type: 'stage_changed', actor_id: opts.userId,
    content: { note: `Stage moved to ${target.label}`, remark: opts.remark },
  })
  return target.label as string
}
