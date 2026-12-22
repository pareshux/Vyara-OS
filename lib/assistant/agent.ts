/**
 * The assistant's tool loop (INT-009). Capability: Intelligence.
 *
 * Sends the question (plus up to 4 earlier questions and answers) to the
 * model with the 13 read-only tools, runs the tools it asks for with the
 * signed-in person's own database client, and returns the final answer with
 * the record links found in the tool results. At most MAX_ROUNDS tool rounds.
 *
 * Plain module (no 'use server'); called from the API route and from tests.
 */
import type Anthropic from '@anthropic-ai/sdk'
import type { Vault } from '@/lib/ai/privacy'
import { collectLinks, linksInAnswer, type Link } from './format'
import { TOOLS, KINDS as KIND_LIST, findTool, rowCount, type Db, type ToolCtx } from './tools'
import { scopeKinds, scopeResult, toolAllowed } from './products'

export const MAX_ROUNDS = 6
export const HISTORY_TURNS = 4
const RESULT_CHARS = 14_000

export type HistoryItem = { role: 'user' | 'assistant'; content: string }

export type ToolCall = { name: string; input: Record<string, unknown>; rows: number; ms: number; error?: string }

export type AgentResult = {
  answer: string
  tools: ToolCall[]
  links: Link[]
  usage: { input: number; output: number; cacheRead: number; cacheWrite: number }
  model: string
  rounds: number
  /** The last round had to force an answer. */
  forced: boolean
  /** The model returned no text. */
  empty: boolean
  /** Tool results with real values (only with keepResults; for the model test). */
  seen?: string[]
  /** The question and answer as the model saw / wrote them (masked in privacy mode). */
  modelQuestion: string
  modelAnswer: string
}

/** Keep the last N question/answer pairs, well-formed and trimmed. */
export function trimHistory(history: unknown, turns = HISTORY_TURNS): HistoryItem[] {
  if (!Array.isArray(history)) return []
  const clean: HistoryItem[] = []
  for (const h of history) {
    if (!h || typeof h !== 'object') continue
    const role = (h as { role?: unknown }).role
    const content = (h as { content?: unknown }).content
    if ((role !== 'user' && role !== 'assistant') || typeof content !== 'string' || !content.trim()) continue
    const item = { role, content: content.slice(0, 2_000) } as HistoryItem
    // Strict alternation starting with a user turn.
    if (clean.length === 0 && role !== 'user') continue
    if (clean.length && clean[clean.length - 1].role === role) clean[clean.length - 1] = item
    else clean.push(item)
  }
  if (clean.length && clean[clean.length - 1].role === 'user') clean.pop()
  return clean.slice(-turns * 2)
}

export { costPaise } from './models'

/**
 * Signs the answer may be unreliable, so the route can retry it with the
 * stronger model: a lookup failed or was unknown, the loop ran out of
 * rounds, or the model gave no text.
 */
export function troubleWith(r: AgentResult): string | null {
  if (r.forced) return 'ran out of rounds'
  if (r.tools.some((t) => t.error)) return 'a lookup failed'
  if (r.empty) return 'no answer'
  return null
}

export async function runAssistant(opts: {
  client: Anthropic
  model: string
  system: string
  db: Db
  ctx: ToolCtx
  question: string
  history?: HistoryItem[]
  keepResults?: boolean
  /**
   * INT-016 privacy mode: the question, lookup results and lookup errors are
   * masked with this vault before they're sent, lookup inputs are unmasked
   * before they run, and the answer is unmasked before it's returned. History
   * must already be in the model's (masked) words.
   */
  vault?: Vault
}): Promise<AgentResult> {
  const { client, model, db, ctx, vault } = opts
  const modelQuestion = vault ? vault.maskText(opts.question) : opts.question
  // PLAT-031: only the lookups for the company's products.
  const products = ctx.products ?? null
  const offered = TOOLS.filter((t) => toolAllowed(t.name, products))
  const tools = offered.map((t, i) => ({
    name: t.name,
    description: t.description,
    input_schema: t.input_schema,
    ...(i === offered.length - 1 ? { cache_control: { type: 'ephemeral' as const } } : {}),
  }))
  const messages: Anthropic.MessageParam[] = [
    ...(opts.history ?? []).map((h) => ({ role: h.role, content: h.content })),
    { role: 'user', content: modelQuestion },
  ]
  const calls: ToolCall[] = []
  const links: Link[] = []
  const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }
  const seen: string[] | undefined = opts.keepResults ? [] : undefined

  for (let round = 1; round <= MAX_ROUNDS; round++) {
    const last = round === MAX_ROUNDS
    const res = await client.messages.create({
      model,
      max_tokens: 1_500,
      system: [{ type: 'text', text: opts.system, cache_control: { type: 'ephemeral' } }],
      tools,
      ...(last ? { tool_choice: { type: 'none' as const } } : {}),
      messages,
    })
    usage.input += res.usage?.input_tokens ?? 0
    usage.output += res.usage?.output_tokens ?? 0
    usage.cacheRead += res.usage?.cache_read_input_tokens ?? 0
    usage.cacheWrite += res.usage?.cache_creation_input_tokens ?? 0

    const uses = res.content.filter((b): b is Anthropic.ToolUseBlock => b.type === 'tool_use')
    if (res.stop_reason !== 'tool_use' || uses.length === 0) {
      const written = res.content.filter((b): b is Anthropic.TextBlock => b.type === 'text').map((b) => b.text).join('\n').trim()
      const answer = vault ? vault.unmaskText(written) : written
      return {
        answer: answer || "Sorry — I couldn't put an answer together. Try asking it a different way.",
        tools: calls, links: linksInAnswer(answer, links), usage, model, rounds: round,
        forced: last, empty: !answer, seen, modelQuestion, modelAnswer: written,
      }
    }

    messages.push({ role: 'assistant', content: res.content })
    const results = await Promise.all(uses.map(async (u): Promise<Anthropic.ToolResultBlockParam> => {
      const t0 = Date.now()
      const input = (vault ? vault.unmaskDeep(u.input ?? {}) : (u.input ?? {})) as Record<string, unknown>
      const found = findTool(u.name)
      const tool = found && toolAllowed(found.name, products) ? found : undefined
      if (tool?.name === 'search_records') input.kinds = scopeKinds(input.kinds, KIND_LIST, products)
      if (!tool) {
        calls.push({ name: u.name, input, rows: 0, ms: 0, error: 'unknown tool' })
        return { type: 'tool_result', tool_use_id: u.id, is_error: true, content: `There is no tool called ${u.name}.` }
      }
      try {
        const out = scopeResult(tool.name, await tool.run(db, input, ctx), products)
        links.push(...collectLinks(out))
        calls.push({ name: u.name, input, rows: rowCount(out), ms: Date.now() - t0 })
        seen?.push(JSON.stringify(out))
        let text = JSON.stringify(vault ? vault.maskDeep(out) : out)
        if (text.length > RESULT_CHARS) text = text.slice(0, RESULT_CHARS) + '…(cut — ask a narrower question for the rest)'
        return { type: 'tool_result', tool_use_id: u.id, content: text }
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e)
        calls.push({ name: u.name, input, rows: 0, ms: Date.now() - t0, error: msg.slice(0, 300) })
        // Error text can quote the values that were looked up, so it isn't sent in privacy mode.
        return { type: 'tool_result', tool_use_id: u.id, is_error: true, content: vault ? 'The lookup failed.' : `The lookup failed: ${msg.slice(0, 300)}` }
      }
    }))
    messages.push({ role: 'user', content: results })
  }
  // Unreachable: the last round forbids tools.
  return { answer: "Sorry — that needed too many lookups. Try a narrower question.", tools: calls, links: [], usage, model, rounds: MAX_ROUNDS, forced: true, empty: true, seen, modelQuestion, modelAnswer: '' }
}
