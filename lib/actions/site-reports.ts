'use server'
// Capability: Revenue (projects) + Field Operations — STAB-24 daily site report.
// Saving goes through stab24_site_report_save (server-only database
// function), which checks the person, the project, the date, the photos and
// every material line. Saving again on the same day replaces that report.
import { revalidatePath } from 'next/cache'
import { createClient } from '@/lib/supabase/server'
import { createTrustedClient } from '@/lib/supabase/trusted'

export type SiteMaterialInput = { kind: 'received' | 'used'; item: string; qty: string; unit?: string; product_id?: string | null }

export async function saveSiteReport(input: {
  project_id: string
  date?: string
  work_done: string
  people_on_site?: string
  tomorrow_plan?: string
  holdup?: string
  photo_ids?: string[]
  materials?: SiteMaterialInput[]
}): Promise<{ ok: true; id: string; report_date: string } | { error: string }> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: 'Not signed in' }

  // Read through the login's own rules — another company's project isn't visible.
  const { data: project } = await supabase.from('project').select('id').eq('id', input.project_id).maybeSingle()
  if (!project) return { error: 'Site not found' }

  const s = (v: unknown, n: number) => (typeof v === 'string' ? v.slice(0, n) : '')
  const materials = (Array.isArray(input.materials) ? input.materials : [])
    .filter((m) => m && (s(m.item, 160).trim() || s(m.qty, 20).trim()))
    .slice(0, 41)
    .map((m) => ({
      kind: m.kind === 'used' ? 'used' : m.kind === 'received' ? 'received' : String(m.kind ?? ''),
      item: s(m.item, 160),
      qty: s(m.qty, 20).trim().replace(/,/g, ''),
      unit: s(m.unit, 20),
      product_id: typeof m.product_id === 'string' && /^[0-9a-f-]{36}$/i.test(m.product_id) ? m.product_id : null,
    }))
  const photo_ids = (Array.isArray(input.photo_ids) ? input.photo_ids : [])
    .filter((x) => typeof x === 'string' && /^[0-9a-f-]{36}$/i.test(x)).slice(0, 13)

  const { data, error } = await createTrustedClient().rpc('stab24_site_report_save', {
    p_actor: user.id,
    p_project: project.id,
    p_args: {
      date: s(input.date, 10),
      work_done: s(input.work_done, 2100),
      people_on_site: s(input.people_on_site, 6).trim(),
      tomorrow_plan: s(input.tomorrow_plan, 1100),
      holdup: s(input.holdup, 1100),
      photo_ids,
      materials,
    },
  })
  if (error) return { error: error.message ?? 'Could not save the report' }
  const r = data as { id: string; report_date: string }
  revalidatePath('/sites')
  revalidatePath(`/sites/${project.id}`)
  revalidatePath('/updates')
  revalidatePath('/dashboard')
  return { ok: true, id: r.id, report_date: r.report_date }
}
