'use server'
// Capability: Platform (company settings) — STAB-09.
// The owner records the company's legal details (printed on documents,
// used for the IGST vs CGST+SGST split) and how documents are numbered.
// Writes go through save_company_settings() (migration 0087): owner-only,
// merged into tenant.settings, one audit_log row per save.

import { revalidatePath } from 'next/cache'
import { createClient } from '@/lib/supabase/server'
import { DOC_KIND_SET, GST_INVOICE_MAX, templateProblem } from '@/lib/codes/templates'
import { renderCode } from '@/lib/tenants/render-code'
import { gstinProblem, panProblem, stateNameFor } from '@/lib/gst/states'

type Result = { success: true } | { error: string }

const clean = (v: string | null | undefined) => (v ?? '').trim()

async function ownerOnly(): Promise<{ supabase: Awaited<ReturnType<typeof createClient>> } | { error: string }> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: 'Not authenticated' }
  const { data: profile } = await supabase.from('user_profile').select('role').eq('id', user.id).single()
  if (profile?.role !== 'admin') return { error: 'Only the owner can change company settings' }
  return { supabase }
}

export async function saveCompanyDetails(input: {
  name: string
  gstin: string
  pan: string
  address: string
  city: string
  pincode: string
  state_code: string
  phone: string
  email: string
  /** STAB-17d: terms printed on quotes, one per line. */
  quote_terms?: string
}): Promise<Result> {
  const ctx = await ownerOnly()
  if ('error' in ctx) return ctx

  const name = clean(input.name)
  const gstin = clean(input.gstin).toUpperCase()
  const pan = clean(input.pan).toUpperCase()
  const stateCode = clean(input.state_code)
  const pincode = clean(input.pincode)
  const email = clean(input.email)

  if (name.length < 2) return { error: 'Enter the company’s legal name.' }
  const state = stateNameFor(stateCode)
  if (!state) return { error: 'Choose the state the company is registered in.' }
  if (gstin) {
    const p = gstinProblem(gstin, stateCode)
    if (p) return { error: `GSTIN: ${p}` }
  }
  if (pan) {
    const p = panProblem(pan)
    if (p) return { error: `PAN: ${p}` }
    if (gstin && gstin.slice(2, 12) !== pan) return { error: 'PAN doesn’t match the PAN inside the GSTIN (characters 3–12).' }
  }
  if (pincode && !/^[1-9][0-9]{5}$/.test(pincode)) return { error: 'PIN code is 6 digits.' }
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { error: 'Check the email address.' }
  const quoteTerms = (input.quote_terms ?? '').split('\n').map((l) => l.trim()).filter(Boolean).join('\n')
  if (quoteTerms.length > 2000) return { error: 'Quote terms can be up to 2,000 characters.' }

  const { error } = await ctx.supabase.rpc('save_company_settings' as never, {
    p_section: 'company',
    p_value: {
      name,
      gstin: gstin || null,
      pan: pan || (gstin ? gstin.slice(2, 12) : null),
      address: clean(input.address) || null,
      city: clean(input.city) || null,
      pincode: pincode || null,
      state,
      state_code: stateCode,
      phone: clean(input.phone) || null,
      email: email || null,
      ...(input.quote_terms !== undefined ? { quote_terms: quoteTerms || null } : {}),
    },
  } as never)
  if (error) return { error: error.message }

  revalidatePath('/admin/company')
  return { success: true }
}

/** Save numbering patterns. Only the kinds passed are changed. */
export async function saveNumbering(templates: Record<string, string>): Promise<Result> {
  const ctx = await ownerOnly()
  if ('error' in ctx) return ctx

  const value: Record<string, string> = {}
  for (const [kind, raw] of Object.entries(templates)) {
    if (!DOC_KIND_SET.has(kind)) return { error: `Unknown document type: ${kind}` }
    const tpl = raw.trim()
    const p = templateProblem(tpl)
    if (p) return { error: `${kind.replace(/_/g, ' ')}: ${p}` }
    if (kind === 'invoice') {
      // Length at the pattern's own padding (INV/2026-27/0001 = 16).
      const sample = renderCode(tpl, 1)
      if (sample.length > GST_INVOICE_MAX) {
        return { error: `Tax invoice numbers can be at most ${GST_INVOICE_MAX} characters for GST; “${sample}” is ${sample.length}.` }
      }
    }
    value[kind] = tpl
  }
  if (Object.keys(value).length === 0) return { success: true }

  const { error } = await ctx.supabase.rpc('save_company_settings' as never, {
    p_section: 'codes',
    p_value: value,
  } as never)
  if (error) return { error: error.message }

  revalidatePath('/admin/company')
  return { success: true }
}
