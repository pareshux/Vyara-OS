# HVAC demo company (ARCH-008)

An invented HVAC contractor — **Sheetalam Climate Systems Pvt Ltd**, slug `hvac-demo` — with nine
logins, seven projects at different stages and the history behind them. Built on the
industry-standard HVAC flow from the HVAC starter pack. Sign-in page: `/demo/hvac`
(password `Sheetalam@2026` for every login). The walkthrough guide is a separate doc.

Everything is invented: people, customers, consultants, vendors, GSTINs, amounts.

## What's in it

| Project | Flow | Where it is |
| --- | --- | --- |
| Vatsalya Hospital — 600 TR central plant | Full | Installation; cabling blocked on the customer; RA bills, part payment |
| Riverfront Square mall, Nashik (IGST) | Full | Shop drawings, blocked on the consultant's approval, past target |
| Orbit Corporate Park, Tower B | Full | Commissioning & TAB; RA bill 2 overdue with a promise to pay |
| Aaroha Life Sciences (cleanroom) | Full | Defect liability period; PM contract; one closed and one open complaint |
| Hotel Saffron Grand (VRF) | Full | Negotiation, revised quote sent |
| Sunrise International School | Full | Heat load & system design |
| Smile Care Dental Clinic | Short | Installation; won from a lead |

Plus leads at every step (new, contacted, qualified, quoted, negotiation, lost, won), two weeks of
attendance / visits / calls / km claims, expenses, opening stock, a chiller PO with goods receipt and
vendor bill, dispatches with proof of delivery, a paid AMC with an overdue visit, and a few tasks.

## How it's built

Plain SQL, run as the database owner in **one transaction**. Each step goes through the product's own
database functions and triggers (stage work via `stab12_act`, the project-move trigger, receipt and
collection triggers, stock ledger) and is then re-dated to the day it is meant to have happened —
inside one transaction `now()` is constant, so `created_at = now()` picks out what the last step wrote.
`90-finish.sql` renumbers documents in date order per financial year, fixes stage-task due dates and
fails loudly on anything left dated "now".

| File | What |
| --- | --- |
| `00-company.sql` | Production only: the company row, module switches and the owner login (locally the onboarding script does this) |
| `10-helpers.sql` | Session-only helper functions (`pg_temp`) |
| `20-people.sql` | Nine logins and profiles, reporting lines, vehicles |
| `30-masters.sql` | Company details, catalogue, customers and contacts, vendors, transporters |
| `40-projects.sql` | Six projects walked through their stages |
| `50-sales.sql` | Leads, the small job won from a lead, field days, expenses |
| `60-commercial.sql` | Stock, purchase, orders, reservations, dispatches, invoices, payments, collections |
| `70-service.sql` | Service contracts and complaints |
| `80-tasks.sql` | Manual tasks |
| `90-finish.sql` | Due dates, numbering, checks |
| `make-files.py` | Sample PDFs and photos the seed points at (gate documents, proof of delivery) |
| `run.sh` | Runs 10–90 in one transaction against a database URL |

## Running it

**Local**

1. Onboard the company with the HVAC pack: `scripts/onboard-tenant.ts` with a config whose
   `starter_pack` is `"hvac"`, slug `hvac-demo`, owner `owner@sheetalam.demo`.
2. `scripts/demo/hvac/run.sh` (defaults to the local stack).
3. `python3 scripts/demo/hvac/make-files.py <dir>` and put each file at the storage path the
   `attachment` rows (bucket `ai-uploads`) and `dispatch.pod_url` (bucket `dispatch-pod`) name.

**Production** (one time)

1. `10-helpers.sql` + `00-company.sql` in one session.
2. Sign in as the owner → Settings → Starter pack → HVAC → Add what's missing.
3. `10-helpers.sql` + `20-…` to `90-…` in one transaction.
4. Upload the files from `make-files.py` to the same storage paths.

The seed refuses to run on a company that already has projects.
