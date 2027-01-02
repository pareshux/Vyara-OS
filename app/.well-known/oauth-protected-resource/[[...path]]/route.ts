// Capability: Platform — PLAT-033: tells Claude where to sign in for the lead connector.
import { publicOrigin } from '@/lib/connector/origin'

export const dynamic = 'force-dynamic'

export function GET(req: Request) {
  const origin = publicOrigin(req)
  return Response.json({ resource: `${origin}/api/mcp`, authorization_servers: [origin], bearer_methods_supported: ['header'], scopes_supported: ['leads'] })
}
