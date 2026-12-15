/**
 * /complaints/[id] — CS-001 detail page (Raj demo Phase 3 minimal).
 *
 * Server component. Renders header card + classification + linkage +
 * resolution + history. Stage-advance affordances wired via server-action
 * forms (advanceComplaintStage / closeComplaint / rejectComplaint).
 *
 * v2 additions: comments thread, attachment upload, assignment picker UI,
 * mobile field-engineer surface, related-complaint cards, AI-classifier
 * suggestion ribbon. v1 keeps it clean.
 */

import { notFound, redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { advanceComplaintStage, closeComplaint, rejectComplaint } from '@/lib/actions/complaints'
import { Card, CardContent } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { LifeBuoy, AlertCircle, Clock, UserCircle2, Building2 } from 'lucide-react'
import { AssigneePicker, type AssigneeOption } from './assignee-picker'
import { StepButton, ResolveForm, HoldForm } from './step-actions'
import { escalationLines } from '@/lib/read-models/escalation'

export const dynamic = 'force-dynamic'

export default async function ComplaintDetailPage({
  params,
}: {
  params: Promise<{ id: string }>
}) {
  const { id } = await params
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')

  const { data: c, error } = await supabase
    .from('complaint')
    .select(`
      id, complaint_number, title, description,
      logged_at, triaged_at, assigned_at, resolved_at, closed_at,
      resolution_notes, root_cause, on_hold_since, on_hold_reason, on_hold_minutes,
      firm:firm_id(id, name, city, phone),
      reported_by:reported_by_contact_id(full_name, phone),
      project:project_id(id, name),
      sales_order:sales_order_id(id, order_number),
      type:type_id(label),
      severity:severity_id(label, color, rank),
      stage:current_stage_id(label, color, stage_key, is_open),
      assignee:assignee_id(id, full_name)
    `)
    .eq('id', id)
    .single()
  if (error || !c) notFound()

  const pick = <T,>(v: T | T[] | null | undefined): T | null => Array.isArray(v) ? (v[0] ?? null) : (v ?? null)
  const firm     = pick(c.firm) as { id: string; name: string; city: string | null; phone: string | null } | null
  const reporter = pick(c.reported_by) as { full_name: string; phone: string | null } | null
  const project  = pick(c.project) as { id: string; name: string } | null
  const order    = pick(c.sales_order) as { id: string; order_number: string } | null
  const type     = pick(c.type) as { label: string } | null
  const severity = pick(c.severity) as { label: string; color: string; rank: number } | null
  const stage    = pick(c.stage) as { label: string; color: string; stage_key: string; is_open: boolean } | null
  const assignee = pick(c.assignee) as { id: string; full_name: string } | null

  // STAB-16: past its target / escalated
  const escalation = (await escalationLines(supabase, [id])).get(id) ?? null

  // Stage history (latest first)
  const { data: history } = await supabase
    .from('complaint_stage_history')
    .select('id, from_stage_id, to_stage_id, remark, created_at, from_stage:from_stage_id(label), to_stage:to_stage_id(label)')
    .eq('complaint_id', id)
    .order('created_at', { ascending: false })

  // Assignee dropdown options — every active user in tenant who can be assigned
  // a complaint (admins + managers + sales engineers all qualify).
  const { data: userRows } = await supabase
    .from('user_profile')
    .select('id, full_name, role')
    .eq('is_active', true)
    .in('role', ['admin', 'manager', 'sales_engineer'])
    .order('full_name')
  const assigneeOptions: AssigneeOption[] = (userRows ?? []).map((u) => ({
    id: u.id as string, full_name: u.full_name as string, role: u.role as string,
  }))
  // Closing (sign-off) and rejecting are manager decisions (STAB-04c).
  const myRole = (userRows ?? []).find((u) => u.id === user.id)?.role as string | undefined
  const canSignOff = myRole === 'admin' || myRole === 'manager'

  return (
    <div className="p-4 md:p-6 flex flex-col gap-6 max-w-5xl">
      {/* Header */}
      <div className="flex items-start gap-4 flex-wrap">
        <div className="flex size-12 items-center justify-center rounded-xl bg-amber-100 text-amber-700 shrink-0">
          <LifeBuoy className="size-6" />
        </div>
        <div className="flex-1 min-w-0">
          <div className="font-mono text-xs text-muted-foreground">{c.complaint_number}</div>
          <h1 className="text-lg font-semibold leading-tight">{c.title}</h1>
          <div className="flex items-center gap-2 mt-2 flex-wrap">
            {severity && (
              <Badge variant="outline" className="text-xs font-medium"
                style={{ borderColor: severity.color, color: severity.color, backgroundColor: `${severity.color}11` }}>
                <AlertCircle className="size-3 mr-1" />
                {severity.label}
              </Badge>
            )}
            {stage && (
              <Badge variant="secondary" className="text-xs"
                style={{ borderColor: stage.color, color: stage.color }}>
                {stage.label}
              </Badge>
            )}
            {type && <Badge variant="outline" className="text-xs">{type.label}</Badge>}
          </div>
        </div>
      </div>

      {stage?.stage_key === 'on_hold' && (
        <div className="rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900 flex flex-col gap-0.5">
          <span className="font-medium">On hold — waiting for the customer</span>
          {c.on_hold_reason && <span>{c.on_hold_reason as string}</span>}
          {c.on_hold_since && <span className="text-xs">Since {new Date(c.on_hold_since as string).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' })}. The response-time clock is stopped.</span>}
        </div>
      )}
      {escalation && (
        <p className="text-sm font-medium text-red-800">{escalation}</p>
      )}

      {/* Description */}
      {c.description && (
        <Card>
          <CardContent className="pt-6 text-sm leading-relaxed whitespace-pre-wrap">{c.description}</CardContent>
        </Card>
      )}

      {/* Linkage card */}
      <Card>
        <CardContent className="pt-6 grid md:grid-cols-2 gap-4 text-sm">
          {firm && (
            <div>
              <div className="text-xs text-muted-foreground uppercase tracking-wide mb-1">Customer</div>
              <div className="flex items-center gap-2">
                <Building2 className="size-4 text-muted-foreground" />
                <a href={`/customers/${firm.id}`} className="font-medium hover:underline">{firm.name}</a>
              </div>
              {firm.city && <div className="text-xs text-muted-foreground mt-0.5">{firm.city}{firm.phone ? ` · ${firm.phone}` : ''}</div>}
            </div>
          )}
          {reporter && (
            <div>
              <div className="text-xs text-muted-foreground uppercase tracking-wide mb-1">Reported by</div>
              <div className="flex items-center gap-2">
                <UserCircle2 className="size-4 text-muted-foreground" />
                <span className="font-medium">{reporter.full_name}</span>
              </div>
              {reporter.phone && <div className="text-xs text-muted-foreground mt-0.5">{reporter.phone}</div>}
            </div>
          )}
          {project && (
            <div>
              <div className="text-xs text-muted-foreground uppercase tracking-wide mb-1">Related project</div>
              <a href={`/projects/${project.id}`} className="font-medium hover:underline text-sm">{project.name}</a>
            </div>
          )}
          {order && (
            <div>
              <div className="text-xs text-muted-foreground uppercase tracking-wide mb-1">Related order</div>
              <a href={`/orders/${order.id}`} className="font-mono text-sm hover:underline">{order.order_number}</a>
            </div>
          )}
          <div>
            <div className="text-xs text-muted-foreground uppercase tracking-wide mb-1">Assignee</div>
            <AssigneePicker
              complaintId={id}
              currentAssigneeId={assignee?.id ?? null}
              options={assigneeOptions}
            />
            {!assignee && (
              <p className="text-xs text-muted-foreground mt-1">Pick an engineer to advance the complaint.</p>
            )}
          </div>
          <div>
            <div className="text-xs text-muted-foreground uppercase tracking-wide mb-1">Logged</div>
            <div className="flex items-center gap-2 text-sm">
              <Clock className="size-4 text-muted-foreground" />
              <span className="tabular-nums">{new Date(c.logged_at).toLocaleString('en-IN')}</span>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Resolution card (only when set) */}
      {c.resolution_notes && (
        <Card className="border-emerald-200 bg-emerald-50/30">
          <CardContent className="pt-6">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-emerald-700 mb-2">Resolution</h3>
            <p className="text-sm whitespace-pre-wrap mb-3">{c.resolution_notes}</p>
            {c.root_cause && (
              <>
                <h4 className="text-xs font-medium text-muted-foreground uppercase tracking-wide mt-3 mb-1">Root cause</h4>
                <p className="text-sm">{c.root_cause}</p>
              </>
            )}
            {c.resolved_at && (
              <p className="text-xs text-muted-foreground mt-3">
                Resolved {new Date(c.resolved_at).toLocaleString('en-IN')}
              </p>
            )}
          </CardContent>
        </Card>
      )}

      {/* Next steps — workflow actions */}
      {stage?.is_open && (
        <section className="flex flex-col gap-2">
          <div>
            <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">Next steps</h2>
            <p className="text-xs text-muted-foreground mt-0.5">
              Move this complaint through its workflow. Only the actions available right now are shown.
            </p>
          </div>
          <Card>
            <CardContent className="pt-6 flex flex-col gap-3">
              {/* STAB-07 (SRV-01): assigning moves a complaint to "assigned", so
                  Start work must be offered there too — before, an assigned
                  complaint showed only Reject. */}
              {stage.stage_key === 'logged' && (
                <StepButton
                  caption="Triage — review the report, confirm severity and routing, decide whether to assign or reject."
                  action={async () => { 'use server'; const r = await advanceComplaintStage({ complaint_id: id, to_stage_key: 'triaged' }); return r.ok ? null : r.error }}
                  label="Mark triaged"
                  successMessage="Marked triaged"
                  variant="outline"
                />
              )}
              {['logged', 'triaged', 'assigned'].includes(stage.stage_key) && assignee && (
                <StepButton
                  caption={`Assigned to ${assignee.full_name}. Start work when the technician is on it.`}
                  action={async () => { 'use server'; const r = await advanceComplaintStage({ complaint_id: id, to_stage_key: 'in_progress' }); return r.ok ? null : r.error }}
                  label="Start work"
                  successMessage="Work started"
                  variant="outline"
                />
              )}
              {['logged', 'triaged', 'assigned'].includes(stage.stage_key) && !assignee && (
                <p className="text-xs text-muted-foreground italic">Pick an assignee above to start work.</p>
              )}
              {stage.stage_key === 'in_progress' && c.resolution_notes && (
                <StepButton
                  caption="Resolution notes are recorded. Mark resolved; a manager closes the complaint once the customer confirms."
                  action={async () => { 'use server'; const r = await advanceComplaintStage({ complaint_id: id, to_stage_key: 'resolved' }); return r.ok ? null : r.error }}
                  label="Mark resolved"
                  successMessage="Marked resolved"
                  variant="outline"
                />
              )}
              {stage.stage_key === 'in_progress' && !c.resolution_notes && (
                <ResolveForm complaintId={id} />
              )}
              {stage.stage_key === 'in_progress' && (
                <div className="border-t border-border pt-3"><HoldForm complaintId={id} /></div>
              )}
              {stage.stage_key === 'on_hold' && (
                <StepButton
                  caption="The customer has come back. Resume work — the clock starts again."
                  action={async () => { 'use server'; const r = await advanceComplaintStage({ complaint_id: id, to_stage_key: 'in_progress', remark: 'Resumed after hold' }); return r.ok ? null : r.error }}
                  label="Resume work"
                  successMessage="Work resumed"
                  variant="default"
                />
              )}
              {stage.stage_key === 'resolved' && !canSignOff && (
                <p className="text-xs text-muted-foreground italic">
                  Resolved. A manager closes the complaint once the customer confirms the fix.
                </p>
              )}
              {stage.stage_key === 'resolved' && canSignOff && (
                <>
                  <StepButton
                    caption="Customer confirmed the fix. Close to take it off the open list."
                    action={async () => { 'use server'; const r = await closeComplaint({ complaint_id: id }); return r.ok ? null : r.error }}
                    label="Close complaint"
                    successMessage="Complaint closed"
                    variant="default"
                  />
                  <StepButton
                    caption="Customer says it's still not fixed. Reopen and send it back to work."
                    action={async () => { 'use server'; const r = await advanceComplaintStage({ complaint_id: id, to_stage_key: 'in_progress', remark: 'Reopened — not fixed' }); return r.ok ? null : r.error }}
                    label="Reopen"
                    successMessage="Reopened"
                    variant="outline"
                  />
                </>
              )}
              {canSignOff && stage.stage_key !== 'resolved' && (
                <div className="border-t border-border pt-3">
                  <StepButton
                    caption="Not a valid complaint (duplicate, mis-filed, out of scope). Rejection is final."
                    action={async () => { 'use server'; const r = await rejectComplaint({ complaint_id: id, remark: 'Rejected from the complaint page' }); return r.ok ? null : r.error }}
                    label="Reject"
                    successMessage="Complaint rejected"
                    variant="destructive-ghost"
                    confirmText="Reject this complaint? This can't be undone."
                  />
                </div>
              )}
            </CardContent>
          </Card>
        </section>
      )}

      {/* Stage history */}
      <section className="flex flex-col gap-3">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">History</h2>
        <Card>
          <CardContent className="pt-6">
            <ul className="flex flex-col gap-3">
              {(history ?? []).map((h) => {
                const fromLabel = pick(h.from_stage as { label: string } | { label: string }[] | null)?.label
                const toLabel = pick(h.to_stage as { label: string } | { label: string }[] | null)?.label ?? '—'
                return (
                  <li key={h.id} className="text-sm flex items-start gap-3">
                    <span className="size-2 rounded-full bg-muted-foreground mt-2 shrink-0" />
                    <div className="flex-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-xs text-muted-foreground tabular-nums">
                          {new Date(h.created_at).toLocaleString('en-IN')}
                        </span>
                        <span className="font-medium">
                          {fromLabel ? `${fromLabel} → ${toLabel}` : toLabel}
                        </span>
                      </div>
                      {h.remark && <p className="text-muted-foreground text-xs mt-0.5">{h.remark}</p>}
                    </div>
                  </li>
                )
              })}
            </ul>
          </CardContent>
        </Card>
      </section>
    </div>
  )
}
