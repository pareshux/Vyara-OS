/**
 * <ProjectGates> — what is needed to move the project to its next stage,
 * with an upload button for any document still missing.
 *
 * STAB-07 (FIL-03, PRJ-08): it used to show the CURRENT stage's gates while
 * Advance checked the NEXT stage's, so a missing drawing blocked Advance and
 * there was nowhere to upload it. Both now use lib/gates evaluateGatesToMove.
 *
 * Server component.
 * The upload affordance is the existing <AttachmentUploadButton>
 * client component with metadata tagging — when a file lands with
 * metadata.type_key = '<gate.required>', the helper sees it as
 * satisfying the gate.
 *
 * Hidden cleanly when the project has no gates configured.
 */

import { createClient } from '@/lib/supabase/server'
import { evaluateGatesToMove } from '@/lib/gates'
import { Card, CardContent } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { AttachmentUploadButton } from '@/components/attachment/upload-button'
import { CheckCircle2, AlertCircle, FileText } from 'lucide-react'

const DOC_TYPE_LABELS: Record<string, string> = {
  pod: 'Proof of delivery on every delivered dispatch',
  final_ra_bill: 'Final RA bill issued',
  drawing_approval_pack: 'Customer-approved drawing pack',
  acceptance_certificate: 'Acceptance certificate',
  retention_release_letter: 'Retention release letter',
}

function labelFor(typeKey: string): string {
  return DOC_TYPE_LABELS[typeKey] ?? typeKey.replace(/_/g, ' ')
}

export async function ProjectGates({ projectId, tenantId, compact }: { projectId: string; tenantId: string; compact?: boolean }) {
  const supabase = await createClient()
  const r = await evaluateGatesToMove(supabase, projectId)
  if (!r.ok || r.data.gates.length === 0 || !r.data.to) return null

  const gates = r.data.gates
  const nextLabel = r.data.to.label
  const fromLabel = r.data.from?.label ?? 'this stage'
  const allSatisfied = gates.every((g) => g.satisfied)

  // STAB-18: inside the project page's Now card — a short checklist, no card.
  if (compact) {
    const pending = gates.filter((g) => !g.satisfied).length
    return (
      <section className="flex flex-col gap-2" aria-label={`To move to ${nextLabel}`}>
        <div className="flex items-baseline justify-between gap-2">
          <h3 className="text-xs font-medium text-muted-foreground">Needed to finish {fromLabel} and move to {nextLabel}</h3>
          <span className={pending ? 'text-xs text-amber-700' : 'text-xs text-emerald-700'}>
            {pending ? `${pending} still needed` : 'All in place'}
          </span>
        </div>
        <ul className="flex flex-col gap-1.5">
          {gates.map((g) => (
            <li key={g.id} className="flex items-center gap-2 flex-wrap text-sm">
              {g.satisfied
                ? <CheckCircle2 className="size-4 text-emerald-600 shrink-0" />
                : <AlertCircle className={g.is_hard ? 'size-4 text-amber-600 shrink-0' : 'size-4 text-muted-foreground shrink-0'} />}
              <span className={g.satisfied ? 'text-muted-foreground' : ''}>{g.label}</span>
              {!g.satisfied && !g.is_hard && <span className="text-xs text-muted-foreground">(reminder)</span>}
              {!g.satisfied && g.uploadable && (
                <AttachmentUploadButton
                  tenantId={tenantId} entityType="project" entityId={projectId} kind="document"
                  label="Upload" size="xs" variant="outline"
                  metadata={{ type_key: g.required, gate_id: g.id }}
                />
              )}
            </li>
          ))}
        </ul>
      </section>
    )
  }

  return (
    <Card className={allSatisfied ? 'border-emerald-200 bg-emerald-50/30' : 'border-amber-200 bg-amber-50/30'}>
      <CardContent className="pt-4 flex flex-col gap-3">
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            To move to {nextLabel}
          </h3>
          {allSatisfied ? (
            <Badge variant="outline" className="text-emerald-700 border-emerald-400 text-xs">
              <CheckCircle2 className="size-3 mr-1" />
              All gates satisfied
            </Badge>
          ) : (
            <Badge variant="outline" className="text-amber-700 border-amber-400 text-xs">
              <AlertCircle className="size-3 mr-1" />
              {gates.filter((g) => !g.satisfied).length} pending
            </Badge>
          )}
        </div>

        <ul className="flex flex-col gap-2.5">
          {gates.map((g) => (
            <li key={g.id} className="flex items-start gap-3 flex-wrap">
              <div className="flex items-center gap-2 flex-1 min-w-0">
                {g.satisfied ? (
                  <CheckCircle2 className="size-4 text-emerald-600 shrink-0" />
                ) : (
                  <AlertCircle className="size-4 text-amber-600 shrink-0" />
                )}
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium">{g.label}</p>
                  <p className="text-xs text-muted-foreground">
                    {g.kind === 'document'
                      ? `Requires: ${labelFor(g.required)}`
                      : g.required === 'paid_in_full' ? 'Requires: every invoice paid' : `Requires: ${g.required.replace(/_/g, ' ')} filled in`}
                    {g.is_hard && <span className="ml-1 text-destructive">· hard gate</span>}
                  </p>
                </div>
              </div>

              {/* Upload button only for documents someone uploads; POD and final
                  bill fill in from dispatch and billing records. */}
              {!g.satisfied && g.uploadable && (
                <AttachmentUploadButton
                  tenantId={tenantId}
                  entityType="project"
                  entityId={projectId}
                  kind="document"
                  label={`Upload ${labelFor(g.required)}`}
                  size="sm"
                  variant="outline"
                  metadata={{ type_key: g.required, gate_id: g.id }}
                />
              )}

              {g.satisfied && (
                <Badge variant="secondary" className="text-emerald-700 bg-emerald-100 text-xs">
                  <FileText className="size-3 mr-1" />
                  {g.kind === 'document' ? 'On file' : 'Done'}
                </Badge>
              )}
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  )
}
