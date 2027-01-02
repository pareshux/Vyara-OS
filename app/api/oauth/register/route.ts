// Capability: Platform — PLAT-033: Claude registers itself before signing in.
import { redirectAllowed, sign } from '@/lib/connector/token'

export const runtime = 'nodejs'

export async function POST(req: Request) {
  const body = await req.json().catch(() => null)
  const uris: unknown = body?.redirect_uris
  if (!Array.isArray(uris) || uris.length === 0 || uris.length > 5 || !uris.every((u) => typeof u === 'string' && redirectAllowed(u))) {
    return Response.json({ error: 'invalid_redirect_uri', error_description: 'Only Claude or a program on your own computer can connect.' }, { status: 400 })
  }
  const name = String(body.client_name ?? 'Claude').slice(0, 60)
  return Response.json({
    client_id: sign('client', { uris, name }),
    client_name: name,
    redirect_uris: uris,
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    token_endpoint_auth_method: 'none',
  }, { status: 201 })
}
