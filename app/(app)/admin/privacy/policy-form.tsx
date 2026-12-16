'use client'
// Capability: Platform — PLAT-030 / INT-016: the owner's AI switch and privacy mode.
import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { saveAIPolicy } from '@/lib/actions/ai-policy'
import type { AIPolicy } from '@/lib/ai/policy'

export function AIPolicyForm({ initial, readOnly }: { initial: AIPolicy; readOnly: boolean }) {
  const router = useRouter()
  const [busy, start] = useTransition()
  const [enabled, setEnabled] = useState(initial.enabled)
  const [privacy, setPrivacy] = useState(initial.privacy)
  const changed = enabled !== initial.enabled || privacy !== initial.privacy
  const save = () => start(async () => {
    const r = await saveAIPolicy({ enabled, privacy })
    if ('error' in r) toast.error(r.error)
    else { toast.success(enabled ? (privacy ? 'AI on, in privacy mode' : 'AI on') : 'AI switched off'); router.refresh() }
  })
  return (
    <Card>
      <CardHeader className="pb-2"><CardTitle className="text-base">Settings</CardTitle></CardHeader>
      <CardContent className="flex flex-col gap-4 text-sm">
        {readOnly && <p className="text-xs text-muted-foreground">Only the owner can change these.</p>}
        <label className="flex items-start gap-3">
          <input type="checkbox" name="ai-enabled" className="mt-0.5 size-4" checked={enabled} disabled={busy || readOnly} onChange={(e) => setEnabled(e.target.checked)} />
          <span>
            <span className="font-medium">Use AI features</span>
            <span className="block text-xs text-muted-foreground">The assistant, summaries and photo / voice reading listed below. Off: nothing from your company is sent to an AI model.</span>
          </span>
        </label>
        <label className={`flex items-start gap-3 ${enabled ? '' : 'opacity-50'}`}>
          <input type="checkbox" name="ai-privacy" className="mt-0.5 size-4" checked={privacy} disabled={busy || readOnly || !enabled} onChange={(e) => setPrivacy(e.target.checked)} />
          <span>
            <span className="font-medium">Privacy mode — the AI sees placeholders, not names or amounts</span>
            <span className="block text-xs text-muted-foreground">
              Customers, projects, people, notes, document numbers and amounts are replaced before anything is sent, and put back in the answer.
              Reading photos, voice notes and pasted text is off in this mode, because it needs the real content. Answers can be a little less precise.
            </span>
          </span>
        </label>
        {!readOnly && (
          <div><Button size="sm" onClick={save} disabled={busy || !changed}>{busy ? 'Saving…' : 'Save'}</Button></div>
        )}
      </CardContent>
    </Card>
  )
}
