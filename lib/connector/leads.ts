// Capability: Relationship (leads) — PLAT-033: what connected AI tasks may do with leads.
// The database client here skips row security, so EVERY query is filtered by the
// member's tenant_id. There is no delete and no free-form query.
import type { SupabaseClient } from '@supabase/supabase-js'
import { todayIST } from '@/lib/dates/ist'
import type { Member } from './access'

type Lead = {
  id: string; lead_number: string; title: string; notes: string | null; source_id: string | null
  contact_name_raw: string | null; contact_phone_raw: string | null; contact_email_raw: string | null
  city: string | null; next_follow_up_on: string | null; current_stage_id: string
}
const COLS = 'id, lead_number, title, notes, source_id, contact_name_raw, contact_phone_raw, contact_email_raw, city, next_follow_up_on, current_stage_id'

const FREE_MAIL = new Set(['gmail.com', 'yahoo.com', 'yahoo.in', 'yahoo.co.in', 'hotmail.com', 'outlook.com', 'live.com', 'rediffmail.com', 'icloud.com', 'aol.com', 'protonmail.com'])

export const normEmail = (v?: string | null) => (v ?? '').trim().toLowerCase()
export const normPhone = (v?: string | null) => { const d = (v ?? '').replace(/\D/g, ''); return d.length >= 8 ? d.slice(-10) : '' }
export const normDomain = (v?: string | null) => {
  const s = (v ?? '').trim().toLowerCase()
  if (!s) return ''
  const host = (s.includes('@') ? s.split('@').pop()! : s.replace(/^[a-z]+:\/\//, '')).split(/[/?#]/)[0].replace(/^www\./, '')
  return host.includes('.') && !FREE_MAIL.has(host) ? host : ''
}
export const normName = (v?: string | null) =>
  (v ?? '').split(' · ')[0].toLowerCase().replace(/\([^)]*\)/g, ' ').replace(/\b(pvt|private|ltd|limited|llp|llc|inc|co)\b/g, ' ').replace(/[^a-z0-9]+/g, '')

export type Identity = { company?: string; email?: string; phone?: string; website?: string; lead_id?: string }

const websiteIn = (notes: string | null) => notes?.match(/^Website: *(\S+)/m)?.[1]

/** Strong match: same lead, email, phone or company web domain. Name match: only a warning. */
export function findMatch(leads: Lead[], q: Identity): { strong: Lead | null; byName: Lead | null } {
  const email = normEmail(q.email), phone = normPhone(q.phone), name = normName(q.company)
  const domain = normDomain(q.website) || normDomain(q.email)
  const strong =
    (q.lead_id && leads.find((l) => l.id === q.lead_id || l.lead_number === q.lead_id)) ||
    (email && leads.find((l) => normEmail(l.contact_email_raw) === email)) ||
    (phone && leads.find((l) => normPhone(l.contact_phone_raw) === phone)) ||
    (domain && leads.find((l) => normDomain(websiteIn(l.notes)) === domain || normDomain(l.contact_email_raw) === domain)) ||
    null
  const byName = !strong && name ? leads.find((l) => normName(l.title) === name) ?? null : null
  return { strong, byName }
}

export type Channel = 'email' | 'whatsapp' | 'call'
export type Outcome = 'drafted' | 'sent' | 'replied' | 'bounced' | 'not_interested' | 'do_not_contact' | 'done' | 'no_answer'

const LABEL: Record<Channel, string> = { email: 'Email', whatsapp: 'WhatsApp', call: 'Call' }
const DEFAULT_LINE = { Email: 'not sent', WhatsApp: 'not recorded', Call: 'none recorded' }
const DNC = 'DO NOT CONTACT'
const shortDate = (iso: string) => new Date(iso + 'T00:00:00Z').toLocaleDateString('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short' })

export const isDoNotContact = (notes: string | null) => !!notes?.startsWith('Outreach:') && notes.split('\n')[0].includes(DNC)

/** Rewrites the "Outreach:" first line that the Leads screen shows and filters on. */
export function updateOutreach(notes: string | null, channel: Channel, outcome: Outcome, date: string): { notes: string } {
  const lines = (notes ?? '').split('\n')
  const has = lines[0]?.startsWith('Outreach:')
  const head = has ? lines.shift()!.slice('Outreach:'.length) : ''
  const parts: Record<string, string> = { ...DEFAULT_LINE }
  let dnc = head.includes(DNC)
  for (const p of head.split(' · ')) {
    const m = p.trim().match(/^(Email|WhatsApp|Call): (.*)$/)
    if (m) parts[m[1]] = m[2]
  }
  const label = LABEL[channel], old = parts[label], d = shortDate(date)
  const wasSent = old.startsWith('sent')
  const text: Record<Outcome, string> = {
    drafted: wasSent ? old : 'drafted, not sent',
    sent: `sent ${d}`,
    replied: `${wasSent ? old.split(',')[0] : 'sent'}, replied ${d}`,
    bounced: `bounced ${d}`,
    not_interested: channel === 'call' ? `done ${d}, not interested` : `${wasSent ? old.split(',')[0] : 'sent'}, not interested`,
    do_not_contact: channel === 'call' ? `done ${d}` : old,
    done: `done ${d}`,
    no_answer: 'due',
  }
  parts[label] = text[outcome]
  if (outcome === 'do_not_contact') dnc = true
  const line = `Outreach: ${dnc ? DNC + ' · ' : ''}Email: ${parts.Email} · WhatsApp: ${parts.WhatsApp} · Call: ${parts.Call}`
  const rest = lines.join('\n')
  return { notes: rest ? `${line}\n${rest}` : line }
}

export class ToolError extends Error {}

async function loadLeads(db: SupabaseClient, m: Member): Promise<Lead[]> {
  const all: Lead[] = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db.from('lead').select(COLS)
      .eq('tenant_id', m.tenantId).is('deleted_at', null).order('id').range(from, from + 999)
    if (error) throw new ToolError(error.message)
    all.push(...((data ?? []) as Lead[]))
    if (!data || data.length < 1000) return all
  }
}

async function businesses(db: SupabaseClient, m: Member) {
  const { data, error } = await db.from('lead_source').select('id, code, label').eq('tenant_id', m.tenantId)
  if (error) throw new ToolError(error.message)
  return (data ?? []).filter((s) => s.code.startsWith('biz_')) as { id: string; code: string; label: string }[]
}

async function pickBusiness(db: SupabaseClient, m: Member, name: string) {
  const list = await businesses(db, m)
  const found = list.find((s) => s.label.toLowerCase() === name.trim().toLowerCase())
  if (!found) throw new ToolError(`Unknown business "${name}". Use one of: ${list.map((s) => s.label).join(', ')}`)
  return found
}

const summary = (l: Lead, labels: Map<string, string>) => ({
  lead_id: l.lead_number, title: l.title, business: labels.get(l.source_id ?? '') ?? null,
  contact: l.contact_name_raw, email: l.contact_email_raw, phone: l.contact_phone_raw, city: l.city,
  follow_up_on: l.next_follow_up_on, do_not_contact: isDoNotContact(l.notes),
  outreach: l.notes?.startsWith('Outreach:') ? l.notes.split('\n')[0].slice(10) : null,
})

const labelMap = async (db: SupabaseClient, m: Member) => new Map((await businesses(db, m)).map((s) => [s.id, s.label]))

export async function checkCompanies(db: SupabaseClient, m: Member, args: { companies: Identity[] }) {
  if (!Array.isArray(args.companies) || args.companies.length === 0 || args.companies.length > 100) throw new ToolError('Give 1 to 100 companies.')
  const [leads, labels] = [await loadLeads(db, m), await labelMap(db, m)]
  return args.companies.map((q) => {
    const { strong, byName } = findMatch(leads, q)
    return {
      asked: q,
      result: strong ? 'exists' : byName ? 'same_name_check_first' : 'new',
      lead: strong || byName ? summary((strong ?? byName)!, labels) : null,
    }
  })
}

export type NewLead = Identity & { business: string; company: string; contact_name?: string; city?: string; notes?: string; different_company?: boolean }

export async function addLead(db: SupabaseClient, m: Member, args: NewLead) {
  const company = args.company?.trim()
  if (!company) throw new ToolError('company is required')
  if (!args.business) throw new ToolError('business is required')
  const biz = await pickBusiness(db, m, args.business)
  const leads = await loadLeads(db, m)
  const { strong, byName } = findMatch(leads, { ...args, lead_id: undefined })
  const labels = await labelMap(db, m)
  if (strong) return { added: false, reason: 'already exists', lead: summary(strong, labels) }
  if (byName && !args.different_company) {
    return { added: false, reason: 'a lead with the same company name exists; send different_company: true only if it really is another company', lead: summary(byName, labels) }
  }
  const { data: stage, error: stageErr } = await db.from('lead_stage').select('id').is('tenant_id', null).eq('stage_key', 'new').single()
  if (stageErr || !stage) throw new ToolError('Lead stages are missing')
  const notes = [
    'Outreach: Email: not sent · WhatsApp: not recorded · Call: none recorded',
    args.website ? `Website: ${args.website.trim()}` : null,
    args.notes?.trim().slice(0, 4000).replace(/^Outreach:/gim, 'Note:') || null,
    `Added by a connected task on ${shortDate(todayIST())}`,
  ].filter(Boolean).join('\n')
  const { data, error } = await db.from('lead').insert({
    tenant_id: m.tenantId, title: `${company} · ${biz.label}`, segment: 'generic', source_id: biz.id,
    current_stage_id: stage.id, owner_id: m.userId, created_by: m.userId, updated_by: m.userId,
    contact_name_raw: args.contact_name?.trim() || null, contact_phone_raw: args.phone?.trim() || null,
    contact_email_raw: normEmail(args.email) || null, city: args.city?.trim() || null, state: null, notes,
  }).select(COLS).single()
  if (error) throw new ToolError(error.message)
  await db.from('lead_stage_history').insert({
    tenant_id: m.tenantId, lead_id: (data as Lead).id, from_stage_id: null, to_stage_id: stage.id, actor_id: m.userId, remark: 'Added by a connected task',
  })
  return { added: true, lead: summary(data as Lead, labels) }
}

export type Record_ = Identity & {
  channel: Channel; outcome: Outcome; date?: string; follow_up_on?: string | null; note?: string; reference?: string
}

const isDate = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().startsWith(v)
const CHANNELS: Channel[] = ['email', 'whatsapp', 'call']
const OUTCOMES: Outcome[] = ['drafted', 'sent', 'replied', 'bounced', 'not_interested', 'do_not_contact', 'done', 'no_answer']

export async function recordOutreach(db: SupabaseClient, m: Member, args: Record_) {
  if (!CHANNELS.includes(args.channel)) throw new ToolError(`channel must be one of ${CHANNELS.join(', ')}`)
  if (!OUTCOMES.includes(args.outcome)) throw new ToolError(`outcome must be one of ${OUTCOMES.join(', ')}`)
  const date = args.date ?? todayIST()
  if (!isDate(date)) throw new ToolError('date must be YYYY-MM-DD')
  if (args.follow_up_on && !isDate(args.follow_up_on)) throw new ToolError('follow_up_on must be YYYY-MM-DD or null')
  if (!args.lead_id && !args.email && !args.phone && !args.company) throw new ToolError('Say which lead: lead_id, email, phone or company.')

  const leads = await loadLeads(db, m)
  const { strong, byName } = findMatch(leads, args)
  const lead = strong ?? (!args.lead_id && !args.email && !args.phone ? byName : null)
  if (!lead) return { recorded: false, reason: 'no such lead; add it with add_lead first' }

  // The same event sent twice (a retried run) is recorded once.
  const ref = args.reference?.trim().slice(0, 200)
  const history = `${date} · ${LABEL[args.channel]} ${args.outcome.replace(/_/g, ' ')}${args.note ? ': ' + args.note.replace(/\s+/g, ' ').trim().slice(0, 500) : ''}${ref ? ` [${ref}]` : ''}`
  const labels = await labelMap(db, m)
  if ((lead.notes ?? '').split('\n').includes(history)) return { recorded: false, reason: 'already recorded', lead: summary(lead, labels) }

  const blocked = isDoNotContact(lead.notes)
  const notes = `${updateOutreach(lead.notes, args.channel, args.outcome, date).notes}\n${history}`
  const stop = blocked || ['do_not_contact', 'not_interested', 'bounced'].includes(args.outcome)
  const nowIso = new Date().toISOString()
  const patch: Record<string, unknown> = { notes, last_activity_at: nowIso, updated_at: nowIso, updated_by: m.userId }
  if (stop) patch.next_follow_up_on = null
  else if (args.follow_up_on !== undefined) patch.next_follow_up_on = args.follow_up_on

  // First real contact moves New → Contacted.
  if (['sent', 'replied', 'done', 'not_interested'].includes(args.outcome)) {
    const { data: stages } = await db.from('lead_stage').select('id, stage_key').is('tenant_id', null).in('stage_key', ['new', 'contacted'])
    const from = stages?.find((s) => s.stage_key === 'new'), to = stages?.find((s) => s.stage_key === 'contacted')
    if (from && to && lead.current_stage_id === from.id) {
      patch.current_stage_id = to.id
      await db.from('lead_stage_history').insert({
        tenant_id: m.tenantId, lead_id: lead.id, from_stage_id: from.id, to_stage_id: to.id, actor_id: m.userId, remark: `${LABEL[args.channel]} ${args.outcome}`,
      })
    }
  }
  const { data, error } = await db.from('lead').update(patch).eq('tenant_id', m.tenantId).eq('id', lead.id).select(COLS).single()
  if (error) throw new ToolError(error.message)
  await db.from('activity').insert({
    tenant_id: m.tenantId, entity_type: 'lead', entity_id: lead.id, project_id: null, type: 'note', actor_id: m.userId, content: { note: history },
  })
  return {
    recorded: true,
    ...(blocked ? { warning: 'This lead is marked DO NOT CONTACT. Do not send anything more.' } : {}),
    lead: summary(data as Lead, labels),
  }
}

export async function listLeads(db: SupabaseClient, m: Member, args: { business?: string; due_by?: string; search?: string; limit?: number }) {
  if (args.due_by && !isDate(args.due_by)) throw new ToolError('due_by must be YYYY-MM-DD')
  const biz = args.business ? await pickBusiness(db, m, args.business) : null
  const labels = await labelMap(db, m)
  const q = args.search?.trim().toLowerCase()
  let leads = (await loadLeads(db, m)).filter((l) =>
    (!biz || l.source_id === biz.id) &&
    (!args.due_by || (!!l.next_follow_up_on && l.next_follow_up_on <= args.due_by)) &&
    (!q || [l.title, l.contact_name_raw, l.contact_email_raw, l.contact_phone_raw].some((v) => v?.toLowerCase().includes(q))))
  if (args.due_by) leads = leads.sort((a, b) => a.next_follow_up_on!.localeCompare(b.next_follow_up_on!))
  const limit = Math.min(Math.max(Math.round(args.limit ?? 30), 1), 100)
  return { total: leads.length, leads: leads.slice(0, limit).map((l) => summary(l, labels)) }
}
