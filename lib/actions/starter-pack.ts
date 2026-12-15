'use server'
// Capability: Platform (configuration) — STAB-11 (R3).
// The owner previews a starter pack and adds what the company is missing.
// Writes run with the service key (several of the tables are server-only),
// after the owner check here; one audit_log row per apply.

import { revalidatePath } from 'next/cache'
import { createClient } from '@/lib/supabase/server'
import { createTrustedClient } from '@/lib/supabase/trusted'
import { applyStarterPack, type PackLine } from '@/lib/starter-packs/apply'

async function ownerTenant(): Promise<{ tenantId: string; userId: string } | { error: string }> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: 'Not authenticated' }
  const { data: profile } = await supabase.from('user_profile').select('tenant_id, role').eq('id', user.id).single()
  if (!profile || profile.role !== 'admin') return { error: 'Only the owner can apply a starter pack' }
  return { tenantId: profile.tenant_id as string, userId: user.id }
}

export async function previewStarterPack(packId: string): Promise<{ ok: true; report: PackLine[] } | { error: string }> {
  const ctx = await ownerTenant()
  if ('error' in ctx) return ctx
  return applyStarterPack(createTrustedClient(), ctx.tenantId, packId, { dryRun: true })
}

export async function applyStarterPackForCompany(packId: string): Promise<{ ok: true; report: PackLine[] } | { error: string }> {
  const ctx = await ownerTenant()
  if ('error' in ctx) return ctx
  const trusted = createTrustedClient()
  const r = await applyStarterPack(trusted, ctx.tenantId, packId, { actorId: ctx.userId })
  if ('error' in r) return r
  await trusted.from('audit_log').insert({
    tenant_id: ctx.tenantId, entity_type: 'tenant', entity_id: ctx.tenantId, action: 'starter_pack_applied',
    actor_id: ctx.userId, actor_role: 'admin',
    new_value: { pack: packId, added: r.report.filter((l) => l.add.length).map((l) => ({ section: l.section, add: l.add })) },
  })
  for (const p of ['/admin', '/admin/starter-pack', '/admin/pipelines', '/admin/taxes', '/admin/payment-terms', '/projects', '/leads']) revalidatePath(p)
  return r
}
