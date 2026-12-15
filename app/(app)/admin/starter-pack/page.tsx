// Capability: Platform — STAB-11 (R3): starter packs.
import { redirect } from 'next/navigation'
import Link from 'next/link'
import { ChevronRight, PackagePlus } from 'lucide-react'
import { createClient } from '@/lib/supabase/server'
import { Card, CardContent } from '@/components/ui/card'
import { STARTER_PACKS } from '@/lib/starter-packs/packs'
import { previewStarterPack } from '@/lib/actions/starter-pack'
import { ApplyPackButton } from './apply-button'

export const dynamic = 'force-dynamic'

export default async function StarterPackPage({ searchParams }: { searchParams: Promise<{ pack?: string }> }) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')
  const { data: profile } = await supabase.from('user_profile').select('role').eq('id', user.id).single()
  if (profile?.role !== 'admin') redirect('/admin')

  const sp = await searchParams
  const pack = STARTER_PACKS.find((p) => p.id === sp.pack) ?? STARTER_PACKS[0]
  const preview = await previewStarterPack(pack.id)
  const toAdd = 'report' in preview ? preview.report.reduce((n, l) => n + l.add.length, 0) : 0

  return (
    <div className="p-4 md:p-6 flex flex-col gap-4 max-w-3xl">
      <div className="flex items-center gap-1.5 text-sm text-muted-foreground">
        <Link href="/admin" className="hover:text-foreground">Settings</Link>
        <ChevronRight className="size-3.5" />
        <span className="text-foreground font-medium">Starter pack</span>
      </div>
      <div className="flex items-center gap-3">
        <div className="flex size-10 items-center justify-center rounded-xl bg-primary/10 text-primary">
          <PackagePlus className="size-5" />
        </div>
        <div>
          <h1 className="text-lg font-semibold">Starter pack</h1>
          <p className="text-sm text-muted-foreground">
            Fills in a working setup — a project pipeline with its stages and checks, lead sources, reasons for lost
            leads, payment terms, GST rates, visit outcomes, approval rules and a main store. It only adds what you
            don’t have yet; nothing you’ve set up is changed. Change anything afterwards in Settings.
          </p>
        </div>
      </div>

      <div className="grid gap-2 sm:grid-cols-2">
        {STARTER_PACKS.map((p) => (
          <Link key={p.id} href={`/admin/starter-pack?pack=${p.id}`}
            className={`rounded-lg border p-3 hover:bg-muted/50 ${p.id === pack.id ? 'border-primary bg-primary/5' : ''}`}>
            <p className="text-sm font-medium">{p.name}</p>
            <p className="text-xs text-muted-foreground">{p.blurb}</p>
          </Link>
        ))}
      </div>

      <Card>
        <CardContent className="pt-4 flex flex-col gap-3">
          {'error' in preview ? (
            <p className="text-sm text-destructive">{preview.error}</p>
          ) : (
            <>
              <p className="text-sm font-medium">
                {toAdd === 0 ? 'You already have everything in this pack.' : `“${pack.name}” would add:`}
              </p>
              <ul className="flex flex-col divide-y rounded-lg border">
                {preview.report.map((l) => (
                  <li key={l.section} className="p-3 text-sm flex flex-col gap-1">
                    <span className="flex justify-between gap-3">
                      <span className="font-medium">{l.section}</span>
                      <span className="text-xs text-muted-foreground tabular-nums">
                        {l.add.length ? `${l.add.length} to add` : 'nothing to add'}{l.kept ? ` · ${l.kept} already there` : ''}
                      </span>
                    </span>
                    {l.add.length > 0 && <span className="text-xs text-muted-foreground">{l.add.join(' · ')}</span>}
                  </li>
                ))}
              </ul>
              <ApplyPackButton packId={pack.id} packName={pack.name} disabled={toAdd === 0} />
            </>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
