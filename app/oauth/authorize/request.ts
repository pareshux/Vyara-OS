// Capability: Platform — PLAT-033: checks a sign-in request before anything is shown or approved.
import { redirectAllowed, verify } from '@/lib/connector/token'

export type AuthRequest = { client_id: string; redirect_uri: string; code_challenge: string; state: string }

export function checkRequest(p: Record<string, string | undefined>): (AuthRequest & { name: string }) | null {
  const client = verify(p.client_id, 'client')
  const uri = p.redirect_uri ?? ''
  if (!client || !(client.uris as string[]).includes(uri) || !redirectAllowed(uri)) return null
  if (p.response_type !== 'code' || p.code_challenge_method !== 'S256' || !p.code_challenge) return null
  return { client_id: p.client_id!, redirect_uri: uri, code_challenge: p.code_challenge, state: p.state ?? '', name: String(client.name) }
}
