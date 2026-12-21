'use client'
// PLAT-032: after an invite — either "email sent", or the setup link to share
// when email isn't set up or failed.
import { useState } from 'react'
import { Check, Copy, MailCheck, MessageCircle } from 'lucide-react'
import { Button } from '@/components/ui/button'

export function InviteResult({ email, emailSent, link, emailError }: { email: string; emailSent: boolean; link?: string; emailError?: string }) {
  const [copied, setCopied] = useState(false)
  if (emailSent) {
    return (
      <div className="flex items-start gap-2 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900">
        <MailCheck className="mt-0.5 size-4 shrink-0" />
        <p>Invite emailed to <b>{email}</b>. The link works once, for 24 hours.</p>
      </div>
    )
  }
  return (
    <div className="flex flex-col gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
      <p><b>The invite email didn&rsquo;t go</b>{emailError ? ` (${emailError})` : ''}. Share this setup link with {email} instead — it works once, for 24 hours:</p>
      {link && <code className="break-all rounded bg-white/70 px-2 py-1 text-xs">{link}</code>}
      {link && (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" onClick={async () => { await navigator.clipboard.writeText(link); setCopied(true) }}>
            {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />} {copied ? 'Copied' : 'Copy link'}
          </Button>
          <a
            href={`https://wa.me/?text=${encodeURIComponent(`Your MindboxOS account is ready. Open this link to set it up (works once, for 24 hours): ${link}`)}`}
            target="_blank"
            rel="noreferrer"
            className="inline-flex h-8 items-center gap-1.5 rounded-md border bg-background px-3 text-sm hover:bg-muted"
          >
            <MessageCircle className="size-3.5" /> Share on WhatsApp
          </a>
        </div>
      )}
    </div>
  )
}
