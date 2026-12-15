# Vyara OS — Build Log

> Chronological record of what shipped, when, against which [Product Blueprint v3](./PRODUCT-BLUEPRINT-v3.md) item.
>
> **Append one entry per meaningful commit.** Format below.

---

## Entry format

```
### YYYY-MM-DD — Short title (commit SHA)
- **Tracks:** BLUEPRINT-ID, BLUEPRINT-ID
- **Capability:** Name
- **Tier:** Foundation / Must-have C#2 / Must-have post-C#2 / Should-have / Nice-have / Future
- **Status change:** 📋 → ✅ (or whatever)
- **Notes:** one-line summary of what changed and why
```

---

## 2026-06-19

## 2026-12-15

### STAB-12 — Stage people, work status, sub-stage editing, stage history (`c995a9f`, branch stabilise/wave-2b)
- **Tracks:** STAB-12
- **Capability:** Revenue (projects) + Platform (pipelines, tasks, notifications) + Field Operations (phone use, site visits)
- **Tier:** Must-have C#2
- **Status change:** STAB-12 📋 → ✅ (merged `4b86963`, migration 0089 applied to production 15 Dec — production check: 16 functions, 5 triggers, logins can't call the change function, 5 sub-stages marked automatic; backfill as previewed — Vyara Tiles 7 in progress, 11 Done before tracking, 3 sub-stages; Raj Avinsys 4 in progress, 1 final Done; 26 history lines, no tasks created; deploy READY with no runtime errors)
- **Notes:** Before: a project had only a current stage; sub-stages were signals worked out from orders/dispatch/invoices; nobody was assigned per stage; no per-stage status; the stage move was the only history. **Migration 0089:** `project_stage_work` (one row per project × stage × worked sub-stage: status, responsible person or department pool, block reason/note/expected date, blocked minutes, timings, before-tracking / before-rework flags, version), `project_stage_helper`, `project_stage_event` (append-only — updates and deletes refused; names kept as they were; corrections are new rows; `client_ref` makes a retried phone action apply once; `occurred_at` never later than now). Stage and sub-stage default people (project owner / named person / department; a sub-stage defaults to "same as its stage"), sub-stages in order, rule for open sub-stages (block / remind / none); sub-stages can be retired, a used one can't be deleted, its key and stage never change; those worked out from orders and dispatch are marked automatic. `stab12_act()` is the one place status, people, helpers, notes and corrections change — server only, called with the login's id; it re-checks the company, who is on the stage (responsible, helper, manager; a deactivated responsible person falls back to the project owner), that the project is still on that stage and not closed, the version the screen showed (`STALE:` error), in-order sub-stages and the block rule. A trigger on `project` opens the arriving stage and its worked sub-stages with their default people (an empty department falls back to the project owner with a notice), marks jumped stages Skipped, flags later work "before rework" when moving back (reopening the stage if done), finishes the final stage and closes all stage tasks, and closes tasks for stages left and on archiving. One open `stage_work` task per person per stage (unique index); one "Stage for you" notification per arrival. Files uploaded to a stage and finished site visits on the project are logged; file removal is logged by `softDeleteAttachment` (the delete runs before its audit row, so a trigger couldn't know who). `stab12_daily_check()`: overdue notified once, the project owner after 3 more days, blocked stages skipped; run daily by an Inngest job. Backfill: current stage In progress under the project owner (final stage: Done), earlier stages in history Done "before stage tracking", worked sub-stages Not started, no tasks, dealer projects left out; production preview: Vyara Tiles 7 in progress, 11 earlier Done, 3 Installation sub-stages; Raj Avinsys 4 in progress, 1 final Done. **App:** Done requires the blocking checks to move to the next stage (sub-stage: its own checks); "remind" asks once about open sub-stages. Advance from an unfinished stage: reps refused ("Mark X Done first"), managers confirm; open sub-stages under "block" refuse everyone (`lib/stage-work/rules.ts`). Project page stage panel: status, responsible / Take it / Change, helpers (help on this; managers add/remove), blocked box, actions per permission, sub-stages, update box, photo/file for the stage, history (this stage / all stages, corrections under the original, sent-later marked), other stages. My stages page (also from a button on Projects, so it's reachable on a phone): mine, my department's to take, and for managers Needs attention (blocked, overdue, not taken after a day, responsible person deactivated). Owner editor: who works each stage and sub-stage, sub-stages add/rename/days/reorder/retire/delete, in order, open sub-stage rule; copying a pipeline copies them. Blocked stage turns the project red with its reason on the header, list and dashboard. Owner page: "Project stages needing attention". Projects list: "On my stages" and stage-status filters. Phone retry queue: actions taken offline are kept on the phone and sent when back online; an action that finds the stage changed meanwhile is dropped and the person told. **Found and fixed while testing:** the stale-version error used code 40001, which the database API retries, so a stale screen hung for 30 s+ — now a plain error; "Here for N min" caused a hydration mismatch when the minute changed between server and browser render, which in development blocked clicks behind the error overlay — marked as expected to differ; sub-stages going to the same person as their stage sent one notification each — now one per arrival. **Tested:** 48 database checks in rolled-back transactions (statuses, block reasons, stale versions, permissions for reps/helpers/managers/other companies, department claim, reassign, helpers, overdue once then owner, files/visits in history, history immutable, corrections, in-order sub-stages, block rule, skipped/reopened/before-rework, final stage, archive, no duplicate open tasks, retried action applied once, API roles refused). Browser as real users: owner set Survey to the projects department and Design to a named person with two in-order sub-stages and the block rule, added a check to enter Design, manager saw it read-only; the rep (project owner, phone size) was refused Advance, started, blocked (header turned red), unblocked, Done, advanced; the department member saw it on My stages, took it, was told what Done still needed, added an update and a stage photo, unblocked offline (kept on the phone, sent when back, one event), uploaded the check document, Done, advanced; Design arrived with three tasks for the named person and one notification; the manager found the second sub-stage locked, reassigned (old person told), added a helper, was refused Advance and Done with sub-stages open, worked them in order, confirmed Advance with Design not Done; blocked Quotation (project owner told), saw it under Needs attention, the projects ?work=blocked filter and the owner page; someone not on the stage saw no status buttons; two screens on one stage — the older one is told what changed and asked, and the database still refuses a change that no longer applies. Pages load for owner, manager and reps with no page errors. Fresh database from migrations: 0 errors, same schema. Unit tests: 10 new; the 22 old Slice-2 mock failures unchanged. `tsc --noEmit` clean. **Noted, not done:** reassigning a stage doesn't move its sub-stages (each is reassigned on its own); a deactivated person's open stage tasks stay on them until a manager reassigns (the stage shows under Needs attention); production has no Inngest keys, so the daily overdue check won't run there until they're set.

### STAB-09/10/11 — Wave 2 slice 1: company numbering + settings, pipelines as data + stage editor, starter packs (`7542e6d`, `8707089`, `97109ea`, branch stabilise/wave-2a)
- **Tracks:** STAB-09 (BIL-04, BIL-24; part of PLAT-022), STAB-10 (PRJ-01, PRJ-02, PRJ-03; PLAT-026), STAB-11 (R3)
- **Capability:** Platform (numbering, settings, pipelines, configuration) + Revenue (projects, leads) + Finance (GST details on documents)
- **Tier:** Must-have C#2
- **Status change:** STAB-09/10/11 added 🚧 → ✅ (merged `714dbdb`, migrations 0087 and 0088 applied to production 15 Dec; production check: 18 numbering triggers, next invoices VT-INV-2026-9015 / RA-INV-2026-0003, Vyara Tiles' Architect pipeline is its own with 6 stages, 6 sub-stages, 5 checks, no project or history left on shared stages, deploy READY with no runtime errors). STAB-12 added 📋.
- **Notes:** Wave 2 = "a new company can set itself up". **STAB-09 (migration 0087).** Every document type used one global sequence for all companies (a new company's first invoice could be no. 17), the year was the calendar year of "now", and lead/dispatch/dealer/stock-transfer numbers ignored the company's template. Now one counter per company, kind and period — the period is the template with the running number blanked, so `{fy}` restarts each April, `{yyyy}` each January; dates from the document's own date; a new counter starts after the company's highest number in that pattern; taken numbers (typed in, imported) are skipped; new tokens `{fy}`/`{fyy}`; neutral defaults for new companies (`INV/{fy}/{nnnn}` = 16 characters, GST's limit). Existing companies get their old `VT-…` patterns written in, so nothing changes for them. Owner screen Settings → Company & numbering: legal name, GSTIN (format, state, checksum), PAN, address, state; patterns per document with preview and next number; saved through `save_company_settings()` (owner-only, merged, audited). The shared GST state list replaces two copies; printed documents use the legal name. Production preview: Vyara Tiles' demo invoices run to `VT-INV-2026-9014`, so its next invoice under the same pattern will be 9015; both live companies' stored GSTINs fail the checksum (placeholders). **STAB-10 (migration 0088).** Pipelines were a fixed CHECK list, the new-project form offered only Architect/Generic, the Architect stages were shared by every company (no owner could edit them), stages couldn't be retired, a project in a pipeline with no stages landed on another pipeline's first stage, and winning a lead whose segment had no stages silently created no project. Now `pipeline` per company; shared pipelines a company uses are copied into its own stages (with sub-stages and gates) and its projects and history moved onto the copy (production: Vyara Tiles, 6 projects, 31 history rows); unused shared stages removed (dealer/active kept); stages can be retired; database guards (fixed stage key/pipeline, used stages not deletable, projects only on an active stage of an active pipeline of their own company). Owner screen Settings → Pipelines and stages: pipelines and stages added, renamed, reordered, retired; checks to enter a stage (uploaded document, POD, final bill, order value, estimated value, won quote, fully paid), blocking or reminder; managers read-only; all audited. One stage rule set (`lib/pipelines/stages.ts`) for gates, header, project page, dashboard. **STAB-11.** HVAC / MEP and General starter packs (pipeline + stages + checks, lead sources, lost reasons, payment terms, GST 0/5/18/40 — the slabs since 22 Sep 2025 — visit outcomes, approval bands, main store); `applyStarterPack()` only adds what's missing. Onboarding script applies one (default General), merges settings on re-run instead of replacing them, and finds existing logins by exact email. Owner screen Settings → Starter pack: preview + "Add what's missing". "Paving stage" wording on follow-up tasks replaced by the stage's own name. **Tested** locally as real users: owner saves company details (bad GSTIN, wrong-state GSTIN refused), sets numbering (16-character GST limit enforced), rep's leads get `AC-LD/26-27/001`, `/002`, typed numbers kept; two sessions allocate 0001/0002; manager and rep refused on every settings call through the API. Stage editor: rename, add, reorder, add a blocking check, retire, SLA, copy a pipeline, retire a pipeline; a new project starts on the first active stage and the new check blocks Advance; a project on a retired stage still shows it and advances to the next active one; manager's API writes refused; lead won goes into the company's pipeline. Onboarded a new company with the HVAC pack (8 sections), re-ran (nothing added), used it as its owner; a bare company applied the pack from Settings (45 items). Migration 0088 dry-run against a production-shaped shared Architect pipeline (copy, remap, gates, sub-stages, shared stages removed, other company untouched). Fresh database from migrations: 0 errors. Unit tests: 22 numbering, 14 pipelines, 13 packs; the 22 old Slice-2 mock failures unchanged. `tsc --noEmit` clean. Test data restored, test companies removed. **Noted, not done:** PO lines allow GST 0/5/12/18/28 but not 40%, and the live companies still have a 12% rate; warehouse state defaults to Gujarat when the company state isn't set; sub-stages aren't editable on the screen yet.

## 2026-12-11

### STAB-08 — WhatsApp reminders safe, drafts not receivables, digest/field fixes, migrations build a fresh database (8a `2ecb7b2`, 8b `de9d6ae`, 8c `6823c5c`, branch stabilise/wave-1f)
- **Tracks:** STAB-08 (review findings WA-01, WA-03, WA-04, WA-06, WA-07, WA-08, WA-11, WA-12, WA-13, WA-16, DLY-05, DLY-07, DLY-08, DLY-21, BIL-14, BIL-15, BIL-16, F-02; also WA-09, WA-17, WA-19)
- **Capability:** Finance (collections, invoices) + Platform (WhatsApp transport, settings, migrations) + Intelligence (digest, owner page) + Field Operations (site updates)
- **Tier:** Must-have C#2
- **Status change:** STAB-08 📋 → ✅ (merged `e5ce664`, migration 0086 applied to production 14 Dec — production's ₹9.03L of draft invoices left the ageing figures; issued invoices unchanged). Stabilise Wave 1 complete.
- **Notes:** **8a — WhatsApp.** Reminders went to every company regardless of settings, the manual button trusted phone/amount/template from the browser, disputed and promised customers were chased and their stage overwritten, and a missing API key or a "failed" reply was recorded as sent. Now: a per-company switch `enable_whatsapp_reminders`, off by default, set by the owner on a new Admin → WhatsApp reminders screen (campaign name, audit row). `lib/whatsapp/reminder.ts` holds the one rule set used by the daily job and the button: switched on; collection open and not disputed / promise-to-pay; invoice not draft/cancelled/paid/written-off; something outstanding; a real Indian mobile (`lib/whatsapp/phone.ts` cleans +91/91/0, spaces, "A / B" pairs; refuses landlines, blanks, junk). The button sends only the collection id, is owner/manager only, and shows a server-built preview instead of an editable box that was never sent. AiSensy client: sends the required `userName` and ordered template values, treats HTTP-200 "failed" replies as failures, never invents an id, returns "not configured" without a key (test mode only with `AISENSY_STUB=1`, recorded as "logged — not sent"), 10 s timeout, 2 retries on network/429/5xx, ~4 sends/s. Daily job: stages move forward only from due/pre-due with a guarded update, so a collection in "WhatsApp reminder" is no longer flipped back to overdue daily and the overdue event fires once; each row in try/catch; a reminder that can't go is recorded once per 5 days; logged numbers masked. **Receivables:** migration 0086 — the ageing view gives draft/cancelled/written-off invoices no outstanding and the closed bucket (production: ₹9.03L of drafts were counted); open collections on drafts set aside; drafts get no collection at creation, issuing opens it (reviving a set-aside one — the invoice is unique per collection). "Mark fully paid" now records a receipt for the remainder, so paid amount, status and collection agree (was paid amount 0). **8b.** Digest "Regenerate" deleted first, so a failed AI call lost the day; now replaced only after the new one exists and restored if the insert fails. Owner page counted finished visits only when a sales outcome existed (0 of 58 site updates); now by state. Project timeline showed "visit" with no notes and only 20 entries; site updates now show notes, author, photo count and "Open update", 200 entries. `/field` selected a non-existent `vehicle.registration_number`. **8c (F-02).** 14 migrations inserted rows for the Vyara/Raj demo companies and failed on a fresh database (Supabase tooling stops at the first, 0009). Those blocks — always at the end of the file, never followed by schema — moved verbatim to `supabase/seed/demo/`, applied by `scripts/seed-demo.sh`; migrations keep a pointer comment; production unaffected. Tested with a stand-in recorder for AiSensy, as real users: switched off → button disabled and job sent nothing (review saw 6); owner switched on; manager's send reached the recorder with the database's number, name and amount; landline, disputed and promised refused; site engineer refused; three job runs left stage history unchanged, the due reminder went once, a same-day rerun sent nothing, an AiSensy "failed" reply was recorded as failed with the 5-day clock not reset, no key sent nothing, test mode logged; draft → sent opened the collection, mark paid recorded a ₹35,400 receipt and closed it; 0086 ran twice; owner page 51 of 51 finished; timeline notes and links; failed regenerate kept the digest; vehicle shown; pages load for owner, manager, site users with no errors. Fresh database from migrations: 14 failing files → 0, schema identical (2,864 items). Unit tests: 21 WhatsApp/phone, 17 job, 7 manual send; the 22 other failing tests fail the same on main. `tsc --noEmit` clean. Test data restored. **Noted, not done:** one AiSensy account for all companies (WA-02 — per-company sender is PLAT-012/PLAT-024); opt-in/STOP handling (WA-05); festival holidays; one old test-mode "sent" record left in production as history.

### STAB-07 — Broken basics: complaints, order history, stage gates, India-time dates, owner revenue (7a `330864a`, 7b `1e8deca`, branch stabilise/wave-1e)
- **Tracks:** STAB-07 (review findings SRV-01, SRV-02, SAL-26, FIL-03, FIL-04, PRJ-08, OWN-03, OWN-04, DLY-06, DLY-15, DLY-19, WA-18, BIL-22; rule R6)
- **Capability:** Customer Success (complaints) + Revenue (orders, projects) + Platform (gates, dates, attachments) + Intelligence (owner page, digest) + Finance (collections job) + Field Operations (work date)
- **Tier:** Must-have C#2
- **Status change:** STAB-07 📋 → ✅ (merged `ba2ecbe`, migration 0085 applied to production 11 Dec — production's database "today" now follows India time); STAB-06 → ✅ live (merged `1a6b764`, migrations 0082–0084 applied to production 10 Dec)
- **Notes:** **7a.** Complaints (SRV-01): once assigned, the only button was "Reject" and the resolution form was a developer note; the page now offers Start work (logged/triaged/assigned), a "What was done" form that records the fix and resolves, and for managers Close and Reopen; technicians are told a manager closes. Complaints list (SRV-02): it fetched the newest 100 and filtered open ones in the browser, so older open complaints vanished; open/closed is now filtered in the database, closed shows "latest 50 of M", totals from a count. Order history (SAL-26): embedding `actor_id` (points at the login-accounts table, which the API can't join) failed the whole query; names now come from `user_profile`. Gates (FIL-03/04, PRJ-08): the card showed the current stage's gates while Advance checked the next stage's, the header chip disagreed with the card, and a drawing gate blocked Advance with nowhere to upload; `lib/gates.ts` now evaluates "to move to <next stage>" for card, header, list and Advance (jumping counts every stage crossed, moving back none), the card names the next stage and has an Upload button for documents someone uploads (POD and final bill come from records). **7b.** One India-time "today" (R6): `lib/dates/ist.ts` replaces seven local copies and about 30 UTC `toISOString().slice(0,10)` defaults in forms and actions. Owner page (OWN-04, DLY-06): periods were "now minus N×24 h" in UTC compared with `< today (UTC)`, so today was always left out; periods are now whole India days ending today, and today's attendance/visits/expenses use India's date. Revenue (OWN-03): drafts, cancelled invoices and GST were all counted (local test company: ₹24.2L shown, ₹13.0L true); revenue is now live invoices before GST on the owner page, finance page and digest (`lib/billing/live.ts`), orders exclude cancelled, DSO uses live invoices. Digest (DLY-19): "today" in India time; hot quotes over 14 days as described (code used 7). Collections job (WA-18, BIL-22): an invoice due today counted as one day overdue at the 10:00 run, so it moved to Overdue on its due date; now India calendar days, drafts skipped, no reminders sent on Sundays (stage moves still happen; festivals need a holiday list we don't have). Days overdue on firms list, firm brief and dealer portal fixed the same way. Night shifts (DLY-15): a rep checked in at 21:00 couldn't check out or log visits after midnight; `lib/field/work-date.ts` keeps an open shift under 20 hours on the day it started until today has a row. Migration 0085: production's database runs in UTC (local runs in India time, which hid this), so `invoice_ageing_v`/`vendor_bill_ageing_v` day counts, date defaults (`invoice_date`, `received_at`, `order_date`, `po_date`, `grn_date`, `payment_date`, …) and `CURRENT_DATE` functions were a day behind before 05:30; the database time zone is now Asia/Kolkata (timestamps are stored the same; API timestamps come back with +05:30). Tested in the browser as real users: technician starts work, records the fix, sees no Close; manager reopens, resolves, closes; with 120 newer closed complaints both open ones still list; order history shows names; Advance refused with "missing: Customer-approved HVAC drawing", upload from the gate card, Advance succeeds; owner Today shows today's ₹1.0L invoice before GST and ₹50,000 receipt, month ₹13.0L, finance ₹13,00,000; live at 00:01 India time a rep's 21:00 shift still showed "On duty since 9:00 pm" and checking out closed that shift (40 km) with no new-day row; owner, manager, rep and dealer pages load with no errors. Date unit tests pass under UTC and India clocks; gate tests 12/12; `tsc --noEmit` clean; the 24 failing Slice-2 mock tests fail the same on main. Test data removed. **Noted, not done:** festival holidays for reminders (no holiday list yet); the local storage stand-in lacked the file-list call (fixed in the test stack, not the app).

## 2026-12-10

### STAB-06 — Stock moves, billing and dispatch run as one database step; one order per quote (6a `4f60963`, 6b `0fe8557`, 6c `f62ee69`, branch stabilise/wave-1d)
- **Tracks:** STAB-06 (review findings STK-03, STK-04, STK-18, STK-20, PUR-01, SAL-06; STK-13 was fixed in STAB-04c)
- **Capability:** Delivery (inventory, procurement, dispatch) + Revenue (orders) + Finance (vendor bills)
- **Tier:** Must-have C#2
- **Status change:** STAB-06 📋 → ✅ (merged `1a6b764`, migrations 0082–0084 applied to production 10 Dec); STAB-05 → ✅ live (merged `6cfc913`, migration 0081 applied to production)
- **Notes:** Rule R11: a business step that changes several rows happens in one database function, in one transaction. Each function checks the caller's role and company, locks the rows, checks status, then sets a transaction-only trusted flag (`stab_trusted_write()`, not settable through the API) that the guard triggers honour. **6a (migration 0082):** `stock_transfer_move` — ship checks stock on every line and moves all or none; a second ship (double click, stale tab) is refused; receive and cancel likewise; cancelling an in-transit transfer puts stock back at the source. `grn_post` — PO line received/rejected quantities, receipt stock movements, PO status and the GRN's own status change together; before, a stock failure could leave a posted GRN with no stock. Guards: transfer status/dates and GRN posted state can't be set from a login (before, a manager could PATCH a transfer to completed or a GRN to posted); lines frozen once out of draft. Not done: carrying the PO rate into stock (STK-20 part) — `stock_movement` has no cost column. **6b (migration 0083):** a trigger locks the quote and refuses a second live order for it, for every path ("Create order" and the quote-won job); tested with two sessions at once — the second waits, then is refused. Existing duplicates are left alone (the local data had one quote with two orders). The action names the existing order; the job treats it as a skip; an order whose lines fail to copy is removed so a retry works. Bills: new bills, the PO picker and the form subtract quantities on other open bills (shown on the form); submit runs a check that also counts other submitted bills; approval — automatic at submit or copying an approver's decision — runs in `vendor_bill_approve` (service-role only), which locks bill and PO lines, refuses to bill past what was received, and updates billed qty and status together; a refused approval marks the lines over-billed and leaves the bill as it was. **6c (migration 0084):** `dispatch_advance` — fixed steps (scheduled → in transit/delivered/cancelled; in transit → delivered/POD/cancelled; delivered → POD/closed; POD → closed). Stock leaves when the dispatch leaves 'scheduled': the order line's reservation first, the rest from the warehouse with enough free stock; if short, nothing moves and the message gives the numbers. Before, stock left only via a background job after delivery and never for lines without a reservation. Dispatches already in transit get their stock on delivery. Cancelling needs a manager; cancelling in transit puts stock back (new movement type `dispatch_return`). POD upload goes through the same function. Dispatch stage, dates, POD and stock fields can't be set from a login; lines change only while scheduled; over-dispatch is re-checked under a lock on the order line (server code too). The old stock job no longer moves stock. Cancel button only for managers and only before delivery; ledger page labels returns. Tested locally in rolled-back transactions before/after each migration (each re-runs cleanly): transfers — status PATCH, adding lines to a completed transfer, posting a GRN directly, editing a posted GRN line all went through before and are refused after; ship with one short line moves nothing; double ship refused; cancel in transit returns 3; GRN post adds 5 once. Orders/bills — second order for a quote refused (also the race); a bill for goods already on a submitted bill refused at submit and at approval; a failed approval undoes its partial billed qty; a manager login can't call the approval function. Dispatch — direct stage PATCH, adding lines to a delivered dispatch and over-dispatching refused; in transit uses 3 reserved + 2 free and consumes the reservation; repeat refused; rep can't cancel; manager cancel puts 5 + 10 back; short dispatch refused with nothing moved; POD needs a file; a POD-uploaded dispatch can't be cancelled. Real API as a manager: transfer PATCH refused with message, short ship refused, anon can't call `grn_post`. Browser as real users: ship, receive, stale-tab ship refused, cancel with reason, short ship refused, GRN post; two tabs creating an order from one quote (second shows "Order … already exists"); second bill form shows 30 on open bills / 20 billable, first bill auto-approves, second refused with the quantities; rep marks a dispatch in transit (no Cancel button), stale tab refused, short dispatch refused, older in-transit dispatch delivered, manager cancels and stock returns; key pages load for owner, manager and rep in three companies with no errors. `tsc --noEmit` clean. Test data removed afterwards. **Noted, not done:** returns to vendor are still multi-step; PO line received qty is still writable by managers; a cancelled dispatch's goods go back to free stock, not back into a reservation for the order.

### STAB-05 — Dealers see only their own data; invited dealers can sign in; invites can't take over accounts (`7d977a3`, merged `6cfc913`)
- **Tracks:** STAB-05 (review findings DLR-02, DLR-04, DLR-05, DLR-12; DLR-13 fixed along the way)
- **Capability:** Relationship (dealer channel) + Platform (auth, row security)
- **Tier:** Must-have C#2
- **Status change:** STAB-05 📋 → ✅ on branch (not yet merged); STAB-04 → ✅ live (merged `a862757`, migrations 0077–0080 applied to production)
- **Notes:** Migration 0081. **Isolation (DLR-02):** only 12 tables knew about dealers; on the other ~100 a dealer login passed the company rule like staff. Now every company table carries a restrictive rule that refuses dealer logins (`is_dealer_login()`, from token or profile; restrictive rules are AND-ed, so staff access is unchanged). Dealers keep read access to their own rows of the dealer-aware tables, order/dispatch stage labels, module switches and their own profile, and can write only their own profile (role/company/active still guarded by 0075). The portal reads the product catalogue through the server without cost prices (`lib/dealer/context.ts`, kept out of `'use server'` files). New company tables must call `stab_dealer_lockout('<table>')`. **Deactivate / revoke (DLR-12):** `current_dealer_id()` now re-checks on every query that the login link, the dealer and the profile are all active (it used to trust the dealer id in the token for hours); the token hook stops stamping inactive dealers; Revoke and Deactivate also end the person's sessions (`end_user_sessions`, server-only); the portal signs a switched-off dealer out with a notice. **Orders (DLR-12, DLR-13):** dealer insert rules on orders and lines dropped; `placeDealerOrder` checks the dealer is active, products are the company's own and active, quantities are positive and bounded, prices every line from the catalogue, reuses the dealer's existing project instead of creating a new one per order, writes stage history, and writes with the trusted client. First sign-in is now recorded (it silently failed). Still priced at MRP — dealer pricing is DLR-06, later. **Invites (DLR-04):** the old flow upserted the profile of any existing email, which turned a manager into a dealer and moved other companies' users; it also read only the first page of users. Now an email is looked up exactly (`auth_user_by_email`, server-only); staff accounts, accounts in another company, another dealer's login and any account that has been used are refused with a plain message; only never-used accounts can be (re)linked. New logins get an invite email; if it can't be sent, a one-time setup link is shown to share. Pending users have a "Setup link" button (works once, only until they first sign in). **Login (DLR-05):** invite links landed on a page the login wall blocked, and nothing read the token. New `/auth/set-password` turns invite, reset and setup links (fragment or `token_hash`) into a session and asks for a password; expired or reused links say so. `/auth/*` is reachable before sign-in; the login page forwards stray tokens there, gains "Forgot password?" and explains why someone was signed out. Dealer profile gets "Change password". Also removed "Vyara" from dealer-portal copy. Tested locally: before the fix a dealer read 5 cost prices, 5 price-list entries, a customer project and 5 staff profiles, renamed a customer project, inserted a ₹1 order and added a line to a confirmed order, and kept full access after deactivation; after it all of that is refused or returns nothing, while the dealer still sees his own 3 invoices, orders, dealer row, ledger and profile, and staff reads are unchanged (rolled-back transactions; migration re-runs cleanly). Real API as real logins: dealer gets `[]` for products and projects, 403 inserting an order and calling the two server-only helpers. Browser, as real users: dealer places two orders from a 5-item catalogue — both priced from the catalogue, same project, history written; owner invites a new email (sent) and is refused inviting the manager's email (manager account untouched); the new person opens a setup link, sets a password and lands in the portal; the link can't be used twice; they sign in with the new password; revoking them and deactivating the dealer ends both sessions straight away; forgot-password confirmation shows. Portal, dealer admin and staff pages in two other test companies load with no errors. `tsc --noEmit` clean. Test data restored afterwards. **Production setup:** in Supabase Auth → URL Configuration, add `https://<app domain>/auth/set-password` to Redirect URLs (links still work without it via the login page, but this is the clean path).

### STAB-04d — Projects, files and billing can't be faked through the API; archiving and file deletion work again (`7fb5217`, branch stabilise/wave-1b)
- **Tracks:** STAB-04 (review findings PRJ-06, PRJ-11, PRJ-21, FIL-01, FIL-07, FIL-15, BIL-06, BIL-16)
- **Capability:** Revenue (projects) + Platform (attachments, pipeline masters) + Finance (invoices, receipts, collections)
- **Tier:** Must-have C#2
- **Status change:** STAB-04 🚧 → ✅ on branch (4a–4d done; not yet merged)
- **Notes:** Migration 0080. **Pipelines:** stages, sub-stages and gates are written by the owner (admin) only (PRJ-21). **Projects:** anyone may create one and edit ordinary fields; the stage changes only through server code after the gate check — `advanceStage` now writes through the trusted client, refuses a same-stage move, a stage from another company or another pipeline, and only moves if the project is still at the stage it checked (PRJ-06); a project can never point at another company's stage, even from server code; value, owner, pipeline (segment) and archiving need a manager; the won quote must be an accepted quote of that project; stage history is append-only. New `archiveProject` action + Archive button (owner/manager only, reason required, audit_log row) — archiving used to fail for everyone because the read rule hid the row being archived (PRJ-11). **Files:** logins can read file records but not create, change or delete them; `createAttachment` checks the file is really in storage first ("The file did not finish uploading") and takes size/type from storage (FIL-15); `softDeleteAttachment` writes through the trusted client and records an `attachment_deleted` audit_log row — deleting a file used to fail for everyone (FIL-01); renaming or re-pointing someone else's drawing through the API is no longer possible (FIL-07). **Billing:** invoices and lines written by admins/managers only (dealers keep their own read access); `paid_amount` only from receipts; amounts and customer frozen once an invoice leaves draft; paid / cancelled / written off are final; part-paid only via a receipt. Receipts: recorded by admins/managers only, never edited or deleted (BIL-06). `updateInvoiceStatus` is admin/manager-only with an allowed-from map; marking paid, cancelling or writing off now also closes the open collection with a stage-history row, through the new `lib/billing/close-collection.ts` (kept out of the `'use server'` file so it isn't browser-callable); `writeOffCollection` is manager-only and writes the invoice off too; `recordReceipt` is manager-only and refuses draft/cancelled/written-off invoices (BIL-16). Collections: only managers (or the receipt trigger / server code) close a collection or move it to paid / written off; promises to pay, collection activity and history can't be deleted. Tested locally: before the fix 20 of 23 review attacks went through (the other 3: no gate to delete, history and receipt edits already refused by table grants); after it all 23 are refused and 8 normal moves still work, including a receipt that pays an invoice in full and closes its collection through the trigger (rolled-back transactions; migration re-runs cleanly). Re-checked through the real API as real logins (site supervisor, site engineer, manager): stage move, value change, adding a stage, renaming a drawing, ghost file, deleting a receipt, editing invoice totals and paid amount, closing a collection — all refused or no rows changed; ordinary project edits and reads work. Browser, as real users: manager advances a project (gate check passes, stage moves) and sees Archive; site engineer is refused recording a payment with a clear message; manager marks a draft invoice sent then fully paid and its collection closes with a history row; site engineer deletes his own visit photo and one audit row is written; invoices, collections, projects, finance and dashboard load for owner and rep with no page errors. `tsc --noEmit` clean. Test data restored afterwards. Noted, not changed: "Mark fully paid" without a receipt still leaves the paid amount at 0 (existing behaviour; belongs with the collections work in STAB-08).

### STAB-04c — Stock, warehouses, complaints and service contracts can't be faked through the API; stock ledger + adjustment approvals work again (branch stabilise/wave-1b)
- **Tracks:** STAB-04 (review findings STK-12, STK-13, STK-15, SRV-18); STK-05 pulled forward from STAB-07
- **Capability:** Delivery (inventory) + Customer Success (complaints, AMC)
- **Tier:** Must-have C#2
- **Status change:** STAB-04 stays 🚧 (4a + 4b + 4c of 4)
- **Notes:** Migration 0079. **Stock:** quantities change only through the stock ledger — a guard trigger refuses direct edits to `stock` quantities from a login (admins/managers may still set min/max levels; the ledger trigger itself is unaffected), and the ledger (`stock_movement`) is append-only. From a login, receipts, transfers and returns to vendor need an admin/manager; reservation moves must match a real reservation, sample issues a real sample request (each once); adjustments, dispatch and direct issues come only from server code. `stock_adjustment`: anyone may request one as pending in their own name; approving, rejecting and applying are server-only. Reps' adjustments now always wait for a manager (before, a rep skipped approval by leaving the ₹ value low or empty — the value came from the browser); a manager's own adjustment applies straight away. Approving claims the request first (pending → approved once, so a double click can't apply it twice) and puts it back to pending if the stock change fails, with a plain message (STK-13). **Warehouses** and **transfers**: admins/managers only; a warehouse that still holds stock can't be deactivated or deleted, for anyone (STK-15), with a friendly message in the app. **Complaints:** no hard delete; stages move in order (logged → triaged/assigned → in progress → resolved → closed, reopen resolved → in progress); closing and rejecting need a manager, closing needs resolution notes, closed/rejected are final; who resolved/closed it is recorded only on that step as the person doing it; stage history is append-only. The complaint page now shows Close/Reject only to managers (a technician sees "A manager closes the complaint once the customer confirms the fix") — those buttons are silent form actions, so a refused click would otherwise do nothing visible. **Service contracts:** written by admins/managers only, no hard delete (`createAmcContract` / `cancelAmcContract` now check role). **Visits:** no hard delete; anyone may mark a scheduled visit done as themselves with service notes; a completed visit is final; rescheduling/cancelling/editing the plan needs a manager; marking an already-done visit returns an error instead of silently succeeding. **STK-05 (pulled forward):** the stock ledger and adjustments pages joined `actor_id` / `requested_by` / `approved_by` to the login-accounts table, which the API can't join, so both pages were always empty and pending write-offs could never be approved — now that every rep adjustment goes to that queue, it had to work. Fixed by selecting the plain id columns. Copy on the adjustment screens updated to match the new rule. Tested locally: before the fix 17 of 21 review attacks succeeded (2 hard deletes were already refused by table grants; 2 others missed only because an earlier attack in the same run had already deleted the row); after it all 21 are refused, and 14 normal moves still work; the ledger still moves stock for a manager receipt (19 → 21) and a server-side adjustment (21 → 20) (rolled-back transactions; migration re-runs cleanly). Browser, as real users: site supervisor's receipt is refused with a clear message; his ₹50 write-off goes to pending; the manager sees it in the (now working) queue, approves it, stock goes 100 → 99 exactly once; deactivating the warehouse holding stock is refused; the ledger page lists 34 movements; technician sees no Close button on a resolved complaint, marks a service visit done; manager closes the complaint. Stock and service pages load for owner and rep with no page errors. Also re-checked through the real API as real logins (manager, owner, rep): a real login runs in the database as its profile role (`manager`, `sales_engineer`…), not `authenticated`, which the first version of the stock guard keyed on — so a manager could still PATCH stock to 999. The guard now recognises the ledger by trigger depth instead; re-tested: manager and owner refused with the clear message, rep changes no rows, min levels and ledger receipts still work. Spot-checked 4a/4b guards the same way (vendor bank, bill paid, draft quote → won, claim amount, AMC value): all refused. `tsc --noEmit` clean. Test data restored afterwards.

### STAB-04b — Purchase orders, bills, vendor bank details, price lists and quote status can't be faked through the API (branch stabilise/wave-1b)
- **Tracks:** STAB-04 (review findings PUR-03, SAL-22)
- **Capability:** Delivery (procurement) + Relationship (vendor) + Revenue (price lists, quotes)
- **Tier:** Must-have C#2
- **Status change:** STAB-04 stays 🚧 (4a + 4b of 4)
- **Notes:** Migration 0078. Every procurement table (PO, GRN, return to vendor, RFQ, requisition, vendor bill, vendor payment, blanket PO, job work, vendor) and price lists: whole company reads, only admins/managers write (role from `user_profile`). Guard triggers refuse from a user login: approving a PO, requisition or bill, changing bill paid/outstanding amounts or PO-line billed qty, changing amounts/lines once a PO, requisition or bill leaves draft, and moving to a status out of order. A vendor's bank details can only be changed by the owner; every bank-detail change (and bank details on a new vendor) writes an `audit_log` row with the account masked to the last 4 digits. Quotes: reps still create, edit and mark quotes won/lost, but a quote must be a draft to be created, moves one step at a time (only a sent quote can be won), won/lost are final, and prices and lines are frozen unless it is a draft or revision. Code: PO/PR/bill submit and approval sync, bill approval effects (PO billed qty) and the paid-amount updates in vendor payments now write through the trusted server client with company + status filters; approval sync checks the request really belongs to that record; a bill's approval effects apply only once. `updateVendor` tells a manager "Only the owner can change a vendor's bank details" (and ignores unchanged bank fields the form re-sends); `updateQuotationStatus` checks the step; `createOrderFromQuote` needs a sent or accepted quote; blanket PO and job-work write actions now check for admin/manager (they had no role check). Tested locally: before the fix all 19 review attacks (site engineer approving a PO or bill, marking a bill paid, redirecting a vendor's bank account, inserting an approved PO, changing a price-list rate, setting a draft quote to won, reopening a won quote; manager approving directly, marking paid, changing amounts after approval, setting billed qty) succeeded; after it all 19 are refused, and 17 normal moves still work (rolled-back transactions; migration re-runs cleanly). Browser, as real users: manager sends a draft quote and the rep marks a sent quote won; manager is refused on a vendor bank change with the friendly message but can edit the contact name (no audit row), owner's bank change saves and logs one masked audit row; manager submits a ₹3.1L PO, owner approves it in /approvals, manager sends it; owner approves a submitted vendor bill and the PO's billed qty moves 0 → 6; 10 procurement pages load for owner, manager and rep with no page errors. `tsc --noEmit` clean. Test data restored afterwards.

### STAB-04a — Field claims, expenses and approvals can't be faked through the API (branch stabilise/wave-1b)
- **Tracks:** STAB-04 (review findings FLD-01, FLD-02 / APR-01, FLD-06, APR-02, APR-04)
- **Capability:** Field Operations + Finance (expenses) + Platform (approvals)
- **Tier:** Must-have C#2
- **Status change:** STAB-04 📋 → 🚧 (4a of 4); STAB-01..03 → ✅ live (merged `db34598`, migrations 0075 + 0076 applied to production)
- **Notes:** New pattern for all of STAB-04: users keep their normal edits through their own login, but money, status and approval fields are refused by the database from a user login; server actions make those writes through the new `lib/supabase/trusted.ts` (service key, server-only) after checking role, ownership and company. Migration 0077: guard triggers on `field_attendance` (claim amount, rate, check-out, approval fields; only move a user may make is their own checked-out draft → submitted) and `expense` (new rows must be drafts; users may edit or cancel their own drafts only); `vehicle` + `vehicle_reimbursement_rate` writable by admins/managers only; approval rules writable by admins only; approval requests can only be opened as pending, and decisions are recorded only by `decideApproval`. Code: `checkOut`, `approveClaim`, `rejectClaim`, `submitExpense`, the expense approval sync, `cancelExpenseDraft`, `decideApproval`/`closeRequest`/`cancelApprovalRequest` now write through the trusted client with tenant filters. Nobody but the owner (admin) can approve their own claim or request, or see their own request in their queue (FLD-06); the "act on a stuck request" fallback is owner-only (APR-04). Reps could not submit any expense before (FLD-02/APR-01) and could not attach a receipt to their own expense (pre-existing attachment check) — both fixed. Role checks read `user_profile` (`current_profile_role()`), not the token. Tested locally: before the fix 9 of 10 review attacks succeeded, after it all 10 are refused, and 7 normal rep/manager/owner moves still work (rolled-back transactions). Browser, as real users: rep submits ₹2,537 (goes to manager) and ₹437 (auto-approved); manager's own ₹1,537 stays out of his own queue; manager approves the rep's request and it shows approved; rep checks out at 300 km → ₹1,050 claim computed, submits, manager approves; manager approving his own claim is refused. Owner pages (/approvals, /expenses, /field/team, vehicle admin, procurement) load clean. `tsc --noEmit` clean. Test data removed afterwards. Production Vercel already has SUPABASE_SERVICE_ROLE_KEY.

### STAB-03 — Firms and tasks can be created from the app again (`ce54322`, merged `db34598`)
- **Tracks:** STAB-03 (review findings PRJ-12, BIL-05, SAL-01, DLR-11, PRJ-14)
- **Capability:** Relationship (firm) + Platform (tasks)
- **Tier:** Must-have C#2
- **Status change:** 📋 → ✅ (on branch; not yet pushed)
- **Notes:** No migration. (1) The new-contact form's "+ New firm" path sent display labels ("Developer", "Dealer") while `firm.type` must be a lowercase `relationship_type_master` code, so the sync trigger rejected every firm created from the app. The form now loads its type list from the master (system + the company's own rows, so Raj-style types appear without a code change) and sends the code; `createFirm` normalises and checks the code before inserting. (2) `createTask` wrote `created_by` / `updated_by` and `toggleTask` wrote `updated_by`; the table has `created_by_id` and no `updated_by`, so manual tasks failed with PGRST204. Fixed, `done_at` now set on completion, and the duplicate timeline writes were removed (`trg_task_activity` already logs task_created / task_done; reopening is logged as a note). Tested in the browser as owner@acme.test: contact + new "Developer" firm saved with code `developer`; task created, ticked off (done + done_at), timeline shows exactly one created and one done entry. `tsc --noEmit` clean. Test rows removed afterwards.

### STAB-02 — Stock trigger company check + return-to-vendor stock (`56b0c19`, branch stabilise/wave-1)
- **Tracks:** STAB-02 (review findings STK-06, STK-07)
- **Capability:** Delivery (Inventory)
- **Tier:** Must-have C#2
- **Status change:** 📋 → ✅ (on branch; not yet pushed)
- **Notes:** Migration 0076 replaces `trg_fn_stock_movement_apply`. The trigger runs as SECURITY DEFINER and used to update stock by warehouse + product only, so a user could insert a movement with their own company id and another company's warehouse/product ids and change that company's stock (reproduced locally: another company's stock went from 6 to 0). Now the trigger refuses any movement whose warehouse or product belongs to a different company, every stock update is also filtered by tenant, and an unknown movement type raises an error instead of being silently ignored. `return_to_vendor` (added in 0059) had no branch, so returns never reduced stock; it now reduces available stock. Tested on the local stack in rolled-back transactions: both cross-company attacks blocked; a normal receipt of 10 followed by a return of 4 leaves 6. Checked that no existing movement already mixes companies (0 of 35).

### STAB-01 — Lock down users, module switches and the companies table (`e707bf8`, branch stabilise/wave-1)
- **Tracks:** STAB-01 (review findings DLR-01, DLR-02, DLR-03, OWN-01, OWN-02)
- **Capability:** Platform
- **Tier:** Must-have C#2
- **Status change:** 📋 → ✅ (on branch; not yet pushed)
- **Notes:** Migration 0075. Any logged-in user could set their own role to admin, deactivate the owner, or switch modules off through the API. Now: own-row-or-admin update on user_profile plus a guard trigger (only admins change role/company/active status; managers may (de)activate dealer users only); tenant_feature is read-for-all, write-for-admins; tenant gets RLS with own-company read and no anon access, matching production (which had RLS on with no policy, so settings reads returned nothing). Tested on the local stack: self-promotion, owner deactivation and module switching blocked; admin and manager-on-dealer paths still work; 8 key pages load as owner with no permission errors.

### Raj demo — 6 personas + role-based sidebar + customer-facing navigation guide (pending commit)
- **Tracks:** ARCH-003 (onboarding readiness), Raj cross-industry demo readiness
- **Capability:** Cross-cutting (Platform + every consumer capability)
- **Tier:** Customer-#2 readiness
- **Status change:** Raj tenant goes from 1 admin user to 6 fully-roled personas; product UI adapts per persona; customer-facing demo guide ships
- **Notes:** Restructured Raj's tenant for an end-to-end customer demo. Six demo users created via service-role auth API (`scripts/seed-raj-team.ts`): Sandeep (Director), Rakesh (Project Manager), Anil (Site Engineer), Mehul (Procurement Manager), Priya (Accounts Manager), Vikas (Service Engineer). Each persona gets a tailored sidebar + a department-aware default landing route. Customer-facing 20-act walkthrough guide written for sharing.

  **Schema:** Migration 0073 adds `user_profile.department` (text) + `user_profile.job_title` (text) — six valid departments (`management`, `projects`, `field_sales`, `procurement`, `accounts`, `service`). Indexed for sidebar filter performance. Backwards-compat: NULL department bypasses gating + sees full nav.

  **Auth setup:** `scripts/seed-raj-team.ts` provisions 5 new auth users for Raj tenant via `supabase.auth.admin.createUser` (the existing admin@rajavinsys.example becomes "Sandeep — Director"; Rakesh / Anil / Mehul / Priya / Vikas are net new). Idempotent on email — re-run is safe. All 6 personas share password `RajDemo@1234` (acceptable for demo; production onboarding would use one-time passwords handed off-band per the runbook).

  **Sidebar:** `components/app/sidebar.tsx` extended with `departments?: ReadonlyArray<…>` gate on each `NavItem`. Items with department gates only render if the user's department matches. Curation:
  - **management (Sandeep)** — sees everything including Admin/Settings
  - **projects (Rakesh)** — Leads, Firms, Projects, Quotes, Orders, Procurement (raises PRs), Dispatches, Field (read), Approvals
  - **field_sales (Anil)** — Leads, Firms, Projects, Quotes, Field, Complaints (reports issues), Expenses, Tasks
  - **procurement (Mehul)** — Procurement, Inventory, Warehouses, Dispatches, Approvals
  - **accounts (Priya)** — Invoices, Collections, Procurement (Bills + Payments + AP Ageing + GSTR-2B), Finance, Firms
  - **service (Vikas)** — Complaints, AMC, Projects (read), Field, Tasks
  Topbar shows the persona's `job_title` instead of generic role (e.g. "Procurement Manager" rather than "manager"). Layout (`app/(app)/layout.tsx`) fetches `department` + `job_title` from `user_profile` and threads through to Sidebar + Topbar.

  **Department-aware landing:** `app/(app)/dashboard/page.tsx` redirects per-department on entry — Rakesh → /projects, Anil → /field, Mehul → /procurement, Priya → /procurement/bills, Vikas → /complaints. Sandeep + null-department fall through to the standard `/dashboard` view (the multi-purpose home that already exists).

  **/demo page rewrite:** `app/demo/page.tsx` completely restructured from 2-card Vyara+Raj to 6-persona Raj-only grid. Each card has icon + name + job title + plain-language "What they do" bullet list + "Sign in as …" form action. Vyara card removed — internal team signs into Vyara via /login. Each card uses a distinct accent color (amber for Sandeep, sky for Rakesh, emerald for Anil, violet for Mehul, rose for Priya, orange for Vikas) so the page reads as a "team photo" not a list. Demo password (`RajDemo@1234`) displayed in the footer (transparent demo model — same as the previous Vyara+Raj page).

  **Demo data attribution:** Migration 0074 re-attributes existing Raj seed data to the 6 personas and gap-fills missing pieces so each sign-in lands on a workspace with realistic state:
  - Quotes (4 RA-QT) → `created_by` = Rakesh
  - Projects → `owner_id` = Rakesh
  - PRs (2) → `requested_by` = Rakesh
  - POs (7) → `created_by` = Mehul (including the draft, pending_approval, partly_received states)
  - Blanket POs (3) + Job-work challans (3) → `created_by` = Mehul
  - Vendor bills (4 including the rate-mismatch + under_review ones) → `created_by` = Priya
  - Vendor payments → `created_by` = Priya
  - GRNs (2) → `created_by` = Mehul
  Gap-fills:
  - Fresh lead (RA-LD-2026-0010 "Vapi Specialty Chemicals — Panel + EPC enquiry") owned by Anil, created yesterday — exercises Act 1 of the walkthrough (lead intake)
  - In-progress field visit at L&T Vadinar site for Anil today (state='in_progress') — exercises Act 2 (field execution)
  - Anil's `field_attendance` row for today with check-in at 8 AM, odometer 42810 km — exercises Act 2 (attendance)
  - 2 open complaints assigned to Vikas (Adani Hazira MCC trip + Anand Pharma APFC failure) — exercises Act 19 (complaints)
  Migration is idempotent (NOT EXISTS guards on each INSERT) so re-applying on a fresh DB is safe.

  **Customer-facing navigation guide:** `docs/raj-demo-navigation-guide.md` — 20-act walkthrough document written in customer-friendly language (no internal jargon — no "Inngest", no "we", no implementation details). Structure: cover + how-to-use + 6 logins table + 20 numbered acts grouped into 7 narrative parts (Winning the work → Procuring the material → Receiving the goods → Paying the vendor → Tax compliance → Customer service → Director's view). Each act has: persona login switch, numbered click-by-click steps, "what you'll see", "what this represents in your business" (the plain-language business value anchor). Closes with a "What this product replaces" comparison table + "What to try yourself" section + "Next steps" feedback prompt. Customer can read top-to-bottom while clicking through `localhost:3000` or convert to PDF via browser print.

  **Verification:**
  - `tsc --noEmit` clean.
  - Migration 0073 + 0074 + scripts/seed-raj-team.ts applied successfully; verify-script confirms each persona has the right `department` set and the right `created_by` / `owner_id` / `requested_by` / `assignee_id` attributions on their work. Pertinent rows surfaced: Anil owns 1 lead + 1 visit + 1 attendance; Rakesh raised 2 PRs; Mehul created 7 POs + 3 blanket POs; Priya owns 4 bills; Vikas owns 2 complaints.
  - `/demo` route returns 200; `/dashboard` + `/procurement` return 307 to /login as expected for unauth.
  - Vyara tenant data + 2 old Raj users (Bhavesh, Nikhil) untouched — they remain in the DB but won't appear in the demo flow since each persona's sidebar is department-filtered.

  **What's intentionally NOT in this slice:**
  - Tenant logo / per-tenant brand color theming (Raj demo uses the default CRMOS theme; we can swap if customer asks)
  - Deployment to a stable URL (localhost:3000 only for now; Vercel preview deploy is one command when customer is ready to receive credentials)
  - PDF generation of the guide (Markdown ships; customer converts via browser Cmd-P → Save as PDF, or we render once when ready)
  - Sign-out + persona-switcher widget on the topbar (a "switch persona" affordance would polish the demo experience; deferred since current sign-out → /demo flow works)
  - Procurement landing-page IA refactor (the broader "PO table as default" + "PR/PO own pages" discussion from the earlier conversation — that's a separate slice and not blocking demo)

### Procurement P6 lite — Vendor scorecards + Blanket POs + Job work / ITC-04 + Imports-lite (pending commit)
- **Tracks:** DEL-024 (new, ✅), DEL-022 (✅ Partial — multi-line release deferred), DEL-021 (✅), DEL-023 (✅ Lite — full LC + import-PO flow deferred)
- **Capability:** Delivery (procurement) + Relationship (vendor performance)
- **Tier:** Nice-have (021/022/023) · Should-have (024)
- **Status change:** All 4 rows flipped — DEL-021 + DEL-022 + DEL-023 from 💭 P6 to ✅; DEL-024 added as ✅. **Procurement module COMPLETE** as of this commit.
- **Notes:** Final phase of the autonomous bulk-build. The procurement module is now end-to-end walkable: **PR → RFQ → CS → PO (or release from blanket) → GRN → Vendor Bill (3-way matched) → Payment (with TDS) → AP ageing + MSME + GSTR-2B + ITC-04 + Vendor scorecards.**

  **(1) Vendor scorecards (DEL-024)** — migration 0071 ships `vendor_scorecard_v` PG view (`security_invoker=true` per the 0047 cross-tenant fix). One row per vendor × Indian FY where any procurement activity exists; aggregates over PO + GRN + GRN line + vendor_bill: po_count + value, grn_on_time_pct, qty acceptance_pct, mismatched_count, outstanding. Both percentage metrics nullable so UI renders `—` for "not measurable" rather than misleading 100%. `lib/read-models/vendor-scorecard.ts` reads the view + computes A/B/C/unrated grades (A = on-time ≥ 90% AND acceptance ≥ 98% AND zero mismatched; B = on-time ≥ 70% AND acceptance ≥ 95%; C = anything below with activity; unrated when no measurable signal). Indian-FY current-year detection auto-defaults to FY26-27. `/procurement/vendors/scorecards` page with FY toggle (current + 2 prior) + 4-KPI strip + grade rollup + per-vendor sortable table with rank trophies for top 3 + MSME badge + grade pill + thresholded colors on percentages. Service-role verify confirmed 10 vendor rows with realistic metrics (Pack Industries grades A; L&T grades B at 87.5% acceptance; vendors with POs but no GRNs correctly unrated).

  **(2) Blanket POs (DEL-022)** — `blanket_po` schema (annual qty_cap + rate; value_cap STORED; 5-state lifecycle: draft/active/exhausted/expired/cancelled; `qty_released` drawdown; sequence + render_tenant_code-aware trigger + tenant code templates VT-BPO-* / RA-BPO-*). `purchase_order.blanket_po_id` FK added (indexed). `lib/actions/blanket-pos.ts` ships 7 actions including `recomputeBlanketReleased` (sums non-cancelled child PO line quantities + auto-flips status to exhausted / back to active based on threshold). `createPurchaseOrder` extended with `blanket_po_id` param + auto-recompute hook fires after PO insert. UI: list with 5-status filter + per-row stacked-bar drawdown visualization. `/procurement/blanket-pos/new` form with FY-default validity. `/procurement/blanket-pos/[id]` detail with status pill + "Release PO from blanket" sky CTA when active + qty_remaining > 0 + 3-stat drawdown card + locked-rate + value-cap chips + release-POs table. "Release PO from blanket" routes to `/procurement/orders/new?blanket=<id>`; new PO page reads the param via `getBlanketPo`, defaults vendor + locked rate + description from blanket, passes `blanket_po_id` so drawdown auto-updates on save. Sample data (0072): Vyara cement blanket (10,000 bags @ ₹360) + Raj Polycab cable blanket (15,000 mtr @ ₹825) + Raj Schneider MCCB blanket (500 nos @ ₹18,500 with **120 already drawn** — exercises partial-drawdown UI).

  **(3) Job work + ITC-04 (DEL-021)** — `job_work_challan` schema with 4-state lifecycle + sequence + render_tenant_code trigger + tenant code templates VT-JWC-* / RA-JWC-*. `lib/actions/job-work.ts` ships 6 actions: createJobWorkChallan (**snapshots vendor GSTIN at challan time** so ITC-04 stays correct even if vendor master changes later), recordJobWorkReturn (atomic partial-return; flips status per remaining qty), cancelJobWorkChallan, list/get/picker, plus form wrapper. UI: list with 4-status filter + 4-KPI strip + `<QuarterlyItc04Button>` FY+Q1-Q4 dialog. `/procurement/job-work/new` with vendor picker showing GSTIN inline + process_nature dropdown (machining / cutting / coating / galvanising / powder_coating / assembly / welding / polishing / heat_treatment / plating / other) + 1-year inputs / 3-year capital reminder. `/procurement/job-work/[id]` detail with 4-stat movement (Sent / Received / Scrap / Pending) + dual-color progress bar + record-return inline form + overdue banner. ITC-04 CSV export at `/api/procurement/job-work/export-itc04?fy=&q=` per ITC-04 form Table 4 + 5A/B intent: GSTIN (URP fallback for unregistered job workers) / Challan No / Date / Process / HSN / Description / UQC / Qty Sent / Rate / Value / Qty Returned / Scrap / Return Date / Status / Days Since Challan. Sample data (0072): Vyara pigment grinding partly received with scrap + Raj panel powder coating sent + Raj busbar cutting fully received.

  **(4) Imports-lite (DEL-023)** — `purchase_order` extended with 6 columns: `bill_of_entry_no`, `bill_of_entry_date`, `customs_duty`, `cif_inr_rate`, `port_of_loading`, `port_of_discharge`. `createPurchaseOrder` accepts + persists. Captures the document-trail data the CHA produces; dedicated import-mode UI + BoE-instead-of-GRN flow + IGST-on-customs computation + LC management + FX gain/loss tracking land when a tenant asks. No sample import PO seeded (would require backdating a real BoE workflow which doesn't belong in "lite").

  **Architectural calls recorded:**
  - **Scorecard via pure view, not matview.** Auto-fresh as POs / GRNs / bills are posted; matview + refresh trigger only when polling frequency demands it.
  - **Blanket drawdown counts all non-cancelled child POs** — including drafts. A draft "reserves" share against the blanket. Cancellation handled by recompute when `cancelPurchaseOrder` next runs; the cancel action doesn't yet trigger recompute (known gap; recorded in `(deferred)` section).
  - **Job-work GSTIN snapshot at challan time.** ITC-04 must reflect vendor state when the challan was issued; vendor master mutations afterwards don't retroactively change returns.
  - **ITC-04 v1 reports by challan_date only.** A Q1 challan with a Q2 return shows in both quarters per GSTN rules (sends + returns reported on their respective dates). Two-section CSV (sends + returns separately) deferred to a follow-up.
  - **Imports-lite captures fields, not workflow.** Schema captures everything the CHA produces; rendering on PO detail + import-mode form + LC integration land with first import customer.

  **Verification:**
  - `npx tsc --noEmit` clean.
  - `npx next build` succeeds; all 8 new routes compiled (`/procurement/vendors/scorecards`, `/blanket-pos`, `/blanket-pos/new`, `/blanket-pos/[id]`, `/job-work`, `/job-work/new`, `/job-work/[id]`, `/api/procurement/job-work/export-itc04`).
  - Migrations 0071 + 0072 applied to remote; service-role verify confirms vendor_scorecard_v returns 10 rows with realistic metrics + all sample blanket POs + job-work challans seeded as expected.

  **Deferred:**
  - Vendor scorecard widget on Owner Dashboard (INT-014 follow-up).
  - Multi-line blanket release orders.
  - Cancelled-PO blanket-drawdown recompute (cancel action should call `recomputeBlanketReleased` when blanket_po_id is set; known gap).
  - ITC-04 two-section CSV (sends + returns separately).
  - Job-work approval workflow (PLAT-014 wiring).
  - Imports: dedicated import-mode PO form section, BoE-instead-of-GRN ingestion, IGST-on-customs computation, LC + bank guarantee management, FX gain/loss tracking, customs broker workflow.

  **Procurement module COMPLETE** as of this commit. The autonomous bulk-build that started with P1α this morning has shipped all 6 phases. User end-to-end walk-through ready.

### Procurement P4β + P4γ — PR→PO conversion + RFQ + Comparative Statement (pending commit)
- **Tracks:** DEL-015 (PR→PO conversion → ✅ full); DEL-020 (RFQ + CS → ✅)
- **Capability:** Delivery (procurement)
- **Status change:** Both flipped ✅
- **Notes:** Bulk autonomous build per user instruction. The "PR → RFQ → CS → PO" flow is now end-to-end walkable. The full procurement chain is **PR → RFQ → CS → PO → GRN → Vendor Bill (3-way matched) → Payment (with TDS) → AP ageing → MSME compliance → Exports + Reversal**.

  **P4β PR→PO conversion** — `createPurchaseOrder` accepts `from_pr_id` param. On successful PO save, PR.linked_po_id is set + PR.status flips to `po_raised`. `getPrForPoPrefill` action returns PR lines as PO line defaults + preferred-vendor mode pick. PR detail extended with sky-blue "Raise PO from this PR" CTA (replaces the earlier P4β-marker hint).

  **P4β RFQ flow** — migration 0069 adds 4 tables: request_for_quotation (header with source_pr_ids JSONB array for consolidation, response_deadline, 6-state status), request_for_quotation_line (with source_pr_line_id traceability), request_for_quotation_vendor (invited vendors + vendor-level quote metadata), request_for_quotation_response (per-vendor per-line rate/discount/GST/delivery-days; computed taxable+total; is_l1 + is_selected + selection_reason for CS outcomes). purchase_order extended with source_pr_id + source_rfq_id columns. lib/actions/rfqs.ts ships 7 actions: createRfq (min-2-vendor validation), sendRfq, cancelRfq, recordVendorRfqResponse (upserts per-line responses; auto-flips RFQ to quotes_collected when all vendors responded), finaliseCs (computes L1, marks selections, flips status), listRfqs, getRfq + 2 form pickers for PR consolidation. UI: /procurement/rfqs list with status filter; /procurement/rfqs/new two-mode (blank or `?pr=id1,id2` source PRs) with vendor multi-select + dynamic line table; /procurement/rfqs/[id] detail with vendors-responded badges + "Record response" per vendor; /procurement/rfqs/[id]/responses/new?vendor=X to capture one vendor's quote.

  **P4γ Comparative Statement** — `/procurement/rfqs/[id]/cs` page renders vendor × line matrix with sticky vendor header. L1 auto-highlighted amber per line based on lowest amount_total. Click a cell to pick that vendor (emerald). Override-reason input becomes required when picking non-L1. Finalise CS confirms (flagging multi-vendor selection — v1 creates PO for the most-picked vendor; multi-PO from one CS deferred to P4δ). After finalisation, "Create PO from CS" CTA appears and routes to /procurement/orders/new?from_rfq=X&vendor=Y. The new-PO server page reads ?from_rfq= via `getRfqForPoPrefill` action returning selected vendor's selected-line rates as PO line defaults. Form prefill chain: rfqPrefill > prPrefill > blank. On PO save, RFQ.linked_po_id set + RFQ.status='po_raised'.

  **Sample data** — none seeded for RFQ/CS this slice (would benefit from a fully-walked-through Raj demo; deferred). Existing approved PRs (RA-PR-2026-0002, VT-PR-2026-0001-once-approved) can be used to walk PR→PO. RFQ flow needs user to create one to demo.

  **Procurement landing** extended with "RFQ + Comparative Statement" Live ✓ link.

  **Deferred (P4δ):** Multi-PO from one CS (when different vendors selected across lines, create one PO per vendor with the lines they won). Vendor-portal RFQ response (vendor logs in to a portal and submits their quote — currently accounts types it in).

### Procurement P4α — Purchase Requisitions (pending commit)
- **Tracks:** DEL-015 ✅ Partial (PR→PO conversion → P4β; RFQ + CS → P4β/γ)
- **Capability:** Delivery (procurement — pre-procurement front-end)
- **Tier:** Should-have
- **Status change:** 📋 P4 → ✅ Partial
- **Notes:** The demand-capture step that sits before the PO. A site engineer / project manager / store keeper raises a PR saying "I need 200 cables for the L&T project, est ₹4.2L, by Jan 15"; an approver greenlights based on amount band; procurement then raises a PO (or in P4β, an RFQ across vendors). Without PRs, anyone with PO permissions could spend money without sign-off — even for sub-₹50k auto-approved POs, the PR creates the documentation trail.

  **Schema** (migration 0067):
  - `purchase_requisition` (header — 19 columns): pr_number auto VT-PR-* / RA-PR-*, project_id (optional — typical for EPC, niche for Vyara), cost_center (free text v1; master in v2), requested_by FK user_profile, required_by_date, justification, estimated_value (computed from line sums), 6-state status enum (draft / submitted / approved / rejected / cancelled / po_raised), approval_request_id (PLAT-014), linked_po_id (P4β PR→PO conversion target — set when PO created from PR), full audit + workflow timestamps + reason fields.
  - `purchase_requisition_line` (line): product_id optional (ad-hoc allowed), description + hsn_code + unit + quantity + estimated_rate, estimated_value computed = qty × rate, preferred_vendor_id (optional suggestion — actual vendor picked at PO / RFQ evaluation time), specifications (free text for dimensions, finish, brand notes).
  - Sequence + render_tenant_code-aware trigger + next_code_sequence whitelist extended + code templates VT-PR-* / RA-PR-* + CodeTemplatesSchema Zod extended.
  - Approval policies seeded for entity_type='purchase_requisition' mirroring PO bands (50k-5L manager / 5L-25L manager+admin / 25L+ admin). Sub-₹50k auto-approves per PLAT-014 default.

  **Server actions** (`lib/actions/purchase-requisitions.ts`):
  - `createPurchaseRequisition` — validates per-line qty + estimated_rate, computes estimated_value, inserts header + lines atomically with soft-delete rollback. Supports `submit_immediately=true` to chain into submit.
  - `submitPurchaseRequisition` — raises approval via PLAT-014. Sub-₹50k auto-approves (status flips draft → approved); otherwise creates approval_request and flips to submitted.
  - `syncPrFromApproval` — read-time reconciliation pattern (mirrors expenses.ts / purchase-orders.ts). When approval lands, PR status flips approved/rejected.
  - `cancelPurchaseRequisition` — draft-only. Submitted PRs require approver rejection.
  - `listPurchaseRequisitions` + `getPurchaseRequisition` — both with nested project + requester + approver + linked_po + lines + product + preferred_vendor context.
  - 3 form pickers: `listProjectsForPrPicker`, `listProductsForPrPicker`, `listVendorsForPrPicker`.

  **UI**:
  - `/procurement/requisitions` list — 4-KPI strip (drafts / awaiting approval / approved / total estimated value in flight) + 7-status filter row. Per-row chips: PR number + status pill, project name + cost center, requester + line count + linked-PO when status=po_raised, estimated value.
  - `/procurement/requisitions/new` — single-page form. Project picker + cost center + required-by date + justification card. Dynamic line table: product picker auto-fills description/unit; HSN + unit dropdown + qty + estimated rate + preferred-vendor picker + specifications. Live total card with "above ₹50k → routes to Manager / Manager+Director / Director approval" hint based on running total. Save-as-draft vs save-and-submit buttons.
  - `/procurement/requisitions/[id]` detail — header pill row (PR# + status), meta grid (project/requester/need-by), justification box (when present), inline `<ApprovalCard>` when status=submitted with approval_request_id, rejection/cancellation/PO-raised banners, 7-column lines table (#/item+specs/HSN/qty/est-rate/est-value/preferred vendor) with total row, "Ready to raise PO" hint card on approved PRs pointing at P4β + linking to manual /procurement/orders/new path, Submit/Cancel workflow via `<PrWorkflowActions>` client island (draft only — submitted state hands off to ApprovalCard's Decide buttons).
  - Procurement landing extended: header gets "New requisition" CTA alongside "New PO"; coming-next card adds Purchase requisitions tile showing live "X pending" / "Y approved" / "Live ✓" depending on current state.

  **Sample data** (migration 0068):
  - **Vyara VT-PR-2026-0001** — draft, ₹1.80L. Q3 pigment top-up (Iron Oxide Red 120kg + Yellow 80kg) for Plant-1 production. Preferred vendor V-PGM-01 (Surat Pigments). User can walk submit → mid-band manager approval flow.
  - **Raj RA-PR-2026-0001** — submitted/pending, ₹4.20L. Cable supplies (1500 m LT XLPE 150 + 500 m 70) for Adani EPC project. Marked site-critical in notes. Approval_request seeded against mid-band policy. User can go to `/approvals` queue and approve.
  - **Raj RA-PR-2026-0002** — approved end-to-end, ₹2.80L. Schneider MCCB 250A + LC1D contactors + aux contacts for L&T Vadinar MCC. Cost center "EPC-L&T-Vadinar". Shows the "Ready to raise PO" hint card.

  **Architectural calls recorded:**
  - **Cost center as free text v1.** Real ERPs have a cost-center master tied to departments + budget caps; v1 captures it as TEXT so the field exists without committing to a master schema yet. Migrates cleanly to a FK when first customer asks.
  - **PR approval threshold mirrors PO bands.** Same ₹50k / ₹5L / ₹25L breakpoints — keeps the approval bands consistent across the procurement chain (PR + PO + Bill all use the same logic). One mental model for the user.
  - **PR auto-approves the same items a PO would.** For sub-₹50k spend, the PR auto-approves AND a follow-on PO would also auto-approve — the question is whether the documentation exists. Even when both auto-approve, the PR record is what auditors want.
  - **Two-step PR→PO conversion deferred.** Could have built P4α + the conversion in one slice; chose to ship just PR first because the conversion needs the existing PO form to accept ?from_pr= and pre-fill its lines, plus the PO action needs to set PR.linked_po_id and flip PR.status atomically. Cleaner as its own slice in P4β.
  - **RFQ + CS deferred to P4β/γ.** Pre-procurement vendor selection is a distinct flow; RFQ is "send the requirement to multiple vendors", CS is "compare quotes side-by-side". Different schema, different UX. They naturally pair with PR→PO conversion in P4β (PR + RFQ + CS feed the PO).

  **Verification:**
  - `tsc --noEmit` clean.
  - 4 routes (`/procurement/requisitions`, `/requisitions/new`, `/requisitions/[id]`, `/procurement` landing) 307 to /login for unauth as expected.
  - Migration 0067 + 0068 applied; notice confirms PR seeds in correct states.

  **Deferred:**
  - **P4β:** PR → PO conversion (Raise PO from this PR button on approved PR detail → pre-fills PO form + sets PR.linked_po_id + flips PR.status to po_raised on save). RFQ + Comparative Statement.
  - **P4γ:** Multi-PR consolidation into one PO (procurement officer batches multiple approved PRs from same project / vendor preference into one consolidated PO).
  - **Future:** Self-service PR for sales_engineer / dealer roles (v1 limits to admin/manager for simplicity), budget caps per cost_center master, cost-center master schema.

### Procurement P3β — Voucher PDF + NEFT CSV + Reversal + MSME-1 CSV (pending commit)
- **Tracks:** FIN-022 ✅ (per-bank dialects → P3γ); FIN-020 ✅ (PDF format → P3γ if asked); FIN-021 still ✅ Partial pending Form 16A + 26Q
- **Capability:** Finance (procurement output formats)
- **Tier:** Must-have post-C#2
- **Status change:** FIN-022 ✅ Partial → ✅; FIN-020 ✅ Partial → ✅
- **Notes:** P3α captured the payment + TDS data. P3β ships the output formats — the things accountants actually print, attach, and file. Plus the cheque-bounce / NEFT-failure flow that was sitting as a known gap.

  **(1) Posted-payment reversal** (migration 0066 + reverseVendorPayment action):
  - Schema: vendor_payment.status CHECK extended to admit `'reversed'`. New columns reversed_at / reversed_by / reversal_reason. Partial index `vp_reversed_idx` on the reversed set.
  - Action: `reverseVendorPayment(paymentId, reason)`. Mirrors postVendorPayment in reverse with the same atomic 3-step pattern:
    1. Flip status posted → reversed (with rollback target on failure).
    2. For each allocation: read current bill state, `bill.amount_paid -= allocated_amount`, recompute outstanding, flip status to `paid` (if other payments fully cover), `partly_paid` (some remaining), or `approved` (all reversed).
    3. Best-effort rollback on intermediate failure.
  - Concurrent payments handled: reading current bill state (not the snapshot from when this payment was drafted) means a bill that's been further-paid by other payments stays correct after reversal.
  - UI: workflow-actions.tsx extended — posted state now shows "Reverse payment" button → confirmation dialog with reason category dropdown (cheque_bounce / neft_failed / vendor_refund / accounting_correction / other) + optional free-text note. Reversed banner on payment detail header with the reason string + date.
  - Payments list filter extended with `'reversed'` state.

  **(2) Payment voucher PDF** (`app/(print)/procurement/payments/[id]/voucher/page.tsx`):
  - Mirrors the PO PDF + quote BOQ print pattern: standalone HTML body under the `(print)` route group, CSS-in-style, "Print / Save PDF" floating button hidden in @media print, A4-friendly width.
  - Voucher includes: company header + vendor address block + beneficiary-bank block (from vendor.bank_name/ifsc/account_no with "Not on file" fallback) + payment meta row (date / mode / reference no / currency) + allocations table + TDS breakdown card (with "deposit by 7th of next month" reminder + Form 16A mention) + money summary (gross / red TDS deduction / emerald net-paid grand total) + bank-account-used block + signature blocks (Accounts + Authorised).
  - Reversed banner renders at the top when status='reversed' — "This voucher is retained for audit only".
  - "Print voucher" link on payment detail header (border-only button), opens in new tab. Gated on status not in (draft, cancelled).

  **(3) NEFT bank-file CSV export** (`/api/procurement/payments/export-neft?from=&to=`):
  - Route handler at `app/api/procurement/payments/export-neft/route.ts`. Returns `text/csv` with `Content-Disposition: attachment`.
  - Action helper `getNeftBatch({ from_date, to_date })` in `lib/actions/vendor-payments.ts` — pulls posted NEFT + RTGS payments in the date range, joins vendor for bank details. Reversed payments excluded.
  - CSV format: generic Indian-bank columns (Sl/Beneficiary/Bank/IFSC/A-c/Amount/Mode/Reference/Value Date/Remarks). Proper CSV escaping (quotes/commas/newlines).
  - UI: `<NeftExportButton>` client component on `/procurement/payments` header — dropdown menu with from/to date pickers (defaults: last 30 days), Download button triggers `window.location.href` navigation which downloads as attachment.
  - Per-bank dialects (HDFC, ICICI, SBI specific orderings) deferred — schema captures all required fields; only the column-order string differs. P3γ adds a tenant.settings.payment.bank_format selector.

  **(4) MSME-1 half-yearly CSV export** (`/api/procurement/ap-ageing/export-msme1`):
  - Route handler at `app/api/procurement/ap-ageing/export-msme1/route.ts`.
  - Action helper `getMsme1Batch()` — hits vendor_bill_ageing_v filtered to msme_flag='breach', joins vendor master for PAN + msme_udyam_no.
  - CSV columns match the MSME-1 form intent: Vendor Name / PAN / MSME UDYAM No / Our Bill No / Vendor Invoice No / Invoice Date / Goods Received Date / Due Date / Amount Outstanding / Days Since Receipt / Reason for Delay. Reason column intentionally blank — that's the accountant's input at filing time. Three header comment lines explain the export rules.
  - UI: "Export MSME-1 (N)" rose-tinted CTA on `/procurement/ap-ageing` header, only renders when totals.msme_breach_count > 0 (no point exporting an empty list).

  **Architectural calls recorded:**
  - **Pure-page voucher PDF.** Mirrors PO PDF + BOQ approach — HTML with print CSS, not a PDF-generation library. Browser handles the actual PDF via Cmd-P / save-as-PDF. Zero dependencies; vendor can be sent the link or the PDF attachment, both work.
  - **API route handlers for CSV downloads, not server actions.** Server actions return data; route handlers return Response objects with Content-Type + Content-Disposition. Standard Next.js pattern for file downloads.
  - **Per-bank NEFT dialects deferred.** Schema captures everything needed (gross, net, reference, beneficiary bank, IFSC). Adding HDFC/ICICI/SBI variants is templated output, not new data. Faster to ship the generic format first.
  - **Form 16A and 26Q deferred to P3γ.** Both need FY-period aggregation logic (year-to-date TDS per vendor + cumulative ₹50L threshold checks for §194Q). Conceptually clean but its own slice — bundling here would have busted the phased-builds discipline.
  - **Reverse-payment reason categorisation.** Five fixed categories + free-text. Categories let us surface "reversed payments by reason" in reporting later; free-text captures the bank-statement / RBI-reference details.

  **Verification:**
  - `tsc --noEmit` clean.
  - 6 routes verified: voucher (307→login as expected for the print page since `(print)` layout has its own auth check), 2 CSV endpoints (401 unauth-as-expected — these don't redirect since they're API endpoints), 3 app pages (307 to /login).
  - Migration 0066 applied.

  **Deferred:**
  - **P3γ:** Form 16A per vendor per FY PDF, Quarterly 26Q TDS return CSV, per-bank NEFT dialect strings (HDFC/ICICI/SBI), `procurement.ap_master` Tally adapter (PLAT-028 — schema still ready, just no adapter code).
  - **Future:** Multi-step payment release approval (PLAT-014 wiring for >₹X bands), bank statement import + auto-reconcile, 26AS portal match.

### Procurement P3α — Vendor payments + TDS engine (pending commit)
- **Tracks:** FIN-021 ✅ Partial (16A + 26Q → P3β); FIN-022 ✅ Partial (NEFT bank file + voucher PDF → P3β)
- **Capability:** Finance (AP payment + TDS)
- **Tier:** Must-have post-C#2
- **Status change:** Both flipped 📋 P3 → ✅ Partial
- **Notes:** Closes the full procurement chain. The platform now walks PO → GRN → Vendor Bill (3-way matched) → Payment (with TDS) → bills auto-flip to partly_paid/paid → AP ageing updates. Books can finally be balanced.

  **TDS engine** (`lib/procurement/tds-engine.ts` — pure functions, no DB writes):
  - Lives outside `lib/actions/*` because Next.js requires every export in a `'use server'` module to be `async`. Same lock-in we discovered at P2α match-engine.
  - `suggestTds(vendor)` — section + pct + reason string based on vendor_type:
    - supplier → §194Q @ 0.1% (5% if no PAN per §206AA)
    - contractor → §194C @ 1% (20% if no PAN)
    - service → §194J @ 10% (20% if no PAN)
    - other → manual (no auto-suggest)
  - `tdsRateForSection(section, hasPan)` — utility for section lookups when user picks manually.
  - `computeTds(gross, pct)` — returns { tds, net } rounded to paise.
  - User can override section + rate per payment. The reason string is visible in the form for compliance traceability.

  **Server actions** (`lib/actions/vendor-payments.ts`):
  - `createVendorPayment` — validates vendor + each allocation (bill.vendor_id matches, bill.status ∈ approved/partly_paid, allocated ≤ bill.amount_outstanding), TDS bounds (0-50%), computes net. Inserts header + allocations atomically with soft-delete rollback if allocation insert fails.
  - `postVendorPayment` — atomic 3-step advance:
    1. Re-validate outstanding hasn't decreased since draft (another payment may have hit the same bill — fail loudly, ask user to cancel + recreate).
    2. Flip payment.status = posted.
    3. For each allocation: `bill.amount_paid += allocated_amount`, recompute `amount_outstanding = total − amount_paid`, flip status to `paid` when outstanding≤0.01 or `partly_paid` otherwise.
    Best-effort rollback on intermediate failure mirroring the GRN + RTV + bill patterns.
  - `cancelVendorPayment` — draft-only. Posted reversal is v2.
  - `listVendorPayments` + `getVendorPayment` — both with allocation context.
  - `listVendorsWithOutstanding` — picker. Sums approved/partly_paid bill outstanding per vendor.
  - `getBillsForPayment(vendorId)` — picker. Hits `vendor_bill_ageing_v` (the P2β view) so the form gets `days_overdue` + `msme_flag` for free.

  **UI:**
  - `/procurement/payments` list — 4-KPI strip (net paid this month, TDS deducted this month, draft count, total), status + mode filter rows, per-row chips for mode + TDS section/rate, gross/net columns.
  - `/procurement/payments/new` — two modes:
    - Picker (no `?vendor=`): vendors with outstanding sorted by amount, MSME badge inline, PAN warning when missing.
    - Pre-bound (`?vendor=X`, optional `?bill=Y` to pre-select one bill): vendor TDS-suggestion card at top with the engine's reason string; payment header (date + mode + reference + bank account used); bills checkbox list with each row showing total/paid/outstanding + MSME breach/warning border + "max" button to set allocation to full outstanding; TDS section + rate dropdowns auto-fill from suggestTds, edit-allowed; live preview computes gross + TDS + net as the user types.
  - `/procurement/payments/[id]` detail — header with status pill + mode pill + TDS pill, 4 money tiles (gross / TDS / net / allocation count) with rose tint on TDS row + emerald on net, vendor block with PAN or §206AA warning + MSME badge, TDS deposit-by-7th reminder card pointing at P3β follow-on for 16A/26Q, MSME 45-day reminder when applicable (draft only), allocations table linking back to bills with bill-total + allocated-to-this-payment columns. `<PaymentWorkflowActions>` client island for Post + Cancel-with-reason.
  - Bill detail extended: "Pay vendor" CTA (emerald, gated on status=approved/partly_paid + amount_outstanding>0; routes to `/procurement/payments/new?vendor=X&bill=Y`) + Payments section listing payments allocated to the bill with all the relevant chips.
  - Procurement landing's "Payment + TDS" gap marker swapped for a live link. Remaining gaps: P3β follow-on (NEFT bank file + 16A + 26Q + MSME-1 PDF) and P5 (GSTR-2B).

  **Sample data** (migration 0065):
  - `VT-PAY-2026-0001` — full payment of VT-VB-2026-0001 (₹1.30L gross, ₹130 TDS §194Q@0.1% because supplier has PAN, ₹1.29L net NEFT with ref N026INF9988). Status posted. After post: VT-VB-2026-0001 flips approved → paid; amount_outstanding → 0.
  - `RA-PAY-2026-0001` — backfill for the legacy ₹3,00,000 on-account against RA-VB-2026-0007 (Crompton transformer). No TDS recorded — explicitly noted in the payment notes as a pre-TDS-flow legacy entry. Restores audit-trail integrity (before this, amount_paid was set directly by migration 0063 without a payment record).

  **Architectural calls recorded:**
  - **TDS engine extracted to lib/procurement/tds-engine.ts.** Forced by Next.js `'use server'` async-export constraint — same lock-in as P2α match-engine. Worth noting that this is now the established pattern in this codebase: pure procurement helpers go in `lib/procurement/`, actions in `lib/actions/`.
  - **TDS at payment level (uniform across allocations) in v1.** Per-allocation TDS (one section per bill in a multi-bill payment) is the v2 path if a customer needs it. Real-world: vendors usually fall into one section across all their bills with us, so uniform-per-payment matches reality.
  - **Re-validate on post.** Outstanding can decrease between draft and post if another payment lands on the same bill. We fail loudly with a "cancel and recreate" message rather than silently capping the allocation — the user needs to see what changed.
  - **Posted-payment reversal deferred.** v1 only allows draft cancellation. To reverse a posted payment, v2 needs a reverse-allocation flow (mirror of RTV for goods). Real-world frequency: cheque bounce, NEFT failure, vendor refund. P3β might add this.
  - **NEFT bank file format deferred to P3β.** HDFC, ICICI, SBI, and generic CSV are all slightly different. Schema captures everything needed (gross, net, reference_no, bank_account_used); export format is templated output, not new data. Faster to ship the payment lifecycle first and add the export when a customer asks for a specific bank.

  **Verification:**
  - `tsc --noEmit` clean.
  - 4 routes (`/procurement/payments`, `/payments/new`, `/payments/[id]`, bill detail) 307 to /login as expected.
  - Migration 0064 + 0065 applied; both sample payments seeded with NOTICE confirmation.
  - VT-VB-2026-0001 verified flipped to status=paid after seed, amount_outstanding=0.

  **Deferred to P3β:**
  - **NEFT/RTGS bank file export** (HDFC / ICICI / SBI / generic-CSV) — the actual money-movement format.
  - **Payment voucher PDF** (the receipt vendor gets).
  - **Form 16A** per vendor per FY (TDS certificate format).
  - **Quarterly 26Q return CSV** (TDS quarterly filing).
  - **26AS reconciliation** (govt portal match).
  - **MSME-1 half-yearly filing format** (PDF / CSV per the prescribed half-yearly form).
  - **Posted-payment reversal** (cheque bounce / NEFT fail / vendor refund flow).
  - **Multi-step payment release approval** (PLAT-014 wiring for high-value payments).

### Procurement P2β — AP ageing dashboard + MSME 45-day compliance (pending commit)
- **Tracks:** DEL-019 ✅ Partial (vendor dunning → P3); FIN-020 ✅ Partial (MSME-1 filing format → follow-on)
- **Capability:** Finance (AP) + Delivery (procurement)
- **Tier:** Must-have post-C#2
- **Status change:** 📋 P2β → ✅ Partial (both rows)
- **Notes:** Cash-out twin of /collections. Now you can see what you owe vendors, by bucket, with the MSME 45-day signal surfaced as a legal-compliance ribbon. Mirrors the existing AR pattern (invoice_ageing_v + /collections + /owner Slice 2 ageing card) so the platform stays internally consistent.

  **View** (migration 0063 — `vendor_bill_ageing_v`):
  - Same shape as `invoice_ageing_v` (0006) — filtered to `status IN (approved, partly_paid)` + `amount_outstanding > 0`.
  - Computes `days_overdue` (GREATEST(0, today − due_date)) + `days_since_receipt` (today − received_at).
  - **`msme_flag`** derived per row:
    - `not_applicable` — vendor.msme_status is NULL or 'not_msme'
    - `unknown` — vendor is MSME but received_at NULL (rare; happens for direct bills)
    - `ok` — days_since_receipt < 30
    - `warning` — days_since_receipt 30-44 (approaching the legal limit)
    - `breach` — days_since_receipt ≥ 46 (legally past due; 3× bank-rate interest applies under MSMED Act 2006)
  - 5-bucket `ageing_bucket`: `current` / `1-30` / `31-60` / `61-90` / `90+` matching the existing collections + Owner Dashboard buckets.
  - `security_invoker = true` set explicitly to prevent the cross-tenant leak class that 0047 patched. Tested via the verify script — service-role queries vendor_bill directly (not the view) so the view's RLS doesn't bite the seeder.

  **Read-model** (`lib/read-models/ap-ageing.ts`):
  - One query to vendor_bill_ageing_v + an optional second query for the all-buckets aggregate when a bucket filter is active (so the bucket strip stays informative — mirrors the /collections + /owner pattern).
  - Aggregates in memory: totals object (outstanding / overdue / overdue_count / bill_count / msme_breach_count + value / msme_warning_count + value), per-bucket rollup with stacked-bar percentages, top-10 vendor map keyed by vendor_id with oldest_bill citation, MSME compliance sorted by days_since_receipt DESC so the worst surfaces first.

  **Page** (`/procurement/ap-ageing`):
  - 4-KPI strip: Outstanding / Overdue (rose when > 0) / MSME breach count / MSME approaching count (amber when > 0).
  - **Stacked-bar ageing** + 5 clickable bucket tiles (URL `?bucket=current|1-30|31-60|61-90|90+`). Each tile shows bucket label + dot + ₹ short-form value + count + % share. Active tile gets primary border + bg/5 tint. Clicking the active tile clears the filter.
  - **MSME compliance card** — only renders when there's anything to show. Rose-tinted "Breach" section first (each row: vendor name + bill_number + vendor invoice + received date + "X days since supply · Y days past 45-day limit" + outstanding ₹). Amber-tinted "Approaching" section second (same shape but with "Y days to limit"). Footer references the FIN-020 follow-on for the MSME-1 filing format.
  - **Top vendors card** — rows show vendor name + count + oldest-bill citation + days-overdue chip + outstanding ₹. Optional MSME badge inline. Each row links to `?vendor=X` for that vendor's bills only.
  - **Bills list** at the bottom showing the filtered bucket. Status / MSME flag / bucket pills inline.

  **Sample bills** (migration 0063 DO block):
  - Vyara `VT-VB-2026-0003` — Surat Pigments (MSME small, 30d terms) — received 50d ago / due 20d ago / outstanding ₹1.00L → **MSME BREACH** + bucket 1-30.
  - Vyara `VT-VB-2026-0004` — Ambuja Cement (non-MSME, 45d) — received 70d ago / due 25d ago / outstanding ₹2.48L → bucket 1-30.
  - Raj `RA-VB-2026-0005` — Surya Copper (MSME small, 30d) — received 35d ago / due 5d ago / outstanding ₹65k → **MSME WARNING** + bucket 1-30.
  - Raj `RA-VB-2026-0006` — Schneider (non-MSME, 45d) — received 100d ago / due 55d ago / outstanding ₹4.19L → bucket 31-60.
  - Raj `RA-VB-2026-0007` — Crompton (non-MSME, 90d) — received 160d ago / due 70d ago / outstanding ₹12.10L (₹3L on-account paid, status `partly_paid`) → bucket 61-90.

  Combined with the P2α bills, every ageing bucket is exercised + both MSME states are demoable.

  **Architectural calls recorded:**
  - **Direct bills (po_id NULL) for sample backdate.** Linking each backdated bill to a real PO would require backdating GRNs + extending PO line dates, which would muddy the existing P1α/P1β/P1γ demo paths. AP ageing cares about ₹ + days + MSME, not match status; `under_review` match (every line unlinked) is correct for direct billing.
  - **Bucket strip uses full universe even when filtered.** Clicking 1-30 doesn't hide the other buckets — same pattern as /collections + /owner Slice 2. Helps user navigate without losing context.
  - **MSME-1 filing format deferred.** The signal is what's needed daily; the report format lands when the first tenant approaches the biannual Apr/Oct cycle.
  - **Vendor-side dunning queued to P3.** Standard Indian B2B has vendors doing the reminding (chasing us for payment); we don't auto-dun ourselves on payables. The /collections AR pattern is "we chase customers" — there isn't a symmetric "we chase ourselves" workflow. P3 will revisit if a tenant asks (e.g. internal "approval-then-payment" cron flagging stuck bills).

  **Verification:**
  - `tsc --noEmit` clean.
  - `/procurement/ap-ageing` + `/procurement/ap-ageing?bucket=31-60` compile + 307 to /login for unauth (auth gate).
  - Verify script extended with vendor_bill query + per-bill bucket computation; output confirms all 5 seeded bills land in correct buckets (1-30, 31-60, 61-90) + correct MSME states.

  **Deferred:**
  - **MSME-1 filing format** (CSV / PDF export per the half-yearly form 1 prescribed format) — follow-on to FIN-020.
  - **Vendor dunning queue** — P3 if a tenant asks; not standard Indian B2B norm.
  - **Cash forecast** (rolling outstanding + due-by-week) — could land on /owner cash-out section in a future Owner Dashboard slice (separate from procurement).
  - **`procurement.ap_master` Tally adapter** (PLAT-028) — schema is ready since P2α; adapter code is the P2γ piece.

### Procurement P2α — Vendor Bill core + 3-way match engine (pending commit)
- **Tracks:** DEL-018 ✅ Partial (P2β AP ageing + P3 payment are the only remainders)
- **Capability:** Delivery (procurement) + Finance (vendor invoice booking)
- **Tier:** Must-have post-C#2
- **Status change:** 📋 P2 → ✅ Partial
- **Notes:** First Finance-side procurement slice. Closes the loop from PO → GRN → invoice booking via a server-side 3-way match engine that catches the three things vendors actually drift on: over-billing, rate creep, and tax-rate/HSN slippage.

  **3-way match engine** (`lib/procurement/match-engine.ts` — pure functions, no DB writes):
  - Lives outside `lib/actions/*` because Next.js requires every export in a `'use server'` module to be `async`. The match logic is sync.
  - Per-line check precedence (worst-wins):
    1. **qty_over** — bill qty > (po_line.qty_received − po_line.qty_billed). Cap respects prior bills.
    2. **rate_mismatch** — strict equality vs po_line.rate. PO amendment is the right path for genuine rate changes.
    3. **gst_mismatch** — bill.gst_rate_pct must equal po_line.gst_rate_pct.
    4. **hsn_mismatch** — only when both sides have a value (warn-not-fail when either is missing).
    5. **unlinked** — bill line has no po_line_id (direct billing not blocked, but flags for human review).
    6. **matched** — clean.
  - Bill-level aggregate (`aggregateBillMatch`): hard mismatches → 'mismatched'; any unlinked → 'under_review'; all matched → 'matched'.
  - Diagnostic strings stored verbatim on `vendor_bill_line.match_notes` so the UI can render them without recomputing.

  **Server actions** (`lib/actions/vendor-bills.ts`):
  - `createVendorBill` — validates vendor matches PO vendor, validates per-line qty/rate inputs, pulls PO line snapshots (qty_received, qty_billed, rate, hsn, gst), runs the match engine, computes GST split, inserts header + lines atomically with soft-delete rollback on line failure. Computes `due_date` from `received_at + vendor.payment_terms_days` (drives MSME 45-day in P2β). Optional `submit_immediately=true` chains to submit.
  - `submitVendorBill` — raises approval via PLAT-014. Sub-₹50k auto-approves and calls `applyApprovedBillEffects` which increments po_line.qty_billed for each line.
  - `cancelVendorBill` — draft-only. Approved bills require the RTV + credit-note flow.
  - `syncBillFromApproval` — read-time reconciliation (mirrors purchase-orders.ts / expenses.ts pattern); applies qty_billed effects when an external approval lands.
  - `listVendorBills` + `getVendorBill` — with status + match_status filters + nested PO line context for diagnostic display.
  - `getPoForBilling` + `listPosForBilling` — form pickers. Eligible POs are partly_received/received with `qty_billable = qty_received − qty_billed > 0` on at least one line.

  **UI**:
  - `/procurement/bills` — list with 4-card KPI strip (outstanding total, overdue count + value, mismatched count, drafts) + 7-status filter row + 4-match filter row. Per-row chips: status pill + match-status pill with icon (✓ / ⚠ / 👁) + due date in rose when overdue.
  - `/procurement/bills/new` — two modes:
    - Picker (no `?po=`): lists POs with billable headroom, shows status + billable qty per option.
    - Pre-bound (`?po=X`): lines auto-fill from PO snapshot (qty defaults to qty_billable, rate/HSN/GST default to PO values). User edits to reflect what the vendor invoice actually says. **Live mismatch preview** at the bottom: as the user types, a yellow callout lists exact warnings the 3-way match will flag — qty over by X, rate +₹Y/unit, GST drift Z% — so the user can fix the typo or proceed knowingly.
  - `/procurement/bills/[id]` — detail. Header has status pill + match-status pill + money tiles (Total / Paid / Outstanding / Due with rose overdue indicator). **8-column line table**: description, bill qty, bill rate, PO rate (with rate delta in amber when mismatched), HSN (with PO HSN below in amber when mismatched), GST%, total, match badge + diagnostic note. Vendor + PO + GRN linkage block. Inline `<ApprovalCard>` from PLAT-014 when pending. MSME 45-day reminder when vendor is MSME and received_at is set. Round-off field rendered when non-zero (Indian vendor invoices commonly round to nearest rupee).
  - `<BillWorkflowActions>` client island: draft-only Submit + Cancel buttons. Submitting a 'mismatched' bill triggers an extra confirm dialog ("3-way match flagged issues — review or submit anyway?") — never blocks, since real-world reality requires booking invoices even when they disagree with the PO.
  - PO detail extended: "Book vendor bill" CTA (sky-blue, gated on partly_received/received + unbilled qty) sits next to the existing "Receive goods" emerald CTA. New "Vendor bills" section lists bills against the PO with status + match-status + vendor invoice number.
  - Procurement landing's coming-next card swaps "Vendor bills + 3-way match" gap marker for a Live ✓ link. AP ageing/MSME demoted to a P2β marker. Payment/TDS as P3 marker.

  **Schema** (migration 0061):
  - `vendor_bill` (29 cols) — bill_number (auto VT-VB-*), vendor_invoice_no + _at (the legal tax invoice; UNIQUE per vendor_id + tenant), po_id + grn_id (optional, both nullable so direct bills can be added later), bill_date + received_at + due_date, status (6 states), match_status (4 states), money rollups + amount_paid + amount_outstanding (P3 wires these — kept as columns now so the ageing read works as soon as P3 lands), approval_request_id, address snapshots.
  - `vendor_bill_line` — po_line_id optional (sets the 3-way match path), full GST line model, match_status + match_notes per line.
  - `purchase_order_line.qty_billed` — cumulative-billed tracker. NOT updated on draft bills; incremented on approve via `applyApprovedBillEffects`. Partial billing is supported: qty_received can be 100 while qty_billed is 50 (vendor split into two invoices).
  - 6 indexes for the hot paths: vendor_idx, po_idx, status_idx (tenant + status + bill_date DESC), match_idx, due_idx (only on outstanding bills), approval_idx.
  - Sequence + render_tenant_code-aware trigger, next_code_sequence whitelist + Zod CodeTemplatesSchema extended.
  - Approval policies seeded for entity_type='vendor_bill' with same bands as PO (₹50k-₹5L manager / ₹5L-₹25L manager+admin / ₹25L+ admin) — idempotent.

  **Sample data** (migration 0062):
  - **Vyara `VT-VB-2026-0001`** — clean match against VT-PO-2026-0004 (5000 cartons × ₹22 = ₹1.10L taxable + 18% IGST = ₹1.30L). Status `approved`, match `matched`. po_line.qty_billed = 5000 (full).
  - **Raj `RA-VB-2026-0001`** — rate mismatch against RA-PO-2026-0005 (line 1: VFD 30HP × 1 unit). PO rate ₹1,75,000/unit; vendor invoiced at ₹1,85,000/unit (+₹10,000/unit = 5.7% over). Bill match_status='mismatched', line match_status='rate_mismatch' with the diagnostic string. Status `submitted` with a pending approval_request against the mid-band policy.

  **Architectural calls recorded:**
  - **Match engine in a separate module.** Forced by Next.js' `'use server'` constraint (every export must be async). Cleaner anyway — pure logic shouldn't sit in an actions file.
  - **Match runs on create, NOT on every edit/save.** Match status is captured in DB on create + on submit; the detail page renders the stored result. Avoids drift between user perception and DB state.
  - **Bill-level mismatch never blocks submit.** Real-world reality: even when the invoice disagrees with the PO (different rate, different HSN), accounts has to book it for tax/GST filing. The approver sees the diagnostics on detail; the rate-mismatch path is the *value* of the platform.
  - **qty_billed lives on po_line (not derived).** Stored cumulatively rather than derived at read time. Eliminates a sum-over-bills query on every PO read; updated on approve only.
  - **No `vendor_bill_grn` join table yet.** v1 single-GRN bills only (vendor_bill.grn_id is nullable). Multi-GRN bills happen in real life (vendor consolidates 2 GRNs into 1 invoice) — when a customer asks, extend with a join table.

  **Verification:**
  - `tsc --noEmit` clean.
  - 4 routes (`/procurement/bills`, `/bills/new`, `/bills/[id]`, PO detail re-render) all compile + 307 to /login.
  - Migrations 0061 + 0062 applied; NOTICE confirms both sample bills.
  - **Pre-fix smoke caught the `'use server'` async-export error** (server returned 500 on every route under vendor-bills.ts). Refactored match-engine to its own file in `lib/procurement/match-engine.ts`; routes back to 307. Worth flagging — this is the second time the use-server constraint has bitten ('use server' files can only export async functions, type re-exports OK).

  **Deferred:**
  - **P2β:** AP ageing dashboard (mirror of /collections — ageing buckets, top-debtor-equivalent for vendors with overdue bills, MSME-flag highlighting). MSME 45-day rule report (FIN-020). Cash-out side of Owner Dashboard.
  - **P2γ:** `procurement.ap_master` feature flag implementation (Tally adapter + native-mode toggle). Schema is ready (PLAT-028 row exists); only the adapter code + Tally sync stub is missing.
  - **P3:** payment scheduling, TDS auto-classification (194Q/194C/194J/194I), NEFT/RTGS export, Form 16A, MSME-1 half-yearly filing.

### Procurement P1γ — Return to Vendor + PO PDF + product-linked sample (pending commit)
- **Tracks:** DEL-017 ✅ (flipped from "✅ RTV → P1γ" to fully ✅); DEL-016 extended with PDF render
- **Capability:** Delivery (procurement) + Platform (`stock_movement.movement_type` CHECK extended)
- **Tier:** Must-have post-C#2
- **Status change:** DEL-017 ✅ Partial → ✅ full
- **Notes:** Third slice of the procurement module. Closes out DEL-017 by adding the reverse-receipt path (RTV), gives the PO a print-friendly PDF render, and seeds one product-linked PO per tenant so the stock_movement path is finally walkable end-to-end (P1β samples were all ad-hoc text lines, so receipts correctly wrote no stock).

  **RTV state machine** (`lib/actions/return-to-vendor.ts`):
  - `createReturnToVendor` — opens an RTV against a posted GRN. Per-line qty_returned is capped at (qty_accepted on the GRN line) − (sum of qty_returned across **posted** RTVs for the same GRN line); the cap is recomputed at write time so two concurrent RTV creators don't double-spend the same accepted qty. Per-line reason is required.
  - `postReturnToVendor` — the atomic 4-step REVERSE of GRN post:
    1. Flip RTV status → posted (with rollback helper).
    2. For each line: `po_line.qty_received -= qty_returned`, guarded at zero.
    3. Refresh all PO lines, recompute parent PO status — all fulfilled → still `received`, any received > 0 → `partly_received`, all zero → back to `sent`.
    4. Write `stock_movement` rows with `movement_type='return_to_vendor'`, `reason_code='rtv'`, `related_entity_type='return_to_vendor'`, `related_entity_id=rtv.id` for each line where product_id is set. Ad-hoc product-null lines skip stock impact.
    Same best-effort rollback pattern as GRN post and complaints.ts.
  - `cancelReturnToVendor` — draft-only.
  - `recordVendorCreditNote` — posts the vendor's credit-note number + date onto a posted RTV. Captures the buyer's debit-note → vendor's credit-note round trip in one place; the credit note will feed into 3-way reconciliation when vendor bills land in P2.
  - `listReturnsToVendor`, `getReturnToVendor`, `getGrnForReturn`.

  **RTV UI:**
  - `/procurement/grns/[id]/return` — server shell + client form. Defaults qty_returned to 0 (user opts in per line), per-line reason mandatory when qty > 0. Shows for each line: accepted, already-returned, returnable, remaining-after.
  - `/procurement/returns` — list with status filter + emerald "credit note ✓" badge when the round trip is recorded.
  - `/procurement/returns/[id]` — detail with header card + linked GRN + PO + warehouse, lines table with GRN-accepted context + returned qty in rose, draft-only Post/Cancel buttons via `<RtvWorkflowActions>`, and a `<RecordCreditNoteForm>` shown only when status='posted' AND credit_note_no IS NULL.
  - GRN detail extended: "Return to vendor" CTA (rose accent, gated on `posted` GRN with accepted-minus-prior-returns > 0) + a Returns section listing RTVs against the GRN.

  **PO PDF** (`app/(print)/procurement/orders/[id]/pdf/page.tsx`):
  - Lives under the existing `(print)` route group (re-uses the auth layout); mirrors `app/(print)/quotes/[id]/boq/page.tsx` pattern.
  - Imports the existing `<PrintButton>` from the quote BOQ to avoid duplicating the trivial client component.
  - Renders address blocks from PO snapshots (`vendor_address_snapshot`, `bill_to_snapshot`, `ship_to_snapshot`) so the document is stable across master mutations.
  - Meta strip: PO date / expected delivery / payment terms / currency.
  - Lines table with HSN/SAC, qty/rate, taxable, GST%, total. Header columns adapt to interstate vs intrastate detection.
  - Totals card with IGST OR CGST+SGST split based on `lines.some(is_interstate)`.
  - Terms section enumerates from PO header fields (payment days, delivery, warranty, LD, retention, other) plus standard Indian B2B clauses (e-way bill mention, rejection pickup window, computer-generated disclaimer).
  - Signature blocks for buyer + vendor acknowledgement.
  - PO detail header gets a "Print PDF" button (border-only style to not compete with the existing emerald Receive button) opening the print route in a new tab.

  **Schema** (migration 0059):
  - `return_to_vendor` table (header — grn_id + po_id + vendor_id + warehouse_id, optional vendor_credit_note_no/_at, reason, notes, 3-state status: draft/posted/cancelled).
  - `return_to_vendor_line` table (rtv_id + grn_line_id + po_line_id, qty_returned > 0 enforced via CHECK, reason, remarks).
  - `stock_movement.movement_type` CHECK extended via DROP CONSTRAINT + ADD CONSTRAINT to admit `'return_to_vendor'`. Preserves all existing 10 movement types.
  - New `return_to_vendor_seq` + `set_return_to_vendor_number()` trigger reading `render_tenant_code` (0051 helper) with VT-RTV-* fallback.
  - `next_code_sequence()` RPC whitelist extended with `'return_to_vendor'`.
  - Per-tenant code templates seeded: Vyara `VT-RTV-{yyyy}-{nnnn}`, Raj `RA-RTV-{yyyy}-{nnnn}`. `CodeTemplatesSchema` Zod in `lib/tenants/settings-schema.ts` extended.

  **Product-linked sample data** (migration 0060):
  - `VT-PO-2026-0006` — Vyara, V-CEM-01 as supplier, 200 sqft × ₹180 of INTLK-300-GRY pavers, intra-state (CGST+SGST), ₹42,480 total (auto-approve).
  - `RA-PO-2026-0007` — Raj, V-CBL-01 (Polycab), 10 rmt × ₹2,200 of CBL-LT-150 cable, intra-state, ₹25,960 total (auto-approve).
  - Both draft. User can walk: submit → auto-approve → send → receive → watch `/inventory` and the per-warehouse stock balance shift on GRN post (the first product-linked GRN flow on the platform).

  **Architectural decisions recorded:**
  - **RTV is a separate entity, not a negative-qty GRN.** Matches Indian accounting paradigm where the buyer issues a debit note (RTV) and the vendor responds with a credit note. Easier audit, easier downstream reconciliation in P2.
  - **stock_movement.movement_type='return_to_vendor'** is added as a first-class type rather than reusing `adjustment_minus` with a reason code. Adjustment_minus means "we counted wrong / damage write-off"; RTV means "we sent it back to the vendor". Distinct semantic; worth the schema cost.
  - **PO PDF re-uses the (print) layout** instead of building a new route group. The (print) layout already gates on auth; no need to duplicate.
  - **PrintButton imported across print pages** rather than abstracting a shared component. The component is 12 lines and importing it directly is cheaper than refactoring; we'll lift to `components/print/print-button.tsx` if a 3rd print page is added.

  **Verification:**
  - `npx tsc --noEmit` clean.
  - All 4 new routes compile and 307 to `/login` for unauth as expected.
  - Migrations 0059 + 0060 applied to remote; NOTICE confirms seed.

  **What's still queued (none of these block P2):**
  - **AiSensy WhatsApp send for PO** — UI affordance exists implicitly (the PDF link), but the WA template + send path lands when other vendor-comms features land.
  - **RTV → vendor bill reconciliation** — the credit_note_no field is captured; matching against vendor invoices happens in P2 (DEL-018 / FIN-019).

### Procurement P1β — Goods Receipt Note end-to-end (pending commit)
- **Tracks:** DEL-017 (✅ — RTV the only remainder, lifted to P1γ)
- **Capability:** Delivery (procurement) + Platform (stock-movement integration via polymorphic FK)
- **Tier:** Must-have post-C#2
- **Status change:** ✅ Partial (schema) → ✅ (RTV → P1γ)
- **Notes:** Second slice of the procurement module. Picks up the GRN tables shipped in P1α (`goods_receipt_note` + `_line`) and wires the full consumer — server actions, UI, sample data — so a buyer can receive goods against a PO, see stock posting (where products are linked), and watch the PO state advance from `sent` → `partly_received` → `received` automatically. Per the phased-builds memory ([[feedback-phased-builds]]), I built this slice end-to-end before starting P2; not bundling P1β + P2 in one autonomous pass.

  **Server actions** (`lib/actions/goods-receipt-notes.ts`):
  - `createGoodsReceiptNote` — validates the PO is in a receivable state (approved / sent / partly_received), per-line validates qty + rejection-reason-when-rejected-positive, inserts header + lines, rolls back via soft-delete on line-insert failure, optional `post_immediately` skips the draft state.
  - `postGoodsReceiptNote` — the atomic 4-step state advance:
    1. Flip GRN status → posted (with rollback helper if any downstream step fails).
    2. For each GRN line: refresh parent PO line + update `qty_received += accepted` and `qty_rejected += rejected` (last-write-wins race is acceptable v1).
    3. Refresh all PO lines + recompute parent PO status — all fulfilled = `received`, any partial = `partly_received`, else fallback `sent` (defensive).
    4. Insert stock_movement rows for each accepted line where `product_id IS NOT NULL`: `movement_type='receipt'`, `reason_code='purchase'`, `related_entity_type='goods_receipt_note'`, `related_entity_id=grn.id`. Ad-hoc product-null lines skip stock impact silently.
    Same sequential-actions pattern as `lib/actions/complaints.ts` — Supabase JS doesn't expose transactions to the client; best-effort rollback on intermediate failure.
  - `cancelGoodsReceiptNote` — draft-only. Posted GRNs require RTV (P1γ).
  - `listGoodsReceiptNotes` (with status + po_id filters) + `getGoodsReceiptNote` (with PO line description join for context) + `getPoForReceive` (returns PO + lines with `qty_pending` computed, used by the create form).

  **UI:**
  - `/procurement/orders/[id]/receive` — server-rendered shell validates PO state, redirects on non-receivable status, surfaces an "all lines fulfilled" notice when there's nothing to receive. Client form (`form.tsx`) shows each PO line with `qty_ordered` / `qty_already_received` / `qty_pending`, defaults the editable `qty_received_now` to `qty_pending` (greedy receive — most realistic user behaviour), plus optional `qty_rejected` + required reason + batch/expiry/remarks. Live counters at the top of the line block ("X of N receiving · accepted · rejected"). Per-line "line will close" hint when the receipt fulfils the line. Paperwork section: challan / vendor-invoice / vehicle / transporter / e-way bill / QC status / QC notes. Two buttons: save-as-draft vs save-and-post. Over-receipt (qty_received > qty_pending) is allowed with an inline amber chip — buyer can choose to accept a vendor's over-shipment.
  - `/procurement/grns` — list with 3-status filter chips (drafts / posted / cancelled), each row shows GRN number + status pill + date + linked PO number + warehouse + line count + accepted/rejected qty rollup.
  - `/procurement/grns/[id]` — detail page with header card (status + QC pill + linked PO + warehouse), lines table with received/accepted/rejected columns + batch+expiry + remarks column showing rejection reasons in rose, paperwork card (challan/invoice/vehicle/transporter/e-way), QC + internal notes card. Draft-only Post + Cancel-with-reason buttons via small client island (`workflow-actions.tsx`).

  **PO detail extensions:**
  - "Receive goods" CTA in the header buttons row, visible when PO status ∈ (approved / sent / partly_received) AND any line has `qty_received < quantity`. Emerald accent to distinguish from the existing workflow buttons.
  - New "Goods receipts" section listing GRNs against this PO with status pill + date + line count + accepted/rejected qty.
  - Per-line "X/Y received" inline indicator under each line description (violet when partial, emerald when full); also shows rejected qty in rose when present. Visual signal that maps to the order list page's existing receive-% chip.
  - Procurement landing's DEL-017 gap marker replaced with a live link to `/procurement/grns` showing "Live ✓".

  **Architectural decision recorded.** GRN posting uses `stock_movement.related_entity_type='goods_receipt_note'` + `related_entity_id=grn.id` rather than adding po_id/grn_id FK columns to `stock_movement`. Preserves the existing polymorphic convention used by `dispatch_issue` / `sample_issue` / `transfer_out`. No schema change required to wire stock movement to a new entity type in future; just write the right enum string.

  **Sample GRN data** (migration 0058 — idempotent via fixed UUIDs):
  - **Vyara `VT-GRN-2026-0001`** — fully receives all 5,000 cartons from VT-PO-2026-0004 (Pack Industries, sent · ₹1.30L). PO status flipped from `sent` → `received`. QC status `accepted`, challan + vehicle + transporter + e-way bill all captured.
  - **Raj `RA-GRN-2026-0002`** — partial receipt against RA-PO-2026-0005 (L&T, sent · ₹12.30L · 3 lines). Receives 1 of 2 VFDs (batch L1-2026-VFD-A0231) + all 4 SFUs, leaves bus duct pending. PO status flipped from `sent` → `partly_received`. QC status `partial_accept`, full paperwork captured.
  - Both GRNs use ad-hoc PO lines (no product_id), so no `stock_movement` rows get written. That matches the action's correct behaviour (services / fabricated items don't impact warehouse stock). To exercise the stock-movement path in P1γ we'll seed a PO with product-linked lines.

  **Verification.**
  - `npx tsc --noEmit` clean across all new files.
  - Dev server compiles `/procurement/grns`, `/procurement/orders/[id]/receive`, `/procurement/grns/[id]` cleanly; all return 307 to `/login` for unauthenticated curl as expected.
  - Migration 0058 applied to remote; NOTICE confirms "VT-PO-2026-0004 → received (1 GRN). RA-PO-2026-0005 → partly_received (1 GRN)."
  - `scripts/check-procurement-seed.mjs` extended with GRN counts + per-row link to parent PO; output verifies both tenants now show 1 GRN each, PO statuses match.

  **Deferred (recorded in DEL-017 row):**
  - **P1γ:** RTV (Return to Vendor) for posted GRNs — counter-flow that reverses qty_received and writes a negative `stock_movement` ('return_to_vendor' reason). Different semantic from cancellation (which is a draft-only undo). Will also seed a product-linked PO so the stock-movement path is exercisable.
  - **P1γ:** PO PDF + WhatsApp/email send (AiSensy template, mirrors quote PDF pattern).
  - **P2:** vendor bill matching against GRN (the 3-way match) — needs `vendor_bill` schema first.

### Procurement P1α — operational backbone (PO + GRN schema + vendor KYC) (pending commit)
- **Tracks:** REL-016 (✅), DEL-016 (✅ Partial), DEL-017 (✅ Partial schema-only); new IDs **registered as 📋** in §11: DEL-015, DEL-018..023, FIN-019..023, PLAT-028
- **Capability:** Delivery (procurement) + Relationship (vendor KYC) + cross-cutting Platform (approval seeds)
- **Tier:** Must-have post-C#2 across the lot
- **Status change:** New module — 15 Blueprint rows added. REL-016 + DEL-016 + DEL-017 flipped to ✅ (Partial); remaining 12 rows registered for P1β / P2 / P3 / P4 / P5 / P6.
- **Notes:** User asked: *"how does procurement work in our inventory + can the customer manage everything here?"* Honest audit answer: vendor table is a thin Rolodex; stock receipt has a `reason='purchase'` enum but no PO / GRN / AP linkage; Constitution v3 §5 (amended 2026-06-22) already brought procurement into scope for industries that need it. User followed up with *"first deeply understand the complete procurement module + Indian domain context, divide into phases, then build. Give both Tally and native options."* I mapped the complete 10-stage Indian procurement workflow (PR → RFQ → CS → PO → advance → GRN → vendor invoice → 3-way match → TDS → payment + GSTR-2B / MSME / e-invoice / e-way / job-work / blanket-PO / imports), phased into 6 phases (~32-37 dev-days for P1+P2+P3, the must-have backbone). Three blocking decisions raised; user replied *"act as product owner and take decisions on behalf of me and build it."* PO decisions taken:

  - **Q1 PR/Indent** — defer to P4 with RFQ. Tier-2 firms don't formalise PRs; bundling with RFQ/CS lands the demand-to-PO traceability more naturally.
  - **Q2 AP master mode** — default `tally` (CRMOS does PO + GRN, Tally remains AP master + tax + bank). Per-tenant feature flag `procurement.ap_master` from day one (PLAT-028); flip to `native` when a tenant outgrows Tally.
  - **Q3 Approval policy seeds** — seed sensible defaults (₹50k–₹5L manager / ₹5L–₹25L manager→admin / ₹25L+ admin; sub-₹50k auto-approves) for both Vyara + Raj. Tenants override at `/admin`.
  - **Scope** — built P1α today (the operational backbone), not all of P1. P1β + P2 land in follow-ups.

  **Shipped in this commit:**

  **Schema (migration 0054 — `0054_procurement_p1a.sql`).** Vendor master extended with 8 columns: `pan` + regex validation, `msme_status` (CHECK in {not_msme, micro, small, medium}), `msme_udyam_no`, `bank_account_no`, `bank_ifsc`, `bank_name`, `payment_terms_days` (default 30), `gst_state_code` (2 chars, backfilled from `gstin[0:2]`). New tables: `purchase_order` (header — vendor, project (optional), ship-to warehouse, dates, currency, 8-state status enum from draft → closed, money rollups, 6 terms columns (payment_terms_days / delivery / warranty / LD / retention_pct / other), workflow timestamps + actors, approval_request FK, audit + soft-delete), `purchase_order_line` (snapshot model — product_id nullable for ad-hoc, mandatory description, hsn_code, unit, quantity NUMERIC(14,3), rate, discount_pct, taxable_value, is_interstate BOOLEAN, gst_rate_pct CHECK in {0, 0.1, 0.25, 1, 3, 5, 6, 12, 18, 28}, igst_amount + cgst_amount + sgst_amount stored separately, amount_total, qty_received + qty_rejected for GRN-progress chips), `goods_receipt_note` (schema only — UI consumer in P1β; vendor + warehouse + challan/invoice/vehicle/transporter/e-way-bill capture, QC state machine, 3-state status, posted_at/by + cancelled_at/by audit), `goods_receipt_note_line` (po_line_id FK with CHECK qty_accepted+qty_rejected ≤ qty_received, batch_no, expiry_date, rejection_reason). Two new sequences + safety-net auto-number triggers reading `render_tenant_code` (0051); `next_code_sequence` RPC whitelist extended with `purchase_order` + `goods_receipt_note`. RLS = tenant isolation on every new table.

  **Settings + policy seed (migration 0055 — `0055_procurement_settings_and_policies.sql`).** Per-tenant code templates seeded: Vyara `VT-PO-{yyyy}-{nnnn}` / `VT-GRN-{yyyy}-{nnnn}`, Raj `RA-PO-{yyyy}-{nnnn}` / `RA-GRN-{yyyy}-{nnnn}`. Three approval policies + steps per tenant for `entity_type='purchase_order'` (₹50k.01-₹5L: 1-step manager; ₹5L.01-₹25L: 2-step manager→admin; ₹25L+ unbounded: 1-step admin). `tenant.settings.codes.{purchase_order,goods_receipt_note}` also added to `CodeTemplatesSchema` in `lib/tenants/settings-schema.ts` with VT-* defaults so the Zod validator round-trips cleanly.

  **Server actions.** `lib/actions/purchase-orders.ts` (full module): `createPurchaseOrder` (fetches vendor + warehouse + tenant.settings.company for address snapshots, computes `isInterstate` from a 38-row STATE_CODES lookup table vs vendor.gst_state_code, per-line GST split with last-paise allocation to SGST so cgst+sgst==tax even after rounding, atomic header-then-lines insert with soft-delete rollback on line failure), `submitPurchaseOrder` (reuses PLAT-014 — sub-₹50k auto-approve via `autoApproveIfNoPolicy: true`, else status → pending_approval with approval_request_id), `sendPurchaseOrder` (approved → sent status flip), `cancelPurchaseOrder` (reason-required, blocked on received/closed/cancelled), `listPurchaseOrders` + `getPurchaseOrder` (with `syncPOFromApproval` denormalisation pattern mirroring expenses.ts — reads approval_request.status at list/get time and reconciles PO status without Inngest). Plus 4 picker queries for the create form (vendors, warehouses, products, projects). `lib/actions/vendors.ts` extended with full KYC params + GSTIN + PAN regex validation; both create and update normalise GSTIN/PAN/IFSC to uppercase and derive `gst_state_code` from GSTIN[0:2].

  **UI.** `/procurement` (server component) — 4-card KPI strip (Open POs + open value, Awaiting approval, Receiving, Drafts), recent-POs list (top 5 with status badge), Coming-next card with 3 honest gap markers (DEL-017 P1β, DEL-019 P2, FIN-020 P2). `/procurement/orders` — status-filter chip row (8 statuses), receive-% chip when partial. `/procurement/orders/new` — heavy client form (`form.tsx`): vendor picker auto-fills payment terms from vendor master; vendor + warehouse selection triggers an `Inter-state · IGST` vs `Intra-state · CGST + SGST` chip; dynamic line table with per-line live taxable + tax + total inline below each row; aggregate totals card recalculates live; terms card with delivery / warranty / LD / retention / other; two save buttons (draft / submit). `/procurement/orders/[id]` — header card with status badge + workflow buttons (POWorkflowActions client island for Submit / Send / Cancel-with-reason-dialog), MSME 45-day reminder ribbon when vendor is MSME (with FIN-020 forward reference), inline `<ApprovalCard>` from PLAT-014 when `approval_request_id` is set, 9-column line table (line# / desc+unit / HSN / qty / rate / disc / taxable / GST% / amount), totals card (IGST or CGST+SGST detected from lines), terms card, address snapshots card (bill-to / ship-to / vendor), audit timestamps footer. Vendor form (`app/(app)/admin/vendors/vendor-form.tsx`) rewritten as a 4-section dialog (tax+statutory / bank / contact / notes); page.tsx `SELECT` extended for new columns; row-actions.tsx forwards them. Sidebar — new "Procurement" item under the Delivery group between header and Inventory.

  **Verification.** `npx tsc --noEmit` clean (one round of fixes — Supabase nested-select returned-as-array issue resolved with a 3-line `pickOne<T>()` helper). Dev server compiles `/procurement`, `/procurement/orders`, `/procurement/orders/new`, `/admin/vendors` cleanly in 535-1283ms each; all return 307 to /login for unauthenticated curl as expected. Both migrations applied via `supabase db push` against the linked remote; policy-seed NOTICEs confirmed for both vyara-tiles + raj-avinsys.

  **Deferred (intentional, recorded in respective Blueprint rows):**
  - P1β: GRN consumer UI (server actions + screens; schema lives in 0054 ready for it), RTV, PO PDF + WhatsApp/email send, open-PO read-model with by-vendor/by-category breakdowns, audit-log emission via `activity` for PO lifecycle events.
  - P2: vendor bills, 3-way match, AP ageing dashboard (native or Tally read-through), MSME 45-day compliance (FIN-020), GST ITC book-side ledger, `procurement.ap_master` adapter (PLAT-028).
  - P3: payment scheduling, TDS auto-classification, NEFT/RTGS export, Form 16A, MSME-1.
  - P4: PR/Indent + RFQ + Comparative Statement.
  - P5: GSTR-2B reconciliation, e-invoice IRN validation, e-way bill capture on GRN.
  - P6: Job Work + ITC-04, Blanket PO + Rate Contract + Release Orders, Import procurement (BoE + FX + customs), vendor performance scorecard, negotiation-savings tracker.

  **Tally vs Native AP — architectural call recorded.** Default is Tally-mode for both Vyara + Raj; CRMOS owns PO + GRN as the *operational* layer and Tally remains AP master (vendor bills + payments + tax filings + bank). Toggling to native-mode is a per-tenant flag (PLAT-028) — no code fork. This matches Constitution Principle #5 ("own the commercial + operational layer; integrate the rest") and means a customer who already runs Tally for ₹100cr+ AR can adopt CRMOS procurement without ripping out their accounting. The native-mode wiring (full vendor-bill + AP ledger UI in CRMOS) is one Sprint of work in P2 when a customer asks; the architecture is ready.

  **What this means for Raj:** the procurement story you'd pitch is now real, not a slide. Raj raises POs in CRMOS for their EPC + panel manufacturing flows (RA-PO-{yyyy}-{nnnn}), the IGST/CGST split happens automatically based on vendor location vs site warehouse, approvals route through the seeded ₹5L / ₹25L thresholds, and goods receipt + vendor billing remain in Tally where their accountant already lives — until they're ready to move it natively.

### Raj demo Phases 2 + 3 + 4 + 5a + 6 — ALL SHIPPED OVERNIGHT (490ad67 · 206d9d9 · 850d4ad · a62a06f · 4767b98)
- **Tracks:** CS-001 (✅), CS-009 (✅), cross-industry-by-configuration principle (live test); 8 migrations (0045–0051); 4 integration test scripts; 5 server-action files
- **Capability:** Cross-cutting (Customer Success + Platform fixes + AI prompt refactors)
- **Tier:** Must-have post-C#2 (CS-001) · Nice-have (CS-009)
- **Status change:** CS-001 📋 → ✅; CS-009 📋 → ✅; Constitution v3 cross-industry-by-config principle empirically validated on first non-trivial test
- **Notes:** User requested overnight autonomous build of Phases 2–6 of the Raj demo plan. Per CLAUDE.md "be careful with shared-state actions" + transparent-about-limits, surfaced upfront that real E2E browser walks weren't possible without Playwright/Puppeteer (not in env); offered vitest unit tests + service-role+anon-key integration scripts + curl page smokes as the testing layer; user accepted Option C ("all phases"). Phase commits + summaries:

  **Phase 2 (490ad67) — Mock data + cross-tenant view fix.** 64 mock rows for Raj (5 firms in chemicals/pharma/energy/infra, 12 contacts, 8 electrical products, 4 projects spanning both EPC + Panel pipelines, 4 quotations with varied statuses, 3 sales orders, 1 advance invoice). Migration 0046 extended project.segment CHECK to admit `'epc_project'` + `'panel_order'`. **Migration 0047 — CRITICAL security fix:** discovered during integration test that `invoice_ageing_v` + `dealer_ledger_v` views were leaking cross-tenant data — Raj admin could SELECT Vyara invoices through the view. Root cause: PG views run with OWNER privileges by default; the postgres superuser owner has BYPASSRLS. Fix: `ALTER VIEW … SET (security_invoker = true)` (PG 15+ feature) forces RLS evaluation as the calling user. Bug existed since Slice 2 (migration 0006); the Raj demo surfaced it exactly as the cross-industry rehearsal was supposed to. 26/26 integration assertions pass post-fix.

  **Phase 3 (206d9d9) — CS-001 minimum-viable complaint module.** Migration 0048 ships severity_master + complaint_type_master + complaint_stage (7 stages: logged → triaged → assigned → in_progress → resolved → closed + rejected as terminal) + complaint + complaint_stage_history + activity trigger + 8 new activity types + ai_extraction.complaint_classification entity_kind. Migration 0049 follow-up — activity_type_master seeds for complaint_* (0048 added to CHECK but missed the master seeds; trigger from 0029 validates against master). `lib/actions/complaints.ts` ships 6 server actions (createComplaint, advanceComplaintStage, assignComplaint with auto-advance, recordComplaintResolution, closeComplaint, rejectComplaint, listComplaints). UI: `/complaints` list with KPI strip (total/open/closed/unassigned) + open + closed sections; `/complaints/[id]` detail with header card + linkage + resolution + stage-advance forms + history. New "Customer Success" sidebar group. 3 seeded complaints for Raj (Surat critical breakdown in_progress assigned, Adani billing dispute logged unassigned, L&T VFD vibration resolved+closed with realistic 6-step history). 13 unit tests + 11 integration tests pass. 9 architectural decisions documented in OVERNIGHT-NOTES.md with cost-to-flip for each.

  **Phase 4 (850d4ad) — CS-009 AMC contracts.** Migration 0050 ships amc_contract (5-state lifecycle: draft / active / expired / renewed / cancelled; visit_frequency enum monthly/quarterly/bi_annual/annual/custom; parent_contract_id for future renewals; source_sales_order_id linkage) + amc_visit_schedule (one row per scheduled visit, 5 statuses) + complaint.amc_contract_id FK + activity triggers + 7 new activity types. `lib/actions/amc.ts` ships 4 server actions including createAmcContract that auto-generates evenly-spaced visit schedule from frequency × period using new helper `computeScheduleDates`. UI: `/amc` list page only (detail page deferred). 2 active AMC contracts seeded for Raj (Surat monthly ₹12L with 3 done + 9 scheduled; L&T quarterly ₹6L all scheduled for future August-2026 start), 16 visit_schedule rows total. Surat complaint #1 linked to Surat AMC contract demonstrating cross-module linkage. 7 unit + 11 integration tests pass.

  **Phase 5a (a62a06f) — Drawing-approval gate (data + read-only helper).** Seeded 2 gate_requirement rows (one per Raj pipeline template: epc_project drawings_approved + panel_order drawings_approved, both requiring drawing_approval_pack document). `lib/gates.ts` ships read-only `evaluateGatesForProject` + `evaluateGatesForStage` returning `{ id, label, kind, required, satisfied }` per gate. 6 unit tests pass. **Blocking enforcement on advanceProjectStage deliberately deferred** — would need careful integration with the existing project advance code path; recorded in OVERNIGHT-NOTES for follow-up.

  **Phase 6 (4767b98) — Vyara-isms hunt.** Largest single fix: migration 0051 introduces `render_tenant_code(tenant_id, kind, seq)` DB helper + rewrites all 5 auto-number triggers (quotation, sales_order, invoice, complaint, amc_contract) to read `tenant.settings.codes.<kind>` with COALESCE fallback to VT-* default. Raj's tenant.settings extended with complaint + amc code templates. Empirically verified: insert Raj complaint without pre-filled number → RA-CMP-2026-0004 (matches RA-CMP-{yyyy}-{nnnn} template) instead of the Vyara-shaped VT-CMP-*. AI prompt fixes: dispatch-diary.ts (industry examples broadened beyond pavers/tiles), invoice-photo.ts (header changed from "building-materials manufacturer" to "Indian B2B operating system"), daily-digest.ts (header comment industry-neutral), visit-prep-brief.ts (added AMC example, softened paving-stage specific phrasing). Page metadata fixes: layout.tsx description + login.tsx placeholder + login subtitle. Vyara-isms remaining (deferred + documented): is_paving_stage flag generalisation, next_code_sequence RPC extension for new kinds, per-page copy sweep across 30+ files.

  **Verification across all 5 phases:** 205 vitest tests pass (was 179 pre-overnight — +26 new). 4 integration test scripts (test-raj-mock-data, test-raj-complaints, test-raj-amc — total 48 assertions all green). tsc clean throughout. Every commit gate enforced before move-to-next. **The "Walked?" gap remains open** — I can render pages via curl + verify DB via service-role + dev-log read, but cannot click buttons in a real browser or visually inspect layouts. User morning walk through /demo → Raj sign-in → /complaints → /amc → /projects → sign-back-into-Vyara is the human validation no script substitutes for. **Time-vs-estimate:** original ~3-week plan (3 days/phase × 5 phases) compressed to one overnight pass because the audit pattern shrunk each phase substantially — most pieces (relationship_type_master vocabulary, visit_purpose system seeds, attachment infrastructure, approval engine, type masters, RLS patterns) already existed and just needed wiring.

  **Open questions for the morning** (also in OVERNIGHT-NOTES §"Open questions for you"): complaint state machine shape for Raj's actual motion · AMC visit frequency enum sufficiency · drawing-approval gate as blocking or read-only · code prefix preferences (RA-CMP vs alternatives) · AMC detail page priority.

## 2026-06-22

### Raj demo Phase 1 — tenant provisioned + pipelines seeded + /demo landing page (f2bf8ff)
- **Tracks:** governance (Raj demo build, not a Blueprint Status Tracker row — onboarding rehearsal); FLD-009 (new system visit_purpose codes); cross-industry-by-configuration principle test
- **Capability:** Cross-cutting (Platform + Relationship + Revenue + Field Ops touched via seeds)
- **Tier:** N/A (Raj demo, not a tracked Blueprint capability)
- **Status change:** Phase 1 of 6 done; Phases 2–6 still planned
- **Notes:** First cross-industry tenant successfully provisioned + seeded + signable-in. **Foundational audit findings** (Explore agent before code) shaped the design and were honest about what already existed:
  - NO `pipeline_template` table — stages hang directly off `tenant_id + segment` TEXT. Vyara uses `segment='architect'` for its 6-stage flow; Raj uses `segment='epc_project'` (18 rows) + `segment='panel_order'` (12 rows). The "two pipeline templates" decision lands as two segment values, not a new table.
  - All 3 relationship_types I had originally planned for Raj (industrial_buyer / epc_consultant / oem_partner) **already exist as system rows** in `relationship_type_master` from migration 0031 (`customer`, `consultant`, `partner`, `vendor`). **Zero new relationship_type seeds needed for Raj.** Cross-industry vocabulary turned out to already cover EPC.
  - Of 6 originally-planned visit_purpose codes for Raj, only 2 (`drawing_review_meeting`, `fat_witness`) were genuinely new — the other 4 (commissioning, amc_visit, installation, handover-as-`handover`, breakdown as `breakdown_response`) were already in migration 0032's seed. New ones land as SYSTEM rows (tenant_id NULL) since they benefit any future EPC/electrical/HVAC tenant per the cross-industry principle.
  - `is_paving_stage` flag is fully Vyara-specific (drives the Slice-1 paving-followup Inngest hero). Raj has no stage with `is_paving_stage=true` — Inngest job will silently no-op for Raj. Generalising to a per-tenant `is_hero_stage` with a tenant-configurable label is a Phase 6 decision (Vyara-isms hunt), not Phase 1.
  - Existing system masters already cover Raj's needs for: relationship_type (12 system rows cover EPC vocabulary), task_type (17 system seeds), activity_type (24 system seeds), most visit_purpose. The platform claim *"configuration covers most industry variation"* held up empirically — first cross-industry test confirms it.

  **Files shipped:**
  - `supabase/migrations/0045_raj_demo_visit_purposes.sql` — 2 new SYSTEM visit_purpose rows (tenant_id NULL = visible to all tenants). Applied to remote via `supabase db push`.
  - `scripts/onboard-tenant-config.raj.example.json` (committed) + `scripts/onboard-tenant-config.raj.json` (gitignored — holds the admin password). Codes prefix `RA-` (RA-QT/RA-SO/RA-INV/RA-DC/RA-LD); `enable_dealer_portal=false` (EPC sells direct to industrial customers, no dealer channel); admin email `admin@rajavinsys.example` / password `RajDemo@1234` (matches `/demo` page hardcode).
  - `scripts/seed-raj-pipeline.ts` — Raj-specific pipeline stage seed. Looks up `raj-avinsys` tenant by slug (separation of concerns from `onboard-tenant.ts`); idempotent via delete-then-insert (PostgREST `.upsert()` couldn't infer the partial unique index on `(tenant_id, segment, stage_key) WHERE tenant_id IS NOT NULL AND deleted_at IS NULL` — partial-index inference is conservative). 30 rows inserted (18 EPC + 12 Panel).
  - `app/demo/page.tsx` — public landing page (no auth required). Two cards (Vyara Tiles, Raj Avinsys) with inline credentials shown for transparency. Each card has a `<form action={demoSignIn}>` with hidden email/password inputs.
  - `app/demo/actions.ts` — dedicated `demoSignIn(formData): Promise<void>` server action (existing `signIn` returns `{error}` for inline display which doesn't satisfy React's form-action-prop `Promise<void>` shape). Always redirects (success → /dashboard; failure → /demo?error=...).

  **Runtime hiccups + fixes** (recorded for future onboarding):
  - First run of `onboard-tenant.ts` blew up on `_comment_features` key inside the features block — the Zod schema's `.passthrough()` let the string value through and tried to UPSERT it as a `tenant_feature` row. Fixed by stripping `_comment*` keys from both example + raj configs. Hardening the script to filter `_`-prefixed keys at runtime is a deferred follow-up.
  - First run of `seed-raj-pipeline.ts` failed with *"no unique or exclusion constraint matching the ON CONFLICT specification"* — PostgREST `.upsert()` couldn't infer the partial unique index. Switched to delete-then-insert (safe because all rows are tenant-scoped to Raj only).
  - `tsx` doesn't auto-load `.env.local` — needs `--env-file=.env.local` flag. Worth adding to `scripts/README.md`.

  **Verification (service-role + anon-key test script):**
  - Raj admin signs in via public anon auth flow ✓
  - 37 pipeline_stage rows visible to signed-in Raj admin (30 Raj-scoped + 7 system inheritances from older migrations)
  - 18 EPC stages + 12 Panel stages confirmed
  - New visit_purpose system codes visible to Raj ✓
  - 10 feature flags applied (`enable_dealer_portal=false`, rest `true`) ✓

  **Walked in browser:** user confirmed Vyara experience unchanged + Raj sign-in works. No Vyara-isms flagged yet (the surface is mostly empty for Raj until Phase 2 mock data lands; deeper hunt happens after data is seeded).

  **Effort:** ~3 days estimate → ~3 hours actual. Most of the savings came from the audit revealing that existing system masters already cover Raj's vocabulary. **Phase 2 next (~3 days):** mock data — 5 firms (chemicals/pharma/energy/infra), 2 in-flight EPC projects at different stages, 1 panel order, quotations + 1 advance invoice. Walks the platform thesis with real-looking data.

### Constitution v2 → v3 amendment · cross-industry positioning · Raj demo plan locked (ca5f945)
- **Tracks:** governance (Constitution + CLAUDE.md + Blueprint Last-updated + memory)
- **Capability:** Cross-cutting / governance
- **Tier:** N/A (governance)
- **Status change:** "Year-1 success = onboard a similar Tier-1/Tier-2 building-materials maker in 8 weeks" → "Year-1 success = onboard a customer in a different industry (Raj Avinsys, electrical EPC) in 8 weeks"
- **Notes:** Two strategic decisions landed today, one drove the other.

  **(1) The Constitution had been stale.** Blueprint v3 (`docs/PRODUCT-BLUEPRINT-v3.md` §0.1–§0.4) was already shaped horizontally — "modular Business Operating System for manufacturing, contracting, distribution, and service companies; industry behaviour from configuration + masters + activity types; 8 supported industries share one architecture." Constitution v2 still said "vertical SaaS for made-to-order building-materials manufacturers" with §5 explicitly excluding RMC / Steel / Furniture / Paint / Chemical and §10 deferring cross-industry expansion as "not a year-1 design constraint." Per CLAUDE.md's tiebreaker rule (*"Constitution wins on principles; Blueprint wins on capability partitioning"*) the two documents could co-exist, but only because nobody had tested the friction with a real cross-industry customer.

  **(2) Pitching Raj Avinsys Pvt. Ltd. forced the recognition.** Raj is Gujarat's "premier electrical contracting company" (since 2004) running three motions: EPC project work (industrial customers — chemicals/pharma/energy/infra), panel manufacturing (MCC/PCC/PDB/APFC/PLC built-to-order), and AMC + breakdown maintenance ("73% retention" their headline metric). Honest research surfaced that the architecture *does* fit Raj — 6 of 8 capabilities map cleanly to their motions; the gaps are CS-001 complaints (unbuilt), CS-009 AMC contracts (unbuilt), drawing-approval gate (workflow extension), milestone-billing schedule (Finance extension), procurement tracking (Constitution §5 needed to broaden). User chose **Frame A** (cross-industry by design) over Frame B (one-off opportunistic): *"For us closing a customer based on their need and make the product adjust based on their requirement is a win."* That sentence IS the platform thesis stated plainly — recorded as a new feedback memory `feedback-cross-industry-by-configuration` so it doesn't drift.

  **Amendment scope (surgical, not a rewrite):**
  - `docs/CONSTITUTION.md` title bumped v2 → v3; top paragraph rewritten (positioning); year-1 success criterion rewritten (Raj named as first cross-industry target); v3 amendment note added at top documenting why + when; Principle #5 rewritten (in/out-of-scope language broadened — procurement IN for industries that depend on it; RMC-shape still requires deliberate cost decision; "Out-of-vertical" language replaced with "fundamentally different operational shapes"); Principle #10 rewritten (cross-industry expansion **is** a year-1 design constraint as of 2026-06-22; new abstractions must ask "does this work for an electrical-EPC tenant too?"); Current build section refreshed (Vyara Tiles build mature through Slice 4 + Sprint 1 + INT-014 Slices 1+2+3+3.1+4; INT-014 Slice 5 dropped on 2026-06-21; now in Raj demo build); Principles #0–#11 unchanged (always industry-neutral, only #5 and #10 had building-materials-specific language).
  - `CLAUDE.md` preamble: top tagline rewritten to "modular Business Operating System"; year-1 metric rewritten with Raj named; doc reference bumped to (v3); the "Slice 1 + Slice 2 are complete..." stale paragraph removed and replaced with current state; Platform discipline test now asks "does this work for an electrical-EPC tenant too?"; Foundational audit Q7 references Constitution v3 + the Raj demo tenant as the live regression test; Current step section completely rewritten to record Raj demo plan (~3 weeks across 5 phases: provision tenant + masters → mock data → CS-001 → CS-009 → drawing-approval + milestone billing). Sprint 2 queue updated.
  - `docs/PRODUCT-BLUEPRINT-v3.md` Last-updated line records the amendment + Raj plan; no §11 row changes (governance change, not a capability change).
  - `docs/BUILD-LOG.md` this entry.
  - `MEMORY.md` indexes new feedback memory `feedback-cross-industry-by-configuration`; `project-vyara-os.md` refreshed (positioning at top; build status reflecting current state); `project-current-state.md` snapshot reflects the amendment + Raj demo phasing.

  **The Raj demo doubles as the Customer-#2 onboarding rehearsal.** Same code path a real second customer would take. The first time we flip to the Raj tenant, Vyara-isms in copy / AI prompts / seed data will surface; each surfaced item is a Customer-#2 readiness gap fixed before a real customer hits it. Predicted surface area (recorded in `project-current-state` for the next session): AI prompts referencing "manufacturing" / "Surat" / "tiles"; dashboard / empty-state copy; the Slice-1 `paving_stage` hero is fully Vyara-specific and likely needs to generalize to a per-tenant "hero stage"; dealer module needs feature-flag hidden for Raj (PLAT-004 already supports this); field_activity_type seeds need broadening.

  **No code changes in this commit.** Docs-only. tsc / dev-server / runtime smoke unchanged. The Raj demo build begins as Phase 1 (provision tenant + Raj-shaped masters) in a separate commit after this one lands.

## 2026-06-21

### Owner Dashboard — INT-014 Slice 5 dropped after build-then-revert (f4e87d7)
- **Tracks:** INT-014 (✅ final at Slices 1+2+3+3.1+4); INT-009 (drop sharpens its mandate)
- **Capability:** Intelligence
- **Tier:** Should-have (slice originally planned; now dropped)
- **Status change:** "Slice 5 = drill-down filters + Quick Actions + saved views" → ❌ Slice 5 dropped, subsumed by INT-009
- **Notes:** Built Slice 5.1 (drill-down filters: territory / role / rep, URL-param-driven, applied to people-aware sections only — Top reps · Today's field · Roster · Scorecards; honest dashed scope hint when filters active; `OwnerFilters` + `FilterScope` types extending `getOwnerOverview`; `allowedRepIds` Set hoisted into Section 9; new `owner-filter-bar.tsx` client component). Got it to a working state in the working tree (`tsc --noEmit` clean, `/owner` compiled in 2.8s with 1843 modules, smoke 307 for unauthenticated curl on both bare and filtered URLs). **Before commit, user pushed back:** *"I feel the filters are not required.. the chat would cover this part so lets drop the slice 5?"* Honest agreement — the conversational agent (INT-009, lifted from 💭 to 📋 in Slice 3.1) is the stronger drill-down path on a twice-a-day executive surface: filters force the owner to *operate* the dashboard (poke-around motion), chat lets them *interrogate* it (specific-answer motion). The trimmed brief's action chips (Slice 3.1) already cover the Quick-Actions need (5.2). Saved views (5.3) only matter if filters exist, so they fall away too. **Trade-off acknowledged:** the page loses the "pin the whole view to one territory" affordance — that becomes a chat turn instead of URL state. For an exec surface read twice a day that's the right call; would be wrong for a dashboard people live in 8 hours a day. **Revert executed in the working tree:** `lib/read-models/owner-overview.ts` — `OwnerFilters` + `FilterScope` types removed; `getOwnerOverview(period)` signature restored; the filter normalisation block (territoryFilter / roleFilter / repFilter / anyFilterActive) removed; `fieldReps` IIFE wrapper unwrapped back to direct query (no narrowing); `allowedRepIds` Set + `inAllowed()` helper removed from Section 9; Section 9 quote-attribution loops restored (no `anyFilterActive` gate); today's-expense query select restored (was `user_id, amount, status` → back to `amount, status`); Section 11 + 12 + 13 rollups restored to tenant-wide; `filter_scope: FilterScope` field removed from `OwnerOverview`; return statement restored. `app/(app)/owner/owner-filter-bar.tsx` — deleted. `app/(app)/owner/page.tsx` — `parseFilters` helper removed; searchParams type narrowed back to `{ period?: string }`; parallel `allFieldReps` fetch removed; `repOptions` + `territoryOptions` derivations removed; filter bar render + dashed scope hint removed; `OwnerFilterBar` + `Filter` icon + `OwnerFilters` + `RepOption` imports removed; header comment + footer copy rewritten to document the drop decision (not pretend the slice never existed). **Smoke after revert:** `tsc --noEmit` clean; `/owner` back to 307 in 22ms; remaining "Slice 5" mentions in shipped code are intentional documentation of the drop decision in the page header / page footer / read-model header (so future contributors don't accidentally rebuild what was decided against). **Drop sharpens INT-009's mandate** — chat is no longer a "natural complement to the brief"; it's the ONLY drill-down path on /owner. Worth flagging in the INT-009 planning doc next time it's touched. **Lesson recorded as memory note** (see [[feedback-phased-builds]] / [[feedback-money-first-owner-view]] adjacency): even when the audit, sub-slicing, and code all hold up, the right answer can still be *"don't ship this"* — and that's faster to discover after building one slice end-to-end than after building all three. The phased-builds rule did its job: walking 5.1 before bundling 5.3 + 5.2 means the revert is ~3 hours of work, not ~3 days.

### Honest Blueprint correction — INT-015 added; FLD-023 stays ❌ (pending commit)
- **Tracks:** INT-015 (new, 💭 Considered)
- **Capability:** Intelligence
- **Tier:** Nice-have
- **Status change:** new row 💭 added; rep-scorecards gap-marker text corrected to point at INT-015 instead of pretending it was "saved for Slice 5"
- **Notes:** User asked whether the two gap markers on the Owner Dashboard rep scorecards (live GPS + visit attribution) were unbuilt or just deferred. Honest answer: (1) **FLD-023** live GPS is a documented `❌ Future / won't build` decision in §11.5 — privacy + battery + reps will turn it off; check-in stamps give ~90% of the value. Not a forgotten todo, an intentional Blueprint position. (2) **Visit → closed ₹ attribution was NOT in the Blueprint** at all. I described it as "saved for Slice 5" in my Slice 4 commit, which was sloppy — per the workflow rule in CLAUDE.md ("If no item exists for what you're about to build, stop and add it first"), I should have added it as a tracked Blueprint item before describing it as deferred. **Correction shipped:** new `INT-015` row added to §11.8 (Intelligence) with nice-have tier and 💭 Considered status; the rep-scorecards.tsx gap marker now references INT-015 explicitly and acknowledges the attribution rule (last-visit-before-win vs all-visits-credited vs time-decay) as an open design decision before any build. Read-model header comment updated for the same fix. **No feature code, no schema changes — purely a documentation honesty correction.** Build decision still open: do we lift INT-015 to 📋 + build in Slice 5, or keep it 💭 and finish drill-downs / filters / Quick Actions first?

### Owner Dashboard — INT-014 Slice 4 · Field + People (227d24d)
- **Tracks:** INT-014 (Slices 1+2+3+3.1+4 ✅)
- **Capability:** Intelligence (cross-capability reads: Field Operations, Finance, Platform)
- **Tier:** Should-have
- **Status change:** ✅ Slices 1+2+3+3.1 → ✅ Slices 1+2+3+3.1+4
- **Notes:** Three new sections wired between Operations (§10) and Attention Centre (which still sits last so the page ends on the ranked action list). **Foundational audit before code:** `field_attendance` has per-user-per-day status (on_duty/wfh/leave/holiday) + check_in/out + total_km + reimbursement; `field_visit` has user_id + visit_outcome_id + location_label + state + visited_at; `expense` has user_id + amount + status + expense_date; `user_profile.role` CHECK IN ('admin','manager','sales_engineer','dealer') — field-eligible filter = role IN ('sales_engineer','manager'). RLS on field_attendance allows admin/manager to see all rows so the owner view works without surgery. Two honest gaps surfaced as visible markers (per Constitution Principle #11): live GPS → FLD-023 (already ❌ "won't build" in Blueprint — privacy + battery); visit → closed-₹ attribution → no FK from field_visit to quotation, saved for Slice 5 because the traversal (lead.won_at via visit.lead_id, project terminal stage via visit.project_id, then quote → invoice chain) is its own slice of work. **Files shipped:** `lib/read-models/owner-overview.ts` — 3 new types (`FieldToday`, `RosterEntry` + `RosterStatus`, `RepScorecard`), 6 new queries (field-eligible reps, today's attendance, today's visits, today's expenses, period attendance rollup, period visits rollup, period expenses rollup — totalling 7 actually counting the field_reps query; both attendance + visits queries reused for today and period as separate Promise.all slots so the period selector drives scorecards without a re-query). Roster sort is statuses (on_duty first, then wfh, leave, holiday, no_record) then within on_duty by check-in time (earlier first). Today's field activity is intentionally NOT period-coupled — the owner reading at 11am wants now-state not a 30-day average; the period selector drives §13 scorecards. Top field rep computed off `rep_scorecards[0]` (the same data the user sees). `facts` extended with 3 new fields: `on_duty_now_count`, `visits_completed_today`, `top_field_rep_label`. **3 new components** under `app/(app)/owner/`: `field-today.tsx` (4-card status strip + 3-card activity strip + link to /field/team); `team-roster.tsx` (list with status dot + role chip + check-in time/location/visits inline + status badge on the right + deep-link to /field/team/[userId]); `rep-scorecards.tsx` (2-card layout: top-5 list with trophy/award icons for ranks 1–3 + completion-% tone chip; companion card with 2 dashed gap markers). All reuse `formatMoney` (Indian short) + tabular-nums + lucide + status-never-color-only pattern. **Page wiring** in `page.tsx` — 3 new section blocks inserted after Operations; footer updated to acknowledge Slices 1+2+3+4 and the FLD-023 / attribution gaps. **Smoke test:** `npx tsc --noEmit` clean. `/owner` compiles in 191ms (Fast Refresh — full build was 1832 modules). 307 to /login expected for unauthenticated curl. **No migrations** in this slice. **Slice 5 planned:** drill-down filters per section (territory / role overrides), Quick Actions, saved views, possibly visit→closed-₹ attribution.

### Owner Dashboard — INT-014 Slice 3.1 · AI brief redesign (6efafd5)
- **Tracks:** INT-014 (Slices 1+2+3+3.1 ✅), INT-009 (lifted 💭 → 📋)
- **Capability:** Intelligence
- **Tier:** Should-have
- **Status change:** brief schema redesign + INT-009 promoted from Considered to Planned
- **Notes:** User feedback after walking Slice 3 in the browser: "AI insights right now is too text heavy, very hard to focus on anything." The screenshot showed why — the existing brief was 1 headline + 9 bullets averaging 27 words = ~250 words in 3 columns. Three options offered (3-chip, tighter sections, headline-only); user picked the 3-chip option. **Schema change** (`lib/ai/prompts/owner-brief.ts`): removed `top_opportunities[]`, `top_risks[]`, `recommendations[]`; added `actions[]` (max 3) where each action = `{ label, target, search }`. `target` is an enum (collections/quotes/projects/leads/tasks/approvals/firms) — the page the user will actually act on. `search` is optional substring the target page can pre-filter by (firm name or invoice number). Prompt v3 → v4 with explicit good/bad chip examples ("Call Surat Muni · ₹9.9L · 85d overdue" GOOD vs "Follow up on collections" BAD); system prompt rewritten to demand verb-first ≤10-word chips and forbid duplicating the headline in chip text. **Component swap** (`app/(app)/owner/owner-brief-card.tsx`): dropped the 3-column grid + the `BriefList` sub-component; new layout = severity-icon + title + chip + freshness on one row, headline (larger, weight-medium) below, then a "What to do today →" label + a flex-wrap row of `<ActionChip>` Link components. Each chip computes `/<target>?q=<search>` (pages that don't support `q` ignore it gracefully). Skeleton also updated to match new shape. **Cache invalidation:** the cache key already includes prompt version (`inline_text:owner_brief:<tenant>:owner_brief.v4`) so v3 cached briefs auto-invalidate on next read; no DB sweep needed. **INT-009 lifted from 💭 Considered to 📋 Planned** in §11 — the conversational agent is now scheduled as the natural "tell me more" companion to the trimmed brief. Pattern locked: tool-use agent wrapping read-models, NOT raw LLM-to-SQL; read-only v1; mandatory "I don't have that" path; cache by `(tenant, normalised_query)`. **Smoke test:** `npx tsc --noEmit` clean. `/owner` recompiled in 433ms (1805 modules — same as Slice 3, no module count change since one component shrunk and another didn't grow). 307 to /login expected for unauthenticated curl. **No migrations, no read-model changes** in this slice — purely AI-surface refactor.

### Owner Dashboard — INT-014 Slice 3 · Revenue + Ops (887e1a2)
- **Tracks:** INT-014 (Slices 1+2+3 ✅)
- **Capability:** Intelligence (cross-capability reads: Revenue, Delivery, Platform)
- **Tier:** Should-have
- **Status change:** ✅ Slices 1+2 → ✅ Slices 1+2+3
- **Notes:** Four new sections added between PTP coverage and the Attention Centre, so the full page now reads: Brief → Health KPIs → § Ageing → § Debtors → § Cash → § PTP → § Funnel → § Win rate → § Top reps → § Operations → Attention Centre. **Foundational audit before code:** quotation has `status` CHECK enum (draft/sent/revised/accepted/rejected/expired — note the actual closure verbs are accepted/rejected, NOT won/lost) + `sent_at` + `accepted_at` (no `rejected_at`, so rejected-in-period approximated via `updated_at` window — flagged but workable for win-rate denominator). lead has `won_at`, `lost_at`, `lost_reason_id`, `created_at`. dispatch has `scheduled_at`/`dispatched_at`/`delivered_at` but NO `expected_delivery_at` → on-time % surfaced as honest gap marker → DEL-007. stock_location has NO `safety_stock`/`reorder_level` → stock-at-risk surfaced as honest gap marker (no Blueprint item yet — discoverable for future). `lead_loss_reason` master exists per-tenant for label resolution. **Files shipped:** `lib/read-models/owner-overview.ts` — 4 new types (`RevenueFunnel`, `WinRateCycle`, `TopRep`, `Operations`), 11 new queries to Promise.all (open leads head, won/lost leads in period, sent/accepted/rejected quotes in period with created_by + sent_at + accepted_at for cycle calc, dispatch_stage master, dispatches/delivered/in-transit, lead_loss_reason master). A 12th new query (user_profile rep names) runs after the Promise.all once rep IDs are known — same pattern as Slice 1's buyer-name fetch. Funnel conversions can exceed 100% on short windows when wins predate the window — we surface that rather than capping (calibration honesty). Cycle calcs use defensive `>=0` guard. `facts` block extended with 10 new fields including a citation-ready `top_rep_label` and `top_loss_reason`. **4 new components** under `app/(app)/owner/`: `revenue-funnel.tsx` (vertical 4-stage bars with proportional widths + conversion-% chips between rows, click any stage → underlying list); `win-rate.tsx` (headline % with Strong/Average/Below-par chip + 3-stat sub-strip (cycle / lost ₹ / won ₹) + top-3 loss-reason chips + amber "leads closed without reason" hygiene flag rendering only when non-zero); `top-reps.tsx` (top 5 list with trophy/award icons for ranks 1–3, personal win-rate inline); `operations.tsx` (2-card layout: live ops card with dispatch counts + in-transit + delivered + avg cycle + by-stage chips; gaps card with on-time % → DEL-007 chip + stock-at-risk reason). All four reuse the same `formatMoney` (Indian short format) + tabular-nums + lucide + status-never-color-only pattern from Slices 1+2. **Page wiring** in `page.tsx` — 4 new section blocks inserted after PTP coverage; footer copy updated to acknowledge Slices 1+2+3 and list the 5 gap markers (CS-001, DEL-007, REL-016, FIN-014, safety_stock). **AI brief context extended** (`lib/actions/owner-brief.ts`) with a `revenue_depth` block (funnel stages + conversions + win rate + accepted/rejected ₹ + top 3 loss reasons + top 3 reps with personal win rate + ops snapshot). System prompt v2 → v3 with cache-key versioning (cache key still includes prompt version so v2 cached briefs auto-invalidate). **Smoke test:** `npx tsc --noEmit` clean across all changes. `next dev` boots in 1.5s; `/owner` compiles in 1.9s (1805 modules — Slice 2 was 1808; -3 modules makes sense, some lucide icons reused across slices). 307 to `/login` for unauthenticated curl expected. **No migrations** in this slice. **Slices 4–5 planned:** S4 Field + People (rep scorecards, attendance rollup, who's on duty right now), S5 drill-down filters + Quick Actions + saved views.

### Owner Dashboard — INT-014 Slice 2 · Finance depth (d702fcc)
- **Tracks:** INT-014 (Slices 1+2 ✅)
- **Capability:** Intelligence (cross-capability reads: Finance, Relationship)
- **Tier:** Should-have
- **Status change:** 🚧 Slice 1 → ✅ Slices 1+2
- **Notes:** Reorders the Blueprint plan per "money first" executive-surface feedback (saved previous session): Finance depth lands before Revenue+Ops (was Blueprint's S3). Four new sections inserted between Business Health and Attention Centre, so the page now reads: Brief → Health KPIs → § Ageing → § Debtors → § Cash → § PTP → Attention Centre. The ranked Attention Centre intentionally stays last — money depth is "context for the day," ranked action list is "what to do next." **Foundational audit before code:** `invoice_ageing_v`, `receipt` (received_at + amount + payment_mode), `promise_to_pay` (open + dishonoured), `firm` for debtor names — all already exist. Two honest gaps surfaced: ageing bucket boundaries are hardcoded in the view (Customer-#2 readiness gap, pre-existing — not in scope to refactor); cash OUTflow needs an AP / expense-payment ledger that doesn't exist (FIN-014). Both rendered as visible gap markers, not silently absorbed. **Files shipped:** `lib/read-models/owner-overview.ts` — 4 new types (`Ageing` / `TopDebtor` / `CashMovement` / `PtpCoverage`), 2 new queries (receipts in 30+30d window w/ `payment_mode` + `received_at` for mode split + best-day; `promise_to_pay` open + dishonoured-30d), buyer-name resolution merged for the overdue + debtor sets in one `.in('id', buyerIds)` (no N+1, no extra round trip). Ageing bucket rollup and top-10 debtor groupby computed in-memory from the existing `ageingRows` fetch — zero extra queries for those two sections. Top-debtor `oldest_invoice_label` picks the worst-outstanding invoice per firm for citation. Cash movement uses a FIXED 30d window (not period-coupled) so the section is stable across the period selector — same reasoning as DSO. PTP `coverage_pct` is honestly null when no overdue invoices exist (rather than misleading 100%). `facts` block extended with `top_debtor_label / receipts_30d / receipts_prev_30d / ptp_total_promised / ptp_due_this_week / ptp_overdue_with_promise / ptp_overdue_without_promise` so the AI brief has concrete signals. **4 new components** under `app/(app)/owner/`: `finance-ageing.tsx` (horizontal stacked bar + 4-card grid with bucket icon + ₹ + count + %; each bucket clicks through to `/collections?bucket=X` matching the existing filter contract); `finance-debtors.tsx` (top 10 list with severity-colored days-late chip + worst-invoice citation, deep-links to Customer 360); `finance-cash-movement.tsx` (2-card layout: cash IN with mode split + best day + delta-chip; cash OUT rendered as honest gap marker w/ FIN-014 chip); `finance-ptp-coverage.tsx` (headline coverage % with tone chip Strong/Patchy/Thin + 3-stat sub-strip + dishonoured-30d flag rendered only when non-zero). All four components use the same `formatMoney` (Indian short format ₹L/cr), `tabular-nums`, lucide icons, status-never-color-only pattern as Slice 1. **Page wiring** in `page.tsx` — 4 new sections + reordered Attention Centre to the bottom + footer text updated to acknowledge Slices 1+2. **AI brief context extended** (`lib/actions/owner-brief.ts`) with a `receivables_depth` block (top-3 debtors, ageing buckets, PTP coverage, cash-in 30d). System prompt updated to reference the block and demand concrete debtor/PTP citations; prompt version bumped `owner_brief.v1` → `owner_brief.v2`; cache key now includes prompt version (`inline_text:owner_brief:<tenant>:<version>`) so v1 cached briefs naturally invalidate on next read without a DB sweep. **Smoke test:** `npx tsc --noEmit` clean across all changes. `next dev` boots in 1.5s; `/owner` compiles in 3s (1808 modules — Slice 1 was 1772; +36 from 4 new section components + 4 new lucide icon imports + 2 brief edits). 307 to `/login` for unauthenticated curl is expected. **No migrations** in this slice. **Slices 3–5 planned:** S3 Revenue+Ops (pipeline funnel, win-rate, top reps, dispatch on-time%), S4 Field+People (rep scorecards, attendance rollup), S5 drill-down filters + Quick Actions + saved views.

## 2026-06-20

### Owner Dashboard — INT-014 Slice 1 (8ae1175)
- **Tracks:** INT-014 (✅ Slice 1, 🚧 ongoing)
- **Capability:** Intelligence (with reads across Revenue, Finance, Relationship, Platform)
- **Tier:** Should-have
- **Status change:** new row 🚧 Slice 1
- **Notes:** Audit before code (per `feedback-foundational-audit.md`): three parallel Explore agents catalogued the existing intelligence stack (daily-digest engine, 4 read-models, 7 chip KPIs per firm, finance ageing buckets, field-team rollups, approvals queue, 10 AI prompts, `tabular-nums` everywhere) — finding ~60% of the spec already buildable with no schema work and identifying 11 honest data gaps (no chart lib, no date-range picker, no CS module, no dispatch SLA, no generic firm credit_limit, no pipeline probability, no org hierarchy, no visit planning, no territory/branch beyond `user_profile.territory`, no broadcast infra, no owner role). Three blocking decisions resolved with the user before code: (1) new `/owner` route + admin-only via `user_profile.role === 'admin'` check; (2) Slice 1 = Sections 1+2 only, walked end-to-end before continuing; (3) ship with empty-states for the gaps, no schema additions beyond the AI cache entity_kind. **Files shipped:** Migration 0044 (`ai_extraction.entity_kind` += `owner_brief`). `lib/read-models/owner-overview.ts` — 5th cross-capability assembler (after project-progress, customer-360, visit-detail, field-day). One Promise.all with 17 parallel reads: tenant, invoices×2 (current+prev period for revenue delta), receipts×2 (collections delta), sales_order×2 (orders delta), invoice_ageing_v (outstanding + worst-overdue list), open quotations (open pipeline), 30d billed (DSO denominator), 20 worst overdue invoices, 20 stalled high-value projects, all pending approvals, all overdue tasks, paving-stage projects (nested async IIFE: first fetches stage IDs then projects in those stages — PostgREST can't filter on a joined column), 50 cold leads, 50 stale sent quotes. Phase 2 (1 follow-up): bulk firm-name lookup for overdue invoice buyer names to avoid N+1. Returns shaped `BusinessHealth` (6 KPIs with per-period prev-period delta on the 3 period-sensitive ones; outstanding / open_pipeline / DSO point-in-time) + `AttentionItem[]` ranked by score (log10 of money × time-since), with 3 honest gap-marker rows that always sort to the bottom (`gap_complaint` → CS-001, `gap_dispatch_sla` → DEL-007, `gap_credit_exposure` → REL-016). `lib/ai/prompts/owner-brief.ts` — Zod schema (`health` + `headline` + `top_opportunities` ≤3 + `top_risks` ≤3 + `recommendations` ≤3, all bullets ≤22 words). System prompt is calibrated as "executive briefing voice of the business" — demands concrete `₹`/buyer-name/invoice-number citations, refuses generic CRM advice ("focus on customer retention"), uses Indian short-format `₹3.2L` / `₹2.3 cr`. `lib/actions/owner-brief.ts` — pulls context from `getOwnerOverview('week')` so the brief is provably consistent with the page; caches 6h in `ai_extraction` (shorter than firm-brief's 24h since business state shifts faster at owner level); admin-only enforcement. **UI:** `/owner/page.tsx` server component, `<Suspense>`-wraps the brief so the page paints fast while AI streams. `period-selector.tsx` URL-param-driven (today/week/month/quarter/year — defaults to month, no scrolling). `owner-kpi-strip.tsx` 6-card grid (md:grid-cols-3) with KPI + icon + DeltaChip (▲▼flat + percentage + green/red), each card is a `<Link>` to its capability page. `attention-centre.tsx` ranked rows with category-icon + severity-pill (critical/warning/info/gap, never color-only — every state has an icon AND label), money on right + count + drill arrow on hover. Gap rows render with dashed border + Blueprint ID chip. Empty-state ("All clear — rare, well done") for tenants with zero attention items. `owner-brief-card.tsx` async server component with three-column body (Opportunities · Risks · Recommendations). **Sidebar:** new `executive` group at top, gated to `roles: ['admin']` via a new role gate on `NavItem` (item with `roles` only renders for matching `userRole`); `userRole` was already plumbed in from the layout. **Reuse:** `Card size="sm"`, `Skeleton`, `Badge`, `cn`, `createClient`, `extractFromText`, `ai_extraction` cache key pattern (`inline_text:owner_brief:<tenant_id>`), `invoice_ageing_v`, the existing 6-KPI shape from `/finance`. **Smoke test:** dev server boots in 1.4s, `/owner` compiles in 1.98s (1772 modules), all sibling routes (`/dashboard`, `/firms`) still compile cleanly. `npx tsc --noEmit` clean across the new files. **Per Constitution Principle #11:** the gap markers are intentionally not dead code — they make missing data legible. **Slices 2–5 planned:** S2 Revenue+Operations · S3 Finance+Relationships · S4 Field+People · S5 drill-downs + filters + Quick Actions. **Migration 0044 must be applied to the remote DB** before the brief can write to `ai_extraction` with `entity_kind='owner_brief'` (until applied, the brief soft-fails with a discreet inline message and the rest of the page works).

### Customer 360 — Slice 2.4 · Collections tab (3189691)
- **Tracks:** REL-009 (still ✅ Partial)
- **Capability:** Relationship (read-through to Finance)
- **Tier:** Should-have
- **Status change:** ✅ Partial → ✅ Partial (extends)
- **Notes:** Collections tab shows payment-tracking state per invoice: stage badge (color from collection_stage master), overdue badge, outstanding vs billed, next_action_at. Links to /invoices/[id]. Collections agg reuses invoiceAggRows from Phase 1 — no extra query. Tab trigger shows overdue count in red. Slice 3 (Visits + AI insights) is next after morning walkthrough.

### Customer 360 — Slice 2.3 · Quotes tab (8796971)
- **Tracks:** REL-009 (still ✅ Partial)
- **Capability:** Relationship (read-through to Revenue)
- **Tier:** Should-have
- **Status change:** ✅ Partial → ✅ Partial (extends)
- **Notes:** Quotes tab: stats (total · open · value), card rows with quotation_number (mono), status badge (Won/Lost/Sent/Draft/Revised/Expired), project name link, created date, valid_until with amber warning for near-expiry. Links to /projects/[id] — no standalone /quotes/[id] page. No read-model change; Phase 2 quotes query already shipped in Slice 2.2 (b3f3231).

### Customer 360 — Slice 2.2 · Invoices tab (b3f3231)
- **Tracks:** REL-009 (still ✅ Partial)
- **Capability:** Relationship (read-through to Finance)
- **Tier:** Should-have
- **Status change:** ✅ Partial → ✅ Partial (extends)
- **Notes:** Read-model restructured to two-phase (Phase 1: 6 parallel queries; Phase 2: quotes + collections conditional on ID lists). Invoice tab: stats (total · overdue · outstanding), card rows with invoice_number/external_invoice_number (mono), status badge, invoice date, due date (red + alert icon when overdue), total + outstanding. Links to /invoices/[id]. Sensitive-column check: invoice.total is not masked; only quotation.discount_pct and project.order_value are masked per PLAT-007.

### Customer 360 — Slice 2.1 · Orders tab (44e3806)
- **Tracks:** REL-009 (still ✅ Partial)
- **Capability:** Relationship (read-through to Revenue)
- **Tier:** Should-have
- **Status change:** ✅ Partial → ✅ Partial (extends)
- **Notes:** First Slice 2 tab. Read-model extension follows the pattern locked in Slice 1.6: one limited query for the tab list + one lightweight aggregate (no joins, no limit) for totals. Orders queried by `sales_order.buyer_firm_id` direct (the cleanest path — `sales_order` has buyer_firm_id stored explicitly, no need to traverse projects). New shape: `orders: { items, total, showing, total_value, active_count }` with `active_count` computed from `pipeline_stage.is_terminal` (same heuristic as projects). New Customer360Order type carries order_number / value / order_date / expected_delivery_at / current_stage / project link. UI: tab between Projects and Contacts; stats line above the list shows total · active · total_value · "Showing X of Y" when truncated; card rows show order_number (mono font), stage badge, project name (link target), order date, expected delivery (if set), value right-aligned. Each row deep-links to `/orders/[id]`. Empty state copy explains how orders arrive. **Architectural payoff:** the page didn't need restructuring — adding the tab is `import` + `destructure` + `<TabsTrigger>` + `<TabsContent>`. Slice 2.2 (next tab) will follow the same pattern.

### Customer 360 — Slice 1.6 · Tab restructure + Contacts tab (821085d)
- **Tracks:** REL-009 (still ✅ Partial — structural pivot, not a new tier)
- **Capability:** Relationship
- **Tier:** Should-have
- **Status change:** ✅ Partial (Slice 1.5) → ✅ Partial (Slice 1.6 restructures)
- **Notes:** User feedback after walking Slice 1: "if a firm has 3 contacts, why does clicking 'View all' send me away to /contacts? show them here. And put tabs below the header so Slice 2 has somewhere to land." Right call. The page now has `<Tabs>` below the header: **Overview** (default) | **Projects** | **Contacts**. Header card narrows to identity (name, type, contact details, primary contact) — no more "View all N" link (the Contacts tab badge does that job). Overview tab carries a 4-card KPI strip (`projects.total`, `contact_count`, `kpis.total_estimated_value`, `kpis.last_touched_at`) + an AI insights placeholder (REL-011 destination — copy explains what's coming) + Notes section (renders only when firm.notes is set). Projects tab is verbatim what was below the card in Slice 1.5. Contacts tab is a new table showing every contact (capped at 100; "Primary" badge on row 0; tel:/mailto: links). **Read-model extension:** `contacts: Customer360Contact[]` (capped 100) added alongside `primary_contact` (which is now derived from `contacts[0]`); new `kpis` object with `total_estimated_value` + `active_project_count` (uses `pipeline_stage.is_terminal` to exclude won/lost) + `last_touched_at`. Two project queries now: one limited for the Projects list, one lightweight aggregate (no joins, no limit) for KPIs — keeps the page bounded as project count grows. **Architecturally the boundary held:** the page is still a dumb consumer of one assembled object. Slice 2 tabs (Quotes / Orders / Invoices / Collections) drop in by adding one query to the assembler + one `<TabsContent>` each.

### Customer 360 — Slice 1.5 · /firms discovery surface (810025d)
- **Tracks:** REL-009 (still ✅ Partial — extends the surface, doesn't change tier)
- **Capability:** Relationship
- **Tier:** Should-have
- **Status change:** ✅ Partial (Slice 1) → ✅ Partial (Slice 1.5 extends it)
- **Notes:** Single discovery page for every firm in the tenant — replaces the "you can only reach a firm via a project" constraint that Slice 1 closed with. `app/(app)/firms/page.tsx` (server) fetches all non-deleted firms + the `relationship_type_master` rows in parallel; `firms-client.tsx` is a single client component holding filter + search state. Filter dropdown is single-select, options are pulled from the master and tagged with per-tenant counts so the user sees which types have content without opening the menu. Search is client-side substring across name / city / phone / GSTIN (Vyara is well under 500 firms — server-side trgm becomes worthwhile around 5k+; deferred until then). Every row deep-links to `/customers/[firmId]` (Slice 1). Sidebar entry "Firms" sits between Leads and Contacts under Relationship (Firms = the org spine; Contacts = people in those orgs; ordering reflects the data hierarchy). Dealers continue to live at `/dealers` because they carry extra fields (tier, credit limit, code); a dealer is still findable here by filtering type=dealer, and clicks land on the same Customer 360 (not the dedicated dealer detail page — that asymmetry is intentional and can be revisited if it confuses anyone). Why no /firms list page existed before: there was never a daily-use case for "scan everyone" — discovery happened through Leads, Projects, or Contacts. Slice 1 (Customer 360) created the need: now that firms have a destination worth reaching, they need a discovery surface.

### Customer 360 — Slice 1 (9fc3b7e)
- **Tracks:** REL-009 (✅ Partial)
- **Capability:** Relationship
- **Tier:** Should-have
- **Status change:** 📋 → ✅ Partial
- **Notes:** Fourth cross-capability read-model after project-progress (Slice 2), visit-detail (FO-6), field-day (FO-7). `lib/read-models/customer-360.ts` is the assembler; `app/(app)/customers/[firmId]/page.tsx` is the dumb consumer. Header card surfaces firm name + relationship type (resolved via `relationship_type_master` from REL-006, falls back to title-cased `firm.type` for pre-REL-006 rows) + phone/email/website + city/state + GSTIN + primary contact (first contact by `created_at`) + total contact count with "View all N" link. Projects section is a single `.or(buyer_firm_id.eq.X,architect_firm_id.eq.X)` query so dedup + the "Showing 10 of N" count are exact; `firm_role` resolved per row by checking which FK matches. Entry point: project-detail Overview tab — buyer + architect firm names become `<Link>` to `/customers/<firmId>` with a chevron affordance. **Deliberately deferred to slice 2+:** Orders / Quotes / Invoices / Collections sections, Visits / Activities timeline, a `/customers` list page. Per the phased-builds feedback — walk slice 1 end-to-end before bundling slice 2. **Architecturally:** the read-model boundary is set the first time. New sections in slice 2 (Orders, Quotes, Invoices, Collections) extend the assembler with one query each; the page stays a dumb consumer. Slice 2 will not have to re-architect the header.

### Sprint 2.2 (Field Operations deep-build) — CLOSE
- **8/8 items shipped.** FO-1 (sidebar grouping), FO-2 (PLAT-013 attachments), FO-3 (visit proof), FO-4 (PLAT-014 approvals), FO-5 (FIN-006 expenses + FIN-007 partial + FLD-016), FO-6 (FLD-014 Visit Hub partial), FO-7 (FLD-015 day read-model), FO-8 (FLD-013 + INT-008 prep brief).
- **6 Blueprint capabilities touched:** Platform (PLAT-013, PLAT-014), Field Operations (FLD-013, FLD-014, FLD-015, FLD-016), Finance (FIN-006, FIN-007), Intelligence (INT-008), Relationship (touched via visit subject reads), Revenue (touched via project + quote reads).
- **10 Status Tracker rows flipped to ✅** (some Partial — FLD-014 needs book-order/log-complaint when their owners ship; FIN-007 needs a policy CRUD UI).
- **3 new cross-capability read-models** (after Slice 2's project-progress): visit-detail, field-day. The pattern holds.
- **Working examples in `main` ready for Vyara demo.** Sprint 2.3 picks up by either (a) extending Field Ops further (FLD-019 fraud detection, mobile bottom-nav) OR (b) starting Customer Success / CS-001 complaints so the Visit Hub gets its "log complaint from visit" affordance.

### FO-8 — AI visit prep brief (93d9ccc)
- **Tracks:** FLD-013 (✅), INT-008 (✅)
- **Capability:** Field Operations + Intelligence
- **Tier:** Should-have
- **Status change:** 📋 → ✅
- **Notes:** Migration 0036 adds `visit_prep_brief` to the `ai_extraction.entity_kind` CHECK. `lib/ai/prompts/visit-prep-brief.ts` defines a Zod schema (headline ≤14 words / up to 4 bullets / optional caution) + a system prompt that demands matter-of-fact specifics ("Quote ₹4.2L sent 9 days ago, no response" beats "follow-up pending"). `lib/actions/visit-prep-brief.ts` assembles per-subject context — subject summary, last 8 activities, open tasks, last 5 quotes (for projects), last 3 prior visits — serialises to JSON, calls `extractFromText` with the schema, and tags the row with `source_storage_path='inline_text:visit_prep_brief:<visit_id>'` so subsequent calls hit the cache by that key (no second AI call per visit). `<VisitPrepBrief>` renders inline on the in-progress card AND on the Visit Hub. Per Principle #6 read-only — never writes data. This is the first general-purpose Vyara "copilot" surface; the next ones (call recap, outcome quality check) reuse the same plumbing. **First Intelligence consumer of the AI extraction framework that isn't a data-extraction job** — it generates structured advice rather than parsing user-supplied input.

### FO-7 — Field-Activity Day read-model (84c0446)
- **Tracks:** FLD-015
- **Capability:** Field Operations
- **Tier:** Must-have post-C#2
- **Status change:** 📋 → ✅
- **Notes:** Third cross-capability read-model — `lib/read-models/field-day.ts` after `project-progress.ts` and `visit-detail.ts`. Assembles one rep + one date: attendance row, visit counts (completed + planned-open), distance, on-duty duration (computed from check-in/out), vehicle claim amount, expense rollup (total + pending count), and the expense line items themselves. `<FieldDayKpiStrip>` is the one shared component that renders the four KPI cards on both `/field` (the rep's own page) and `/field/team/[userId]` (the manager drill-down). Team-detail page also gains the expense list below the visit list — expense rows with `subject_type='field_visit'` deep-link into the Visit Hub. Rep `/field` shows the strip when checked-in OR checked-out (not on State 1/2/3 since there's no day yet). Why a read-model and not direct queries on each page: per Principle #0, the day's "story" needs to read the same regardless of which surface asks; one assembler keeps the shape stable as new pieces (FO-8 prep-brief stats? FLD-019 fraud signals?) get added — they slot in by extending the read-model. Visit counts use `count: 'exact', head: true` to avoid pulling rows; expense pull is bounded by `(user_id, expense_date)` so it stays cheap.

### FO-6 — Visit Hub (82a06fc)
- **Tracks:** FLD-014 (✅ Partial)
- **Capability:** Field Operations
- **Tier:** Must-have post-C#2
- **Status change:** 📋 → ✅ Partial
- **Notes:** `lib/read-models/visit-detail.ts` — the second cross-capability read-model (after `project-progress.ts`). Assembles the field_visit + contact + subject (project/lead/firm/dealer w/ href back) + attachments (FO-2) + expenses (FO-5) + activity timeline + follow-up tasks into one object. New page `/field/visits/[id]` consumes one assembled object — no cross-module reads in the UI. Sections: header card (subject, state, contact, location with Maps deep-link, outcome, notes, quick-actions row), proof gallery, expenses-on-this-visit list, follow-up tasks, activity timeline. Quick actions wired: add photo, attach file, signature, log expense (subject pre-filled). Completed-visit cards on `/field` now `<Link>` into the hub; in-progress card gets an "Open hub" affordance alongside Complete/Expense/Cancel. **Partial** because the FLD-014 spec also calls for "book order from visit" and "log complaint from visit" — both deferred to their owner capabilities (order action exists but no prefilled flow; complaint module CS-001 not yet built). Read-model is ready for both — they slot in by extending the assembler with one query each. Manager team-detail page deep-link wires when FO-7 (Field-Activity Day read-model) ships.

### FO-5 — Multi-category expense module (82dcba4)
- **Tracks:** FIN-006 (✅), FIN-007 (✅ Partial), FLD-016 (✅)
- **Capability:** Finance + Field Operations
- **Tier:** Must-have post-C#2 (FIN-006), Should-have (FLD-016)
- **Status change:** FIN-006 📋 → ✅; FIN-007 📋 → ✅ Partial; FLD-016 📋 → ✅
- **Notes:** Migration 0035 — `expense_category` master (system + tenant rows, same pattern as task_type / activity_type / relationship_type — 12 cross-industry seeds: fuel, tolls, food_self, food_client, taxi, train_air, accommodation, mobile_recharge, gift, sample_courier, site_supplies, other) + `expense` table (status state machine: draft → submitted → approved | rejected → exported; with `cancelled` and `subject_type/id` for tying an expense to a visit / project / lead / firm). RLS: reps see own, managers see team; rep can only update own *drafts*; managers/admins always. `lib/actions/expenses.ts` ships create / submit / cancel / list / get; on `submitExpense` the engine calls `requestApproval({ entityType: 'expense', amount })` — when a policy band matches it raises an approval request and the expense lands at `status='submitted'`; when no policy matches it auto-approves directly. `approval_request.status` is read-back at list time via `syncExpenseFromApproval` (cheap denormalisation; replaces the Inngest write-back that doesn't exist yet). `<LogExpenseSheet>` is a 2-step bottom sheet: capture (category grid, amount, date, notes) → receipt (snap via FO-2 AttachmentUploadButton kind='receipt'). Abandoned drafts soft-cancel on sheet close (no DB litter). `/expenses` page rolls up by status + groups by date. Sidebar gets a new "Expenses" item under Finance. Wired into `/field`'s in-progress visit card so an expense can be tied to the live visit via `subject_type='field_visit'`. **FIN-007 partial** because the approval_policy table IS the expense policy table — no new master needed; per-tenant policy CRUD UI deferred.

### FO-4 — Generic approval engine (422de80)
- **Tracks:** PLAT-014
- **Capability:** Platform
- **Tier:** Must-have post-C#2 (lifted into Sprint 2.2 so FO-5 has a real engine to consume)
- **Status change:** 📋 → ✅
- **Notes:** Migration 0034 — 4 tables: `approval_policy` (rules per entity_type + amount band), `approval_policy_step` (N ordered steps; `approver_via='role'|'specific_user'`), `approval_request` (one row per ask; status: pending/approved/rejected/cancelled; sequential mode tracks `current_step_order`, parallel leaves it NULL), `approval_step_action` (per-step decision log). Full **multi-level** by design — sequential (each step waits for prior) and parallel (all open at once; `require_all_parallel` toggles all-N vs any-1). A single rejection always closes the request. Approver resolution: role → any active user_profile with `role=X`; specific_user → that uid. Admin can act on any open step (escape hatch for stuck requests). `requestApproval` picks the policy by `(entity_type + amount in band)`; `autoApproveIfNoPolicy` defaults true so a ₹500 expense doesn't manufacture a queue item. `/approvals` page renders the actor-filtered queue (eligibility computed in the action, since RLS only does tenant isolation); `<ApprovalCard>` is a server component for inline rendering on the consumer's detail page (status pill + step ladder + decision history + Approve/Reject when pending). `DecideButtons` is the client island that captures a comment and calls `decideApproval`. **Deferred:** Inngest auto-escalation cron (schema has the column), `reports_to_user_id` on user_profile (the moment a customer asks for hierarchical chains), seeded policies (consumers seed per-tenant). entity_type detail-link resolver registered in `/approvals/page.tsx` — new consumers add one switch case.

### FO-3 — Visit completion: photos + documents + signature (54865a3)
- **Tracks:** PLAT-013 (consumer wiring)
- **Capability:** Field Operations
- **Tier:** part of Field Operations vertical (Sprint 2.2)
- **Status change:** PLAT-013 consumer "first wire" satisfied
- **Notes:** `app/(app)/field/complete-visit-button.tsx` wires the FO-2 primitives — adds a "Proof" section with 3 capture surfaces: photo (mobile camera default), document (PDF/image picker), signature (canvas dialog with `signerName` pre-filled from the contact). Uploads happen eagerly so a heavy photo doesn't block submit. `visits-section.tsx` threads `tenantId` through to the button (already had it at the page level). Attachments persist whether the dialog is submitted or just closed (rep can capture proof, walk to vehicle, come back, submit). What's deliberately NOT in this commit: rendering attachments on the manager's `/field/team/[userId]` cards — that needs a single-query rollup to avoid N+1; it lands with FLD-014 (Visit Hub / Visit Detail page). Cancelled visits leave orphan attachments today (visible to nobody; cleanup job uses the `attachment_tenant_kind_idx` index when built).

### FO-2 — Attachment framework (d114708)
- **Tracks:** PLAT-013
- **Capability:** Platform (substrate for every capability)
- **Tier:** Must-have post-C#2 (lifted into Sprint 2.2 because FO-3 needs it)
- **Status change:** 📋 → ✅
- **Notes:** Migration 0033 + `lib/actions/attachments.ts` + 3 reusable UI primitives (`upload-button`, `list`, `signature-pad`). Polymorphic `attachment` table — `(entity_type TEXT, entity_id UUID, kind)` plus storage_path / mime_type / size_bytes / title / notes / metadata. 5 kinds (photo/document/voice_note/signature/receipt). Bucket reused: `ai-uploads` with path prefix `<tenant_id>/attachment/<entity_type>/yyyy/mm/<ts>_<safename>`. RLS = tenant isolation only; per-entity readability lives in app-layer `canAccessParent` (Option C — admin/manager always; `field_visit` ⇒ owner-or-admin; `sample_request` ⇒ any same-tenant user). Three indexes: `(entity_type, entity_id, created_at DESC)` hot path, `(created_by, created_at DESC)` for "my recent uploads", `(tenant_id, kind, created_at DESC)` for storage cleanup. `SignaturePad` is canvas-based PNG capture; `AttachmentUploadButton` handles camera/file picker per kind; `AttachmentList` renders images as a thumb grid and other kinds as a row list with signed-URL open. Old TEXT[] `photo_urls` columns stay one slice for backwards-compat — new consumers (FO-3 onwards) write to attachment. `entity_type` whitelist gates known consumers (`field_visit` / `expense` / `complaint` / `dispatch` / `sample_request`); adding a new type = add a row to the whitelist + define the readability rule.

### Sprint 2.2 (Field Operations deep-build) — START
- **Strategy:** pick one capability and ship every realistic edge case before moving on. Field Operations chosen — most demo-able, forces the platform pieces (attachments, approval engine, expense module) into existence as their first consumer, becomes the customer-facing demo for C#2.
- **8 items planned, ~6 weeks:** FO-1 sidebar grouping (cosmetic) → FO-2 attachment framework (PLAT-013) → FO-3 visit photos/docs/signature → FO-4 generic approval engine (PLAT-014) → FO-5 multi-category expense module (FIN-006) → FO-6 Visit Hub wiring (FLD-014) → FO-7 Field-Activity Day read-model (FLD-015) → FO-8 AI prep brief (FLD-013).
- **Deferred (correctly out of scope):** offline (FLD-022 ❌), live GPS (FLD-023 ❌), native map (FLD-024 ❌), route optimization (FLD-025 ❌), live AI coaching (FLD-026 ❌), native mobile (FLD-027 ❌).

### FO-1 — Sidebar capability grouping (pending commit)
- **Tracks:** FLD-009 cosmetic follow-up (Blueprint §1.4 "sidebar grouping refactor")
- **Capability:** Cross-cutting (visible UX)
- **Tier:** part of Field Operations vertical
- **Status change:** 📋 → ✅
- **Notes:** components/app/sidebar.tsx now groups nav under capability headers: Dashboard + Field (home, no header) → Relationship (Leads/Contacts/Dealers) → Revenue (Projects/Orders) → Delivery (Inventory/Warehouses/Dispatches) → Finance (Invoices/Collections/Finance) → Tasks (utility, no header) → Admin (existing). Dealer moved from "channel-y last position" to Relationship per Blueprint reframing (dealer is a relationship type, not its own module). URLs unchanged; pure visual structure. Cosmetic-only — Blueprint §1.4 flagged as "~1 day".

### Sprint 2.1c — visit_purpose system rows + broader vocabulary (1b44972)
- **Tracks:** FLD-009
- **Capability:** Field Operations
- **Tier:** Must-have C#2
- **Status change:** 📋 → ✅
- **Notes:** Migration 0032 promotes `visit_purpose` from tenant-only to a system+tenant master, mirroring the type-master pattern from 0029 and 0031. Allows tenant_id NULL (system rows visible to all). Adds `category` column for industry-pack filtering hints. RLS updated to read-system-or-own. 16 system seeds across 7 categories (sales, finance, service, installation, audit, training, other) — covers the cross-industry vocabulary the Field Operations capability needs. Existing Vyara tenant rows untouched. Table NOT renamed to `field_activity_type` (the FK column ripple isn't worth it; the Blueprint already documents the conceptual mapping). **Closes the third and last Must-have-C#2 item — the runbook's ~8-day estimate to honest 8-week onboarding lands at ~7 days actual.**

### Sprint 2.1b — relationship_type_master (856785a)
- **Tracks:** REL-006
- **Capability:** Relationship
- **Tier:** Must-have C#2
- **Status change:** 📋 → ✅
- **Notes:** Migration 0031 promotes `firm.type` from CHECK enum to data-driven master, mirroring the task_type_master / activity_type_master pattern from 0029. Seeds 12 system rows in 5 categories (specifier / buyer / channel / supplier / other). `customer`, `consultant`, `distributor`, `partner`, `vendor` are new — extend the relationship spine for cross-industry tenants without further migrations. firm.type TEXT remains for backwards-compat; sync trigger keeps both columns in lockstep. Existing call sites that write `{ type: 'architect', ... }` work unchanged; unknown types now RAISE with a clearer message than the dropped CHECK ever did.

### Sprint 2.1a — Tenant provisioning CLI (ae50ac1)
- **Tracks:** PLAT-011, ARCH-004 (both partial)
- **Capability:** Platform
- **Tier:** Must-have C#2
- **Status change:** 📋 → ✅ Partial
- **Notes:** `scripts/onboard-tenant.ts` — Node CLI that replaces the manual SQL block in the onboarding runbook §3. Reads a JSON config (Zod-validated), provisions tenant row, UPSERTS 10 tenant_feature flags, creates auth admin user via service-role API (`auth.admin.createUser`), UPSERTS user_profile. Idempotent on tenant slug — safe to re-run after fixing a typo. Includes `scripts/onboard-tenant-config.example.json` template + `scripts/README.md` operational doc. `.gitignore` belt-and-braces: `scripts/*-config.*.json` excluded with negation for the example template so real configs (which contain admin passwords) can't be accidentally committed. **Deferred:** subdomain middleware (UX nicety, not blocking — JWT already carries tenant_id), tenant admin UI in `/admin` (Blueprint PLAT-022). Both deferrals documented in PLAT-011 row.

### Customer onboarding runbook · draft 1 (1f22b3b)
- **Tracks:** ARCH-003 (primary) · added PLAT-022, PLAT-023, PLAT-024, PLAT-025, PLAT-026, PLAT-027, FLD-029, FIN-018, ARCH-006, ARCH-007 (11 gaps surfaced)
- **Capability:** Cross-cutting (operational doc)
- **Tier:** Must-have C#2 (ARCH-003) · Should-have for the surfaced items
- **Status change:** 📋 → ✅ (ARCH-003); new items added as 💭 Considered
- **Notes:** `docs/customer-onboarding-runbook.md` — the operational playbook for onboarding a new tenant end-to-end. 12 phases, ~6–8 week wall-clock estimate, owner + time per phase, gap callouts where tooling is missing. Distinct from the existing `customer-2-readiness-audit.md` (which is a gap analysis — readiness asks *can we*?; runbook answers *how*). The runbook surfaced 11 gaps not yet tracked in the Blueprint; added them as 💭 in §11. The runbook itself revises after every real onboarding via §12 "Revisions". 8-week onboarding remains honest if PLAT-011, REL-006, FLD-009 ship in Sprint 2's first half (~8 dev-days).

### Sprint 1.7 — Code-prefix configuration consumers · hybrid path · first consumer: quotation (8af733a)
- **Tracks:** PLAT-010
- **Capability:** Platform
- **Tier:** Must-have C#2
- **Status change:** 🚧 → ✅
- **Notes:** Migration 0030 adds `next_code_sequence(p_kind TEXT)` RPC (whitelist of 7 known kinds; SECURITY DEFINER; GRANT to authenticated). `lib/codes/next-code.ts` combines the RPC with the tenant template (PLAT-005) + renderer to produce the next code string. Existing per-table triggers stay as safety net — actions that don't migrate keep getting the Vyara default. First consumer: `createQuotation` — `quotation_number` now comes from `tenant.settings.codes.quotation` (default `VT-QT-{yyyy}-{nnnn}`; Customer #2 can override). Other 5 entities migrate opportunistically. `lib/types/database.ts` doesn't yet know about the new RPC — documented cast in `next-code.ts` removes itself on next types regen (PLAT-008 follow-up). Per-tenant sequence isolation deferred to Sprint 2 (today sequences are global — fine for one tenant; honestly noted).

### Sprint 1.6 — Observability capture chokepoint + AI wiring (6e41977)
- **Tracks:** PLAT-009
- **Capability:** Platform
- **Tier:** Must-have C#2
- **Status change:** 🚧 → ✅
- **Notes:** `lib/observability/` ships the long-term capture API. `captureError` + `captureMessage` route through `scrub.ts` for PII redaction (phone / email / GSTIN / Aadhaar / PAN) and write structured JSON to stderr. `withCapture(actionName, fn, contextResolver?)` wraps server actions opt-in. AI extract (`extractFromImage` + `extractFromText`) wired as the first consumer — `parse_failed` is `captureMessage` (signal); unexpected throws are `captureError` (excluding mapped timeout/rate_limit). When the `@sentry/nextjs` SDK lands, swap path is a single-file edit to `capture.ts` per `lib/observability/README.md` — no caller changes. Deferred: SDK install (touches package.json WIP), `sentry.*.config.ts` files, Inngest `onFailure` wiring.

### Sprint 1.5 — TS types from DB schema · browser client typed; server + npm script deferred (fd44182)
- **Tracks:** PLAT-008
- **Capability:** Platform
- **Tier:** Must-have C#2
- **Status change:** 🚧 → ✅
- **Notes:** `lib/types/database.ts` generated from `supabase gen types typescript --linked` — 5,874 LOC of typed schema. Browser client (`lib/supabase/client.ts`) wired with `createBrowserClient<Database>`. README documents regeneration command. **Deferred:** server.ts wiring (file has outstanding non-blueprint WIP — try/catch wrap around `cookieStore.set`); package.json `db:types` script (file has outstanding WIP). Both will land in a follow-up commit alongside that work. Schema drift will now surface as TS errors in the browser client; same once server client is wired.

### Sprint 1.4 — Sensitive-column mask helper (b155898)
- **Tracks:** PLAT-007
- **Capability:** Platform
- **Tier:** Must-have C#2
- **Status change:** 🚧 → ✅
- **Notes:** `lib/auth/mask.ts` — `maskRow` / `maskRows` / `isMaskedRole` / `maskedColumnsFor`. Per-table sensitive-column registry mirroring Constitution §7. Shipped without an initial consumer migration: a sweep of `lib/actions/` confirmed no current SELECT returns the listed columns (`base_price`, `discount_pct`, `order_value`) to the client. The helper makes future leaks reviewable as missing call sites; mask.ts docstring documents the audit grep + the usage pattern.

### Product Blueprint v3 locked + status tracking process introduced
- **Tracks:** governance
- **Capability:** Cross-cutting / governance
- **Notes:** Eight capabilities frozen. Every existing artefact mapped (see Blueprint §1). Status Tracker (§11) becomes the per-item ledger. This Build Log becomes the chronological one. CLAUDE.md updated to require Blueprint read before non-trivial work and updates on every commit.

### Sprint 1.3 — task_type_master + activity_type_master (d2c9115)
- **Tracks:** PLAT-006
- **Capability:** Platform
- **Tier:** Must-have C#2
- **Status change:** 📋 → ✅
- **Notes:** Drops CHECK constraint sprawl on task.type and activity.type. Adds two master tables (system rows + tenant overrides), backfills FK columns, drops the CHECKs, installs sync triggers that resolve type → type_id automatically. New types are now data — an INSERT into the master, not a migration.

### Sprint 1.2 — Tenant config schema + code-template renderer (56c8dde)
- **Tracks:** PLAT-005
- **Capability:** Platform
- **Tier:** Must-have C#2
- **Status change:** 📋 → ✅
- **Notes:** tenant.settings is now Zod-validated. Code prefixes (quotation, invoice, dispatch, lead, dealer) become templates with `{yyyy}/{nnnn}/{nnnnn}` tokens; defaults match what's already in production triggers. First consumer migrated (field-attendance.ts) to prove the helper.

### Sprint 1.1 — Per-tenant feature flags (203239d)
- **Tracks:** PLAT-004
- **Capability:** Platform
- **Tier:** Must-have C#2
- **Status change:** 📋 → ✅
- **Notes:** `tenant_feature` table + `lib/auth/features.ts` helper + sidebar nav consumer. Smallest abstraction unblocking Customer #2 differentiation. Module Registry deferred until 3+ tenants.

### Untracked AI + leads + capture surfaces committed (multiple commits)
- **Commits:** `307aa44`, `5c0ae9b`, `e68187e`, `d28302b`, `73af063`, `67b3f38`, `c0f6d9b`, `e2b9568`
- **Tracks:** ARCH-001, REL-002, REL-005, FIN-003, FIN-004, INT-001, INT-003, DEL-003
- **Capability:** Multiple (Platform AI plumbing, Relationship, Finance, Intelligence, Delivery)
- **Tier:** Foundation
- **Status change:** untracked → ✅
- **Notes:** ~10k LOC of working features that had been untracked in the working tree got committed in 8 logical groups (option C from the commit-strategy decision). Includes lib/ai/ infrastructure, leads UI + actions, AI capture buttons for invoices/dispatches/warehouse, daily-digest module, AI playground, business-card OCR. Migrations 0021–0023 (ai_extraction, lead, daily_digest) committed at the same time (they were applied to the remote DB but never in version control).

### Field Sales Slice 4 — Step 6 patch (2c57297)
- **Tracks:** FLD-008, FLD-018
- **Capability:** Field Operations
- **Tier:** Foundation
- **Status change:** 🚧 → ✅
- **Notes:** Role-aware UX (admins land on /field/team, reps on /field). "Start my day" sheet on /field/team. Slim on-duty chip + tucked "End my day" button. Manager visibility gaps fixed: planned count, running km mid-day, Google Maps deep-link on every lat/lng, stale-activity flag.

### Field Sales Slice 4 — Step 6 (9809a69)
- **Tracks:** FLD-006
- **Capability:** Field Operations
- **Tier:** Foundation
- **Status change:** 📋 → ✅
- **Notes:** `/field/team` + `/field/team/[userId]` drill-down + claim approve/reject + date scrubbing. First manager view.

### Field Sales Slice 4 — Step 5 (af3410b)
- **Tracks:** FLD-004, FLD-005
- **Capability:** Field Operations
- **Tier:** Foundation
- **Status change:** 📋 → ✅
- **Notes:** Odometer photo OCR + voice → completion form. Web Speech API + Claude extraction. Migration 0027 extends `ai_extraction.entity_kind`.

### Field Sales Slice 4 — Step 4 + UX patch (b476c65, c2c620b)
- **Tracks:** FLD-003
- **Capability:** Field Operations
- **Tier:** Foundation
- **Status change:** 📋 → ✅
- **Notes:** Planned visits + per-leg km + activity events. Per-visit "arrive → meet → complete" lifecycle. Migration 0025 adds state column + lifecycle fields. UX patch simplifies check-in (no vehicle picker, last odometer pre-fill), renames CTAs, adds contact name/phone/interest signal in completion (migration 0026).

### Field Sales Slice 4 — Step 3 + patch (d5f7086, 48e3c87)
- **Tracks:** FLD-001, FLD-007
- **Capability:** Field Operations
- **Tier:** Foundation
- **Status change:** 📋 → ✅
- **Notes:** Mobile check-in/out + claim auto-compute + day status (WFH/leave/holiday). Patch removes vehicle picker (use assigned vehicle silently).

### Field Sales Slice 4 — Step 2 (348853f)
- **Tracks:** FLD-002
- **Capability:** Field Operations
- **Tier:** Foundation
- **Status change:** 📋 → ✅
- **Notes:** Vehicle module + admin CRUD. 4 admin pages (`/admin/vehicles`, vehicle-types, fuel-types, vehicle-rates). Reimbursement matrix with effective-dated rates.

### Field Sales Slice 4 — Step 1 (8fac5e5)
- **Tracks:** FLD-001 (foundation schema)
- **Capability:** Field Operations
- **Tier:** Foundation
- **Status change:** 💭 → ✅
- **Notes:** Migration 0024. 10 new tables, RLS, seed. Started the Field Operations capability.

### 2026-06-20 — REL-011: Firm health signals + AI relationship brief (82b5d76)
- **Tracks:** REL-011
- **Capability:** Relationship + Intelligence
- **Tier:** Should-have
- **Status change:** 💭 → ✅
- **Notes:** Two surfaces. /firms list: 4 bulk queries run in parallel (overdue invoices by buyer_firm_id, stale sent quotes >7d via project join, active projects not updated >14d, open leads not updated >3d) → per-firm signal map → color chips on each row (red overdue, amber quote awaiting, orange project stale, blue lead stale) + new City/State/Attention filters. Customer 360 Overview tab: <FirmBrief> async server component replaces "coming soon" placeholder; lib/actions/firm-brief.ts assembles 5-query context, calls Claude via extractFromText, caches in ai_extraction with 24h TTL (gte created_at guard); lib/ai/prompts/firm-brief.ts defines FirmBriefSchema (health enum + headline + bullets) and a prompt that demands concrete ₹ amounts, invoice numbers, days-overdue.
