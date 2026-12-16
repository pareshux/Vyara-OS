'use server'

/**
 * Lead module server actions.
 *
 * Reuses the platform spine: activity for the timeline, task for follow-ups,
 * notification for owner alerts. Cross-module communication via Inngest events
 * (lead.created, lead.stage_changed, lead.won, lead.lost) — never direct writes.
 *
 * Margin/cost guard: lead.estimated_value is visible to all roles by design
 * (it's the deal-size signal sales engineers use to prioritise). Cost/margin
 * still lives on quote/order where it's masked from sales_engineer.
 */
import { revalidatePath } from 'next/cache'
import { createClient } from '@/lib/supabase/server'
import { inngest } from '@/lib/inngest/client'
import { visibleStages } from '@/lib/pipelines/stages'
import { kickAlerts } from '@/lib/alerts/kick'
import { moveLeadForward } from '@/lib/leads/move-forward'

async function getActorContext() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return null
  const { data: profile } = await supabase
    .from('user_profile')
    .select('tenant_id, role, full_name')
    .eq('id', user.id)
    .single()
  if (!profile) return null
  return { supabase, userId: user.id, tenantId: profile.tenant_id, role: profile.role, fullName: profile.full_name }
}

// ─── createLead ─────────────────────────────────────────────────────────────

export async function createLead(params: {
  title: string
  segment: 'architect' | 'dealer' | 'tender' | 'retail' | 'government' | 'corporate' | 'generic'
  source_id?: string
  owner_id?: string
  buyer_firm_id?: string
  primary_contact_id?: string
  contact_name_raw?: string
  contact_phone_raw?: string
  contact_email_raw?: string
  city?: string
  state?: string
  territory?: string
  estimated_value?: number
  expected_close_at?: string  // YYYY-MM-DD
  notes?: string
}): Promise<{ id: string; lead_number: string } | { error: string }> {
  kickAlerts()
  const ctx = await getActorContext()
  if (!ctx) return { error: 'Not authenticated' }
  const { supabase, userId, tenantId } = ctx

  if (!params.title.trim()) return { error: 'Title is required' }

  // Resolve initial stage = 'new' (system seed)
  const { data: stage } = await supabase
    .from('lead_stage')
    .select('id')
    .is('tenant_id', null)
    .eq('stage_key', 'new')
    .single()
  if (!stage) return { error: 'Lead stages not seeded — run migration 0022.' }

  // Default owner = current user; explicit owner_id overrides
  const ownerId = params.owner_id ?? userId

  const { data: lead, error } = await supabase
    .from('lead')
    .insert({
      tenant_id: tenantId,
      title: params.title.trim(),
      segment: params.segment,
      source_id: params.source_id ?? null,
      current_stage_id: stage.id,
      owner_id: ownerId,
      buyer_firm_id: params.buyer_firm_id ?? null,
      primary_contact_id: params.primary_contact_id ?? null,
      contact_name_raw: params.contact_name_raw ?? null,
      contact_phone_raw: params.contact_phone_raw ?? null,
      contact_email_raw: params.contact_email_raw ?? null,
      city: params.city ?? null,
      state: params.state ?? 'Gujarat',
      territory: params.territory ?? null,
      estimated_value: params.estimated_value ?? null,
      expected_close_at: params.expected_close_at ?? null,
      notes: params.notes ?? null,
      created_by: userId,
      updated_by: userId,
    })
    .select('id, lead_number')
    .single()

  if (error) return { error: error.message }

  // Write initial stage history
  await supabase.from('lead_stage_history').insert({
    tenant_id: tenantId,
    lead_id: lead.id,
    from_stage_id: null,
    to_stage_id: stage.id,
    actor_id: userId,
    remark: 'Lead captured',
  })

  // Notify owner if not self-assigned
  if (ownerId !== userId) {
    await supabase.from('notification').insert({
      tenant_id: tenantId,
      user_id: ownerId,
      type: 'lead_assigned',
      title: `New lead: ${lead.lead_number}`,
      body: `${params.title} — ${ctx.fullName ?? 'a teammate'} assigned this to you.`,
      entity_type: 'lead',
      entity_id: lead.id,
    })
  }

  try {
    await inngest.send({ name: 'lead.captured' as never, data: { lead_id: lead.id, tenant_id: tenantId, source: params.source_id ?? 'unknown' } } as never)
  } catch (e) { console.warn('inngest.send(lead.captured) failed (non-fatal):', e) }

  revalidatePath('/leads')
  revalidatePath('/dashboard')
  return { id: lead.id, lead_number: lead.lead_number as string }
}

// ─── advanceLeadStage ──────────────────────────────────────────────────────

export async function advanceLeadStage(
  leadId: string,
  toStageId: string,
  remark?: string
): Promise<{ ok: true } | { error: string }> {
  const ctx = await getActorContext()
  if (!ctx) return { error: 'Not authenticated' }
  const { supabase, userId, tenantId } = ctx

  const { data: lead } = await supabase
    .from('lead')
    .select('id, current_stage_id, title, lead_number, owner_id')
    .eq('id', leadId)
    .single()
  if (!lead) return { error: 'Lead not found' }
  if (lead.current_stage_id === toStageId) return { ok: true }

  const { data: toStage } = await supabase
    .from('lead_stage')
    .select('id, label, is_terminal, is_won, is_lost')
    .eq('id', toStageId)
    .single()
  if (!toStage) return { error: 'Target stage not found' }

  // Block won/lost via this action — markLeadWon/Lost have richer side-effects
  if (toStage.is_won || toStage.is_lost) {
    return { error: 'Use Mark Won / Mark Lost actions for terminal stages.' }
  }

  const nowIso = new Date().toISOString()
  const { error: uErr } = await supabase
    .from('lead')
    .update({
      current_stage_id: toStageId,
      last_activity_at: nowIso,
      updated_at: nowIso,
      updated_by: userId,
    })
    .eq('id', leadId)
  if (uErr) return { error: uErr.message }

  await supabase.from('lead_stage_history').insert({
    tenant_id: tenantId,
    lead_id: leadId,
    from_stage_id: lead.current_stage_id,
    to_stage_id: toStageId,
    actor_id: userId,
    remark: remark ?? null,
  })

  await supabase.from('activity').insert({
    tenant_id: tenantId,
    entity_type: 'lead',
    entity_id: leadId,
    project_id: null,
    type: 'stage_changed',
    actor_id: userId,
    content: { note: `Stage advanced to ${toStage.label}`, remark: remark ?? null },
  })

  try {
    await inngest.send({
      name: 'lead.stage_changed' as never,
      data: { lead_id: leadId, from_stage: lead.current_stage_id, to_stage: toStageId, actor_id: userId },
    } as never)
  } catch (e) { console.warn('inngest.send(lead.stage_changed) failed (non-fatal):', e) }

  revalidatePath(`/leads/${leadId}`)
  revalidatePath('/leads')
  return { ok: true }
}

// ─── assignLead ────────────────────────────────────────────────────────────

export async function assignLead(
  leadId: string,
  newOwnerId: string
): Promise<{ ok: true } | { error: string }> {
  kickAlerts()
  const ctx = await getActorContext()
  if (!ctx) return { error: 'Not authenticated' }
  const { supabase, userId, tenantId, fullName } = ctx

  const { data: lead } = await supabase
    .from('lead')
    .select('owner_id, lead_number, title')
    .eq('id', leadId)
    .single()
  if (!lead) return { error: 'Lead not found' }
  if (lead.owner_id === newOwnerId) return { ok: true }

  const { error } = await supabase
    .from('lead')
    .update({ owner_id: newOwnerId, updated_at: new Date().toISOString(), updated_by: userId })
    .eq('id', leadId)
  if (error) return { error: error.message }

  // Get new owner's display name for the activity
  const { data: newOwner } = await supabase
    .from('user_profile')
    .select('full_name')
    .eq('id', newOwnerId)
    .single()

  await supabase.from('activity').insert({
    tenant_id: tenantId,
    entity_type: 'lead',
    entity_id: leadId,
    project_id: null,
    type: 'lead_assigned',
    actor_id: userId,
    content: { note: `Assigned to ${newOwner?.full_name ?? 'new owner'}` },
  })

  await supabase.from('notification').insert({
    tenant_id: tenantId,
    user_id: newOwnerId,
    type: 'lead_assigned',
    title: `Lead assigned: ${lead.lead_number}`,
    body: `${lead.title} — ${fullName ?? 'a teammate'} assigned this to you.`,
    entity_type: 'lead',
    entity_id: leadId,
  })

  revalidatePath(`/leads/${leadId}`)
  revalidatePath('/leads')
  return { ok: true }
}

// ─── logLeadActivity (call / visit / note / meeting) ───────────────────────

export async function logLeadActivity(params: {
  lead_id: string
  type: 'call' | 'visit' | 'note' | 'lead_meeting'
  note: string
}): Promise<{ ok: true } | { error: string }> {
  const ctx = await getActorContext()
  if (!ctx) return { error: 'Not authenticated' }
  const { supabase, userId, tenantId } = ctx

  if (!params.note.trim()) return { error: 'A note is required.' }

  const { error: actErr } = await supabase.from('activity').insert({
    tenant_id: tenantId,
    entity_type: 'lead',
    entity_id: params.lead_id,
    project_id: null,
    type: params.type,
    actor_id: userId,
    content: { note: params.note.trim() },
  })
  if (actErr) return { error: actErr.message }

  await supabase
    .from('lead')
    .update({ last_activity_at: new Date().toISOString() })
    .eq('id', params.lead_id)

  // STAB-17b: the first call, visit or meeting moves a New lead to Contacted.
  if (params.type !== 'note') {
    await moveLeadForward(supabase, { tenantId, userId, leadId: params.lead_id, toKey: 'contacted', remark: `First ${params.type === 'lead_meeting' ? 'meeting' : params.type} logged` })
  }

  revalidatePath(`/leads/${params.lead_id}`)
  revalidatePath('/leads')
  return { ok: true }
}

// ─── setLeadFollowUp (STAB-16) ─────────────────────────────────────────────
// The lead owner is reminded that morning; past it, the ladder runs on them.

export async function setLeadFollowUp(
  leadId: string,
  date: string | null,
): Promise<{ ok: true } | { error: string }> {
  const ctx = await getActorContext()
  if (!ctx) return { error: 'Not authenticated' }
  const { supabase } = ctx
  if (date !== null) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date))) return { error: 'Pick a date' }
    const today = new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10)
    if (date < today) return { error: 'Pick today or a later date' }
  }
  const { data, error } = await supabase.from('lead').update({ next_follow_up_on: date })
    .eq('id', leadId).is('deleted_at', null).select('id')
  if (error) return { error: error.message }
  if (!data?.length) return { error: 'Lead not found' }
  revalidatePath(`/leads/${leadId}`)
  return { ok: true }
}

// ─── markLeadWon (creates linked project) ──────────────────────────────────
//
// STAB-17b: winning a lead now
//   * makes sure there is a customer — the lead's firm, a firm picked in the
//     dialog, or a new one named there — and saves the lead's contact person
//     as a Contact of that firm (matched by mobile first, so no duplicates);
//   * starts the project on the stage the pipeline marks "Projects from won
//     leads start here" (Order won in the HVAC pack), not on Enquiry;
//   * links the accepted quote as the project's won quote and takes the
//     order value from it, so the "Order value entered" check is met.

export type WonCustomer = { firm_id?: string | null; new_firm_name?: string | null; new_firm_type?: string | null }

const digits10 = (v: string | null | undefined) => (v ?? '').replace(/\D/g, '').slice(-10)

export async function getWonDialogData(leadId: string): Promise<{
  title: string
  firm: { id: string; name: string } | null
  suggestedName: string
  contact: { name: string; phone: string | null; existing: boolean } | null
  firms: Array<{ id: string; name: string; city: string | null }>
  firmTypes: Array<{ code: string; label: string }>
  acceptedQuote: { id: string; number: string; total: number } | null
} | { error: string }> {
  const ctx = await getActorContext()
  if (!ctx) return { error: 'Not authenticated' }
  const { supabase, tenantId } = ctx
  const { data: lead } = await supabase.from('lead')
    .select('id, title, buyer_firm_id, primary_contact_id, contact_name_raw, contact_phone_raw, buyer:buyer_firm_id(id, name)')
    .eq('id', leadId).single()
  if (!lead) return { error: 'Lead not found' }
  const [{ data: firms }, { data: types }, { data: quote }] = await Promise.all([
    supabase.from('firm').select('id, name, city').eq('tenant_id', tenantId).is('deleted_at', null).order('name').limit(500),
    supabase.from('relationship_type_master').select('code, label, tenant_id').is('deleted_at', null).order('sort_order'),
    supabase.from('quotation').select('id, quotation_number, total').eq('lead_id', leadId).eq('status', 'accepted')
      .is('deleted_at', null).order('accepted_at', { ascending: false, nullsFirst: false }).limit(1).maybeSingle(),
  ])
  const buyer = (Array.isArray(lead.buyer) ? lead.buyer[0] : lead.buyer) as { id: string; name: string } | null
  // "Shivam Hospital — VRF for new OPD wing" → "Shivam Hospital"
  const suggestedName = String(lead.title).split(/\s+[—–-]\s+|\s*[·|:]\s*/)[0].trim().slice(0, 120)
  const skip = new Set(['dealer', 'distributor', 'vendor', 'partner'])
  return {
    title: lead.title as string,
    firm: buyer,
    suggestedName,
    contact: lead.primary_contact_id
      ? { name: '', phone: null, existing: true }
      : lead.contact_name_raw ? { name: lead.contact_name_raw as string, phone: (lead.contact_phone_raw as string | null) ?? null, existing: false } : null,
    firms: (firms ?? []).map((f) => ({ id: f.id as string, name: f.name as string, city: (f.city as string | null) ?? null })),
    firmTypes: (types ?? []).filter((t) => !skip.has(t.code as string)).map((t) => ({ code: t.code as string, label: t.label as string })),
    acceptedQuote: quote ? { id: quote.id as string, number: quote.quotation_number as string, total: Number(quote.total) } : null,
  }
}

export async function markLeadWon(
  leadId: string,
  params: { remark?: string; create_project?: boolean; customer?: WonCustomer; quote_id?: string | null }
): Promise<{ ok: true; project_id: string | null; stage_label: string | null } | { error: string }> {
  const ctx = await getActorContext()
  if (!ctx) return { error: 'Not authenticated' }
  const { supabase, userId, tenantId } = ctx

  const { data: lead } = await supabase
    .from('lead')
    .select(
      `id, current_stage_id, title, segment, lead_number, owner_id,
       buyer_firm_id, architect_firm_id, primary_contact_id, contact_name_raw, contact_phone_raw, contact_email_raw,
       city, state, estimated_value, won_project_id`
    )
    .eq('id', leadId)
    .single()
  if (!lead) return { error: 'Lead not found' }
  if (lead.won_project_id) return { error: 'Lead already won and converted.' }

  const { data: wonStage } = await supabase
    .from('lead_stage')
    .select('id, label')
    .is('tenant_id', null)
    .eq('stage_key', 'won')
    .single()
  if (!wonStage) return { error: 'Won stage not seeded.' }

  // ── Customer ──
  let firmId: string | null = (lead.buyer_firm_id as string | null) ?? null
  if (!firmId && params.customer?.firm_id) {
    const { data: f } = await supabase.from('firm').select('id').eq('id', params.customer.firm_id).eq('tenant_id', tenantId).is('deleted_at', null).maybeSingle()
    if (!f) return { error: 'That customer wasn’t found' }
    firmId = f.id as string
  }
  if (!firmId && params.customer?.new_firm_name?.trim()) {
    const name = params.customer.new_firm_name.trim().replace(/\s+/g, ' ').slice(0, 200)
    const { data: same } = await supabase.from('firm').select('id').eq('tenant_id', tenantId).is('deleted_at', null).ilike('name', name).limit(1).maybeSingle()
    if (same) firmId = same.id as string
    else {
      const { createFirm } = await import('./contacts')
      const r = await createFirm({ name, type: params.customer.new_firm_type || 'customer', city: (lead.city as string | null) ?? undefined })
      if ('error' in r) return { error: `Couldn’t add the customer: ${r.error}` }
      firmId = r.id
    }
  }
  if (!firmId && params.create_project !== false) {
    return { error: 'Who is the customer? Pick one or type the company name.' }
  }

  // ── Contact person ──
  let contactId: string | null = (lead.primary_contact_id as string | null) ?? null
  if (!contactId && lead.contact_name_raw) {
    const phone = digits10(lead.contact_phone_raw as string | null)
    type Match = { id: string; firm_id: string | null }
    let match: Match | null = null
    if (phone.length === 10) {
      const { data: cands } = await supabase.from('contact').select('id, firm_id, phone').eq('tenant_id', tenantId).is('deleted_at', null).ilike('phone', `%${phone.slice(-6)}%`).limit(20)
      const hit = (cands ?? []).find((c) => digits10(c.phone as string) === phone)
      match = hit ? { id: hit.id as string, firm_id: (hit.firm_id as string | null) ?? null } : null
    }
    if (!match && firmId) {
      const { data: byName } = await supabase.from('contact').select('id, firm_id').eq('tenant_id', tenantId).eq('firm_id', firmId).is('deleted_at', null).ilike('full_name', String(lead.contact_name_raw).trim()).limit(1).maybeSingle()
      match = byName ? { id: byName.id as string, firm_id: (byName.firm_id as string | null) ?? null } : null
    }
    if (match) contactId = match.id
    else {
      const { data: c } = await supabase.from('contact').insert({
        tenant_id: tenantId, full_name: String(lead.contact_name_raw).trim().slice(0, 200), firm_id: firmId,
        phone: (lead.contact_phone_raw as string | null) ?? null, email: (lead.contact_email_raw as string | null) ?? null,
        city: (lead.city as string | null) ?? null,
      }).select('id').single()
      contactId = (c?.id as string | undefined) ?? null
    }
  }
  if (contactId && firmId) {
    // A contact with no firm yet joins the customer.
    await supabase.from('contact').update({ firm_id: firmId }).eq('id', contactId).is('firm_id', null)
  }

  // ── Won quote ──
  let wonQuote: { id: string; total: number } | null = null
  {
    let q = supabase.from('quotation').select('id, total').eq('lead_id', leadId).eq('status', 'accepted').is('deleted_at', null)
    if (params.quote_id) q = q.eq('id', params.quote_id)
    const { data } = await q.order('accepted_at', { ascending: false, nullsFirst: false }).limit(1).maybeSingle()
    if (data) wonQuote = { id: data.id as string, total: Number(data.total) }
  }

  // Optionally create the linked project
  let projectId: string | null = null
  let stageLabel: string | null = null
  if (params.create_project !== false) {
    // STAB-10: the project goes into the pipeline with the lead's segment
    // key if the company has it, else the company's first active pipeline.
    const { data: pipelines } = await supabase
      .from('pipeline')
      .select('key')
      .eq('tenant_id', tenantId)
      .eq('is_active', true)
      .order('sort_order')
      .order('name')
    const keys = (pipelines ?? []).map((p) => p.key as string)
    const segmentKey = keys.includes(lead.segment.toLowerCase()) ? lead.segment.toLowerCase() : keys[0]
    if (!segmentKey) {
      return { error: 'There is no pipeline to put the project in. Add one in Settings → Pipelines and stages, or mark the lead won without a project.' }
    }
    const { data: stageRows } = await supabase
      .from('pipeline_stage')
      .select('id, tenant_id, segment, is_active, stage_key, order_index, label, starts_won_projects')
      .or(`tenant_id.eq.${tenantId},tenant_id.is.null`)
      .eq('segment', segmentKey)
      .order('order_index', { ascending: true })
    const usable = visibleStages(stageRows ?? []).filter((st) => st.stage_key !== 'lost')
    // STAB-17b: start on the pipeline's "won projects start here" stage.
    const initStage = usable.find((st) => st.starts_won_projects) ?? usable[0] ?? null
    if (!initStage) {
      return { error: 'The project pipeline has no stages yet. Add them in Settings → Pipelines and stages, or mark the lead won without a project.' }
    }
    stageLabel = initStage.label as string

    const { data: newProj, error: projErr } = await supabase
      .from('project')
      .insert({
        tenant_id: tenantId,
        name: lead.title,
        segment: segmentKey,
        current_stage_id: initStage.id,
        owner_id: lead.owner_id,
        buyer_firm_id: firmId,
        architect_firm_id: lead.architect_firm_id ?? null,
        city: lead.city ?? null,
        estimated_value: lead.estimated_value ?? null,
      })
      .select('id')
      .single()
    if (projErr || !newProj) return { error: `Couldn’t create the project: ${projErr?.message ?? 'unknown error'}` }
    projectId = newProj.id as string

    const skipped = usable.filter((st) => (st.order_index as number) < (initStage.order_index as number)).map((st) => st.label)
    await supabase.from('project_stage_history').insert({
      tenant_id: tenantId,
      project_id: projectId,
      from_stage_id: null,
      to_stage_id: initStage.id,
      actor_id: userId,
      remark: skipped.length
        ? `Converted from won lead ${lead.lead_number} — ${skipped.join(', ')} done as a lead`
        : `Converted from won lead ${lead.lead_number}`,
    })

    await supabase.from('activity').insert({
      tenant_id: tenantId,
      entity_type: 'project',
      entity_id: projectId,
      project_id: projectId,
      type: 'created',
      actor_id: userId,
      content: { note: `Project created from won lead ${lead.lead_number}` },
    })

    // Quotes created at the lead stage now belong to the project
    await supabase
      .from('quotation')
      .update({ project_id: projectId, updated_at: new Date().toISOString() })
      .eq('lead_id', leadId)
      .is('project_id', null)

    if (wonQuote) {
      // The won quote and order value are manager fields on a project; set
      // here by the server after checking the quote is this lead's accepted one.
      const { createTrustedClient } = await import('@/lib/supabase/trusted')
      await createTrustedClient().from('project')
        .update({ won_quote_id: wonQuote.id, order_value: wonQuote.total, updated_at: new Date().toISOString() })
        .eq('id', projectId).eq('tenant_id', tenantId)
    }
  }

  // Update the lead — terminal state
  const nowIso = new Date().toISOString()
  await supabase
    .from('lead')
    .update({
      current_stage_id: wonStage.id,
      won_at: nowIso,
      won_project_id: projectId,
      buyer_firm_id: firmId,
      primary_contact_id: contactId,
      next_follow_up_on: null,
      last_activity_at: nowIso,
      updated_at: nowIso,
      updated_by: userId,
    })
    .eq('id', leadId)

  await supabase.from('lead_stage_history').insert({
    tenant_id: tenantId,
    lead_id: leadId,
    from_stage_id: lead.current_stage_id,
    to_stage_id: wonStage.id,
    actor_id: userId,
    remark: params.remark ?? 'Won',
  })

  await supabase.from('activity').insert({
    tenant_id: tenantId,
    entity_type: 'lead',
    entity_id: leadId,
    project_id: projectId,
    type: 'lead_won',
    actor_id: userId,
    content: {
      note: projectId ? `Won — project created` : 'Won',
      remark: params.remark ?? null,
      project_id: projectId,
    },
  })

  try {
    await inngest.send({
      name: 'lead.won' as never,
      data: { lead_id: leadId, project_id: projectId, value: wonQuote?.total ?? lead.estimated_value },
    } as never)
  } catch (e) { console.warn('inngest.send(lead.won) failed (non-fatal):', e) }

  revalidatePath(`/leads/${leadId}`)
  revalidatePath('/leads')
  revalidatePath('/dashboard')
  revalidatePath('/firms')
  if (projectId) revalidatePath(`/projects/${projectId}`)
  return { ok: true, project_id: projectId, stage_label: stageLabel }
}

// ─── markLeadLost ──────────────────────────────────────────────────────────

export async function markLeadLost(
  leadId: string,
  params: { reason_id: string; remark?: string }
): Promise<{ ok: true } | { error: string }> {
  const ctx = await getActorContext()
  if (!ctx) return { error: 'Not authenticated' }
  const { supabase, userId, tenantId } = ctx

  if (!params.reason_id) return { error: 'A loss reason is required.' }

  const { data: lead } = await supabase
    .from('lead')
    .select('id, current_stage_id, lead_number')
    .eq('id', leadId)
    .single()
  if (!lead) return { error: 'Lead not found' }

  const { data: lostStage } = await supabase
    .from('lead_stage')
    .select('id, label')
    .is('tenant_id', null)
    .eq('stage_key', 'lost')
    .single()
  if (!lostStage) return { error: 'Lost stage not seeded.' }

  const nowIso = new Date().toISOString()
  const { error } = await supabase
    .from('lead')
    .update({
      current_stage_id: lostStage.id,
      lost_at: nowIso,
      lost_reason_id: params.reason_id,
      lost_remark: params.remark ?? null,
      last_activity_at: nowIso,
      updated_at: nowIso,
      updated_by: userId,
    })
    .eq('id', leadId)
  if (error) return { error: error.message }

  await supabase.from('lead_stage_history').insert({
    tenant_id: tenantId,
    lead_id: leadId,
    from_stage_id: lead.current_stage_id,
    to_stage_id: lostStage.id,
    actor_id: userId,
    remark: params.remark ?? 'Lost',
  })

  await supabase.from('activity').insert({
    tenant_id: tenantId,
    entity_type: 'lead',
    entity_id: leadId,
    project_id: null,
    type: 'lead_lost',
    actor_id: userId,
    content: { note: 'Lead marked lost', remark: params.remark ?? null, reason_id: params.reason_id },
  })

  try {
    await inngest.send({
      name: 'lead.lost' as never,
      data: { lead_id: leadId, reason_id: params.reason_id },
    } as never)
  } catch (e) { console.warn('inngest.send(lead.lost) failed (non-fatal):', e) }

  revalidatePath(`/leads/${leadId}`)
  revalidatePath('/leads')
  return { ok: true }
}
