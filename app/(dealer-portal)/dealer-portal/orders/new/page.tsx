import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { getDealerContext, listDealerCatalog } from '@/lib/dealer/context'
import { Card, CardContent } from '@/components/ui/card'
import { NewDealerOrderForm } from './form'

export const dynamic = 'force-dynamic'

export default async function NewDealerOrderPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')

  // STAB-05: dealers can't read the product table (it holds cost prices);
  // the catalogue comes from the server with selling prices only.
  const ctx = await getDealerContext(supabase, user.id)
  if (!ctx) redirect('/auth/signout?reason=dealer-inactive')
  const products = await listDealerCatalog(ctx.tenantId)

  return (
    <div className="p-4 md:p-6 flex flex-col gap-4 max-w-3xl">
      <h1 className="text-lg font-semibold">Place new order</h1>
      <p className="text-sm text-muted-foreground">
        Pick products and quantities. The sales team will confirm stock, schedule dispatch, and update you here as your order progresses.
      </p>
      <Card>
        <CardContent className="pt-4">
          <NewDealerOrderForm
            products={products}
          />
        </CardContent>
      </Card>
    </div>
  )
}
