// PLAT-031: only for companies whose products include this page.
import { requireProductPage } from '@/lib/products/guard'

export default async function Layout({ children }: { children: React.ReactNode }) {
  await requireProductPage('/collections')
  return children
}
