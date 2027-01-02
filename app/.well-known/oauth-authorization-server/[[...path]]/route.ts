// Capability: Platform — PLAT-033: sign-in details for the lead connector.
import { publicOrigin } from '@/lib/connector/origin'

export const dynamic = 'force-dynamic'

export function GET(req: Request) {
  const origin = publicOrigin(req)
  return Response.json({
    issuer: origin,
    authorization_endpoint: `${origin}/oauth/authorize`,
    token_endpoint: `${origin}/api/oauth/token`,
    registration_endpoint: `${origin}/api/oauth/register`,
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none'],
    scopes_supported: ['leads'],
  })
}
