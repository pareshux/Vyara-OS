'use server'

// Capability: Platform (auth)
// STAB-05 (DLR-05) — after someone sets their password, record a dealer's
// first sign-in and tell the page where to go next.

import { createClient } from '@/lib/supabase/server'
import { getDealerContext, markDealerAccepted } from '@/lib/dealer/context'

export async function finishAccountSetup(): Promise<{ next: string }> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { next: '/login' }
  const ctx = await getDealerContext(supabase, user.id)
  if (ctx) {
    await markDealerAccepted(ctx)
    return { next: '/dealer-portal/dashboard' }
  }
  return { next: '/projects' }
}
