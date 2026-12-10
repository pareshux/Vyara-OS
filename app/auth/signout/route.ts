// Capability: Platform (auth)
// STAB-05 — sign the user out and send them to the login page with a reason.
// Used when a dealer's access has been switched off mid-session.

import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'

const REASONS = new Set(['dealer-inactive', 'link-expired'])

export async function GET(request: NextRequest) {
  const { searchParams, origin } = new URL(request.url)
  const reason = searchParams.get('reason')
  const supabase = await createClient()
  await supabase.auth.signOut()
  const to = new URL('/login', origin)
  if (reason && REASONS.has(reason)) to.searchParams.set('error', reason)
  return NextResponse.redirect(to)
}
