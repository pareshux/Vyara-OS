/**
 * Which model the assistant uses, and what it costs (INT-009).
 * Capability: Intelligence. Pure.
 *
 * Two tiers the owner chooses between in Settings → Assistant:
 *   fast   — Claude Haiku 5.5 (default): cheap, quick, good at picking a
 *            lookup and summarising it.
 *   strong — Claude Sonnet 5.5: used when the owner picks it, when someone
 *            asks again with the stronger model, or automatically when the
 *            fast model gets into trouble (a lookup fails, it runs out of
 *            rounds, or it returns nothing).
 * Model ids can be overridden with ASSISTANT_MODEL_FAST / ASSISTANT_MODEL_STRONG.
 * The rest of the app keeps its own CLAUDE_MODEL setting.
 */
export type ModelTier = 'fast' | 'strong'

export const TIER_LABEL: Record<ModelTier, string> = { fast: 'Fast (Claude Haiku 5.5)', strong: 'Stronger (Claude Sonnet 5.5)' }

export function modelFor(tier: ModelTier): string {
  if (tier === 'strong') return process.env.ASSISTANT_MODEL_STRONG || 'claude-sonnet-5-5'
  return process.env.ASSISTANT_MODEL_FAST || 'claude-haiku-5-5'
}

type Price = { input: number; output: number; cacheRead: number; cacheWrite: number }

// USD per million tokens, from Anthropic's price list (15 Dec 2026).
const PRICES: [RegExp, Price][] = [
  [/haiku-5-5/, { input: 0.10, output: 0.50, cacheRead: 0.01, cacheWrite: 0.125 }],
  [/sonnet-5-5/, { input: 2, output: 10, cacheRead: 0.10, cacheWrite: 2.50 }],
  [/sonnet-5(?!-)/, { input: 2, output: 10, cacheRead: 0.20, cacheWrite: 2.50 }],
  [/opus-5-5/, { input: 4, output: 20, cacheRead: 0.20, cacheWrite: 5 }],
  [/haiku-4-5/, { input: 1, output: 5, cacheRead: 0.10, cacheWrite: 1.25 }],
  [/sonnet-4/, { input: 3, output: 15, cacheRead: 0.30, cacheWrite: 3.75 }],
  [/deepseek/, { input: 0.14, output: 0.28, cacheRead: 0.0028, cacheWrite: 0.14 }],
]
// Unknown models are costed like Sonnet 4.6, so an estimate errs high.
const FALLBACK: Price = { input: 3, output: 15, cacheRead: 0.30, cacheWrite: 3.75 }

export const USD_TO_INR = 85

export function priceFor(model: string): Price {
  return PRICES.find(([re]) => re.test(model))?.[1] ?? FALLBACK
}

export type Usage = { input: number; output: number; cacheRead: number; cacheWrite: number }

/** Estimated cost in paise. `input` is uncached input only. */
export function costPaise(u: Usage, model: string): number {
  const p = priceFor(model)
  const usd = (u.input * p.input + u.output * p.output + u.cacheRead * p.cacheRead + u.cacheWrite * p.cacheWrite) / 1_000_000
  return Math.round(usd * USD_TO_INR * 100)
}
