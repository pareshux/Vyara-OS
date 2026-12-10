'use client'

// Capability: Platform (auth)
// STAB-05 (DLR-05) — where invite and password-reset links land.
//
// Invite / reset emails come back with the login token in the URL fragment
// (#access_token=…); setup links the team shares come back as
// ?token_hash=…&type=…. Either way this page turns the link into a session,
// then asks for a new password. A signed-in user can also open it to change
// their password.

import { useEffect, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { BuildingIcon, Loader2 } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card'
import { finishAccountSetup } from './actions'

type Phase = 'checking' | 'ready' | 'expired'
const OTP_TYPES = new Set(['invite', 'magiclink', 'recovery', 'signup', 'email'])

export default function SetPasswordPage() {
  const router = useRouter()
  const [phase, setPhase] = useState<Phase>('checking')
  const [email, setEmail] = useState<string | null>(null)
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [isPending, startTransition] = useTransition()

  useEffect(() => {
    const supabase = createClient()
    async function run() {
      try {
        const hash = new URLSearchParams(window.location.hash.replace(/^#/, ''))
        const query = new URLSearchParams(window.location.search)
        if (hash.get('error_description')) {
          setPhase('expired')
          return
        }
        const access = hash.get('access_token')
        const refresh = hash.get('refresh_token')
        const tokenHash = query.get('token_hash')
        const type = query.get('type')
        if (access && refresh) {
          await supabase.auth.setSession({ access_token: access, refresh_token: refresh })
        } else if (tokenHash && type && OTP_TYPES.has(type)) {
          const { error: vErr } = await supabase.auth.verifyOtp({
            token_hash: tokenHash,
            type: type as 'invite' | 'magiclink' | 'recovery' | 'signup' | 'email',
          })
          if (vErr) {
            setPhase('expired')
            return
          }
        }
        // Drop the token from the address bar
        if (access || tokenHash) window.history.replaceState(null, '', '/auth/set-password')
        const { data: { user } } = await supabase.auth.getUser()
        if (!user) {
          setPhase('expired')
          return
        }
        setEmail(user.email ?? null)
        setPhase('ready')
      } catch {
        setPhase('expired')
      }
    }
    run()
  }, [])

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    if (password.length < 8) return setError('Use at least 8 characters.')
    if (password !== confirm) return setError('The two passwords don’t match.')
    startTransition(async () => {
      const supabase = createClient()
      const { error: uErr } = await supabase.auth.updateUser({ password })
      if (uErr) {
        setError(uErr.message.includes('different') ? 'Choose a password you haven’t used before.' : 'Could not save the password. Please try again.')
        return
      }
      const { next } = await finishAccountSetup()
      router.replace(next)
      router.refresh()
    })
  }

  return (
    <div className="flex min-h-full flex-1 items-center justify-center bg-background px-4 py-12">
      <div className="w-full max-w-sm">
        <div className="mb-8 flex flex-col items-center gap-2">
          <div className="flex size-10 items-center justify-center rounded-xl bg-primary text-primary-foreground">
            <BuildingIcon className="size-5" />
          </div>
        </div>
        <Card>
          {phase === 'checking' && (
            <CardContent className="flex items-center justify-center gap-2 py-10 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin" /> Checking your link…
            </CardContent>
          )}
          {phase === 'expired' && (
            <>
              <CardHeader>
                <CardTitle>This link has expired</CardTitle>
                <CardDescription>
                  Links can only be used once and stop working after a while. Ask the team for a new invite,
                  or use &ldquo;Forgot password?&rdquo; on the sign-in page.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <Button className="w-full" variant="outline" onClick={() => router.replace('/login')}>
                  Go to sign in
                </Button>
              </CardContent>
            </>
          )}
          {phase === 'ready' && (
            <>
              <CardHeader>
                <CardTitle>Set your password</CardTitle>
                <CardDescription>
                  {email ? <>For <span className="font-medium text-foreground">{email}</span>. </> : null}
                  You&rsquo;ll use it to sign in from now on.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <form onSubmit={handleSubmit} className="flex flex-col gap-4">
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor="password">New password</Label>
                    <Input id="password" type="password" autoComplete="new-password" required minLength={8}
                      value={password} onChange={(e) => setPassword(e.target.value)} />
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor="confirm">Type it again</Label>
                    <Input id="confirm" type="password" autoComplete="new-password" required minLength={8}
                      value={confirm} onChange={(e) => setConfirm(e.target.value)} />
                  </div>
                  {error && (
                    <p className="rounded-lg border border-destructive/20 bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</p>
                  )}
                  <Button type="submit" className="w-full" disabled={isPending}>
                    {isPending ? 'Saving…' : 'Save password'}
                  </Button>
                </form>
              </CardContent>
            </>
          )}
        </Card>
      </div>
    </div>
  )
}
