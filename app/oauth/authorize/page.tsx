// Capability: Platform — PLAT-033: "Allow Claude to use your leads?"
import Link from 'next/link'
import { createClient } from '@/lib/supabase/server'
import { createTrustedClient } from '@/lib/supabase/trusted'
import { connectorMember } from '@/lib/connector/access'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { checkRequest } from './request'
import { decide } from './actions'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Connect to MindboxOS' }

function Shell({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <main className="flex min-h-screen items-center justify-center bg-background px-4 py-12">
      <Card className="w-full max-w-md">
        <CardHeader><CardTitle>{title}</CardTitle></CardHeader>
        <CardContent className="flex flex-col gap-4 text-sm">{children}</CardContent>
      </Card>
    </main>
  )
}

export default async function AuthorizePage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const params = await searchParams
  const request = checkRequest(params)
  if (!request) return <Shell title="This link doesn’t work"><p>Start the connection again from Claude.</p></Shell>

  const { data: { user } } = await (await createClient()).auth.getUser()
  if (!user) {
    return (
      <Shell title="Sign in first">
        <p>Sign in to MindboxOS in a new tab, then come back here and reload this page.</p>
        <Button asChild><Link href="/login" target="_blank">Sign in</Link></Button>
      </Shell>
    )
  }
  const member = await connectorMember(createTrustedClient(), user.id)
  if (!member) {
    return (
      <Shell title="This account can’t be connected">
        <p>Only the owner of a company with the connector switched on can allow it. Sign out and sign in with that account.</p>
        <Button asChild variant="outline"><a href="/auth/signout">Sign out</a></Button>
      </Shell>
    )
  }
  return (
    <Shell title={`Allow ${request.name} to use your leads?`}>
      <p>Company: <strong>{member.companyName}</strong></p>
      <p>It can look up and list leads, add new ones, record emails, WhatsApps and calls, and set follow-up dates.</p>
      <p className="text-muted-foreground">It cannot delete anything, send messages or see any other company.</p>
      <p className="text-muted-foreground">You will return to {new URL(request.redirect_uri).host}.</p>
      <form action={decide} className="flex gap-2">
        {Object.entries({ ...params }).map(([k, v]) => <input key={k} type="hidden" name={k} value={v ?? ''} />)}
        <Button type="submit" name="decision" value="allow">Allow</Button>
        <Button type="submit" name="decision" value="deny" variant="outline">Cancel</Button>
      </form>
    </Shell>
  )
}
