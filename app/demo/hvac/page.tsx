/**
 * /demo/hvac — HVAC demo company sign-in (ARCH-008).
 *
 * One login per role in an invented HVAC contractor, so a prospect can see
 * the same projects from each person's seat. Data comes from
 * scripts/demo/hvac. The Raj Avinsys page at /demo is separate.
 */
import { Crown, TrendingUp, MapPin, PencilRuler, FolderKanban, HardHat, ShoppingCart, Receipt, Wrench } from 'lucide-react'
import { PersonaGrid, type Persona } from '../persona-grid'

const PASSWORD = 'Sheetalam@2026'

const PERSONAS: Persona[] = [
  {
    key: 'rajesh', name: 'Rajesh Patel', job_title: 'Managing Director',
    blurb: 'Owns the company. Wants to know which projects are stuck and who owes money.',
    whatTheyDo: ['Owner page: money in, money owed, projects past target', 'Approves big purchases and bills', 'Asks the assistant about any customer or site', 'Sets up stages, teams and numbering'],
    email: 'owner@sheetalam.demo', password: PASSWORD, icon: Crown, iconBg: 'bg-amber-100 text-amber-700', accent: 'border-amber-200',
  },
  {
    key: 'kavita', name: 'Kavita Desai', job_title: 'Sales head',
    blurb: 'Runs enquiries, quotes and negotiations with consultants and developers.',
    whatTheyDo: ['Leads from enquiry to won order', 'Quotes, revisions and the won quote', 'Her team’s visits and follow-ups', 'Hands won orders to projects'],
    email: 'sales@sheetalam.demo', password: PASSWORD, icon: TrendingUp, iconBg: 'bg-sky-100 text-sky-700', accent: 'border-sky-200',
  },
  {
    key: 'amit', name: 'Amit Joshi', job_title: 'Sales engineer',
    blurb: 'On the road: site surveys, client meetings, small jobs.',
    whatTheyDo: ['Day check-in and km claim', 'Visits and calls against leads', 'Sends his own quotes', 'Expenses with receipts'],
    email: 'amit@sheetalam.demo', password: PASSWORD, icon: MapPin, iconBg: 'bg-emerald-100 text-emerald-700', accent: 'border-emerald-200',
  },
  {
    key: 'nidhi', name: 'Nidhi Shah', job_title: 'Design & estimation engineer',
    blurb: 'Heat load, system design, BOQ and shop drawings.',
    whatTheyDo: ['Takes design stages off the department list', 'Works sub-stages in order', 'Uploads drawings for approval', 'Marks stages blocked when waiting on the consultant'],
    email: 'design@sheetalam.demo', password: PASSWORD, icon: PencilRuler, iconBg: 'bg-indigo-100 text-indigo-700', accent: 'border-indigo-200',
  },
  {
    key: 'sanjay', name: 'Sanjay Mehta', job_title: 'Project manager',
    blurb: 'Every project from order to handover. Clears what blocks the site.',
    whatTheyDo: ['Stages that need attention across projects', 'Reassigns and adds helpers', 'Orders, dispatches and site progress', 'Handover and defect liability'],
    email: 'pm@sheetalam.demo', password: PASSWORD, icon: FolderKanban, iconBg: 'bg-violet-100 text-violet-700', accent: 'border-violet-200',
  },
  {
    key: 'imran', name: 'Imran Shaikh', job_title: 'Site supervisor',
    blurb: 'At site all day. Installation, testing and commissioning.',
    whatTheyDo: ['My stages on the phone', 'Updates and photos from site', 'Proof of delivery', 'Blocks a stage and says who it waits on'],
    email: 'site@sheetalam.demo', password: PASSWORD, icon: HardHat, iconBg: 'bg-orange-100 text-orange-700', accent: 'border-orange-200',
  },
  {
    key: 'bhavesh', name: 'Bhavesh Modi', job_title: 'Purchase executive',
    blurb: 'Buys chillers, ducting and pipes. Ships material to site.',
    whatTheyDo: ['Purchase orders and goods receipts', 'Stock in the store', 'Dispatches to site', 'Vendor rates for estimates'],
    email: 'purchase@sheetalam.demo', password: PASSWORD, icon: ShoppingCart, iconBg: 'bg-teal-100 text-teal-700', accent: 'border-teal-200',
  },
  {
    key: 'pooja', name: 'Pooja Trivedi', job_title: 'Accounts executive',
    blurb: 'Running bills, payments in and promises to pay.',
    whatTheyDo: ['GST invoices from order lines', 'Records payments', 'Collections and promises to pay', 'Vendor bills'],
    email: 'accounts@sheetalam.demo', password: PASSWORD, icon: Receipt, iconBg: 'bg-rose-100 text-rose-700', accent: 'border-rose-200',
  },
  {
    key: 'ravi', name: 'Ravi Parmar', job_title: 'Service engineer',
    blurb: 'Breakdowns, preventive maintenance and AMC visits.',
    whatTheyDo: ['Complaints assigned to him', 'Scheduled AMC visits', 'Root cause and fix', 'Helps with commissioning'],
    email: 'service@sheetalam.demo', password: PASSWORD, icon: Wrench, iconBg: 'bg-lime-100 text-lime-700', accent: 'border-lime-200',
  },
]

export default async function HvacDemoPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams
  return (
    <PersonaGrid
      badge="Sheetalam Climate Systems · HVAC demo company"
      title="Choose a role to sign in as"
      intro="An HVAC contractor with seven projects at different stages — from a fresh enquiry to a hospital plant being installed and a cleanroom in its defect liability period. Pick a role to see the same work from that person’s seat."
      personas={PERSONAS}
      password={PASSWORD}
      error={error}
      back="/demo/hvac"
      footerNote={<div>The company, people, customers and figures are invented for the demo.</div>}
    />
  )
}
