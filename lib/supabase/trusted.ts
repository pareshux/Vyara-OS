// Capability: Platform
// STAB-04 — trusted (service-key) Supabase client for checked server writes.
//
// The database refuses money, status and approval changes that arrive with a
// user's own login (see migrations 0077+). Those changes are made here, by
// server actions, AFTER they have checked who the user is, their role, and
// that the row belongs to their company.
//
// Rules for using this client:
//   1. Only from server code ('use server' actions, route handlers, jobs).
//   2. Look the row up with the user's own client first (RLS proves it is in
//      their company), then write with this client.
//   3. Always filter writes by tenant_id as well as id — this client skips RLS.

import { createClient, type SupabaseClient } from '@supabase/supabase-js'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type TrustedClient = SupabaseClient<any, 'public', any>

let cached: TrustedClient | null = null

export function createTrustedClient(): TrustedClient {
  if (typeof window !== 'undefined') {
    throw new Error('createTrustedClient() must never run in the browser')
  }
  if (cached) return cached
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) {
    throw new Error('SUPABASE_SERVICE_ROLE_KEY is not configured on the server')
  }
  cached = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
  return cached
}
