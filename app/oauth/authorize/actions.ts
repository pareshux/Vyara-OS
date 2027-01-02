'use server'
// Capability: Platform — PLAT-033: the person's own Allow. Next.js refuses this from another site.
import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { createTrustedClient } from '@/lib/supabase/trusted'
import { connectorMember } from '@/lib/connector/access'
import { LIFETIME, sign } from '@/lib/connector/token'
import { checkRequest } from './request'

export async function decide(formData: FormData) {
  const p = Object.fromEntries([...formData.entries()].map(([k, v]) => [k, String(v)]))
  const request = checkRequest(p)
  if (!request) redirect('/dashboard')
  const back = new URL(request.redirect_uri)
  if (request.state) back.searchParams.set('state', request.state)

  const { data: { user } } = await (await createClient()).auth.getUser()
  const member = user ? await connectorMember(createTrustedClient(), user.id) : null
  if (p.decision !== 'allow' || !member) {
    back.searchParams.set('error', 'access_denied')
  } else {
    back.searchParams.set('code', sign('code', {
      uid: member.userId, tid: member.tenantId, v: member.version,
      cid: request.client_id, uri: request.redirect_uri, cc: request.code_challenge,
    }, LIFETIME.code))
  }
  redirect(back.toString())
}
