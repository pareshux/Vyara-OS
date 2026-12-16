'use client'
// Capability: Platform — PLAT-030 / INT-016. The company's AI policy for
// client components, so AI buttons and cards hide instead of failing. The
// server still refuses on its own (lib/ai/policy.ts); this is only display.
import { createContext, useContext, type ReactNode } from 'react'
import type { AIPolicy, AIUse } from '@/lib/ai/policy'

const Ctx = createContext<AIPolicy>({ enabled: false, privacy: true })

export function AIPolicyProvider({ policy, children }: { policy: AIPolicy; children: ReactNode }) {
  return <Ctx.Provider value={policy}>{children}</Ctx.Provider>
}

export function useAIPolicy(): AIPolicy {
  return useContext(Ctx)
}

/** Same rule as aiAllows() on the server. */
export function useAIAllows(use: AIUse): boolean {
  const p = useContext(Ctx)
  return p.enabled && !(use === 'reader' && p.privacy)
}
