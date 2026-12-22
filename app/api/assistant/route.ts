// Capability: Intelligence (assistant) — INT-009.
// POST a question; get an answer built only from read-only lookups run as the
// signed-in person. Owners and managers only; daily limits; same question
// within 5 minutes (first turn) reuses the last answer; every question is
// logged in assistant_message.
import { NextResponse } from 'next/server'
import { randomUUID } from 'node:crypto'
import { createClient } from '@/lib/supabase/server'
import { createTrustedClient } from '@/lib/supabase/trusted'
import { getAIClient, mapAnthropicError } from '@/lib/ai/client'
import { captureError } from '@/lib/observability/capture'
import { todayIST, istDayStartISO } from '@/lib/dates/ist'
import { runAssistant, trimHistory, troubleWith } from '@/lib/assistant/agent'
import { costPaise, modelFor, type ModelTier } from '@/lib/assistant/models'
import { systemPrompt } from '@/lib/assistant/prompt'
import { readProducts } from '@/lib/products/catalog'
import { scopeLine } from '@/lib/assistant/products'
import { canUseAssistant, monthBounds, readAssistantPlan, readAssistantSettings } from '@/lib/assistant/settings'
import { questionKey } from '@/lib/assistant/format'
import { TOOL_TITLES } from '@/lib/assistant/tools'
import { aiPolicyFor, aiRefusal } from '@/lib/ai/policy'
import { Vault, PRIVACY_PROMPT, type VaultState } from '@/lib/ai/privacy'
import { HISTORY_TURNS, type HistoryItem } from '@/lib/assistant/agent'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

const CACHE_MS = 5 * 60_000

type Body = { question?: unknown; conversation_id?: unknown; history?: unknown; strong?: unknown }

function err(status: number, message: string) {
  return NextResponse.json({ error: message }, { status })
}

function sources(tools: { name: string }[]): string[] {
  return [...new Set(tools.map((t) => TOOL_TITLES[t.name]).filter((t): t is string => !!t && t !== 'Search'))]
}

export async function POST(req: Request) {
  const started = Date.now()
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return err(401, 'Sign in first.')

  const { data: profile } = await supabase.from('user_profile').select('tenant_id, full_name, role, is_active').eq('id', user.id).maybeSingle()
  if (!profile || !profile.is_active || !canUseAssistant(profile.role)) return err(403, 'The assistant is for owners and managers.')

  let body: Body
  try { body = (await req.json()) as Body } catch { return err(400, 'Send a question.') }
  const question = typeof body.question === 'string' ? body.question.trim() : ''
  if (!question) return err(400, 'Type a question.')
  if (question.length > 1000) return err(400, 'Keep the question under 1,000 characters.')
  const conversationId = typeof body.conversation_id === 'string' && /^[0-9a-f-]{36}$/i.test(body.conversation_id) ? body.conversation_id : randomUUID()
  const history = trimHistory(body.history)
  const wantStrong = body.strong === true

  const trusted = createTrustedClient()
  const { data: tenant } = await trusted.from('tenant').select('name, settings, products').eq('id', profile.tenant_id).maybeSingle()
  // PLAT-031: answer only about the company's products.
  const products = readProducts(tenant?.products)
  const scope = scopeLine(products)
  const settings = readAssistantSettings(tenant?.settings)
  const plan = readAssistantPlan(tenant?.settings)
  if (!settings.enabled) return err(403, 'The owner has switched the assistant off.')
  // PLAT-030: the company AI switch comes first.
  const policy = await aiPolicyFor(trusted, profile.tenant_id)
  const refusal = aiRefusal(policy, 'assistant')
  if (refusal) return err(403, refusal)

  // Limits: the plan's questions a month (India month), the company's daily
  // cap, and the owner's per-person daily limit. Cached answers count too —
  // they are still questions.
  const today = todayIST()
  const dayStart = istDayStartISO(today)
  const month = monthBounds(today)
  const [mine, company, monthly] = await Promise.all([
    trusted.from('assistant_message').select('id', { count: 'exact', head: true }).eq('user_id', user.id).gte('created_at', dayStart),
    trusted.from('assistant_message').select('id', { count: 'exact', head: true }).eq('tenant_id', profile.tenant_id).gte('created_at', dayStart),
    trusted.from('assistant_message').select('id', { count: 'exact', head: true }).eq('tenant_id', profile.tenant_id).gte('created_at', istDayStartISO(month.start)),
  ])
  const resets = new Date(`${month.next}T12:00:00+05:30`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' })
  if ((monthly.count ?? 0) >= plan.monthly_limit) return err(429, `Your plan's ${plan.monthly_limit.toLocaleString('en-IN')} questions for this month are used up. They reset on ${resets}.`)
  if ((mine.count ?? 0) >= settings.person_daily_limit) return err(429, `You've used today's ${settings.person_daily_limit} questions. It resets at midnight.`)
  if ((company.count ?? 0) >= plan.company_daily_limit) return err(429, `The company has used today's ${plan.company_daily_limit} questions. It resets at midnight.`)

  // Turn = position in this conversation (history sent is capped at 4 pairs).
  const { count: earlier } = history.length
    ? await trusted.from('assistant_message').select('id', { count: 'exact', head: true }).eq('user_id', user.id).eq('conversation_id', conversationId)
    : { count: 0 }
  const turn = (earlier ?? 0) + 1
  const key = questionKey(question)
  const base = { tenant_id: profile.tenant_id, user_id: user.id, conversation_id: conversationId, turn, question, question_key: key, privacy: policy.privacy }

  // Same first question from the same person within 5 minutes → reuse.
  if (history.length === 0 && !wantStrong) {
    const { data: hit } = await trusted.from('assistant_message')
      .select('id, answer, links, tools, model, tier, model_question, model_answer, vault')
      .eq('user_id', user.id).eq('question_key', key).eq('privacy', policy.privacy).eq('turn', 1).is('error', null).is('cached_from', null)
      .gte('created_at', new Date(Date.now() - CACHE_MS).toISOString())
      .order('created_at', { ascending: false }).limit(1).maybeSingle()
    if (hit?.answer) {
      const { data: row, error: logErr } = await trusted.from('assistant_message').insert({
        ...base, answer: hit.answer, links: hit.links, tools: hit.tools, model: hit.model, tier: hit.tier, cached_from: hit.id, latency_ms: Date.now() - started,
        model_question: hit.model_question, model_answer: hit.model_answer, vault: hit.vault,
      }).select('id').single()
      if (logErr) captureError(logErr, { action_name: 'assistant.log', tenant_id: profile.tenant_id, user_id: user.id })
      return NextResponse.json({
        id: row?.id ?? null, conversation_id: conversationId, answer: hit.answer, links: hit.links ?? [],
        sources: sources((hit.tools ?? []) as { name: string }[]), cached: true, tier: hit.tier,
      })
    }
  }

  let client
  try { client = getAIClient() } catch {
    return err(503, "The assistant isn't set up yet (no AI key on the server).")
  }

  // INT-016 privacy mode: the model sees placeholders. Follow-ups use the
  // conversation's saved placeholder map and the masked words from the
  // database, never the history the browser sent.
  let vault: Vault | undefined
  let modelHistory: HistoryItem[] = history
  if (policy.privacy) {
    modelHistory = []
    let state: VaultState | null = null
    if (history.length) {
      const { data: prior } = await trusted.from('assistant_message')
        .select('turn, privacy, model_question, model_answer, vault')
        .eq('user_id', user.id).eq('conversation_id', conversationId).is('error', null)
        .order('turn', { ascending: false }).limit(HISTORY_TURNS)
      const rows = (prior ?? []).filter((r) => r.privacy && r.model_question && r.model_answer)
      state = (rows[0]?.vault as VaultState | null) ?? null
      for (const r of rows.reverse()) {
        modelHistory.push({ role: 'user', content: r.model_question as string }, { role: 'assistant', content: r.model_answer as string })
      }
    }
    vault = new Vault(state)
    const { data: names } = await supabase.rpc('assistant_names_in', { p_text: question })
    vault.register(((names ?? []) as { name: string }[]).map((n) => n.name))
  }

  // Fast model by default (owner can choose the stronger one); "ask again with
  // the stronger model" forces it; trouble with the fast one retries on the
  // stronger one once.
  const firstTier: ModelTier = wantStrong ? 'strong' : plan.model
  const run = (tier: ModelTier) => runAssistant({
    client, model: modelFor(tier), db: supabase, question, history: modelHistory, vault,
    ctx: { today: todayIST(), tenantId: profile.tenant_id, userId: user.id, products },
    system: vault
      ? `${systemPrompt({ company: 'your company', today: todayIST(), personName: 'the user', role: profile.role, scope })}\n\n${PRIVACY_PROMPT}`
      : systemPrompt({ company: tenant?.name ?? 'your company', today: todayIST(), personName: profile.full_name ?? 'the user', role: profile.role, scope }),
  })
  let tier = firstTier
  let escalatedFrom: string | null = null
  let earlierCost = 0
  try {
    let result
    try {
      result = await run(tier)
    } catch (e) {
      const reason = mapAnthropicError(e).reason
      if (tier !== 'fast' || reason === 'auth_error' || reason === 'rate_limited') throw e
      escalatedFrom = `${modelFor('fast')} (${reason})`
      tier = 'strong'
      result = await run(tier)
    }
    const why = tier === 'fast' ? troubleWith(result) : null
    if (why) {
      earlierCost = costPaise(result.usage, result.model)
      escalatedFrom = `${result.model} (${why})`
      tier = 'strong'
      result = await run(tier)
    }
    const { data: row, error: logErr } = await trusted.from('assistant_message').insert({
      ...base, answer: result.answer, links: result.links, tools: result.tools, model: result.model, tier, escalated_from: escalatedFrom,
      input_tokens: result.usage.input + result.usage.cacheRead + result.usage.cacheWrite, output_tokens: result.usage.output,
      cost_paise: earlierCost + costPaise(result.usage, result.model), latency_ms: Date.now() - started,
      model_question: result.modelQuestion, model_answer: result.modelAnswer, vault: vault ? vault.toState() : null,
    }).select('id').single()
    if (logErr) captureError(logErr, { action_name: 'assistant.log', tenant_id: profile.tenant_id, user_id: user.id })
    return NextResponse.json({ id: row?.id ?? null, conversation_id: conversationId, answer: result.answer, links: result.links, sources: sources(result.tools), tier, privacy: policy.privacy })
  } catch (e) {
    const detail = mapAnthropicError(e)
    const message = detail.reason === 'rate_limited' ? 'The assistant is busy. Try again in a moment.'
      : detail.reason === 'timeout' ? 'That took too long. Try a narrower question.'
      : detail.reason === 'auth_error' ? "The assistant isn't set up correctly (AI key refused)."
      : 'The assistant hit a problem. Try again.'
    const { error: logErr } = await trusted.from('assistant_message').insert({ ...base, model: modelFor(tier), tier, escalated_from: escalatedFrom, error: `${detail.reason}: ${detail.message}`.slice(0, 500), latency_ms: Date.now() - started })
    if (logErr) captureError(logErr, { action_name: 'assistant.log', tenant_id: profile.tenant_id, user_id: user.id })
    return err(detail.reason === 'rate_limited' ? 429 : 502, message)
  }
}
