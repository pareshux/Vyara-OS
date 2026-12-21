import { redirect } from 'next/navigation'
import Link from 'next/link'
import { createClient } from '@/lib/supabase/server'
import { productSettings, readProducts } from '@/lib/products/catalog'
import { isMindboxStaff } from '@/lib/assistant/settings'
import { Card, CardContent } from '@/components/ui/card'
import { Settings, Percent, Calendar, Truck, BadgePercent, BookmarkIcon, Map, Sparkles, Car, Bike, Fuel, Gauge, MessageCircle, Building2, Workflow, PackagePlus, UsersRound, FileUp, Ruler, Package, BellRing, Timer, ShieldCheck } from 'lucide-react'

export const dynamic = 'force-dynamic'

const SECTIONS = [
  {
    href: '/admin/team',
    title: 'Team and departments',
    blurb: 'Invite people, set their role and department, hand over their work when they leave. Your departments and what each one sees in the menu.',
    icon: UsersRound,
    available: true,
  },
  {
    href: '/admin/import',
    title: 'Import data',
    blurb: 'Bring firms, contacts, products, vendors, prices, opening stock, leads and money owed in from Excel or CSV. Preview every row; undo for 7 days.',
    icon: FileUp,
    available: true,
  },
  {
    href: '/admin/products',
    title: 'Products and services',
    blurb: 'Add or edit what you sell, one at a time — goods you stock and dispatch, and services such as installation or AMC.',
    icon: Package,
    available: true,
  },
  {
    href: '/admin/units',
    title: 'Units',
    blurb: 'The units your products are sold in — nos, sqft, rmt, set, bag and any you add.',
    icon: Ruler,
    available: true,
  },
  {
    href: '/admin/company',
    title: 'Company & numbering',
    blurb: 'Legal name, GSTIN, address and state printed on documents, and how quotes, invoices and POs are numbered.',
    icon: Building2,
    available: true,
  },
  {
    href: '/admin/pipelines',
    title: 'Pipelines and stages',
    blurb: 'The steps your projects move through, and the checks needed to enter each step. Rename, reorder, add or retire stages.',
    icon: Workflow,
    available: true,
  },
  {
    href: '/admin/starter-pack',
    title: 'Starter pack',
    blurb: 'Fill in a working setup for your kind of business — pipeline, stages, lists, GST rates, approval rules. Only adds what’s missing.',
    icon: PackagePlus,
    available: true,
    ownerOnly: true,
  },
  {
    href: '/admin/taxes',
    title: 'Tax rates',
    blurb: 'GST percentages applied to invoices. Default rate drops onto every product without an override.',
    icon: Percent,
    available: true,
  },
  {
    href: '/admin/payment-terms',
    title: 'Payment terms',
    blurb: 'Net-N day templates. Default term auto-fills on new invoices for customers without an override.',
    icon: Calendar,
    available: true,
  },
  {
    href: '/admin/price-lists',
    title: 'Price lists',
    blurb: 'Per-product pricing with effective dates. Auto-fills onto quotes + orders.',
    icon: BadgePercent,
    available: true,
  },
  {
    href: '/admin/vendors',
    title: 'Vendors',
    blurb: 'Suppliers, transporters, contractors, service providers. Reference data; not procurement.',
    icon: Truck,
    available: true,
  },
  {
    href: '/admin/dealer-tiers',
    title: 'Dealer tiers',
    blurb: 'Configurable ladder for dealer ranking (replaces free-text tier field).',
    icon: BookmarkIcon,
    available: true,
  },
  {
    href: '/admin/territories',
    title: 'Territories',
    blurb: 'Regional hierarchy. Used for projects, dealers, and salesperson assignment.',
    icon: Map,
    available: true,
  },
  {
    href: '/admin/vehicles',
    title: 'Vehicles',
    blurb: 'Field-force vehicles and their assignments. Picks up the rate from the matrix unless a custom rate is set.',
    icon: Car,
    available: true,
  },
  {
    href: '/admin/vehicle-types',
    title: 'Vehicle types',
    blurb: 'Bike, car, auto, pickup, van — the categories the matrix rates against.',
    icon: Bike,
    available: true,
  },
  {
    href: '/admin/fuel-types',
    title: 'Fuel types',
    blurb: 'Petrol, diesel, CNG, EV, hybrid — pairs with vehicle type to resolve ₹/km.',
    icon: Fuel,
    available: true,
  },
  {
    href: '/admin/vehicle-rates',
    title: 'Reimbursement rates',
    blurb: 'Effective-dated ₹/km matrix per (vehicle type × fuel). Auto-fills the field-sales claim on check-out.',
    icon: Gauge,
    available: true,
  },
  {
    href: '/admin/alerts',
    title: 'Alerts',
    blurb: 'Work alerts on WhatsApp: connect the company account, working hours, holidays, which alerts go out, and who can be reached.',
    icon: BellRing,
    available: true,
  },
  {
    href: '/admin/response-times',
    title: 'Response times',
    blurb: 'How long stages, complaints, approvals and leads may wait before someone is reminded, and then their manager and the owner.',
    icon: Timer,
    available: true,
  },
  {
    href: '/admin/privacy',
    title: 'Privacy & AI',
    blurb: 'Choose whether anything is sent to an AI model, and whether the AI sees real names and amounts or placeholders.',
    icon: ShieldCheck,
    available: true,
  },
  {
    href: '/admin/assistant',
    title: 'Ask Mindbox',
    blurb: 'See how many of your plan’s questions are used, switch Ask Mindbox on or off, set a daily limit per person, and see what people asked and which answers were marked wrong.',
    icon: Sparkles,
    available: true,
    ownerOnly: true,
  },
  {
    href: '/admin/whatsapp',
    title: 'WhatsApp reminders',
    blurb: 'Switch automatic WhatsApp payment reminders on or off and set the approved campaign. Off until you turn it on.',
    icon: MessageCircle,
    available: true,
  },
  {
    href: '/admin/ai-playground',
    title: 'AI playground',
    blurb: 'Internal test surface. Upload an image, see Claude’s extraction + token usage. Validates the AI plumbing.',
    icon: Sparkles,
    available: true,
  },
]

export default async function AdminIndexPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')

  const { data: profile } = await supabase
    .from('user_profile')
    .select('role')
    .eq('id', user.id)
    .single()

  if (profile?.role !== 'admin' && profile?.role !== 'manager') {
    redirect('/dashboard')
  }

  // PLAT-031: only the masters for the products this company uses.
  const { data: tenant } = await supabase.from('tenant').select('products').maybeSingle()
  const allowed = productSettings(readProducts(tenant?.products))

  return (
    <div className="p-4 md:p-6 flex flex-col gap-6 max-w-5xl">
      <div className="flex items-center gap-3">
        <div className="flex size-10 items-center justify-center rounded-xl bg-primary/10 text-primary">
          <Settings className="size-5" />
        </div>
        <div>
          <h1 className="text-lg font-semibold">Settings</h1>
          <p className="text-sm text-muted-foreground">Tenant configuration. Changes apply across the platform immediately.</p>
        </div>
      </div>

      <div className="grid gap-3 md:grid-cols-2">
        {SECTIONS.filter((s) => (!('ownerOnly' in s && s.ownerOnly) || profile?.role === 'admin') && (!allowed || allowed.includes(s.href))).map((s) => {
          const Icon = s.icon
          const inner = (
            <Card className={s.available ? 'hover:bg-muted/30 transition-colors cursor-pointer' : 'opacity-60'}>
              <CardContent className="pt-4 flex gap-3 items-start">
                <div className="flex size-9 items-center justify-center rounded-lg bg-muted shrink-0">
                  <Icon className="size-4 text-muted-foreground" />
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-semibold text-foreground">
                    {s.title}
                    {!s.available && <span className="ml-2 text-xs text-muted-foreground italic font-normal">— coming in this slice</span>}
                  </p>
                  <p className="text-xs text-muted-foreground mt-0.5">{s.blurb}</p>
                </div>
              </CardContent>
            </Card>
          )
          return s.available ? <Link key={s.href} href={s.href}>{inner}</Link> : <div key={s.href}>{inner}</div>
        })}
      </div>

      {isMindboxStaff(user.email) && (
        <Link href="/staff" className="text-sm font-medium text-primary hover:underline">Mindbox staff: customers, products and trials →</Link>
      )}

      <p className="text-xs text-muted-foreground italic">
        Master changes are recorded in the audit log. CSV imports for bulk setup are on the roadmap.
      </p>
    </div>
  )
}
