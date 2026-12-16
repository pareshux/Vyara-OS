/**
 * Per-request helpers (STAB-18 speed). Inside one page render, React's cache()
 * makes these run once and share the result between the layout, the page and
 * the read-models — the database is far from the app server, so every repeat
 * round trip shows up as waiting time.
 * Outside a render (server actions, route handlers) cache() just calls through.
 */
import { cache } from 'react'
import { createClient } from '@/lib/supabase/server'
import { evaluateGatesToMove } from '@/lib/gates'

/** One Supabase client per request. */
export const requestClient = cache(createClient)

/** The signed-in login (one auth round trip per request). */
export const requestUser = cache(async () => {
  const supabase = await requestClient()
  const { data } = await supabase.auth.getUser()
  return data.user ?? null
})

/** What is needed to move a project to its next stage (shared by the header, the Now card and the gate list). */
export const requestGatesToMove = cache(async (projectId: string) => {
  const supabase = await requestClient()
  return evaluateGatesToMove(supabase, projectId)
})
