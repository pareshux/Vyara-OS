// Capability: Intelligence (assistant) — INT-009.
// Thumbs up / down on one of your own answers (with an optional note).
import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createTrustedClient } from '@/lib/supabase/trusted'

export const dynamic = 'force-dynamic'

export async function POST(req: Request) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Sign in first.' }, { status: 401 })
  let body: { id?: unknown; value?: unknown; note?: unknown }
  try { body = await req.json() } catch { return NextResponse.json({ error: 'Bad request.' }, { status: 400 }) }
  const id = typeof body.id === 'string' && /^[0-9a-f-]{36}$/i.test(body.id) ? body.id : null
  const value = body.value === 1 || body.value === -1 ? body.value : body.value === null ? null : undefined
  if (!id || value === undefined) return NextResponse.json({ error: 'Bad request.' }, { status: 400 })
  const note = typeof body.note === 'string' ? body.note.trim().slice(0, 500) || null : null
  const { data, error } = await createTrustedClient().from('assistant_message')
    .update({ feedback: value, feedback_note: value === -1 ? note : null, feedback_at: value === null ? null : new Date().toISOString() })
    .eq('id', id).eq('user_id', user.id).select('id')
  if (error) return NextResponse.json({ error: "Couldn't save that." }, { status: 500 })
  if (!data?.length) return NextResponse.json({ error: 'Not found.' }, { status: 404 })
  return NextResponse.json({ ok: true })
}
