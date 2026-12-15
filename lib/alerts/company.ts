/**
 * lib/alerts/company.ts — STAB-15: a company's own WhatsApp key and holidays,
 * for the payment-reminder job and the "send reminder" button.
 * Capability: Platform (notifications). Server only (service key).
 */
import { createTrustedClient } from '@/lib/supabase/trusted'

/** The company's own AiSensy key, else null (callers fall back to the shared env key). */
export async function companyWhatsAppKey(tenantId: string): Promise<string | null> {
  const { data } = await createTrustedClient().from('tenant_secret')
    .select('value').eq('tenant_id', tenantId).eq('kind', 'aisensy_api_key').maybeSingle()
  return data?.value ?? null
}

export async function isCompanyHoliday(tenantId: string, ymd: string): Promise<boolean> {
  const { data } = await createTrustedClient().from('company_holiday')
    .select('id').eq('tenant_id', tenantId).eq('holiday_date', ymd).maybeSingle()
  return !!data
}
