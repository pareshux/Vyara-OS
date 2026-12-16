// Capability: Revenue (projects) + Platform (tasks) — STAB-12 / STAB-23.
// The full "Your work" list (the Dashboard shows the first few of each).
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { ArrowLeft } from 'lucide-react'
import { getMyStages } from '@/lib/read-models/stage-work'
import { YourWork } from '@/components/projects/your-work'

export const dynamic = 'force-dynamic'

export default async function MyStagesPage() {
  const data = await getMyStages()
  if (!data) redirect('/login')

  return (
    <div className="p-4 md:p-6 flex flex-col gap-5 max-w-3xl">
      <div>
        <Link href="/dashboard" className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"><ArrowLeft className="size-3" /> Dashboard</Link>
        <h1 className="mt-1 text-lg font-semibold">Your work</h1>
        <p className="text-sm text-muted-foreground">Project stages you’re responsible for or helping on, and what’s waiting on you.</p>
      </div>
      <YourWork data={data} />
    </div>
  )
}
