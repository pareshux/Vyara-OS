'use client'

import { useEffect, useState, useTransition } from 'react'
import { createClient } from '@/lib/supabase/client'
import { signIn } from './actions'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card'
import { BuildingIcon } from 'lucide-react'

export default function LoginPage() {
  const [error, setError] = useState<string | null>(null)
  const [isPending, startTransition] = useTransition()
  const [notice, setNotice] = useState<string | null>(null)
  const [mode, setMode] = useState<'signin' | 'forgot'>('signin')
  const [resetEmail, setResetEmail] = useState('')
  const [resetSent, setResetSent] = useState(false)

  useEffect(() => {
    // STAB-05: invite / reset links can land here with the token in the
    // fragment (when the redirect URL isn't allow-listed) — pass them on.
    const hash = window.location.hash
    if (/access_token=|error_description=/.test(hash)) {
      window.location.replace('/auth/set-password' + hash)
      return
    }
    const code = new URLSearchParams(window.location.search).get('error')
    if (code === 'dealer-inactive') setNotice('Your access has been switched off. Please contact the sales team if you think this is a mistake.')
    else if (code === 'staff-inactive') setNotice('Your login has been switched off. Ask the company owner if you think this is a mistake.')
    else if (code === 'link-expired') setNotice('That link has expired. Ask for a new one or reset your password below.')
  }, [])

  function handleForgot(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    startTransition(async () => {
      const supabase = createClient()
      await supabase.auth.resetPasswordForEmail(resetEmail.trim(), {
        redirectTo: `${window.location.origin}/auth/set-password`,
      })
      // Same message whether or not the email has an account
      setResetSent(true)
    })
  }

  function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setError(null)
    const formData = new FormData(e.currentTarget)
    startTransition(async () => {
      const result = await signIn(formData)
      if (result?.error) {
        setError(result.error)
      }
    })
  }

  return (
    <div className="flex min-h-full flex-1 items-center justify-center bg-background px-4 py-12">
      <div className="w-full max-w-sm">
        <div className="mb-8 flex flex-col items-center gap-2">
          <div className="flex size-10 items-center justify-center rounded-xl bg-primary text-primary-foreground">
            <BuildingIcon className="size-5" />
          </div>
          <div className="text-center">
            <h1 className="text-xl font-semibold tracking-tight text-foreground">MindboxOS</h1>
            <p className="mt-0.5 text-sm text-muted-foreground">Modular Business Operating System</p>
          </div>
        </div>

        <Card>
          <CardHeader>
            <CardTitle>Sign in</CardTitle>
            <CardDescription>Enter your credentials to access your workspace.</CardDescription>
          </CardHeader>
          <CardContent>
            {notice && (
              <p className="mb-4 rounded-lg border border-amber-300/40 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-950/30 dark:text-amber-200">
                {notice}
              </p>
            )}
            {mode === 'signin' ? (
            <form onSubmit={handleSubmit} className="flex flex-col gap-4">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="email">Email</Label>
                <Input
                  id="email"
                  name="email"
                  type="email"
                  autoComplete="email"
                  required
                  placeholder="you@company.com"
                  className="w-full"
                />
              </div>

              <div className="flex flex-col gap-1.5">
                <Label htmlFor="password">Password</Label>
                <Input
                  id="password"
                  name="password"
                  type="password"
                  autoComplete="current-password"
                  required
                  placeholder="••••••••"
                  className="w-full"
                />
              </div>

              {error && (
                <p className="rounded-lg border border-destructive/20 bg-destructive/10 px-3 py-2 text-sm text-destructive">
                  {error}
                </p>
              )}

              <Button type="submit" className="w-full" disabled={isPending}>
                {isPending ? 'Signing in…' : 'Sign in'}
              </Button>
              <button type="button" onClick={() => { setMode('forgot'); setError(null) }}
                className="self-center text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline">
                Forgot password?
              </button>
            </form>
            ) : resetSent ? (
              <div className="flex flex-col gap-4">
                <p className="text-sm text-muted-foreground">
                  If <span className="font-medium text-foreground">{resetEmail}</span> has an account, we&rsquo;ve sent a link to set a new password. It can be used once.
                </p>
                <Button variant="outline" className="w-full" onClick={() => { setMode('signin'); setResetSent(false) }}>
                  Back to sign in
                </Button>
              </div>
            ) : (
              <form onSubmit={handleForgot} className="flex flex-col gap-4">
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="reset-email">Email</Label>
                  <Input id="reset-email" type="email" autoComplete="email" required placeholder="you@company.com"
                    value={resetEmail} onChange={(e) => setResetEmail(e.target.value)} />
                </div>
                <Button type="submit" className="w-full" disabled={isPending}>
                  {isPending ? 'Sending…' : 'Send reset link'}
                </Button>
                <button type="button" onClick={() => setMode('signin')}
                  className="self-center text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline">
                  Back to sign in
                </button>
              </form>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
