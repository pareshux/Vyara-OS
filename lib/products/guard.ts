/**
 * lib/products/guard.ts — PLAT-031: a page or Settings section that isn't
 * part of the company's products can't be opened by its address either.
 * Capability: Platform (tenancy). Server only.
 *
 * Each product-owned route folder has a small layout that calls
 * `requireProductPage('/invoices')` (or `requireProductSetting` under
 * /admin). The company's products are read once per request.
 */
import { cache } from 'react'
import { redirect } from 'next/navigation'
import { requestClient } from '@/lib/supabase/request'
import { productPages, productSettings, readProducts, type ProductKey } from './catalog'

export const companyProducts = cache(async (): Promise<ProductKey[] | null> => {
  const supabase = await requestClient()
  const { data } = await supabase.from('tenant').select('products').maybeSingle()
  return readProducts(data?.products)
})

/** Send the person to their dashboard if `href` isn't one of the company's pages. */
export async function requireProductPage(href: string): Promise<void> {
  const pages = productPages(await companyProducts())
  if (pages && !pages.includes(href)) redirect('/dashboard')
}

/** Send the person back to Settings if `href` isn't one of the company's Settings sections. */
export async function requireProductSetting(href: string): Promise<void> {
  const sections = productSettings(await companyProducts())
  if (sections && !sections.includes(href)) redirect('/admin')
}
