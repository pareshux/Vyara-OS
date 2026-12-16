'use server'

import { revalidatePath } from 'next/cache'
import { createClient } from '@/lib/supabase/server'
import { moveLeadForward } from '@/lib/leads/move-forward'

async function getActorContext() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return null

  const { data: profile } = await supabase
    .from('user_profile')
    .select('tenant_id, role')
    .eq('id', user.id)
    .single()

  if (!profile) return null
  return { supabase, userId: user.id, tenantId: profile.tenant_id, role: profile.role }
}

export async function createQuotation(data: {
  project_id?: string
  lead_id?: string
  notes?: string
  valid_until?: string
  lines: Array<{ product_id: string; quantity: number; unit_price: number; description?: string; price_list_entry_id?: string | null }>
}): Promise<{ id: string; quotation_number: string } | { error: string }> {
  const ctx = await getActorContext()
  if (!ctx) return { error: 'Not authenticated' }

  const { supabase, userId, tenantId } = ctx

  if (!data.project_id && !data.lead_id) {
    return { error: 'Either project_id or lead_id is required' }
  }
  if (!data.lines || data.lines.length === 0) {
    return { error: 'At least one line item is required' }
  }

  // Resolve product snapshots for each line (schema requires product_name, sku_code, unit NOT NULL)
  const productIds = Array.from(new Set(data.lines.map((l) => l.product_id)))
  const { data: productsData, error: productsErr } = await supabase
    .from('product')
    .select('id, sku_code, name, unit')
    .in('id', productIds)
  if (productsErr) {
    console.error('createQuotation product lookup error', productsErr)
    return { error: productsErr.message }
  }
  const productsById = Object.fromEntries(
    (productsData ?? []).map((p) => [p.id, p as { id: string; sku_code: string; name: string; unit: string }])
  )
  for (const l of data.lines) {
    if (!productsById[l.product_id]) {
      return { error: `Product ${l.product_id} not found` }
    }
  }

  const subtotal = data.lines.reduce((sum, l) => sum + l.quantity * l.unit_price, 0)
  const total = subtotal // discount applied later if added; subtotal == total when discount_pct = 0

  // quotation_number is allocated by the database trigger: the company's
  // own counter for its template and financial year (STAB-09, 0087).

  const { data: quotation, error: quotationError } = await supabase
    .from('quotation')
    .insert({
      tenant_id: tenantId,
      project_id: data.project_id ?? null,
      lead_id: data.lead_id ?? null,
      status: 'draft',
      subtotal,
      discount_pct: 0,
      total,
      valid_until: data.valid_until ?? null,
      notes: data.notes ?? null,
      created_by: userId,
      updated_by: userId,
    })
    .select('id, quotation_number')
    .single()

  if (quotationError) {
    console.error('createQuotation error', quotationError)
    return { error: quotationError.message }
  }

  const lineRows = data.lines.map((line, i) => {
    const p = productsById[line.product_id]
    return {
      tenant_id: tenantId,
      quotation_id: quotation.id,
      product_id: line.product_id,
      product_name: p.name,
      sku_code: p.sku_code,
      unit: p.unit,
      quantity: line.quantity,
      unit_price: line.unit_price,
      discount_pct: 0,
      line_total: line.quantity * line.unit_price,
      notes: line.description ?? null,
      sort_order: i,
      price_list_entry_id: line.price_list_entry_id ?? null,
    }
  })

  const { error: linesError } = await supabase
    .from('quotation_line')
    .insert(lineRows)

  if (linesError) {
    console.error('createQuotation lines error', linesError)
    return { error: linesError.message }
  }

  // Activity timeline is auto-written by trg_quotation_activity trigger on INSERT —
  // we do NOT insert manually, to avoid duplicate rows.

  if (data.project_id) revalidatePath(`/projects/${data.project_id}`)
  if (data.lead_id) revalidatePath(`/leads/${data.lead_id}`)
  revalidatePath('/quotes')
  return { id: quotation.id, quotation_number: quotation.quotation_number as string }
}

export async function updateQuotationStatus(
  quotationId: string,
  status: 'sent' | 'won' | 'lost',
  opts?: { notes?: string; sent_to_contact_id?: string }
): Promise<{ success: true } | { error: string }> {
  const ctx = await getActorContext()
  if (!ctx) return { error: 'Not authenticated' }

  const { supabase, userId, tenantId } = ctx

  const { data: existing, error: fetchError } = await supabase
    .from('quotation')
    .select('project_id, lead_id, quotation_number, total, status, created_by')
    .eq('id', quotationId)
    .single()

  if (fetchError || !existing) return { error: 'Quotation not found' }

  // Map UI status names to DB status enum (schema CHECK: draft|sent|revised|accepted|rejected|expired)
  // 'won' → 'accepted'; 'lost' → 'rejected'
  const dbStatus: 'sent' | 'accepted' | 'rejected' =
    status === 'sent' ? 'sent' : status === 'won' ? 'accepted' : 'rejected'

  // STAB-04b (SAL-22): a quote moves forward one step at a time. Only a sent
  // quote can be won; won and lost quotes are final. The database enforces
  // the same rule (trigger in migration 0078).
  const allowedFrom: Record<typeof dbStatus, string[]> = {
    sent: ['draft', 'sent', 'revised'],
    accepted: ['sent'],
    rejected: ['draft', 'sent', 'revised'],
  }
  // STAB-17b: a salesperson sends their own quotes; managers send any.
  if (dbStatus === 'sent' && ctx.role === 'sales_engineer' && existing.created_by !== userId) {
    return { error: 'You can send the quotes you made. Ask a manager to send this one.' }
  }
  if (!allowedFrom[dbStatus].includes(existing.status as string)) {
    return {
      error:
        dbStatus === 'accepted'
          ? 'Only a quote that has been sent can be marked won'
          : `A ${existing.status} quote cannot be marked ${status}`,
    }
  }

  const updatePayload: Record<string, unknown> = {
    status: dbStatus,
    updated_by: userId,
    updated_at: new Date().toISOString(),
  }

  if (dbStatus === 'sent') {
    updatePayload.sent_at = new Date().toISOString()
    if (opts?.sent_to_contact_id) updatePayload.sent_to_contact_id = opts.sent_to_contact_id
  }
  if (dbStatus === 'accepted') {
    updatePayload.accepted_at = new Date().toISOString()
  }
  if (opts?.notes) {
    updatePayload.notes = opts.notes
  }

  const { error } = await supabase
    .from('quotation')
    .update(updatePayload)
    .eq('id', quotationId)

  if (error) {
    console.error('updateQuotationStatus error', error)
    return { error: error.message }
  }

  if (dbStatus === 'sent' && existing.lead_id) {
    // STAB-17b: sending a lead's quote moves the lead to Quoted.
    await moveLeadForward(supabase, { tenantId, userId, leadId: existing.lead_id as string, toKey: 'quoted', remark: `Quote ${existing.quotation_number} sent` })
  }

  if (dbStatus === 'sent') {
    // Emit quote.sent — signals downstream (WhatsApp PDF send in production via AiSensy)
    try {
      const { inngest } = await import('@/lib/inngest/client')
      await inngest.send({
        name: 'quote.sent',
        data: { quote_id: quotationId },
      })
    } catch (e) {
      console.error('Failed to emit quote.sent', e)
    }
  }

  if (dbStatus === 'accepted' && existing.project_id) {
    // STAB-17b: the won quote and its value go on the project (manager-only
    // fields; set by the server now that the quote is this project's accepted one).
    const { createTrustedClient } = await import('@/lib/supabase/trusted')
    await createTrustedClient()
      .from('project')
      .update({ won_quote_id: quotationId, order_value: Number(existing.total ?? 0), updated_at: new Date().toISOString() })
      .eq('id', existing.project_id)
      .eq('tenant_id', tenantId)

    // Emit quote.won so the Order module can react (Slice 2 listener)
    try {
      const { inngest } = await import('@/lib/inngest/client')
      await inngest.send({
        name: 'quote.won',
        data: { quote_id: quotationId, order_value: Number(existing.total ?? 0) },
      })
    } catch (e) {
      console.error('Failed to emit quote.won', e)
    }
  }

  void tenantId

  if (existing.project_id) revalidatePath(`/projects/${existing.project_id}`)
  if (existing.lead_id) revalidatePath(`/leads/${existing.lead_id}`)
  revalidatePath('/quotes')
  return { success: true }
}

export async function getAllQuotes(): Promise<unknown[] | { error: string }> {
  const ctx = await getActorContext()
  if (!ctx) return { error: 'Not authenticated' }

  const { supabase } = ctx

  const { data, error } = await supabase
    .from('quotation')
    .select(`
      id, quotation_number, status, total, created_at, valid_until, sent_at,
      project_id, lead_id,
      project:project_id(id, name),
      lead:lead_id(id, title, lead_number)
    `)
    .is('deleted_at', null)
    .order('created_at', { ascending: false })
    .limit(200)

  if (error) return { error: error.message }
  return data ?? []
}
