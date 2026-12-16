'use server'

import { revalidatePath } from 'next/cache'
import { createClient } from '@/lib/supabase/server'

async function getTenantId(): Promise<string | null> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return null

  const { data } = await supabase
    .from('user_profile')
    .select('tenant_id')
    .eq('id', user.id)
    .single()

  return data?.tenant_id ?? null
}

async function companyState(supabase: Awaited<ReturnType<typeof createClient>>, tenantId: string): Promise<string> {
  const { data } = await supabase.from('tenant').select('settings').eq('id', tenantId).maybeSingle()
  const st = (data?.settings as { company?: { state?: string | null } } | null)?.company?.state
  return st?.trim() || 'Gujarat'
}

export async function createFirm(params: {
  name: string
  type: string
  city?: string
  phone?: string
  email?: string
  /** STAB-17b: needed on invoices (CGST+SGST vs IGST). */
  gstin?: string
  state?: string
}): Promise<{ id: string } | { error: string }> {
  const supabase = await createClient()
  const tenantId = await getTenantId()
  if (!tenantId) return { error: 'Not authenticated' }

  // STAB-03: firm.type must be a relationship_type_master code (lowercase,
  // e.g. 'developer'). Older callers sent display labels like 'Developer',
  // which the sync trigger rejects — so no firm could be created from the app.
  // Normalise, then check the code exists for this company (system rows +
  // this tenant's own rows are visible through RLS).
  const typeCode = (params.type ?? '').trim().toLowerCase().replace(/[\s/-]+/g, '_') || 'other'
  const { data: typeRow } = await supabase
    .from('relationship_type_master')
    .select('code')
    .eq('code', typeCode)
    .is('deleted_at', null)
    .limit(1)
    .maybeSingle()
  if (!typeRow) return { error: `Unknown firm type "${params.type}"` }

  const name = (params.name ?? '').trim().replace(/\s+/g, ' ')
  if (name.length < 2 || name.length > 200) return { error: 'Give the firm a name (2–200 characters)' }
  const gstin = params.gstin?.trim().toUpperCase() || null
  if (gstin) {
    const { gstinProblem, stateNameFor } = await import('@/lib/gst/states')
    const problem = gstinProblem(gstin)
    if (problem) return { error: `GSTIN: ${problem}` }
    if (!params.state) params = { ...params, state: stateNameFor(gstin.slice(0, 2)) ?? undefined }
    const { data: dup } = await supabase.from('firm').select('name').eq('tenant_id', tenantId).eq('gstin', gstin).is('deleted_at', null).limit(1).maybeSingle()
    if (dup) return { error: `${dup.name} already has that GSTIN` }
  }

  const { data, error } = await supabase
    .from('firm')
    .insert({
      tenant_id: tenantId,
      name,
      type: typeCode,
      city: params.city?.trim() || null,
      // firm.state is required: the GSTIN's state, else the one chosen,
      // else the company's own state (STAB-17b; it used to default to Gujarat).
      state: params.state?.trim() || (await companyState(supabase, tenantId)),
      gstin,
      phone: params.phone?.trim() || null,
      email: params.email?.trim() || null,
    })
    .select('id')
    .single()

  if (error) {
    console.error('createFirm error', error)
    return { error: error.message }
  }

  revalidatePath('/contacts')
  revalidatePath('/firms')
  return { id: data.id }
}

export async function createContact(params: {
  full_name: string
  firm_id?: string
  role_title?: string
  phone?: string
  email?: string
  city?: string
}): Promise<{ id: string } | { error: string }> {
  const supabase = await createClient()
  const tenantId = await getTenantId()
  if (!tenantId) return { error: 'Not authenticated' }

  const { data, error } = await supabase
    .from('contact')
    .insert({
      tenant_id: tenantId,
      full_name: params.full_name,
      firm_id: params.firm_id ?? null,
      role_title: params.role_title ?? null,
      phone: params.phone ?? null,
      email: params.email ?? null,
      city: params.city ?? null,
    })
    .select('id')
    .single()

  if (error) {
    console.error('createContact error', error)
    return { error: error.message }
  }

  revalidatePath('/contacts')
  return { id: data.id }
}
