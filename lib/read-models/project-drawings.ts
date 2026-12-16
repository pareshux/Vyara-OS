// Capability: Revenue (projects) — STAB-21 drawing register + project files.
//
// One assembled object for the project's "Drawings & files" tab: every
// drawing with its revisions and history, and every other file on the
// project (stage documents, site photos) with who added it and when.
import { requestClient } from '@/lib/supabase/request'
import { signImages } from '@/lib/attachments/sign'
import { captureError } from '@/lib/observability/capture'

export type DrawingStatus = 'draft' | 'submitted' | 'approved' | 'approved_with_comments' | 'rejected'

export type FileRef = { id: string; title: string | null; mime_type: string; kind: string } | null

export type DrawingRevision = {
  id: string
  rev: string
  rev_no: number
  status: DrawingStatus
  note: string | null
  file: FileRef
  submitted_at: string | null
  submitted_to: string | null
  decided_on: string | null
  decided_by_name: string | null
  decided_by_org: string | null
  decision_note: string | null
  decision_file: FileRef
  superseded_at: string | null
  created_at: string
  created_by_name: string | null
}

export type DrawingEvent = {
  id: string
  kind: string
  rev: string | null
  note: string | null
  approver: string | null
  actor_name: string | null
  occurred_at: string
}

export type Drawing = {
  id: string
  number: string | null
  title: string
  discipline: string | null
  created_by: string | null
  current: DrawingRevision | null
  revisions: DrawingRevision[]
  events: DrawingEvent[]
}

export type ProjectFile = {
  id: string
  title: string | null
  kind: string
  mime_type: string
  created_at: string
  created_by_name: string | null
  stage_label: string | null
  source: 'stage' | 'project' | 'visit'
  /** Signed link for photos, for the thumbnail. */
  url: string | null
  /** The site visit it was taken on, when it came from one. */
  visit_id: string | null
}

export type ProjectDrawings = {
  drawings: Drawing[]
  files: ProjectFile[]
  summary: { total: number; approved: number; waiting: number; rejected: number; not_sent: number }
  /** Names people have typed for approvers before — offered as suggestions. */
  approver_names: string[]
  approver_orgs: string[]
}

type Att = { id: string; title: string | null; mime_type: string; kind: string }
const one = <T,>(v: T | T[] | null | undefined): T | null => (Array.isArray(v) ? v[0] ?? null : v ?? null)

export async function getProjectDrawings(projectId: string): Promise<ProjectDrawings> {
  const supabase = await requestClient()
  const [{ data: drs, error: drErr }, { data: evs }, { data: atts }, { data: visits }] = await Promise.all([
    supabase.from('project_drawing')
      .select(`id, number, title, discipline, created_by, created_at,
        revisions:project_drawing_revision(id, rev, rev_no, status, note, submitted_at, submitted_to, decided_on,
          decided_by_name, decided_by_org, decision_note, superseded_at, created_at, created_by,
          file:attachment!project_drawing_revision_attachment_id_fkey(id, title, mime_type, kind),
          decision_file:attachment!project_drawing_revision_decision_attachment_id_fkey(id, title, mime_type, kind))`)
      .eq('project_id', projectId).is('deleted_at', null).order('created_at'),
    supabase.from('project_drawing_event')
      .select('id, drawing_id, kind, rev, note, approver, actor_name, occurred_at')
      .eq('project_id', projectId).order('occurred_at', { ascending: false }).limit(500),
    supabase.from('attachment')
      .select('id, title, kind, mime_type, storage_path, created_at, created_by, metadata')
      .eq('entity_type', 'project').eq('entity_id', projectId).is('deleted_at', null)
      .order('created_at', { ascending: false }).limit(300),
    supabase.from('field_visit').select('id').eq('project_id', projectId).is('deleted_at', null).limit(500),
  ])

  if (drErr) captureError(drErr, { action_name: 'getProjectDrawings' })
  const visitIds = (visits ?? []).map((v) => v.id as string)
  const { data: visitAtts } = visitIds.length
    ? await supabase.from('attachment')
        .select('id, entity_id, title, kind, mime_type, storage_path, created_at, created_by, metadata')
        .eq('entity_type', 'field_visit').in('entity_id', visitIds).is('deleted_at', null)
        .order('created_at', { ascending: false }).limit(300)
    : { data: [] }

  // Names for uploaders and revision authors, and stage labels for stage files.
  type Raw = { id: string; entity_id?: string; title: string | null; kind: string; mime_type: string; storage_path: string; created_at: string; created_by: string | null; metadata: Record<string, unknown> | null }
  const allAtts = [...((atts ?? []) as Raw[]), ...((visitAtts ?? []) as Raw[])]
  const rawDrawings = (drs ?? []) as Array<{ id: string; number: string | null; title: string; discipline: string | null; created_by: string | null;
    revisions: Array<Record<string, unknown>> | null }>
  const userIds = new Set<string>()
  for (const a of allAtts) if (a.created_by) userIds.add(a.created_by)
  for (const d of rawDrawings) for (const r of d.revisions ?? []) if (r.created_by) userIds.add(r.created_by as string)
  const workIds = new Set<string>()
  for (const a of allAtts) {
    const w = (a.metadata?.stage_work_id ?? a.metadata?.work_id) as string | undefined
    if (typeof w === 'string') workIds.add(w)
  }
  const visitAttIds = new Set(((visitAtts ?? []) as Raw[]).map((a) => a.id))
  const [{ data: people }, { data: works }, urls] = await Promise.all([
    userIds.size ? supabase.from('user_profile').select('id, full_name').in('id', [...userIds]) : Promise.resolve({ data: [] }),
    workIds.size ? supabase.from('project_stage_work')
      .select('id, stage:pipeline_stage_id(label), substage:pipeline_substage_id(label)').in('id', [...workIds])
      : Promise.resolve({ data: [] }),
    signImages(supabase, allAtts),
  ])
  const nameOf = new Map((people ?? []).map((p) => [p.id as string, p.full_name as string]))
  const stageOf = new Map(((works ?? []) as Array<{ id: string; stage: unknown; substage: unknown }>).map((w) => {
    const st = one(w.stage as { label: string } | null)?.label ?? null
    const sub = one(w.substage as { label: string } | null)?.label ?? null
    return [w.id, sub ? `${st} · ${sub}` : st]
  }))

  const eventsBy = new Map<string, DrawingEvent[]>()
  for (const e of (evs ?? []) as Array<DrawingEvent & { drawing_id: string }>) {
    eventsBy.set(e.drawing_id, [...(eventsBy.get(e.drawing_id) ?? []), e])
  }

  const inRegister = new Set<string>()
  const approverNames = new Set<string>(), approverOrgs = new Set<string>()
  const drawings: Drawing[] = rawDrawings.map((d) => {
    const revisions: DrawingRevision[] = (d.revisions ?? []).map((r) => {
      const file = one(r.file as Att | Att[] | null)
      const decisionFile = one(r.decision_file as Att | Att[] | null)
      if (file) inRegister.add(file.id)
      if (decisionFile) inRegister.add(decisionFile.id)
      if (r.decided_by_name) approverNames.add(r.decided_by_name as string)
      if (r.decided_by_org) approverOrgs.add(r.decided_by_org as string)
      if (r.submitted_to) approverOrgs.add(r.submitted_to as string)
      return {
        id: r.id as string, rev: r.rev as string, rev_no: r.rev_no as number, status: r.status as DrawingStatus,
        note: (r.note as string) ?? null, file, submitted_at: (r.submitted_at as string) ?? null,
        submitted_to: (r.submitted_to as string) ?? null, decided_on: (r.decided_on as string) ?? null,
        decided_by_name: (r.decided_by_name as string) ?? null, decided_by_org: (r.decided_by_org as string) ?? null,
        decision_note: (r.decision_note as string) ?? null, decision_file: decisionFile,
        superseded_at: (r.superseded_at as string) ?? null, created_at: r.created_at as string,
        created_by_name: r.created_by ? nameOf.get(r.created_by as string) ?? null : null,
      }
    }).sort((a, b) => b.rev_no - a.rev_no)
    return { id: d.id, number: d.number, title: d.title, discipline: d.discipline, created_by: d.created_by,
      current: revisions[0] ?? null, revisions, events: eventsBy.get(d.id) ?? [] }
  })
  // Drawings in number order (unnumbered last, by title).
  drawings.sort((a, b) => (a.number ?? '￿').localeCompare(b.number ?? '￿', undefined, { numeric: true }) || a.title.localeCompare(b.title))

  const files: ProjectFile[] = allAtts
    .filter((a) => !inRegister.has(a.id) && a.metadata?.drawing !== true)
    .map((a) => {
      const w = (a.metadata?.stage_work_id ?? a.metadata?.work_id) as string | undefined
      const stage = w ? stageOf.get(w) ?? null : null
      return { id: a.id, title: a.title, kind: a.kind, mime_type: a.mime_type, created_at: a.created_at,
        created_by_name: a.created_by ? nameOf.get(a.created_by) ?? null : null, stage_label: stage,
        source: (visitAttIds.has(a.id) ? 'visit' : w ? 'stage' : 'project') as ProjectFile['source'],
        url: urls.get(a.id) ?? null, visit_id: visitAttIds.has(a.id) ? a.entity_id ?? null : null }
    })
    .sort((a, b) => b.created_at.localeCompare(a.created_at))

  const summary = { total: drawings.length, approved: 0, waiting: 0, rejected: 0, not_sent: 0 }
  for (const d of drawings) {
    const s = d.current?.status
    if (s === 'approved' || s === 'approved_with_comments') summary.approved++
    else if (s === 'submitted') summary.waiting++
    else if (s === 'rejected') summary.rejected++
    else summary.not_sent++
  }
  return { drawings, files, summary, approver_names: [...approverNames].sort(), approver_orgs: [...approverOrgs].sort() }
}
