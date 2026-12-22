// Capability: Platform (tenancy) — PLAT-032: the Mindbox staff console.
// Only people in MINDBOX_STAFF_EMAILS get in; everyone else goes to their own
// dashboard. Customers never see a link to it.
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { ShieldCheck } from 'lucide-react'
import { createClient } from '@/lib/supabase/server'
import { staffUser } from '@/lib/staff/customers'

export const dynamic = 'force-dynamic'

export default async function StaffLayout({ children }: { children: React.ReactNode }) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')
  const staff = await staffUser()
  if (!staff) redirect('/dashboard')
  // A staff login that isn't part of a company has no app to go back to.
  const { data: profile } = await supabase.from('user_profile').select('id').eq('id', user.id).maybeSingle()

  return (
    <div className="min-h-screen bg-background">
      <header className="flex h-14 items-center gap-3 border-b bg-card px-4 md:px-6">
        <div className="flex size-7 items-center justify-center rounded-lg bg-primary text-primary-foreground">
          <ShieldCheck className="size-4" />
        </div>
        <Link href="/staff" className="font-semibold tracking-tight">Mindbox staff · Customers</Link>
        <span className="ml-auto hidden text-xs text-muted-foreground sm:inline">{staff.email}</span>
        {profile && <Link href="/dashboard" className="text-sm text-muted-foreground hover:text-foreground">Back to the app</Link>}
        <a href="/auth/signout" className="text-sm text-muted-foreground hover:text-foreground">Sign out</a>
      </header>
      <main className="mx-auto max-w-6xl p-4 md:p-6">{children}</main>
    </div>
  )
}
