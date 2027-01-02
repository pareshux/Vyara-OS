// Capability: Platform — PLAT-033: signed tokens for the lead connector.
// Server only. Nothing is stored: every token is signed with a key derived from
// the service key, and is revoked by changing the company's connector settings.
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'

export type TokenType = 'client' | 'code' | 'access' | 'refresh'
export type Claims = Record<string, unknown> & { t: TokenType; exp?: number }

export const LIFETIME = { code: 120, access: 60 * 60, refresh: 90 * 24 * 60 * 60 }

function key(): Buffer {
  const secret = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!secret) throw new Error('SUPABASE_SERVICE_ROLE_KEY is not configured on the server')
  return createHmac('sha256', secret).update('mindboxos-lead-connector-v1').digest()
}

const mac = (body: string) => createHmac('sha256', key()).update(body).digest('base64url')
const now = () => Math.floor(Date.now() / 1000)

export function sign(t: TokenType, claims: Record<string, unknown>, ttlSeconds?: number): string {
  const body = Buffer.from(JSON.stringify({
    ...claims, t, jti: randomBytes(8).toString('hex'), ...(ttlSeconds ? { exp: now() + ttlSeconds } : {}),
  })).toString('base64url')
  return `${body}.${mac(body)}`
}

export function verify(token: string | null | undefined, t: TokenType): Claims | null {
  if (!token) return null
  const [body, sig, extra] = token.split('.')
  if (!body || !sig || extra !== undefined) return null
  const a = Buffer.from(sig), b = Buffer.from(mac(body))
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null
  try {
    const c = JSON.parse(Buffer.from(body, 'base64url').toString()) as Claims
    if (c.t !== t) return null
    if (c.exp !== undefined && c.exp <= now()) return null
    return c
  } catch { return null }
}

export const pkceMatches = (verifier: string, challenge: string) =>
  createHash('sha256').update(verifier).digest('base64url') === challenge

/** Only Claude's callback, or a program on the person's own computer. */
export function redirectAllowed(uri: string): boolean {
  if (uri === 'https://claude.ai/api/mcp/auth_callback' || uri === 'https://claude.com/api/mcp/auth_callback') return true
  try {
    const u = new URL(uri)
    return u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1')
  } catch { return false }
}
