// PLAT-031: only for companies whose products include this Settings section.
import { requireProductSetting } from '@/lib/products/guard'

export default async function Layout({ children }: { children: React.ReactNode }) {
  await requireProductSetting('/admin/response-times')
  return children
}
