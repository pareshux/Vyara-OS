'use client'

// STAB-20: any page under the app that fails while loading or after a
// click shows this inside the normal frame, instead of Next.js's blank
// "Application error" screen.
import { useEffect } from 'react'
import Link from 'next/link'
import { AlertCircle } from 'lucide-react'
import { Button } from '@/components/ui/button'

export default function AppError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => { console.error('[app-error]', error) }, [error])
  return (
    <div className="flex flex-col items-center justify-center gap-3 p-12 text-center">
      <AlertCircle className="size-8 text-destructive" />
      <p className="font-medium">This page hit a problem.</p>
      <p className="max-w-sm text-sm text-muted-foreground">
        Nothing you saved is lost. Try again, or go back to the dashboard.
        {error.digest ? <span className="block pt-1 text-xs">Reference: {error.digest}</span> : null}
      </p>
      <div className="flex gap-2">
        <Button size="sm" onClick={reset}>Try again</Button>
        <Link href="/dashboard" className="inline-flex h-8 items-center rounded-md border px-3 text-sm hover:bg-muted">Dashboard</Link>
      </div>
    </div>
  )
}
