// Capability: Platform — STAB-08 (WA-01): WhatsApp payment reminders switch.
import { redirect } from 'next/navigation'
import Link from 'next/link'
import { ChevronRight, MessageCircle } from 'lucide-react'
import { createClient } from '@/lib/supabase/server'
import { Card, CardContent } from '@/components/ui/card'
import { reminderSettings } from '@/lib/whatsapp/reminder'
import { whatsappConfigured } from '@/lib/aisensy/client'
import { WhatsAppSettingsForm } from './settings-form'

export const dynamic = 'force-dynamic'

export default async function WhatsAppSettingsPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')
  const { data: profile } = await supabase.from('user_profile').select('tenant_id, role').eq('id', user.id).single()
  if (profile?.role !== 'admin' && profile?.role !== 'manager') redirect('/dashboard')

  const settings = await reminderSettings(supabase, profile.tenant_id)
  const connected = whatsappConfigured()

  return (
    <div className="p-4 md:p-6 flex flex-col gap-4 max-w-2xl">
      <div className="flex items-center gap-1.5 text-sm text-muted-foreground">
        <Link href="/admin" className="hover:text-foreground">Settings</Link>
        <ChevronRight className="size-3.5" />
        <span className="text-foreground font-medium">WhatsApp reminders</span>
      </div>
      <div className="flex items-center gap-3">
        <div className="flex size-10 items-center justify-center rounded-xl bg-primary/10 text-primary">
          <MessageCircle className="size-5" />
        </div>
        <div>
          <h1 className="text-lg font-semibold">WhatsApp payment reminders</h1>
          <p className="text-sm text-muted-foreground">
            When on, customers with invoices 3 or more days overdue get a WhatsApp reminder at 10 am (not on Sundays),
            at most once every 5 days. Disputed invoices and customers who promised to pay are skipped.
          </p>
        </div>
      </div>
      <Card>
        <CardContent className="pt-4 flex flex-col gap-4">
          <p className="text-sm">
            Status:{' '}
            <span className={settings.enabled ? 'font-medium text-emerald-700' : 'font-medium text-muted-foreground'}>
              {settings.enabled ? 'On' : 'Off'}
            </span>
            {!connected && (
              <span className="block text-xs text-amber-700 mt-1">
                No WhatsApp account (AiSensy) is connected yet, so nothing will be sent even when this is on.
              </span>
            )}
          </p>
          <WhatsAppSettingsForm
            enabled={settings.enabled}
            campaign={settings.campaign}
            canEdit={profile.role === 'admin'}
          />
        </CardContent>
      </Card>
    </div>
  )
}
