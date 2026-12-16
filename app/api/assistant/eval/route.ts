/**
 * Model test for the assistant (INT-009). Capability: Intelligence.
 *
 * Owner only. GET returns the question set with slots filled from this
 * company's data and the models available. POST runs ONE question on ONE
 * model (so each call stays well inside the 60 s limit; the settings page
 * runs them one after another) and returns the answer, its score, time and
 * estimated cost. Nothing is written to assistant_message, so the test
 * doesn't count against daily limits or show up as people's questions.
 */
import Anthropic from '@anthropic-ai/sdk'
import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { getAIClient, mapAnthropicError } from '@/lib/ai/client'
import { runAssistant } from '@/lib/assistant/agent'
import { systemPrompt } from '@/lib/assistant/prompt'
import { costPaise, modelFor, TIER_LABEL } from '@/lib/assistant/models'
import { EVAL_QUESTIONS, buildQuestions, fillSlots, scoreAnswer, extraModel, type EvalModelKey, type Slots } from '@/lib/assistant/eval'
import { todayIST } from '@/lib/dates/ist'
import { aiPolicyFor, aiRefusal } from '@/lib/ai/policy'
import { Vault, PRIVACY_PROMPT } from '@/lib/ai/privacy'
import { isMindboxStaff } from '@/lib/assistant/settings'

export const maxDuration = 60

function err(status: number, message: string) {
  return NextResponse.json({ error: message }, { status })
}

async function owner() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: err(401, 'Sign in first.') } as const
  const { data: profile } = await supabase.from('user_profile').select('tenant_id, full_name, role, is_active').eq('id', user.id).maybeSingle()
  if (!profile?.is_active || profile.role !== 'admin' || !isMindboxStaff(user.email)) return { error: err(403, 'Only Mindbox staff can test models.') } as const
  // PLAT-030: no test runs while the company's AI switch is off.
  const policy = await aiPolicyFor(supabase, profile.tenant_id)
  const refusal = aiRefusal(policy, 'assistant')
  if (refusal) return { error: err(403, refusal) } as const
  return { supabase, user, profile, policy } as const
}

function models() {
  const list: { key: EvalModelKey; label: string; model: string }[] = [
    { key: 'fast', label: TIER_LABEL.fast, model: modelFor('fast') },
    { key: 'strong', label: TIER_LABEL.strong, model: modelFor('strong') },
  ]
  const extra = extraModel()
  if (extra) list.push({ key: 'extra', label: extra.label, model: extra.model })
  return list
}

export async function GET() {
  const o = await owner()
  if ('error' in o) return o.error
  const slots = await fillSlots(o.supabase, { today: todayIST(), tenantId: o.profile.tenant_id, userId: o.user.id })
  const questions = buildQuestions(slots)
  return NextResponse.json({
    slots, models: models(), questions,
    skipped: EVAL_QUESTIONS.length - questions.length,
    ai_ready: !!process.env.ANTHROPIC_API_KEY,
    privacy: o.policy.privacy,
  })
}

export async function POST(req: Request) {
  const o = await owner()
  if ('error' in o) return o.error
  let body: { model?: unknown; id?: unknown; slots?: unknown }
  try { body = await req.json() } catch { return err(400, 'Bad request.') }
  const key = body.model
  if (key !== 'fast' && key !== 'strong' && key !== 'extra') return err(400, 'Unknown model.')
  const rawSlots = (body.slots && typeof body.slots === 'object' ? body.slots : {}) as Record<string, unknown>
  const slots: Slots = {}
  for (const k of ['customer', 'project', 'person'] as const) {
    if (typeof rawSlots[k] === 'string' && (rawSlots[k] as string).length <= 120) slots[k] = rawSlots[k] as string
  }
  // The question text is rebuilt on the server from the fixed set — the
  // browser only picks which one.
  const q = buildQuestions(slots).find((x) => x.id === body.id)
  if (!q) return err(400, 'Unknown question.')

  let client: Anthropic
  let model: string
  if (key === 'extra') {
    const extra = extraModel()
    if (!extra) return err(400, 'No third model is set up.')
    client = new Anthropic({ apiKey: extra.apiKey, baseURL: extra.baseURL, timeout: 25_000, maxRetries: 1 })
    model = extra.model
  } else {
    try { client = getAIClient() } catch { return err(503, 'No AI key on the server.') }
    model = modelFor(key)
  }

  const { data: tenant } = await o.supabase.from('tenant').select('name').eq('id', o.profile.tenant_id).maybeSingle()
  // Runs in the company's current mode, so the test shows what people get.
  let vault: Vault | undefined
  if (o.policy.privacy) {
    vault = new Vault()
    const { data: names } = await o.supabase.rpc('assistant_names_in', { p_text: q.text })
    vault.register(((names ?? []) as { name: string }[]).map((n) => n.name))
  }
  const started = Date.now()
  try {
    const r = await runAssistant({
      client, model, db: o.supabase, question: q.text, keepResults: true, vault,
      ctx: { today: todayIST(), tenantId: o.profile.tenant_id, userId: o.user.id },
      system: vault
        ? `${systemPrompt({ company: 'your company', today: todayIST(), personName: 'the user', role: o.profile.role })}\n\n${PRIVACY_PROMPT}`
        : systemPrompt({ company: tenant?.name ?? 'your company', today: todayIST(), personName: o.profile.full_name ?? 'the owner', role: o.profile.role }),
    })
    return NextResponse.json({
      id: q.id, model: key, answer: r.answer, tools: r.tools.map((t) => ({ name: t.name, error: t.error ?? null })),
      score: scoreAnswer(q, r), ms: Date.now() - started, rounds: r.rounds,
      cost_paise: costPaise(r.usage, model),
    })
  } catch (e) {
    const d = mapAnthropicError(e)
    return NextResponse.json({
      id: q.id, model: key, answer: null, tools: [], error: d.reason,
      score: { lookup: false, amounts: null, unmatched: [], clean: false, pass: false },
      ms: Date.now() - started, rounds: 0, cost_paise: 0,
    })
  }
}
