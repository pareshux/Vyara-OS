/**
 * /demo — Raj Avinsys demo landing page (customer-facing).
 *
 * Six persona cards laid out as a team. Each persona has their own login
 * + tailored landing route. The customer can pick which role they want
 * to experience the product as.
 *
 * Vyara is intentionally hidden — this is the customer-facing demo URL.
 * Internal team members sign into Vyara via /login directly.
 */
import { Crown, FolderKanban, MapPin, ShoppingCart, Receipt, LifeBuoy } from 'lucide-react'
import { PersonaGrid, type Persona } from './persona-grid'

const PERSONAS: Persona[] = [
  {
    key: 'sandeep',
    name: 'Sandeep',
    job_title: 'Director',
    blurb: 'Runs the business. Approves big-ticket decisions. Watches the money.',
    whatTheyDo: [
      'Owner dashboard with the full picture of the business',
      'Approves quotes, payments above thresholds',
      'Sees AI brief — top opportunities + risks for the day',
      'Drills into any cell of any report',
    ],
    email: 'admin@rajavinsys.example',
    password: 'RajDemo@1234',
    icon: Crown,
    iconBg: 'bg-amber-100 text-amber-700',
    accent: 'border-amber-200',
  },
  {
    key: 'rakesh',
    name: 'Rakesh',
    job_title: 'Project Manager',
    blurb: 'Runs the EPC projects. From won deal to commissioned site.',
    whatTheyDo: [
      'Tracks every active project + its milestones',
      'Raises Purchase Requisitions for materials',
      'Coordinates site engineers + dispatch',
      'Owns the project P&L',
    ],
    email: 'rakesh@rajavinsys.example',
    password: 'RajDemo@1234',
    icon: FolderKanban,
    iconBg: 'bg-sky-100 text-sky-700',
    accent: 'border-sky-200',
  },
  {
    key: 'anil',
    name: 'Anil',
    job_title: 'Site Engineer',
    blurb: 'On the road every day. Captures leads, site visits, expenses.',
    whatTheyDo: [
      'Mobile check-in with odometer photo',
      'Voice note completes the visit form',
      'Captures business cards via AI',
      'Logs expenses against the day',
    ],
    email: 'anil@rajavinsys.example',
    password: 'RajDemo@1234',
    icon: MapPin,
    iconBg: 'bg-emerald-100 text-emerald-700',
    accent: 'border-emerald-200',
  },
  {
    key: 'mehul',
    name: 'Mehul',
    job_title: 'Procurement Manager',
    blurb: 'Buys all the materials. Manages vendors and negotiations.',
    whatTheyDo: [
      'Receives PRs from project managers',
      'Sends RFQs to multiple vendors, compares quotes',
      'Raises POs, tracks goods receipt',
      'Reviews vendor performance scorecards',
    ],
    email: 'mehul@rajavinsys.example',
    password: 'RajDemo@1234',
    icon: ShoppingCart,
    iconBg: 'bg-violet-100 text-violet-700',
    accent: 'border-violet-200',
  },
  {
    key: 'priya',
    name: 'Priya',
    job_title: 'Accounts Manager',
    blurb: 'Books vendor bills, pays them, handles tax compliance.',
    whatTheyDo: [
      '3-way matches vendor invoices against PO + GRN',
      'Releases payments with TDS auto-calculated',
      'Files GSTR-2B reconciliation monthly',
      'Tracks AP ageing and MSME 45-day compliance',
    ],
    email: 'priya@rajavinsys.example',
    password: 'RajDemo@1234',
    icon: Receipt,
    iconBg: 'bg-rose-100 text-rose-700',
    accent: 'border-rose-200',
  },
  {
    key: 'vikas',
    name: 'Vikas',
    job_title: 'Service Engineer',
    blurb: 'AMC visits + breakdown response. Keeps customers happy.',
    whatTheyDo: [
      'Resolves customer complaints on-site',
      'Executes scheduled AMC visits',
      'Records root cause + resolution',
      'Tracks warranty + service history',
    ],
    email: 'vikas@rajavinsys.example',
    password: 'RajDemo@1234',
    icon: LifeBuoy,
    iconBg: 'bg-orange-100 text-orange-700',
    accent: 'border-orange-200',
  },
]

export default async function DemoLandingPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>
}) {
  const sp = await searchParams
  const error = sp.error

  return (
    <PersonaGrid
      badge="Raj Avinsys · Product Walkthrough"
      title="Choose a role to sign in as"
      intro="Each member of your team has a different view of the product, shaped around what they do daily. Pick a role below to experience the product as they would."
      personas={PERSONAS}
      password="RajDemo@1234"
      error={error}
      back="/demo"
    />
  )
}
