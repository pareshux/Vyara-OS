/**
 * lib/read-models/escalation.ts — STAB-16: open escalations for items, read
 * through the login's own rules (company-wide read). Capability: Platform.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { describeEscalation, type EscalationRow } from '@/lib/escalation/describe'

const SELECT = 'item_id, item_type, level, target_at, holder_ids, manager_id, holder_notified_at, manager_notified_at, owner_notified_at, last_to, last_at'

/** item id → line (only items past their target). Uses the highest step when an item has several. */
export async function escalationLines(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: SupabaseClient<any, any, any>,
  itemIds: string[],
  types?: string[],
): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  if (!itemIds.length) return out
  let q = supabase.from('escalation').select(SELECT).is('closed_at', null).gte('level', 1).in('item_id', itemIds.slice(0, 500))
  if (types?.length) q = q.in('item_type', types)
  const { data } = await q
  const rows = (data ?? []) as EscalationRow[]
  if (!rows.length) return out
  const ids = [...new Set(rows.flatMap((r) => [...r.holder_ids, ...r.last_to, ...(r.manager_id ? [r.manager_id] : [])]))]
  const { data: people } = await supabase.from('user_profile').select('id, full_name').in('id', ids)
  const names = new Map((people ?? []).map((p) => [p.id as string, (p.full_name as string) ?? '']))
  const best = new Map<string, EscalationRow>()
  for (const r of rows) {
    const cur = best.get(r.item_id)
    if (!cur || r.level > cur.level) best.set(r.item_id, r)
  }
  for (const [id, r] of best) {
    const line = describeEscalation(r, names)
    if (line) out.set(id, line)
  }
  return out
}
