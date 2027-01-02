// Capability: Platform — PLAT-033: the lead connector endpoint (MCP over HTTP).
import { createTrustedClient } from '@/lib/supabase/trusted'
import { connectorMember } from '@/lib/connector/access'
import { handleMessage } from '@/lib/connector/mcp'
import { verify } from '@/lib/connector/token'
import { publicOrigin } from '@/lib/connector/origin'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const unauthorized = (req: Request) =>
  new Response(JSON.stringify({ error: 'invalid_token' }), {
    status: 401,
    headers: {
      'Content-Type': 'application/json',
      'WWW-Authenticate': `Bearer resource_metadata="${publicOrigin(req)}/.well-known/oauth-protected-resource/api/mcp"`,
    },
  })

export async function POST(req: Request) {
  const claims = verify(req.headers.get('authorization')?.match(/^Bearer (.+)$/i)?.[1], 'access')
  if (!claims) return unauthorized(req)
  const db = createTrustedClient()
  const member = await connectorMember(db, String(claims.uid))
  if (!member || member.tenantId !== claims.tid || member.version !== claims.v) return unauthorized(req)

  const body = await req.json().catch(() => null)
  if (!body || typeof body !== 'object') {
    return Response.json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }, { status: 400 })
  }
  const batch = Array.isArray(body)
  const replies: object[] = []
  for (const msg of (batch ? body : [body]).slice(0, 20)) {
    const reply = await handleMessage(db, member, msg)
    if (reply) replies.push(reply)
  }
  if (!replies.length) return new Response(null, { status: 202 })
  return Response.json(batch ? replies : replies[0])
}

// No server-sent stream and no sessions to end.
export function GET() { return new Response(null, { status: 405, headers: { Allow: 'POST' } }) }
export const DELETE = GET
