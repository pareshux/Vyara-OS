'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import {
  LayoutDashboard,
  FolderKanban,
  Users,
  UserPlus,
  CheckSquare,
  BuildingIcon,
  Building2,
  Package,
  Truck,
  FileText,
  Wallet,
  Receipt,
  TrendingUp,
  Warehouse,
  Boxes,
  Store,
  Settings,
  MapPin,
  ShieldCheck,
  LineChart,
  LifeBuoy,
  CalendarClock,
  BarChart3,
  ShoppingCart,
  ListChecks,
} from 'lucide-react'
import { cn } from '@/lib/utils'

type FeatureKey =
  | 'enable_field_sales'
  | 'enable_inventory'
  | 'enable_warehouse'
  | 'enable_dispatches'
  | 'enable_collections'
  | 'enable_finance'
  | 'enable_dealer_portal'

// Capability-aligned nav per Blueprint v3 §0.2. Groups render in
// declared order. 'home' + 'utility' groups render without a header
// (daily-use + miscellany). Capability groups render under uppercase
// muted labels matching the existing "Admin" section style.
// Section order follows the Blueprint capability sequence (Relationship,
// Revenue, Delivery, Field Operations, Finance) so the nav mirrors
// the operating-model document the team reads.
type GroupKey = 'home' | 'executive' | 'relationship' | 'revenue' | 'delivery' | 'field_ops' | 'customer_success' | 'finance' | 'utility'

const GROUP_LABEL: Record<GroupKey, string | null> = {
  home:             null,                 // no header
  executive:        'Executive',          // INT-014 — admin-only group
  relationship:     'Relationship',
  revenue:          'Revenue',
  delivery:         'Delivery',
  field_ops:        'Field Ops',
  customer_success: 'Customer Success',   // CS-001 + future CS-009
  finance:          'Finance',
  utility:          null,                 // no header
}

const GROUP_ORDER: GroupKey[] = [
  'home', 'executive', 'relationship', 'revenue', 'delivery', 'field_ops', 'customer_success', 'finance', 'utility',
]

type NavItem = {
  label: string
  href: string
  icon: typeof LayoutDashboard
  group: GroupKey
  feature?: FeatureKey
  /** Role gate — when set, item only renders for the listed roles.
   * Used for Executive group items (admin-only). */
  roles?: ReadonlyArray<'admin' | 'manager' | 'sales_engineer'>
  /** Department gate — when set, item only renders if the user's
   * department is in this list. NULL department (legacy single-admin
   * tenants) bypasses the gate and sees everything. Use sparingly —
   * most items don't need department curation. */
  departments?: ReadonlyArray<
    | 'management'
    | 'projects'
    | 'field_sales'
    | 'procurement'
    | 'accounts'
    | 'service'
  >
}

const NAV_ITEMS: NavItem[] = [
  // Home — daily-use surfaces, no group header.
  { label: 'Dashboard',   href: '/dashboard',   icon: LayoutDashboard, group: 'home' },

  // Executive — Blueprint INT-014. Admin + management department only.
  { label: 'Owner',       href: '/owner',       icon: LineChart,       group: 'executive', roles: ['admin'], departments: ['management'] },

  // Relationship — people + organisations (Blueprint capability §2.1).
  { label: 'Leads',       href: '/leads',       icon: UserPlus,        group: 'relationship', departments: ['management', 'projects', 'field_sales'] },
  { label: 'Firms',       href: '/firms',       icon: Building2,       group: 'relationship', departments: ['management', 'projects', 'field_sales', 'accounts'] },
  { label: 'Dealers',     href: '/dealers',     icon: Store,           group: 'relationship', feature: 'enable_dealer_portal' },

  // Revenue — generate business (Blueprint §2.2).
  // STAB-12: stage work assigned to me / my department. No department gate —
  // anyone can be put on a stage (accounts on "Final bill", procurement on "Material").
  { label: 'My stages',   href: '/my-stages',   icon: ListChecks,      group: 'home' },
  { label: 'Projects',    href: '/projects',    icon: FolderKanban,    group: 'revenue', departments: ['management', 'projects', 'field_sales', 'service'] },
  { label: 'Quotes',      href: '/quotes',      icon: FileText,        group: 'revenue', departments: ['management', 'projects', 'field_sales'] },
  { label: 'Orders',      href: '/orders',      icon: Package,         group: 'revenue', departments: ['management', 'projects', 'accounts'] },

  // Delivery — fulfil commitments (Blueprint §2.3).
  // Procurement is visible to procurement, accounts, projects (who raise PRs), and management.
  { label: 'Procurement', href: '/procurement', icon: ShoppingCart,    group: 'delivery', departments: ['management', 'procurement', 'accounts', 'projects'] },
  { label: 'Inventory',   href: '/inventory',   icon: Boxes,           group: 'delivery', feature: 'enable_inventory', departments: ['management', 'procurement', 'projects'] },
  { label: 'Warehouses',  href: '/warehouses',  icon: Warehouse,       group: 'delivery', feature: 'enable_warehouse', departments: ['management', 'procurement'] },
  { label: 'Dispatches',  href: '/dispatches',  icon: Truck,           group: 'delivery', feature: 'enable_dispatches', departments: ['management', 'projects', 'procurement'] },

  // Field Ops — activity-based execution (Blueprint §2.4).
  { label: 'Field',       href: '/field',       icon: MapPin,          group: 'field_ops', feature: 'enable_field_sales', departments: ['management', 'field_sales', 'service', 'projects'] },
  { label: 'Attendance',  href: '/field/team/attendance', icon: BarChart3, group: 'field_ops', feature: 'enable_field_sales', roles: ['admin', 'manager'], departments: ['management', 'projects'] },

  // Customer Success — Blueprint §2.5.
  { label: 'Complaints',  href: '/complaints',  icon: LifeBuoy,        group: 'customer_success', departments: ['management', 'service', 'field_sales'] },
  { label: 'AMC',         href: '/amc',         icon: CalendarClock,   group: 'customer_success', departments: ['management', 'service'] },

  // Finance — receivables, payables, claims (Blueprint §2.6).
  { label: 'Invoices',    href: '/invoices',    icon: FileText,        group: 'finance', departments: ['management', 'accounts'] },
  { label: 'Collections', href: '/collections', icon: Wallet,          group: 'finance', feature: 'enable_collections', departments: ['management', 'accounts'] },
  { label: 'Expenses',    href: '/expenses',    icon: Receipt,         group: 'finance' },  // everyone files expenses
  { label: 'Finance',     href: '/finance',     icon: TrendingUp,      group: 'finance', feature: 'enable_finance', departments: ['management', 'accounts'] },

  // Utility — cross-cutting platform surfaces.
  { label: 'Tasks',       href: '/tasks',       icon: CheckSquare,     group: 'utility' },  // everyone has tasks
  { label: 'Approvals',   href: '/approvals',   icon: ShieldCheck,     group: 'utility', departments: ['management', 'projects', 'procurement', 'accounts'] },
]

interface SidebarProps {
  userRole?: string
  department?: string | null
  features?: Partial<Record<FeatureKey, boolean>>
}

export function Sidebar({ userRole, department, features }: SidebarProps) {
  const pathname = usePathname()
  const isAdminish = userRole === 'admin' || userRole === 'manager'

  // Hide items whose feature flag is explicitly false. Absence of the
  // flag from the prop = "show" (backwards-compat). Items with a `roles`
  // gate (e.g. Executive group) only render when the user's role matches.
  // Items with a `departments` gate only render when the user's department
  // is listed. NULL department (legacy single-admin tenants) bypasses
  // department gating and sees everything — preserves backwards-compat.
  const visibleItems = NAV_ITEMS.filter((item) => {
    if (item.feature && features?.[item.feature] === false) return false
    if (item.roles && (!userRole || !(item.roles as readonly string[]).includes(userRole))) return false
    if (item.departments && department && !(item.departments as readonly string[]).includes(department)) return false
    return true
  })

  // Bucket by group so headers can sit between sections.
  const itemsByGroup = GROUP_ORDER.reduce<Record<GroupKey, NavItem[]>>(
    (acc, group) => ({ ...acc, [group]: visibleItems.filter((i) => i.group === group) }),
    {} as Record<GroupKey, NavItem[]>,
  )

  return (
    <aside className="hidden md:flex w-60 shrink-0 flex-col border-r border-sidebar-border bg-sidebar">
      <div className="flex h-14 items-center gap-2.5 border-b border-sidebar-border px-4">
        <div className="flex size-7 items-center justify-center rounded-lg bg-sidebar-primary text-sidebar-primary-foreground shrink-0">
          <BuildingIcon className="size-4" />
        </div>
        <span className="font-semibold text-sidebar-foreground tracking-tight">CRMOS</span>
      </div>

      <nav className="flex flex-1 flex-col p-3">
        {GROUP_ORDER.map((group) => {
          const items = itemsByGroup[group]
          if (items.length === 0) return null
          const header = GROUP_LABEL[group]

          return (
            <div key={group} className={cn('flex flex-col gap-0.5', header ? 'mt-3' : 'mt-0')}>
              {header && (
                <div className="mb-1 px-3 text-[10px] uppercase tracking-wider text-muted-foreground/60">
                  {header}
                </div>
              )}
              {items.map(({ label, href, icon: Icon }) => {
                // Field link is role-aware: admin / manager land on the
                // team dashboard by default. Both pages stay reachable
                // via cross-links.
                const resolvedHref = href === '/field' && isAdminish ? '/field/team' : href
                const isActive = pathname === resolvedHref || pathname.startsWith(resolvedHref + '/')
                return (
                  <Link
                    key={href}
                    href={resolvedHref}
                    className={cn(
                      'flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium transition-colors',
                      isActive
                        ? 'bg-sidebar-primary/10 text-sidebar-primary'
                        : 'text-sidebar-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground',
                    )}
                  >
                    <Icon className="size-4 shrink-0" />
                    {label}
                  </Link>
                )
              })}
            </div>
          )
        })}

        {isAdminish && (!department || department === 'management') && (
          <div className="mt-3 flex flex-col gap-0.5">
            <div className="mb-1 px-3 text-[10px] uppercase tracking-wider text-muted-foreground/60">
              Admin
            </div>
            <Link
              href="/admin"
              className={cn(
                'flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium transition-colors',
                pathname === '/admin' || pathname.startsWith('/admin/')
                  ? 'bg-sidebar-primary/10 text-sidebar-primary'
                  : 'text-sidebar-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground',
              )}
            >
              <Settings className="size-4 shrink-0" />
              Settings
            </Link>
          </div>
        )}
      </nav>
    </aside>
  )
}
