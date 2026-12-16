'use server'
// Capability: Platform (pipelines + stages) — STAB-10 (PRJ-01/02/03, PLAT-026).
// The owner keeps the company's pipelines, their stages and stage gates.
// Rules (also enforced in the database, migration 0088):
//   - a stage's pipeline and key never change; rename freely;
//   - a stage that projects have used can't be deleted — retire it;
//   - a retired stage stays on projects already there, nobody moves into it;
//   - gate changes apply to future moves only (past moves aren't re-checked).
// Writes go through the owner's own login (row rules allow the owner only);
// every change writes an audit_log row.

import { revalidatePath } from 'next/cache'
import { createClient } from '@/lib/supabase/server'
import { createTrustedClient } from '@/lib/supabase/trusted'
import { GATE_CHOICES, slugKey } from '@/lib/pipelines/editor'

type Ok<T = object> = ({ ok: true } & T) | { error: string }

type Owner = { supabase: Awaited<ReturnType<typeof createClient>>; userId: string; tenantId: string }

async function owner(): Promise<Owner | { error: string }> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: 'Not authenticated' }
  const { data: profile } = await supabase.from('user_profile').select('tenant_id, role').eq('id', user.id).single()
  if (!profile || profile.role !== 'admin') return { error: 'Only the owner can change pipelines and stages' }
  return { supabase, userId: user.id, tenantId: profile.tenant_id as string }
}

async function audit(tenantId: string, userId: string, entity: string, id: string, action: string, oldV: unknown, newV: unknown) {
  await createTrustedClient().from('audit_log').insert({
    tenant_id: tenantId, entity_type: entity, entity_id: id, action,
    actor_id: userId, actor_role: 'admin', old_value: oldV ?? null, new_value: newV ?? null,
  })
}

function done() {
  revalidatePath('/admin/pipelines')
  revalidatePath('/projects')
}

const COLOR = /^#[0-9a-fA-F]{6}$/

// ─── Pipelines ──────────────────────────────────────────────────────

export async function createPipeline(input: { name: string; copy_from?: string | null }): Promise<Ok<{ key: string }>> {
  const ctx = await owner(); if ('error' in ctx) return { error: ctx.error }
  const { supabase, userId, tenantId } = ctx
  const name = input.name.trim()
  if (name.length < 2 || name.length > 80) return { error: 'Give the pipeline a name (2–80 characters).' }

  const { data: existing } = await supabase.from('pipeline').select('key, sort_order')
  const keys = new Set((existing ?? []).map((p) => p.key as string))
  let key = slugKey(name)
  for (let i = 2; keys.has(key); i++) key = `${slugKey(name).slice(0, 36)}_${i}`
  const sort = Math.max(0, ...(existing ?? []).map((p) => p.sort_order as number)) + 10

  const { data: row, error } = await supabase.from('pipeline')
    .insert({ tenant_id: tenantId, key, name, sort_order: sort, created_by: userId, updated_by: userId })
    .select('id').single()
  if (error || !row) return { error: error?.message ?? 'Could not add the pipeline' }

  if (input.copy_from) {
    const { data: src } = await supabase.from('pipeline_stage')
      .select('id, stage_key, label, order_index, color, is_paving_stage, is_terminal, sla_days, is_active, substages_in_order, substage_rule, default_mode, default_user_id, default_department, starts_won_projects')
      .eq('tenant_id', tenantId).eq('segment', input.copy_from).order('order_index')
    for (const s of src ?? []) {
      if (s.is_active === false) continue
      const { data: ns, error: e } = await supabase.from('pipeline_stage').insert({
        tenant_id: tenantId, segment: key, stage_key: s.stage_key, label: s.label, order_index: s.order_index,
        color: s.color, is_paving_stage: s.is_paving_stage, is_terminal: s.is_terminal, sla_days: s.sla_days,
        substages_in_order: s.substages_in_order, substage_rule: s.substage_rule, default_mode: s.default_mode,
        starts_won_projects: s.starts_won_projects,
        default_user_id: s.default_user_id, default_department: s.default_department,
      }).select('id').single()
      if (e || !ns) return { error: e?.message ?? 'Could not copy the stages' }
      const { data: gates } = await supabase.from('gate_requirement')
        .select('required_document_type, required_field_name, label, is_hard, sort_order').eq('pipeline_stage_id', s.id)
      if (gates?.length) {
        await supabase.from('gate_requirement').insert(gates.map((g) => ({ ...g, tenant_id: tenantId, pipeline_stage_id: ns.id })))
      }
      // STAB-12: sub-stages come along (retired ones stay behind).
      const { data: subs } = await supabase.from('pipeline_substage')
        .select('substage_key, label, order_index, color, is_watch_stage, sla_days, notes, is_auto, default_mode, default_user_id, default_department')
        .eq('pipeline_stage_id', s.id).eq('is_active', true)
      if (subs?.length) {
        await supabase.from('pipeline_substage').insert(subs.map((x) => ({ ...x, tenant_id: tenantId, pipeline_stage_id: ns.id })))
      }
    }
  }

  await audit(tenantId, userId, 'pipeline', row.id, 'pipeline_created', null, { key, name, copy_from: input.copy_from ?? null })
  done()
  return { ok: true, key }
}

export async function updatePipeline(input: { id: string; name?: string; is_active?: boolean }): Promise<Ok> {
  const ctx = await owner(); if ('error' in ctx) return { error: ctx.error }
  const { supabase, userId, tenantId } = ctx
  const { data: before } = await supabase.from('pipeline').select('id, key, name, is_active').eq('id', input.id).single()
  if (!before) return { error: 'Pipeline not found' }
  const patch: Record<string, unknown> = { updated_by: userId }
  if (input.name !== undefined) {
    const name = input.name.trim()
    if (name.length < 2 || name.length > 80) return { error: 'Give the pipeline a name (2–80 characters).' }
    patch.name = name
  }
  if (input.is_active !== undefined) patch.is_active = input.is_active
  const { error } = await supabase.from('pipeline').update(patch).eq('id', input.id)
  if (error) return { error: error.message }
  await audit(tenantId, userId, 'pipeline', input.id,
    input.is_active === false ? 'pipeline_retired' : input.is_active === true ? 'pipeline_restored' : 'pipeline_renamed',
    before, { ...before, ...patch })
  done()
  return { ok: true }
}

export async function movePipeline(id: string, dir: 'up' | 'down'): Promise<Ok> {
  const ctx = await owner(); if ('error' in ctx) return { error: ctx.error }
  const { supabase } = ctx
  const { data: rows } = await supabase.from('pipeline').select('id, sort_order').order('sort_order').order('name')
  const list = [...(rows ?? [])]
  const i = list.findIndex((r) => r.id === id)
  const j = dir === 'up' ? i - 1 : i + 1
  if (i < 0 || j < 0 || j >= list.length) return { ok: true }
  ;[list[i], list[j]] = [list[j], list[i]]
  for (const [n, r] of list.entries()) {
    if (r.sort_order !== (n + 1) * 10) await supabase.from('pipeline').update({ sort_order: (n + 1) * 10 }).eq('id', r.id)
  }
  done()
  return { ok: true }
}

// ─── Stages ─────────────────────────────────────────────────────────

async function renumber(supabase: Awaited<ReturnType<typeof createClient>>, ids: string[]) {
  // Two passes so no two stages hold the same number mid-way (no unique rule today, but keeps it clean).
  for (const [n, id] of ids.entries()) await supabase.from('pipeline_stage').update({ order_index: 1000 + n }).eq('id', id)
  for (const [n, id] of ids.entries()) await supabase.from('pipeline_stage').update({ order_index: n + 1 }).eq('id', id)
}

export async function addStage(input: { pipeline_key: string; label: string; after_stage_id?: string | null }): Promise<Ok> {
  const ctx = await owner(); if ('error' in ctx) return { error: ctx.error }
  const { supabase, userId, tenantId } = ctx
  const label = input.label.trim()
  if (label.length < 2 || label.length > 60) return { error: 'Give the stage a name (2–60 characters).' }

  const { data: pipe } = await supabase.from('pipeline').select('key').eq('key', input.pipeline_key).maybeSingle()
  if (!pipe) return { error: 'Pipeline not found' }
  const { data: stages } = await supabase.from('pipeline_stage')
    .select('id, stage_key, order_index').eq('tenant_id', tenantId).eq('segment', input.pipeline_key).order('order_index')
  const list = stages ?? []
  const keys = new Set(list.map((s) => s.stage_key as string))
  let key = slugKey(label)
  for (let i = 2; keys.has(key); i++) key = `${slugKey(label).slice(0, 36)}_${i}`

  const { data: row, error } = await supabase.from('pipeline_stage').insert({
    tenant_id: tenantId, segment: input.pipeline_key, stage_key: key, label,
    order_index: (list.at(-1)?.order_index as number ?? 0) + 1,
  }).select('id').single()
  if (error || !row) return { error: error?.message ?? 'Could not add the stage' }

  // Place it after the chosen stage (default: before the closing stages, i.e. at the end of the open ones).
  const ids = list.map((s) => s.id as string)
  const at = input.after_stage_id ? ids.indexOf(input.after_stage_id) + 1 : ids.length
  ids.splice(at <= 0 ? ids.length : at, 0, row.id)
  await renumber(supabase, ids)

  await audit(tenantId, userId, 'pipeline_stage', row.id, 'stage_added', null, { pipeline: input.pipeline_key, key, label })
  done()
  return { ok: true }
}

export async function updateStage(input: {
  id: string
  label?: string
  color?: string
  sla_days?: number | null
  is_terminal?: boolean
  is_paving_stage?: boolean
  starts_won_projects?: boolean
}): Promise<Ok> {
  const ctx = await owner(); if ('error' in ctx) return { error: ctx.error }
  const { supabase, userId, tenantId } = ctx
  const { data: before } = await supabase.from('pipeline_stage')
    .select('id, tenant_id, segment, label, color, sla_days, is_terminal, is_paving_stage, starts_won_projects').eq('id', input.id).single()
  if (!before || before.tenant_id !== tenantId) return { error: 'Stage not found' }
  const patch: Record<string, unknown> = {}
  if (input.label !== undefined) {
    const label = input.label.trim()
    if (label.length < 2 || label.length > 60) return { error: 'Give the stage a name (2–60 characters).' }
    patch.label = label
  }
  if (input.color !== undefined) {
    if (!COLOR.test(input.color)) return { error: 'Pick a colour' }
    patch.color = input.color
  }
  if (input.sla_days !== undefined) {
    if (input.sla_days !== null && (!Number.isInteger(input.sla_days) || input.sla_days < 1 || input.sla_days > 365)) {
      return { error: 'Days allowed in a stage: a whole number from 1 to 365, or blank' }
    }
    patch.sla_days = input.sla_days
  }
  if (input.is_terminal !== undefined) patch.is_terminal = input.is_terminal
  if (input.is_paving_stage !== undefined) patch.is_paving_stage = input.is_paving_stage
  if (input.starts_won_projects !== undefined) {
    if (input.starts_won_projects && before.is_terminal) return { error: 'A final stage can’t be where won projects start' }
    patch.starts_won_projects = input.starts_won_projects
    // STAB-17b: one start stage per pipeline — clear the previous one first.
    if (input.starts_won_projects) {
      await supabase.from('pipeline_stage').update({ starts_won_projects: false })
        .eq('tenant_id', tenantId).eq('segment', before.segment as string).neq('id', input.id).eq('starts_won_projects', true)
    }
  }
  if (Object.keys(patch).length === 0) return { ok: true }
  const { error } = await supabase.from('pipeline_stage').update(patch).eq('id', input.id)
  if (error) return { error: error.message }
  await audit(tenantId, userId, 'pipeline_stage', input.id, 'stage_updated', before, { ...before, ...patch })
  done()
  return { ok: true }
}

export async function moveStage(id: string, dir: 'up' | 'down'): Promise<Ok> {
  const ctx = await owner(); if ('error' in ctx) return { error: ctx.error }
  const { supabase, tenantId } = ctx
  const { data: st } = await supabase.from('pipeline_stage').select('id, segment, tenant_id').eq('id', id).single()
  if (!st || st.tenant_id !== tenantId) return { error: 'Stage not found' }
  const { data: rows } = await supabase.from('pipeline_stage')
    .select('id').eq('tenant_id', tenantId).eq('segment', st.segment).order('order_index')
  const ids = (rows ?? []).map((r) => r.id as string)
  const i = ids.indexOf(id)
  const j = dir === 'up' ? i - 1 : i + 1
  if (i < 0 || j < 0 || j >= ids.length) return { ok: true }
  ;[ids[i], ids[j]] = [ids[j], ids[i]]
  await renumber(supabase, ids)
  done()
  return { ok: true }
}

export async function setStageRetired(id: string, retired: boolean): Promise<Ok> {
  const ctx = await owner(); if ('error' in ctx) return { error: ctx.error }
  const { supabase, userId, tenantId } = ctx
  const { data: st } = await supabase.from('pipeline_stage')
    .select('id, segment, tenant_id, label, is_active, stage_key').eq('id', id).single()
  if (!st || st.tenant_id !== tenantId) return { error: 'Stage not found' }
  if (retired) {
    const { count } = await supabase.from('pipeline_stage').select('id', { count: 'exact', head: true })
      .eq('tenant_id', tenantId).eq('segment', st.segment).eq('is_active', true).neq('id', id).neq('stage_key', 'lost')
    if (!count) return { error: 'A pipeline needs at least one stage in use' }
  }
  const { error } = await supabase.from('pipeline_stage').update({ is_active: !retired }).eq('id', id)
  if (error) return { error: error.message }
  await audit(tenantId, userId, 'pipeline_stage', id, retired ? 'stage_retired' : 'stage_restored', { is_active: st.is_active }, { is_active: !retired })
  done()
  return { ok: true }
}

export async function deleteStage(id: string): Promise<Ok> {
  const ctx = await owner(); if ('error' in ctx) return { error: ctx.error }
  const { supabase, userId, tenantId } = ctx
  const { data: st } = await supabase.from('pipeline_stage').select('id, tenant_id, label, segment, stage_key').eq('id', id).single()
  if (!st || st.tenant_id !== tenantId) return { error: 'Stage not found' }
  // Projects can't be read past the row rules here for other users' archived rows, so ask the
  // database with the trusted client (counts only).
  const t = createTrustedClient()
  const [{ count: onIt }, { count: hist }] = await Promise.all([
    t.from('project').select('id', { count: 'exact', head: true }).eq('current_stage_id', id),
    t.from('project_stage_history').select('id', { count: 'exact', head: true }).or(`from_stage_id.eq.${id},to_stage_id.eq.${id}`),
  ])
  if ((onIt ?? 0) > 0 || (hist ?? 0) > 0) {
    return { error: `“${st.label}” has been used by projects, so it can’t be deleted. Retire it instead — it stays on old projects but nobody can move into it.` }
  }
  const { error } = await supabase.from('pipeline_stage').delete().eq('id', id)
  if (error) return { error: error.message }
  await audit(tenantId, userId, 'pipeline_stage', id, 'stage_deleted', st, null)
  done()
  return { ok: true }
}

// ─── Stage people + sub-stages (STAB-12) ────────────────────────────
// Who works a stage by default (project owner / a named person / anyone in a
// department, who takes it), whether its sub-stages go in order, and what
// happens when a stage is finished with sub-stages still open. Sub-stages the
// app works out from orders, stock and dispatch (is_auto) can be renamed,
// reordered and retired, but nobody is assigned to them.

type People = { default_mode?: 'project_owner' | 'user' | 'department' | 'stage'; default_user_id?: string | null; default_department?: string | null }

async function checkPeople(supabase: Owner['supabase'], tenantId: string, p: People, allowStage: boolean): Promise<Record<string, unknown> | { error: string }> {
  if (p.default_mode === undefined) return {}
  const modes = allowStage ? ['stage', 'project_owner', 'user', 'department'] : ['project_owner', 'user', 'department']
  if (!modes.includes(p.default_mode)) return { error: 'Choose who works this by default' }
  if (p.default_mode === 'user') {
    if (!p.default_user_id) return { error: 'Choose the person' }
    const { data: u } = await supabase.from('user_profile').select('id, tenant_id, is_active, role').eq('id', p.default_user_id).maybeSingle()
    if (!u || u.tenant_id !== tenantId || !u.is_active || u.role === 'dealer') return { error: 'Choose an active person in the company' }
    return { default_mode: 'user', default_user_id: u.id, default_department: null }
  }
  if (p.default_mode === 'department') {
    const dept = (p.default_department ?? '').trim().toLowerCase()
    if (!dept) return { error: 'Choose the department' }
    const { data: d } = await supabase.from('department').select('is_active').eq('tenant_id', tenantId).eq('key', dept).maybeSingle()
    if (!d?.is_active) return { error: 'Choose one of your departments (Settings \u2192 Team and departments)' }
    return { default_mode: 'department', default_user_id: null, default_department: dept }
  }
  return { default_mode: p.default_mode, default_user_id: null, default_department: null }
}

export async function updateStageWork(input: People & {
  id: string
  substages_in_order?: boolean
  substage_rule?: 'block' | 'remind' | 'none'
}): Promise<Ok> {
  const ctx = await owner(); if ('error' in ctx) return { error: ctx.error }
  const { supabase, userId, tenantId } = ctx
  const { data: before } = await supabase.from('pipeline_stage')
    .select('id, tenant_id, substages_in_order, substage_rule, default_mode, default_user_id, default_department').eq('id', input.id).single()
  if (!before || before.tenant_id !== tenantId) return { error: 'Stage not found' }
  const people = await checkPeople(supabase, tenantId, input, false)
  if ('error' in people) return { error: people.error as string }
  const patch: Record<string, unknown> = { ...people }
  if (input.substages_in_order !== undefined) patch.substages_in_order = input.substages_in_order
  if (input.substage_rule !== undefined) {
    if (!['block', 'remind', 'none'].includes(input.substage_rule)) return { error: 'Choose what happens with open sub-stages' }
    patch.substage_rule = input.substage_rule
  }
  if (Object.keys(patch).length === 0) return { ok: true }
  const { error } = await supabase.from('pipeline_stage').update(patch).eq('id', input.id)
  if (error) return { error: error.message }
  await audit(tenantId, userId, 'pipeline_stage', input.id, 'stage_work_updated', before, { ...before, ...patch })
  done()
  return { ok: true }
}

async function substageOf(supabase: Owner['supabase'], tenantId: string, id: string) {
  const { data } = await supabase.from('pipeline_substage')
    .select('id, tenant_id, pipeline_stage_id, substage_key, label, order_index, sla_days, is_active, is_auto, default_mode, default_user_id, default_department')
    .eq('id', id).maybeSingle()
  return data && data.tenant_id === tenantId ? data : null
}

export async function addSubstage(input: { stage_id: string; label: string }): Promise<Ok> {
  const ctx = await owner(); if ('error' in ctx) return { error: ctx.error }
  const { supabase, userId, tenantId } = ctx
  const label = input.label.trim()
  if (label.length < 2 || label.length > 60) return { error: 'Give the sub-stage a name (2–60 characters).' }
  const { data: st } = await supabase.from('pipeline_stage').select('id, tenant_id, is_terminal').eq('id', input.stage_id).single()
  if (!st || st.tenant_id !== tenantId) return { error: 'Stage not found' }
  if (st.is_terminal) return { error: 'A final stage has no sub-stages — the project is finished when it gets there' }
  const { data: existing } = await supabase.from('pipeline_substage').select('substage_key, order_index').eq('pipeline_stage_id', input.stage_id)
  const keys = new Set((existing ?? []).map((x) => x.substage_key as string))
  let key = slugKey(label)
  for (let i = 2; keys.has(key); i++) key = `${slugKey(label).slice(0, 36)}_${i}`
  const { data: row, error } = await supabase.from('pipeline_substage').insert({
    tenant_id: tenantId, pipeline_stage_id: input.stage_id, substage_key: key, label,
    order_index: Math.max(0, ...(existing ?? []).map((x) => x.order_index as number)) + 10,
  }).select('id').single()
  if (error || !row) return { error: error?.message ?? 'Could not add the sub-stage' }
  await audit(tenantId, userId, 'pipeline_substage', row.id, 'substage_added', null, { stage_id: input.stage_id, key, label })
  done()
  return { ok: true }
}

export async function updateSubstage(input: People & { id: string; label?: string; sla_days?: number | null }): Promise<Ok> {
  const ctx = await owner(); if ('error' in ctx) return { error: ctx.error }
  const { supabase, userId, tenantId } = ctx
  const before = await substageOf(supabase, tenantId, input.id)
  if (!before) return { error: 'Sub-stage not found' }
  const patch: Record<string, unknown> = {}
  if (input.label !== undefined) {
    const label = input.label.trim()
    if (label.length < 2 || label.length > 60) return { error: 'Give the sub-stage a name (2–60 characters).' }
    patch.label = label
  }
  if (input.sla_days !== undefined) {
    if (input.sla_days !== null && (!Number.isInteger(input.sla_days) || input.sla_days < 1 || input.sla_days > 365)) {
      return { error: 'Days allowed: a whole number from 1 to 365, or blank' }
    }
    patch.sla_days = input.sla_days
  }
  if (input.default_mode !== undefined) {
    if (before.is_auto) return { error: 'This sub-stage is worked out from orders and dispatch — nobody is assigned to it' }
    const people = await checkPeople(supabase, tenantId, input, true)
    if ('error' in people) return { error: people.error as string }
    Object.assign(patch, people)
  }
  if (Object.keys(patch).length === 0) return { ok: true }
  const { error } = await supabase.from('pipeline_substage').update(patch).eq('id', input.id)
  if (error) return { error: error.message }
  await audit(tenantId, userId, 'pipeline_substage', input.id, 'substage_updated', before, { ...before, ...patch })
  done()
  return { ok: true }
}

export async function moveSubstage(id: string, dir: 'up' | 'down'): Promise<Ok> {
  const ctx = await owner(); if ('error' in ctx) return { error: ctx.error }
  const { supabase, tenantId } = ctx
  const sub = await substageOf(supabase, tenantId, id)
  if (!sub) return { error: 'Sub-stage not found' }
  const { data: rows } = await supabase.from('pipeline_substage').select('id').eq('pipeline_stage_id', sub.pipeline_stage_id).order('order_index')
  const ids = (rows ?? []).map((r) => r.id as string)
  const i = ids.indexOf(id)
  const j = dir === 'up' ? i - 1 : i + 1
  if (i < 0 || j < 0 || j >= ids.length) return { ok: true }
  ;[ids[i], ids[j]] = [ids[j], ids[i]]
  for (const [n, sid] of ids.entries()) await supabase.from('pipeline_substage').update({ order_index: (n + 1) * 10 }).eq('id', sid)
  done()
  return { ok: true }
}

export async function setSubstageRetired(id: string, retired: boolean): Promise<Ok> {
  const ctx = await owner(); if ('error' in ctx) return { error: ctx.error }
  const { supabase, userId, tenantId } = ctx
  const sub = await substageOf(supabase, tenantId, id)
  if (!sub) return { error: 'Sub-stage not found' }
  const { error } = await supabase.from('pipeline_substage').update({ is_active: !retired }).eq('id', id)
  if (error) return { error: error.message }
  await audit(tenantId, userId, 'pipeline_substage', id, retired ? 'substage_retired' : 'substage_restored', { is_active: sub.is_active }, { is_active: !retired })
  done()
  return { ok: true }
}

export async function deleteSubstage(id: string): Promise<Ok> {
  const ctx = await owner(); if ('error' in ctx) return { error: ctx.error }
  const { supabase, userId, tenantId } = ctx
  const sub = await substageOf(supabase, tenantId, id)
  if (!sub) return { error: 'Sub-stage not found' }
  if (sub.is_auto) return { error: `“${sub.label}” is worked out from orders and dispatch — retire it instead` }
  const { count } = await createTrustedClient().from('project_stage_work').select('id', { count: 'exact', head: true }).eq('pipeline_substage_id', id)
  if ((count ?? 0) > 0) return { error: `“${sub.label}” has been used by projects, so it can’t be deleted. Retire it instead.` }
  const { error } = await supabase.from('pipeline_substage').delete().eq('id', id)
  if (error) return { error: error.message }
  await audit(tenantId, userId, 'pipeline_substage', id, 'substage_deleted', sub, null)
  done()
  return { ok: true }
}

// ─── Gates ──────────────────────────────────────────────────────────

export async function addGate(input: { stage_id: string; choice: string; document_name?: string; is_hard: boolean }): Promise<Ok> {
  const ctx = await owner(); if ('error' in ctx) return { error: ctx.error }
  const { supabase, userId, tenantId } = ctx
  const { data: st } = await supabase.from('pipeline_stage').select('id, tenant_id').eq('id', input.stage_id).single()
  if (!st || st.tenant_id !== tenantId) return { error: 'Stage not found' }

  let row: { required_document_type: string | null; required_field_name: string | null; label: string }
  if (input.choice === 'upload') {
    const name = (input.document_name ?? '').trim()
    if (name.length < 2 || name.length > 60) return { error: 'Name the document that must be uploaded.' }
    row = { required_document_type: slugKey(name), required_field_name: null, label: name }
  } else {
    const c = GATE_CHOICES.find((g) => g.value === input.choice)
    if (!c || c.value === 'upload') return { error: 'Choose what must be in place' }
    row = { required_document_type: c.document ?? null, required_field_name: c.field ?? null, label: c.label }
  }
  const { data: existing } = await supabase.from('gate_requirement')
    .select('id, required_document_type, required_field_name, sort_order').eq('pipeline_stage_id', input.stage_id)
  if ((existing ?? []).some((g) => g.required_document_type === row.required_document_type && g.required_field_name === row.required_field_name)) {
    return { error: 'This stage already has that check' }
  }
  const { data: g, error } = await supabase.from('gate_requirement').insert({
    tenant_id: tenantId, pipeline_stage_id: input.stage_id, ...row, is_hard: input.is_hard,
    sort_order: Math.max(0, ...(existing ?? []).map((e) => e.sort_order as number)) + 1,
  }).select('id').single()
  if (error || !g) return { error: error?.message ?? 'Could not add the check' }
  await audit(tenantId, userId, 'gate_requirement', g.id, 'gate_added', null, { stage_id: input.stage_id, ...row, is_hard: input.is_hard })
  done()
  return { ok: true }
}

export async function removeGate(id: string): Promise<Ok> {
  const ctx = await owner(); if ('error' in ctx) return { error: ctx.error }
  const { supabase, userId, tenantId } = ctx
  const { data: g } = await supabase.from('gate_requirement')
    .select('id, tenant_id, label, pipeline_stage_id, required_document_type, required_field_name, is_hard').eq('id', id).single()
  if (!g || g.tenant_id !== tenantId) return { error: 'Check not found' }
  const { error } = await supabase.from('gate_requirement').delete().eq('id', id)
  if (error) return { error: error.message }
  await audit(tenantId, userId, 'gate_requirement', id, 'gate_removed', g, null)
  done()
  return { ok: true }
}

export async function setGateHard(id: string, is_hard: boolean): Promise<Ok> {
  const ctx = await owner(); if ('error' in ctx) return { error: ctx.error }
  const { supabase, userId, tenantId } = ctx
  const { data: g } = await supabase.from('gate_requirement').select('id, tenant_id, is_hard').eq('id', id).single()
  if (!g || g.tenant_id !== tenantId) return { error: 'Check not found' }
  const { error } = await supabase.from('gate_requirement').update({ is_hard }).eq('id', id)
  if (error) return { error: error.message }
  await audit(tenantId, userId, 'gate_requirement', id, 'gate_updated', { is_hard: g.is_hard }, { is_hard })
  done()
  return { ok: true }
}
