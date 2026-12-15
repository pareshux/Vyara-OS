// Capability: Platform — STAB-14 / PLAT-025: import lists from Excel or CSV.
import { redirect } from 'next/navigation'
import Link from 'next/link'
import { ChevronRight, FileUp } from 'lucide-react'
import { createClient } from '@/lib/supabase/server'
import { listImports } from '@/lib/actions/imports'
import { kindDef, type ImportKind } from '@/lib/import/kinds'
import { ImportScreen } from './import-screen'

export const dynamic = 'force-dynamic'

export default async function ImportPage({ searchParams }: { searchParams: Promise<{ kind?: string }> }) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')
  const { data: p } = await supabase.from('user_profile').select('tenant_id, role').eq('id', user.id).single()
  if (!p || (p.role !== 'admin' && p.role !== 'manager')) redirect('/dashboard')
  const history = await listImports()
  if ('error' in history) redirect('/dashboard')
  const sp = await searchParams
  const kind = kindDef(sp.kind ?? '') ? (sp.kind as ImportKind) : null

  return (
    <div className="p-4 md:p-6 flex flex-col gap-4 max-w-6xl">
      <div className="flex items-center gap-1.5 text-sm text-muted-foreground">
        <Link href="/admin" className="hover:text-foreground">Settings</Link>
        <ChevronRight className="size-3.5" />
        <span className="text-foreground">Import data</span>
      </div>
      <div className="flex items-start gap-3">
        <FileUp className="size-5 mt-0.5 text-muted-foreground" />
        <div>
          <h1 className="text-lg font-semibold">Import data</h1>
          <p className="text-sm text-muted-foreground">Bring your lists in from Excel or CSV. You see every row before anything is saved, and the whole file goes in together or not at all.</p>
        </div>
      </div>
      <ImportScreen tenantId={p.tenant_id} userId={user.id} initialKind={kind} history={history.imports} isOwner={history.isOwner} />
    </div>
  )
}
