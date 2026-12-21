// Capability: Platform — STAB-13 / PLAT-023: team and departments.
import { redirect } from 'next/navigation'
import Link from 'next/link'
import { ChevronRight, UsersRound } from 'lucide-react'
import { createClient } from '@/lib/supabase/server'
import { getTeam } from '@/lib/actions/team'
import { TeamManager } from './team-manager'
import { productPages, readProducts } from '@/lib/products/catalog'

export const dynamic = 'force-dynamic'

export default async function TeamPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')
  const team = await getTeam()
  if ('error' in team) redirect('/dashboard')
  const { data: tenant } = await supabase.from('tenant').select('products').maybeSingle()
  const pages = productPages(readProducts(tenant?.products))

  return (
    <div className="p-4 md:p-6 flex flex-col gap-4 max-w-6xl">
      <div className="flex items-center gap-1.5 text-sm text-muted-foreground">
        <Link href="/admin" className="hover:text-foreground">Settings</Link>
        <ChevronRight className="size-3.5" />
        <span className="text-foreground">Team and departments</span>
      </div>
      <div className="flex items-start gap-3">
        <UsersRound className="size-5 mt-0.5 text-muted-foreground" />
        <div>
          <h1 className="text-lg font-semibold">Team and departments</h1>
          <p className="text-sm text-muted-foreground">
            {team.me.role === 'admin'
              ? 'Invite people, set their role and department, and hand over their work when they leave.'
              : 'Invite team members and set their department, job title and territory. Owners change roles and deactivate people.'}
          </p>
        </div>
      </div>
      <TeamManager me={team.me} members={team.members} departments={team.departments} productPages={pages} />
    </div>
  )
}
