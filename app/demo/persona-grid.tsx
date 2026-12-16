/**
 * Shared "choose a role" grid for the demo sign-in pages (/demo for the Raj
 * Avinsys walkthrough, /demo/hvac for the HVAC demo company — ARCH-008).
 */
import Link from 'next/link'
import type { LucideIcon } from 'lucide-react'
import { demoSignIn } from './actions'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'

export type Persona = {
  key: string
  name: string
  job_title: string
  blurb: string
  whatTheyDo: string[]
  email: string
  password: string
  icon: LucideIcon
  iconBg: string
  accent: string
}

export function PersonaGrid({
  badge,
  title,
  intro,
  personas,
  password,
  error,
  back,
  footerNote,
}: {
  badge: string
  title: string
  intro: string
  personas: Persona[]
  password: string
  error?: string
  /** Where a failed sign-in comes back to. */
  back: string
  footerNote?: React.ReactNode
}) {
  return (
    <div className="min-h-screen bg-background px-4 py-10 md:py-16">
      <div className="mx-auto w-full max-w-6xl flex flex-col gap-10">
        <div className="flex flex-col items-center gap-3 text-center">
          <div className="rounded-full bg-amber-50 text-amber-700 px-3 py-1 text-xs font-medium border border-amber-200 inline-flex items-center gap-1.5">
            {badge}
          </div>
          <h1 className="text-2xl md:text-3xl font-semibold tracking-tight text-foreground">{title}</h1>
          <p className="text-sm md:text-base text-muted-foreground max-w-2xl">{intro}</p>
          {error && (
            <div className="rounded-md border border-destructive/30 bg-destructive/10 text-destructive px-3 py-2 text-sm max-w-2xl">
              Sign-in failed: {error}
            </div>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {personas.map((p) => {
            const Icon = p.icon
            return (
              <Card key={p.key} className={`flex flex-col border-2 ${p.accent}`}>
                <CardContent className="flex flex-col gap-4 p-5 flex-1">
                  <div className="flex items-start gap-3">
                    <div className={`flex size-12 items-center justify-center rounded-xl shrink-0 ${p.iconBg}`}>
                      <Icon className="size-6" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="text-lg font-semibold text-foreground">{p.name}</div>
                      <div className="text-sm text-muted-foreground">{p.job_title}</div>
                    </div>
                  </div>

                  <p className="text-sm text-foreground leading-relaxed">{p.blurb}</p>

                  <div className="flex-1">
                    <div className="text-[10px] uppercase tracking-wide text-muted-foreground/70 mb-1.5">
                      What they do
                    </div>
                    <ul className="space-y-1 text-xs text-muted-foreground">
                      {p.whatTheyDo.map((line, i) => (
                        <li key={i} className="flex gap-1.5">
                          <span className="text-foreground/30">·</span>
                          <span>{line}</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  <form action={demoSignIn} className="mt-auto">
                    <input type="hidden" name="email" value={p.email} />
                    <input type="hidden" name="password" value={p.password} />
                    <input type="hidden" name="back" value={back} />
                    <Button type="submit" className="w-full">
                      Sign in as {p.name} →
                    </Button>
                  </form>
                </CardContent>
              </Card>
            )
          })}
        </div>

        <div className="text-center text-xs text-muted-foreground space-y-1">
          <div>Same password for all roles — <code className="font-mono text-foreground">{password}</code></div>
          {footerNote}
          <div>
            Have your own credentials? Sign in via{' '}
            <Link href="/login" className="text-primary hover:underline">
              /login
            </Link>
          </div>
        </div>
      </div>
    </div>
  )
}
