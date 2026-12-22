/**
 * lib/tenants/trials.ts — PLAT-032: the hourly trial job.
 * Capability: Platform (tenancy).
 *
 * For each trial past its end time that hasn't been handled: lock sign-in
 * (data kept; a lock Mindbox set by hand stays as it is), email every owner
 * and Mindbox once, and write an audit row with what was sent. Sign-in is
 * already refused from the end time itself (lib/tenants/access.ts), so the
 * job only records it and sends the emails.
 *
 * Safe to run often and in parallel: each company is claimed with a guarded
 * update, so its emails go once. Server only.
 */
import { createTrustedClient } from '@/lib/supabase/trusted'
import { sendEmail } from '@/lib/email/send'
import { trialEndedEmail, trialEndedStaffEmail } from '@/lib/email/templates'
import { MINDBOX_CONTACT } from '@/lib/mindbox/contact'

export type TrialRunResult = { checked: number; locked: string[]; emails: { to: string; ok: boolean; error?: string }[] }

export async function runTrialExpiry(now: Date = new Date()): Promise<TrialRunResult> {
  const db = createTrustedClient()
  const nowIso = now.toISOString()
  const { data: due, error } = await db.from('tenant')
    .select('id, name, trial_ends_at, locked_at, lock_reason')
    .eq('account_type', 'trial').lte('trial_ends_at', nowIso).is('trial_end_emailed_at', null)
  if (error) throw new Error(`trial job: ${error.message}`)

  const result: TrialRunResult = { checked: (due ?? []).length, locked: [], emails: [] }
  const staffTo = process.env.MINDBOX_NOTIFY_EMAIL || MINDBOX_CONTACT.email
  const appUrl = (process.env.NEXT_PUBLIC_APP_URL || 'https://mindbox-os.vercel.app').replace(/\/$/, '')

  for (const t of (due ?? []) as { id: string; name: string; trial_ends_at: string; locked_at: string | null; lock_reason: string | null }[]) {
    // Claim it: only one run handles a company.
    const { data: claimed } = await db.from('tenant')
      .update({
        trial_end_emailed_at: nowIso,
        ...(t.locked_at ? {} : { locked_at: nowIso, lock_reason: 'trial_ended' }),
      })
      .eq('id', t.id).eq('account_type', 'trial').is('trial_end_emailed_at', null)
      .select('id')
    if (!claimed || claimed.length === 0) continue
    result.locked.push(t.name)

    const { data: owners } = await db.from('user_profile')
      .select('id, full_name').eq('tenant_id', t.id).eq('role', 'admin').neq('is_active', false)
    const ownerRows = (owners ?? []) as { id: string; full_name: string | null }[]
    const { data: logins } = ownerRows.length > 0
      ? await db.rpc('stab13_login_status', { p_ids: ownerRows.map((o) => o.id) })
      : { data: [] }
    const emailOf = new Map(((logins ?? []) as { id: string; email: string | null }[]).map((l) => [l.id, l.email]))

    const sent: TrialRunResult['emails'] = []
    for (const o of ownerRows) {
      const to = emailOf.get(o.id)
      if (!to) continue
      const firstName = (o.full_name ?? '').trim().split(/\s+/)[0] || 'there'
      const r = await sendEmail({ to, ...trialEndedEmail({ firstName, company: t.name, endedAt: t.trial_ends_at }) })
      sent.push({ to, ok: r.ok, ...(r.ok ? {} : { error: r.error }) })
    }
    const first = ownerRows[0]
    const r = await sendEmail({
      to: staffTo,
      ...trialEndedStaffEmail({
        company: t.name,
        owner: first?.full_name ?? '—',
        ownerEmail: first ? emailOf.get(first.id) ?? null : null,
        endedAt: t.trial_ends_at,
        consoleUrl: `${appUrl}/staff/${t.id}`,
      }),
    })
    sent.push({ to: staffTo, ok: r.ok, ...(r.ok ? {} : { error: r.error }) })
    result.emails.push(...sent)

    await db.from('audit_log').insert({
      tenant_id: t.id, entity_type: 'tenant', entity_id: t.id, action: 'trial_ended',
      actor_id: null, actor_role: 'system',
      old_value: { locked: !!t.locked_at }, new_value: { locked_at: t.locked_at ?? nowIso, lock_reason: t.lock_reason ?? 'trial_ended' },
      metadata: { emails: sent },
    })
  }
  return result
}
