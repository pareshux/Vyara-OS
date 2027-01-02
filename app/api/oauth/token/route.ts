// Capability: Platform — PLAT-033: swaps an approval code (or refresh token) for an access token.
import { createTrustedClient } from '@/lib/supabase/trusted'
import { connectorMember } from '@/lib/connector/access'
import { LIFETIME, pkceMatches, sign, verify } from '@/lib/connector/token'

export const runtime = 'nodejs'

const fail = (error: string) => Response.json({ error }, { status: 400, headers: { 'Cache-Control': 'no-store' } })

export async function POST(req: Request) {
  const form = await req.formData().catch(() => null)
  if (!form) return fail('invalid_request')
  const get = (k: string) => String(form.get(k) ?? '')
  const grant = get('grant_type')

  let claims
  if (grant === 'authorization_code') {
    claims = verify(get('code'), 'code')
    if (!claims || claims.cid !== get('client_id') || claims.uri !== get('redirect_uri') || !pkceMatches(get('code_verifier'), String(claims.cc))) {
      return fail('invalid_grant')
    }
  } else if (grant === 'refresh_token') {
    claims = verify(get('refresh_token'), 'refresh')
    if (!claims || claims.cid !== get('client_id')) return fail('invalid_grant')
  } else {
    return fail('unsupported_grant_type')
  }

  const member = await connectorMember(createTrustedClient(), String(claims.uid))
  if (!member || member.tenantId !== claims.tid || member.version !== claims.v) return fail('invalid_grant')

  const who = { uid: member.userId, tid: member.tenantId, v: member.version, cid: claims.cid }
  return Response.json({
    access_token: sign('access', who, LIFETIME.access),
    token_type: 'Bearer',
    expires_in: LIFETIME.access,
    refresh_token: sign('refresh', who, LIFETIME.refresh),
    scope: 'leads',
  }, { headers: { 'Cache-Control': 'no-store' } })
}
