/**
 * Pipeline stage helpers — one rule set for every screen that lists stages.
 * Capability: Platform (pipelines) · STAB-10.
 *
 * - A company's own stages win over shared system stages for the same
 *   pipeline (after 0088 only dealer/active is shared).
 * - Retired stages (is_active = false) are left out, except the one a
 *   project is sitting on, so its position still shows.
 *
 * Plain module (no 'use server').
 */

export type StageLike = {
  id: string
  tenant_id?: string | null
  segment: string
  is_active?: boolean | null
}

/** Keep the company's own stages for each pipeline; system stages only where it has none. */
export function preferOwnStages<T extends StageLike>(rows: T[]): T[] {
  const ownSegments = new Set(rows.filter((r) => r.tenant_id).map((r) => r.segment))
  return rows.filter((r) => r.tenant_id || !ownSegments.has(r.segment))
}

/** Drop retired stages, keeping any in `keep` (e.g. a project's current stage). */
export function activeStages<T extends StageLike>(rows: T[], keep: Iterable<string | null | undefined> = []): T[] {
  const k = new Set([...keep].filter(Boolean) as string[])
  return rows.filter((r) => r.is_active !== false || k.has(r.id))
}

/** Both rules together. */
export function visibleStages<T extends StageLike>(rows: T[], keep: Iterable<string | null | undefined> = []): T[] {
  return activeStages(preferOwnStages(rows), keep)
}
