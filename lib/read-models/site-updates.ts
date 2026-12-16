// Capability: Revenue (projects) + Field Operations — STAB-22.
//
// What the team posted: updates and photos on project stages, files,
// blocked / unblocked / done, and site visits (with their photos), across
// every project, newest first. One assembled object for the Site updates
// page and the Dashboard's "Today from site".
import { requestClient } from '@/lib/supabase/request'
import { signImages } from '@/lib/attachments/sign'
import { captureError } from '@/lib/observability/capture'
import { BLOCK_REASON_LABEL, type BlockReason } from '@/lib/stage-work/rules'

export type UpdateKind = 'update' | 'photo' | 'file' | 'visit' | 'blocked' | 'unblocked' | 'done' | 'report'

export type SiteUpdate = {
  id: string
  at: string
  kind: UpdateKind
  who: { id: string | null; name: string | null }
  project: { id: string; name: string } | null
  /** For a visit that isn't on a project: the lead, customer or dealer visited. */
  subject: string | null
  context: string | null
  text: string | null
  photos: Array<{ id: string; url: string }>
  files: Array<{ id: string; title: string | null }>
  href: string | null
}

export type SiteUpdates = {
  items: SiteUpdate[]
  /** Who posted what in the range (for the people chips). */
  people: Array<{ id: string; name: string; updates: number; photos: number; visits: number }>
  projects: Array<{ id: string; name: string }>
  truncated: boolean
}

const one = <T,>(v: T | T[] | null | undefined): T | null => (Array.isArray(v) ? v[0] ?? null : v ?? null)

/**
 * @param from / to  ISO instants (inclusive / exclusive)
 */
export async function getSiteUpdates(opts: { from: string; to: string; userId?: string | null; projectId?: string | null; limit?: number }): Promise<SiteUpdates> {
  const supabase = await requestClient()
  const limit = opts.limit ?? 400

  let evQ = supabase.from('project_stage_event')
    .select('id, project_id, work_id, kind, stage_label, substage_label, to_status, from_status, block_reason, waiting_on, note, attachment_id, actor_id, actor_name, occurred_at, project:project_id(id, name, deleted_at)')
    .in('kind', ['note', 'file', 'status'])
    .gte('occurred_at', opts.from).lt('occurred_at', opts.to)
    .order('occurred_at', { ascending: false }).limit(limit)
  if (opts.userId) evQ = evQ.eq('actor_id', opts.userId)
  if (opts.projectId) evQ = evQ.eq('project_id', opts.projectId)

  let vQ = supabase.from('field_visit')
    .select(`id, user_id, visited_at, notes_text, location_label, project_id,
      project:project_id(id, name), lead:lead_id(title), firm:firm_id(name), dealer:dealer_id(firm:firm_id(name)),
      purpose:visit_purpose_id(label)`)
    .eq('state', 'completed').is('deleted_at', null)
    .gte('visited_at', opts.from).lt('visited_at', opts.to)
    .order('visited_at', { ascending: false }).limit(limit)
  if (opts.userId) vQ = vQ.eq('user_id', opts.userId)
  if (opts.projectId) vQ = vQ.eq('project_id', opts.projectId)

  // STAB-24: daily site reports, by when they were sent.
  let rQ = supabase.from('site_report')
    .select('id, project_id, report_date, reporter_id, reporter_name, work_done, people_on_site, holdup, photo_ids, updated_at, project:project_id(id, name, deleted_at)')
    .gte('updated_at', opts.from).lt('updated_at', opts.to)
    .order('updated_at', { ascending: false }).limit(limit)
  if (opts.userId) rQ = rQ.eq('reporter_id', opts.userId)
  if (opts.projectId) rQ = rQ.eq('project_id', opts.projectId)

  const [{ data: evs, error: evErr }, { data: visits, error: vErr }, { data: reps, error: rErr }] = await Promise.all([evQ, vQ, rQ])
  if (rErr) captureError(rErr, { action_name: 'getSiteUpdates.reports' })
  type Rp = { id: string; project_id: string; report_date: string; reporter_id: string; reporter_name: string | null; work_done: string;
    people_on_site: number | null; holdup: string | null; photo_ids: string[] | null; updated_at: string; project: unknown }
  const reportRows = ((reps ?? []) as Rp[]).filter((r) => { const p = one(r.project as { deleted_at: string | null } | null); return !!p && !p.deleted_at })
  // A broken query must show up in the logs, not as an empty feed.
  if (evErr) captureError(evErr, { action_name: 'getSiteUpdates.events' })
  if (vErr) captureError(vErr, { action_name: 'getSiteUpdates.visits' })

  type Ev = { id: string; project_id: string; work_id: string | null; kind: string; stage_label: string | null; substage_label: string | null;
    to_status: string | null; from_status: string | null; block_reason: string | null; waiting_on: string | null; note: string | null;
    attachment_id: string | null; actor_id: string | null; actor_name: string | null; occurred_at: string; project: unknown }
  type Vi = { id: string; user_id: string; visited_at: string; notes_text: string | null; location_label: string | null; project_id: string | null;
    project: unknown; lead: unknown; firm: unknown; dealer: unknown; purpose: unknown }
  const events = ((evs ?? []) as Ev[]).filter((e) => {
    const p = one(e.project as { deleted_at: string | null } | null)
    if (!p || p.deleted_at) return false
    if (e.kind !== 'status') return true
    return e.to_status === 'blocked' || e.from_status === 'blocked' || e.to_status === 'done'
  })
  const visitRows = (visits ?? []) as Vi[]

  // Files for stage events, photos for visits, people's names.
  const attIds = [...events.map((e) => e.attachment_id).filter((x): x is string => !!x), ...reportRows.flatMap((r) => r.photo_ids ?? [])]
  const visitIds = visitRows.map((v) => v.id)
  const userIds = [...new Set(visitRows.map((v) => v.user_id))]
  const [{ data: atts }, { data: vatts }, { data: people }] = await Promise.all([
    attIds.length ? supabase.from('attachment').select('id, title, kind, mime_type, storage_path').in('id', attIds).is('deleted_at', null)
      : Promise.resolve({ data: [] }),
    visitIds.length ? supabase.from('attachment').select('id, entity_id, title, kind, mime_type, storage_path')
      .eq('entity_type', 'field_visit').in('entity_id', visitIds).is('deleted_at', null).order('created_at')
      : Promise.resolve({ data: [] }),
    userIds.length ? supabase.from('user_profile').select('id, full_name').in('id', userIds) : Promise.resolve({ data: [] }),
  ])
  type A = { id: string; entity_id?: string; title: string | null; kind: string; mime_type: string; storage_path: string }
  const allAtts = [...((atts ?? []) as A[]), ...((vatts ?? []) as A[])]
  const urls = await signImages(supabase, allAtts)
  const attById = new Map(allAtts.map((a) => [a.id, a]))
  const nameOf = new Map((people ?? []).map((p) => [p.id as string, p.full_name as string]))

  const items: SiteUpdate[] = []
  for (const e of events) {
    const p = one(e.project as { id: string; name: string } | null)!
    const context = e.substage_label ? `${e.stage_label} · ${e.substage_label}` : e.stage_label
    const base = { at: e.occurred_at, who: { id: e.actor_id, name: e.actor_name }, project: { id: p.id, name: p.name }, subject: null,
      context, photos: [] as SiteUpdate['photos'], files: [] as SiteUpdate['files'], href: `/projects/${p.id}` }
    if (e.kind === 'note') { items.push({ ...base, id: `e-${e.id}`, kind: 'update', text: e.note }); continue }
    if (e.kind === 'file') {
      const a = e.attachment_id ? attById.get(e.attachment_id) : null
      if (!a) continue
      const url = urls.get(a.id)
      items.push({ ...base, id: `e-${e.id}`, kind: url ? 'photo' : 'file', text: null,
        photos: url ? [{ id: a.id, url }] : [], files: url ? [] : [{ id: a.id, title: a.title }] })
      continue
    }
    if (e.to_status === 'blocked') {
      const why = e.waiting_on ? `Waiting on ${e.waiting_on}` : BLOCK_REASON_LABEL[e.block_reason as BlockReason] ?? 'Blocked'
      items.push({ ...base, id: `e-${e.id}`, kind: 'blocked', text: e.note ? `${why}: ${e.note}` : why })
    } else if (e.from_status === 'blocked') {
      items.push({ ...base, id: `e-${e.id}`, kind: 'unblocked', text: e.note })
    } else {
      items.push({ ...base, id: `e-${e.id}`, kind: 'done', text: e.note })
    }
  }
  for (const v of visitRows) {
    const p = one(v.project as { id: string; name: string } | null)
    const subject = p ? null : one(v.lead as { title: string } | null)?.title ?? one(v.firm as { name: string } | null)?.name
      ?? one(one(v.dealer as { firm: unknown } | null)?.firm as { name: string } | null)?.name ?? null
    const photos = ((vatts ?? []) as A[]).filter((a) => a.entity_id === v.id && urls.has(a.id)).map((a) => ({ id: a.id, url: urls.get(a.id)! }))
    const files = ((vatts ?? []) as A[]).filter((a) => a.entity_id === v.id && !urls.has(a.id)).map((a) => ({ id: a.id, title: a.title }))
    const purpose = one(v.purpose as { label: string } | null)?.label ?? null
    items.push({ id: `v-${v.id}`, at: v.visited_at, kind: 'visit', who: { id: v.user_id, name: nameOf.get(v.user_id) ?? null },
      project: p ? { id: p.id, name: p.name } : null, subject,
      context: [purpose, v.location_label].filter(Boolean).join(' · ') || null,
      text: v.notes_text, photos, files, href: `/field/visits/${v.id}` })
  }
  for (const r of reportRows) {
    const p = one(r.project as { id: string; name: string } | null)!
    const photos = (r.photo_ids ?? []).filter((id) => urls.has(id)).map((id) => ({ id, url: urls.get(id)! }))
    items.push({ id: `r-${r.id}`, at: r.updated_at, kind: 'report', who: { id: r.reporter_id, name: r.reporter_name },
      project: { id: p.id, name: p.name }, subject: null,
      context: r.people_on_site != null ? `${r.people_on_site} on site` : null,
      text: r.holdup ? `${r.work_done}\nHold-up: ${r.holdup}` : r.work_done, photos, files: [], href: `/sites/${p.id}?day=${r.report_date}` })
  }
  items.sort((a, b) => b.at.localeCompare(a.at))

  // Photos posted by the same person on the same project within 15 minutes of
  // an update (or of each other) go with it, so a post reads as one item.
  const merged: SiteUpdate[] = []
  for (const it of items) {
    const prev = merged[merged.length - 1]
    if (prev && (it.kind === 'photo' || it.kind === 'file') && (prev.kind === 'update' || prev.kind === 'photo' || prev.kind === 'file')
        && prev.who.id === it.who.id && prev.project?.id === it.project?.id && prev.context === it.context
        && Math.abs(new Date(prev.at).getTime() - new Date(it.at).getTime()) < 15 * 60_000) {
      prev.photos.push(...it.photos); prev.files.push(...it.files); continue
    }
    if (prev && it.kind === 'update' && (prev.kind === 'photo' || prev.kind === 'file') && !prev.text
        && prev.who.id === it.who.id && prev.project?.id === it.project?.id && prev.context === it.context
        && Math.abs(new Date(prev.at).getTime() - new Date(it.at).getTime()) < 15 * 60_000) {
      prev.kind = 'update'; prev.text = it.text; continue
    }
    merged.push({ ...it, photos: [...it.photos], files: [...it.files] })
  }

  const byPerson = new Map<string, { id: string; name: string; updates: number; photos: number; visits: number }>()
  const projects = new Map<string, string>()
  for (const it of merged) {
    if (it.project) projects.set(it.project.id, it.project.name)
    if (!it.who.id) continue
    const p = byPerson.get(it.who.id) ?? { id: it.who.id, name: it.who.name ?? 'Someone', updates: 0, photos: 0, visits: 0 }
    if (it.kind === 'visit') p.visits++
    else p.updates++
    p.photos += it.photos.length
    byPerson.set(it.who.id, p)
  }
  return {
    items: merged,
    people: [...byPerson.values()].sort((a, b) => (b.updates + b.visits) - (a.updates + a.visits)),
    projects: [...projects].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name)),
    truncated: (evs ?? []).length >= limit || visitRows.length >= limit || reportRows.length >= limit,
  }
}
