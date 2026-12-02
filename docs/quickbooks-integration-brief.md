# HAP × QuickBooks Online: build brief

You are a senior engineer working inside **HAP**, the existing Heliaxis platform (Next.js app deployed on Vercel as `heliaxis`, Supabase project **"Heliaxis"**, eu-west-2). HAP already has an AI assistant called **Metis**.

Integrate HAP with **QuickBooks Online (UK)** for Heliaxis Limited, a UK renewables installer (Solar PV, battery storage, EV chargers, general electrics, heat pumps, infrared heating) working across Wales and England. There are five goals:

1. **Invoices out:** create deposit, stage and final invoices for clients in QuickBooks from HAP quotes and projects, and let Metis prepare them.
2. **Finance in:** pull invoice status, payments, customer balances and headline financials back into the CRM, so I can see who owes what on each project without opening QuickBooks.
3. **Finance inbox → Bills:** connect the finance mailbox to HAP. Supplier and subcontractor invoices that arrive by email are read, matched to the purchase order / job, and (after my approval) posted to QuickBooks as Bills with the PDF attached.
4. **Reconciliation agent:** a daily agent that matches money in and out against invoices, bills and POs, and tells me what's matched, what's missing and what looks wrong.
5. **Weekly payments report:** every Monday, what we have to pay this week, what's overdue, and what's due to come in.
6. **Iris, the VFD (Virtual Finance Director):** a finance agent inside HAP that analyses the business and feeds Metis, so I can ask Metis for a financial overview at any time.

## The workflow end to end

1. **A lead comes in** (web form, Meta lead, WhatsApp, phone, manual) → HAP creates the **customer** and gives them their customer ID, the **HX number** (`HX-0198`). No project yet.
2. **A quote is sent and the customer accepts** → HAP creates the **project** with its project reference: the HX number plus the technology codes (`HX-0198PV`, `HX-0198PVBS`, `HX-0198HP`…; see Part A).
3. **The project reference creates the project in QuickBooks**: the customer `HX-0198 · Name` with the project `HX-0198PVBS · Name` under it.
4. **We order using the project reference.** Supplier and subcontractor invoices arrive in the finance inbox quoting it → HAP reads them, assigns them to the project, and (after approval) posts them to QuickBooks as Bills against that project.
5. **Customer invoices and payments** for the project go through QuickBooks against the same project, and the bank feed matches the money.
6. **Every project gets an accurate margin**: quoted vs committed (POs) vs actual (bills) costs, and invoiced vs paid income.
7. **Iris, the VFD,** turns all of this, plus the QuickBooks books, into reports, warnings and answers, and **feeds them to Metis**, who gives me the financial overview.

Everything below serves this workflow. If something in the codebase conflicts with it, tell me in Step 0.

This is a **single-company integration**: one QuickBooks company (Heliaxis's own), connected once by an admin. It is not a multi-tenant marketplace app.

**Our financial year starts 1 September** (to be confirmed against QuickBooks in Step 0; see the dashboard spec).

**Our plan is QuickBooks Online Plus (UK).** That gives us Classes, the Projects feature in the QuickBooks app, the AI bank feed / Accounting Agent and AI reconciliation, but also Plus's usage limits (users, chart of accounts size, number of classes). Check the current limits in Step 0 and design within them, e.g. one Class per technology, not per job.

---

## Part A (do this first, milestone M0): customer and project references in HAP

QuickBooks will mirror HAP's references, so HAP's references must be right first.

### What's wrong today (checked in the database, 29 Nov 2026)
- Every new enquiry gets a customer number from `customer_ref_seq` via the `enquiries_customer_ref` trigger (`enquiries.customer_ref`, e.g. `HX-0198`). **That part is right.**
- But a `crm_projects` row is created for **every** enquiry straight away (189 of 192 enquiries have one), and the `crm_projects_ref` trigger gives it `project_ref` = the customer ref (or `HX-0198-2` for a second job). So HAP shows ~184 "projects" when most are leads: by stage, 65 `lead`, 106 `contacted`, 8 `quote_sent`, 4 `survey_booked`, 2 `lost`, and only a handful `won` / `ready` / `installing` / `handover`.
- `crm_projects.products` is empty on 172 rows.

### What it must be
1. **`HX-0198` is the customer reference.** It's given when someone first comes into the CRM (enquiry, web form, Meta lead, WhatsApp, manual entry), it stays with that customer for life, and it's shown as the customer number everywhere: customer page, emails, portal, QuickBooks customer.
2. **Leads aren't projects.** An enquiry moving through lead → contacted → survey booked → quote sent is a **lead / opportunity** on the customer, with the customer ref only. It has **no project reference** and doesn't appear in project lists, project counts or the project diary.
3. **A project is created when the job is won**: when a quote is accepted (the existing acceptance flow), or by a "Create project" button for jobs agreed outside the portal. Only then does it get a project reference.
4. **Project reference = customer ref + the codes for every technology in the project, with no separators:**

   | Code | Technology |
   |---|---|
   | `PV` | Solar PV |
   | `BS` | Battery storage (any project with a battery) |
   | `EV` | EV charger |
   | `AC` | General electrics |
   | `HP` | Heat pump |
   | `IR` | Infrared heating |

   - **A project can cover several technologies.** The codes are joined in the fixed order above (PV, BS, EV, AC, HP, IR), whatever order they appear on the quote:
     - solar only → `HX-0198PV`
     - solar + battery → `HX-0198PVBS`
     - battery only → `HX-0198BS`
     - solar + battery + EV charger → `HX-0198PVBSEV`
     - heat pump only → `HX-0198HP`
     - solar + battery + heat pump → `HX-0198PVBSHP`
     - rewire / consumer unit / general electrical work → `HX-0198AC`
     - infrared heating → `HX-0198IR`
   - Keep the codes and their order in a small settings table, not hardcoded, so I can add or change one later.
   - **The customer portal must keep working for leads.** Today the portal token sits on `crm_projects`; customers use it to see quotes, book surveys and sign before any project exists. In the Part A design, make sure a lead's portal (quotes, survey booking, acceptance) still works, and that after acceptance the same login shows the customer all their projects.
5. **One project by default, split if I choose.** When a quote is accepted, HAP proposes **one project** containing every technology on the quote and shows the reference it will get. I can choose to split it into separate projects (e.g. solar + battery now as `HX-0198PVBS`, the heat pump later as `HX-0198HP`) before it's created. Each project has its own install dates, team, paperwork (MIS 3002 / 3012 / 3005 as applicable), documents and handover, all linked to the same customer and quote.
6. **Repeat code for the same customer:** if a customer already has a project with the same reference (e.g. a second `PV` job years later), add a number: `HX-0198PV2`, then `PV3`.
7. **References never change** once issued, even if a technology is added or removed later by a variation (e.g. a battery added to `HX-0198PV` stays `HX-0198PV`; the project's technology list is updated, not its reference). Unique index on `project_ref`. If a project is cancelled, its reference is retired, never reused.
8. **Merging duplicate customers** (existing merge / `crm_lead_origins` logic): the surviving customer keeps the **oldest** ref; the other ref is kept as an alias so searches and old emails still find the customer.

### How to change it (propose the exact design in Step 0)
- Decide where a lead lives: either a lead stays on the enquiry/customer until won, or `crm_projects` rows keep holding the pipeline but gain a `kind` (`lead` / `project`) with `project_ref` null until won. Choose whichever breaks less: quotes, surveys, the diary, mail threads, WhatsApp, the portal, calendar sync, RAMS and the subcontractor links all hang off `project_id` today. Explain the trade-off before changing anything.
- Replace the `crm_projects_ref` trigger logic: no ref on insert for a lead; ref assigned at the moment a project is created, from the customer ref + technology code + repeat number, inside one transaction with a lock on the customer so two projects can't get the same ref.
- Set the technology from the accepted quote's lines / `products`; if it can't be worked out, ask the person creating the project.
- **Migration of the existing rows (dry run first, then my approval):**
  - **Every existing "project" that isn't a real job goes back to being just a customer.** As of 29 Nov 2026 that's **185 of the 189 rows** (stages `lead`, `contacted`, `survey_booked`, `quote_sent`, `lost`, with no accepted quote). Each one becomes the customer `HX-xxxx` with a lead / opportunity record carrying everything that's on it today: stage, notes, next step, owner, survey booking, quotes (7 of them have quotes), emails, WhatsApp, diary entries, documents and lead-origin data. **Nothing is deleted**, and none of them has a project reference any more. Lost ones stay as customers with the lead marked lost.
  - **Only the real jobs stay projects.** At the moment that's the 4 rows with an accepted quote or a won / ready / installing / handover stage: `HX-0113` (handover), `HX-0114` (installing), `HX-0126` (ready, accepted 1 Nov), `HX-0183` (won, accepted 25 Nov). Re-check the list when you run it. They get new refs built from their technologies (e.g. `HX-0126PVBS`), one project each unless I say a job should be split; if a technology can't be worked out from the quote, ask me.
  - keep every old ref in a `legacy_refs` (or alias) column, searchable, because old refs are already in customer emails, portal links, calendar events, documents, `crm_lead_origins.project_ref` and RAMS (`subcontractor_assignments.rams_project_ref`). Old links must keep working.
  - show me the full before/after list (customers, which become leads, and the 4 jobs with their new refs) before running it, and give me a counts check afterwards: customers, leads, projects, quotes, documents, emails and diary entries before vs after must match
- Update everything that displays or matches a ref: project pages, lists and counts, dashboards, the diary, calendar event titles, document footers and file names, quote PDFs, portal, emails, POs, RAMS sync, Metis (search by customer ref *or* project ref), and the HX reference rules in the QuickBooks parts below.
- Tests: ref generation (first project, multi-technology, repeat technology, concurrent creation), immutability, merge aliasing, migration dry run, and legacy ref search.

---

## Step 0: explore before building

Read this brief and `docs/finance-dashboard-spec.md`, the codebase and the database, then report back with a short summary: what exists, what you'll reuse, what's missing, and your proposed architecture, **including the Part A design and migration plan**. **Wait for my OK before writing code.**

1. **Quotes:** `crm_quotes` (number `Q-000x`, status `draft`/`sent`/`accepted`, `deposit_pence`, `document_id`, `content` jsonb with `intro` / `blocks` / `terms` / `survey` / `proposal` / `signerId`). Quote lines live in `content.blocks[].lines[]` with `qty`, `unit_pence`, `cost_pence`, `markup`, `mode`, `vat_rate`, `description`, `detail`. Find the code that totals a quote (net, VAT, gross); the integration must use that same function, not a new one.
2. **Projects and payments:** `crm_projects` (`project_ref`, `job_no`, `deposit_amount`, `deposit_paid_at`, `deposit_ref`, `accepted_*`, `contact_id`, `organisation_id`, `stage`, `value`) and `crm_payments` (`kind`, `amount_pence`, `paid_on`, `method`, `reference`, `invoice_document_id`, `recorded_by`). Find where deposits and payments are recorded today and what triggers stage changes.
3. **Customers:** `crm_contacts`, `organisations` (`company_number`, `vat_number`), `enquiries`. Work out which record is "the customer" for a domestic job and for a business job.
4. **Existing invoices:** `crm_documents` already has an `invoice` and a `receipt` category (one invoice exists). Find how that invoice was produced and numbered, and the HX-OG-05 "Payment Schedule & Deposit Invoice" work from the Metis brief if it has been built.
5. **Settings:** `company_settings` (note `vat_number` is currently empty) and `pv_settings` (`finance`, `company`, `codes`, etc.). Find where VAT rates are configured.
6. **Metis:** her tools, the `assistant_drafts` flow, and how Claude calls are logged to `ai_usage`.
7. **Auth/RLS:** Supabase Auth plus `profiles` (role, status, portals). Work out who should be allowed to see finance data and who can push invoices.

8. **Mail:** the existing Microsoft Graph mail system (`src/lib/ms365.ts`, `mail_boxes`, `mail_messages`, `mail_threads`, `mail_rules`, triage and filing). The finance inbox should be added as one more `mail_boxes` entry using this system, not a second mail integration.
9. **Purchasing and subcontractors:** `suppliers`, `purchase_orders` (`po_number`, `kind`, `net/vat/gross_pence`, `supplier_invoice_ref`, `supplier_invoice_pence`, `paid_on`, `cis_pence`, `payable_pence`, `review_status`, `labour`, `signoff_id`), `purchase_order_lines` (`cis` flag), and `subcontractors` (`cis_rate`, `cis_verified_on`, `cis_verification_ref`). Find how a PO is marked invoiced and paid today and what `review_status` means.
10. **Bank:** the business bank account is **already connected to QuickBooks through its bank feed**. HAP will not have its own bank connection. In the sandbox, confirm exactly which bank-side data the API can read (posted transactions in the bank account register, `Account.CurrentBalance`, anything about the "For review" list) and report back.

Also tell me which **HAP total and QuickBooks total disagree** on any accepted quote once you've done a dry run (see M3).

---

## Architecture (non-negotiable)

- **Everything QuickBooks-related runs server-side** in Next.js route handlers or server actions on Vercel. The client secret, access token and refresh token never reach the browser, the mobile app or the Metis desktop app.
- **Tokens are encrypted at rest** (Supabase Vault or AES-GCM with a key in Vercel env vars). The token table has RLS with no client access at all; only the service role reads it.
- **HAP is the source of truth for quotes and jobs. QuickBooks is the source of truth for money** (invoices once issued, payments, balances, VAT). HAP never edits an invoice in QuickBooks after it has been emailed or paid; corrections are credit notes.
- **The AI decides, code calculates.** Invoice amounts, VAT, deposits deducted and balances are computed by deterministic, unit-tested functions. Metis calls them as tools and never does the arithmetic herself or invents a figure.
- **Money is integer pence in HAP.** Convert to decimal pounds only at the QuickBooks boundary, in one function, with tests for rounding.
- Reuse what exists: the quote totaller, the PDF/document generators, `crm_payments`, `crm_documents`, Metis and `ai_usage`. Don't build a second version of any of them.

---

## QuickBooks API rules (current as of late 2026; verify in Intuit docs during Step 0)

- **OAuth 2.0**, scope `com.intuit.quickbooks.accounting` (add `com.intuit.quickbooks.payment` only if we turn on payment links, see Phase 2). Store `realmId`.
- **Access tokens last about 60 minutes.** Refresh proactively before expiry, not after a 401.
- **The refresh token value rotates.** Always save the new `refresh_token` from every refresh response. Refresh inside a database lock / `SELECT … FOR UPDATE` and re-read the token inside the lock, so two Vercel functions never refresh at once and invalidate each other.
- **Refresh tokens now have a hard maximum lifetime of five years.** Store `x_refresh_token_expires_in` as a date, show it on the settings page, and warn admins 30 days before it runs out.
- On `invalid_grant`, mark the connection **disconnected**, stop all sync jobs, notify admins (existing `notifications` table) and show a "Reconnect QuickBooks" button. Never loop retries.
- **Always send `minorversion=75`** (versions below 75 are ignored). Put it in one place in the client.
- **Webhooks use the CloudEvents format** (the old `eventNotifications` shape was retired in 2026). Verify the `intuit-signature` header (HMAC-SHA256 of the raw body with the verifier token, base64) before parsing; read the raw body, and accept `application/cloudevents+json`. Respond 200 fast and do the work in a queue/background step. Handle duplicate and out-of-order events.
- **Webhooks are a hint, not the truth.** Run a scheduled **Change Data Capture** (`/cdc?entities=Invoice,Payment,Customer,CreditMemo&changedSince=…`) reconciliation every few hours (Vercel Cron) to catch anything missed.
- **API costs:** under the Intuit App Partner Program, creates/updates ("Core") are free, while reads, queries and reports ("CorePlus") are metered. The free Builder tier caps CorePlus at 500,000 calls a month and blocks after that. We'll be far below that, but: no polling loops, cache report results, prefer webhooks + CDC, and log every call with its class so I can see usage.
- **Premium APIs (QuickBooks Projects, the new Custom Fields API) aren't available on the free tier.** Don't depend on them. Each HAP project becomes a **sub-customer** in QuickBooks (see "Projects in QuickBooks" below), and the HX reference also goes in `PrivateNote` and the invoice memo.
- **Idempotency:** pass a `requestid` on every create, derived from the HAP record (e.g. `hap-inv-<uuid>-v<n>`), so a retried request never makes a second invoice. Updates use `SyncToken`; on a stale token, re-fetch and show me the conflict rather than overwriting.
- Respect rate limits with backoff on 429, and log `intuit_tid` from every response for support tickets.
- **Build against the sandbox company first.** Production keys need Intuit's app questionnaire; tell me what to fill in when we get there.

---

## Data model (propose final names in Step 0)

- `qbo_connection`: realm_id, company name, encrypted tokens, access/refresh expiry, status (`connected` / `disconnected` / `error`), connected_by, connected_at, last_sync_at, last_error.
- `qbo_entity_map`: local_type (`contact` / `organisation` / `project` / `invoice` / `payment` / `item`), local_id, qbo_type, qbo_id, sync_token, last_pushed_at, last_pulled_at. Unique on both sides.
- `crm_invoices` (if no equivalent exists): project_id, quote_id, kind (`deposit` / `stage` / `final` / `credit_note`), status (`draft` → `pushed` → `sent` → `part_paid` → `paid` / `void`), lines (jsonb, same line shape as quote blocks), net/VAT/gross in pence, due_date, qbo_invoice_id, qbo_doc_number, document_id (PDF in `crm_documents` category `invoice`), created_by, approved_by.
- `qbo_tax_code_map` and `qbo_item_map`: HAP VAT rate → QuickBooks TaxCode, and HAP line category (panels, inverter, battery, labour, scaffolding…) → QuickBooks Item / income account. Both are set by an admin in a settings screen, **never hardcoded**.
- `qbo_sync_log`: direction, entity, local_id, qbo_id, request id, `intuit_tid`, call class (Core / CorePlus), status, error, payload hash, timestamp.
- `qbo_financial_snapshots`: cached report results (P&L by month, aged receivables, bank balances) with fetched_at.

All finance tables have RLS limited to the roles agreed in Step 0.

---

## Invoices out: HAP → QuickBooks

### Customer matching
- Before creating an invoice, find or create the QuickBooks **Customer**. Match on the stored mapping first, then email, then exact display name + postcode. If there's more than one possible match, **show me the candidates and let me pick**; never auto-merge.
- Domestic jobs: the contact. Business jobs: the organisation (with company number and VAT number), with the contact as the billing contact.
- Push billing address and site address (the project's `address` / `postcode`) separately.

### Projects in QuickBooks, using HAP project references
References follow Part A: the **customer** is `HX-0198` and each **project** is `HX-0198PV`, `HX-0198PVBS`, `HX-0198HP`, etc.

- **QuickBooks customer** = the HAP customer, `DisplayName` = `HX-0198 · Customer name`, created when the first project is created or the first invoice is raised (not for every lead).
- **QuickBooks project** = a **sub-customer** (`Job = true`, `ParentRef` = that customer) for each HAP project, `DisplayName` = `HX-0198PV · Customer name`, the site address as its address, and the project ref in `PrivateNote`. This uses the standard Customer API, so it works on the free Builder tier.
- **Option for later:** we're on Plus, so QuickBooks' own **Projects** feature is available in the app, but creating Projects from HAP needs the Premium Projects API (Silver tier, about $300/month). Keep the sub-customer approach as the default and design the mapping so we could switch. QuickBooks can convert sub-customers into Projects in its own settings, so nothing is lost.
- **Check in Step 0** (in the sandbox, set to Plus) how HAP-created sub-customers sit alongside the Projects feature, which is on by default in Plus: do they appear in the Projects list, and do the "Profit and Loss by Customer" / project reports pick up their income and costs? Tell me what you find before backfilling.
- **When:** create the QuickBooks project record when the HAP project is created (quote accepted, see Part A). Leads never go to QuickBooks. Store the mapping in `qbo_entity_map` (local_type `customer` and `project`).
- **Deposit invoices** are raised against the project. If I split one accepted quote into more than one project, the deposit and invoices are split per project using the quote lines that went into each; show me the split before pushing.
- **Backfill:** a one-off, dry-run-first job, run **after** the Part A migration, that creates customer and project records for existing won / in-progress projects only, shows me the list, and runs when I approve.
- **Every invoice** for a job is raised to its project sub-customer (QuickBooks bills the parent customer automatically).
- **Every bill line** for a job (materials, subcontractor labour, scaffolding, hire) has `CustomerRef` = the project sub-customer and the technology Class, marked `NotBillable` (we don't re-bill costs to customers) unless I say otherwise. Overheads without a job have no project.
- If a project's customer or name changes in HAP, update the QuickBooks record, but never change the HX ref in its name.
- **Job costing:** the VFD and the project Finance panel use QuickBooks' Profit and Loss by Customer (project) report plus HAP's quote figures, so every job shows quoted vs actual income, costs and margin.

### Project codes on supplier orders
We will quote the HX project code on every supplier order, so supplier invoices can be matched to the job automatically.

- **HAP purchase orders** (`purchase_orders`, none raised yet) show the reference as `HX-0198PV / PO-0001` in the "Your reference / order reference" position on the PO PDF and in the email subject, with a line asking suppliers to quote it on their invoice. A PO always belongs to one project.
- **Orders placed outside HAP** (phone, trade counter, supplier websites, card purchases): staff quote the **project** code, e.g. `HX-0198PV`. Give me a one-line instruction to send to the team and a short message for regular suppliers.
- **Finance inbox matching order:** PO number → project code anywhere on the invoice (header, order ref, delivery address line; match `HX-\d{4}[A-Z]+\d*`, tolerant of spaces, missing hyphen and lower case) → customer code `HX-0198` (assign to that customer's project if exactly one is open; otherwise use the items, e.g. panels vs heat pump parts, to suggest which project and send it to review) → site postcode → supplier + amount + date. Old pre-migration refs are looked up through the alias list. An invoice with no code goes to review with the agent's best guess and its reason.
- **Validation:** an HX code that doesn't exist, belongs to a closed/lost project, or doesn't fit the supplier's usual pattern is flagged, not posted.
- **Weekly report and VFD:** list costs that arrived without a project code by supplier, so we can see who isn't quoting it.

### Invoice types
- **Deposit invoice:** from `crm_quotes.deposit_pence` once the quote is accepted. One line: "Deposit for [quote title] (Q-000x)", VAT treated exactly as the quote's lines are.
- **Stage invoices:** from the payment schedule (HX-OG-05 or the MCS equivalent), if stages exist.
- **Final invoice:** the accepted quote's lines in full, then deposits and stage payments already invoiced shown as deductions, so the balance equals what's actually owed. Include the HX project ref, quote number and install date.
- **Credit notes** for corrections after an invoice is sent. No deletions.

### VAT
- Each line carries the VAT rate from the quote line (`vat_rate`). Map it to a QuickBooks TaxCode via `qbo_tax_code_map`. Send line amounts tax-exclusive with `GlobalTaxCalculation = TaxExcluded`.
- If any rate has no mapping, **block the push** and say which rate is unmapped. Never fall back to a default tax code.
- After QuickBooks creates the invoice, compare its `TotalAmt` and `TxnTaxDetail.TotalTax` with HAP's figures. If they differ by even 1p, flag the invoice as **"Totals mismatch — check before sending"** and show both.
- Step 0 must confirm whether the QuickBooks company is set up for VAT, because `company_settings.vat_number` is empty. Tell me what you find; don't guess.

### Flow
1. An invoice is created in HAP as **draft** (by me, or by Metis).
2. I review it on the project page: lines, VAT, deposits deducted, due date, customer.
3. I click **Push to QuickBooks**. HAP creates the invoice there **against the customer's project** (the project sub-customer), stores the QuickBooks ID and DocNumber, produces the invoice PDF (see "One invoice, the same for us and the customer") and saves it to `crm_documents` (category `invoice`) on that project.
4. **The invoice appears in the customer's portal automatically** as soon as it's in QuickBooks (see "Customer invoices in the portal"). Emailing the customer is a **separate Send click**: either QuickBooks' own send endpoint or HAP's existing mail flow with the PDF attached and a portal link (propose which).
5. Invoice numbering: let QuickBooks number invoices (or HAP, but **only one** of them). Explain the choice.

### One invoice, the same for us and the customer
- Each invoice has **one official PDF** per version, with the same number, lines, VAT, totals, dates and payment details as the invoice in QuickBooks. The file staff see in HAP, the file in QuickBooks' attachments and the file in the customer's portal are the **same file** (same `sha256`).
- Recommended: HAP renders it with its existing branded document generator (Heliaxis near-black and yellow, Arial, the same look as our quotes), using the figures **read back from QuickBooks** after the push, not HAP's own calculation, and attaches it to the QuickBooks invoice. If you'd rather use QuickBooks' own invoice PDF with a branded QuickBooks template, explain why in Step 0.
- The invoice shows the **project reference** (`HX-0198PVBS`), the site address, the quote number, and payment instructions asking the customer to use the invoice number and project reference as their bank reference.
- If an invoice changes before it's paid (credit note, correction), the new version replaces the old one in the portal, the old one is kept in the history, and the customer sees what changed.

---

## Customer invoices in the portal

- **Automatic:** when an invoice is pushed to QuickBooks, HAP adds it to the customer's portal under the **right project**, using the existing portal document system (`crm_documents.visible`, `release`, `portal_doc_notices`). No manual step.
- **A customer with several projects** (e.g. `HX-0198PVBS` now and `HX-0198HP` later) sees each project's invoices grouped under that project.
- **Portal "Invoices" section** per project: invoice number, date, due date, amount, amount paid, balance, and a status badge (`Due`, `Overdue`, `Part paid`, `Paid`), with the PDF to view and download. Also a project summary: contract value, invoiced to date, paid to date, balance remaining.
- **When an invoice is paid** (payment recorded in QuickBooks, picked up by webhook / CDC): mark it **Paid** in HAP and in the portal automatically, with the paid date, and add a **receipt** (`crm_documents` category `receipt`, same branding) to the portal. Part payments update the balance and show `Part paid`.
- **Notifications:** a new invoice or a payment receipt in the portal triggers the existing portal notice to the customer only if notifications for that customer are on (setting, default on); the email with the invoice attached still needs a Send click.
- The portal only ever shows a customer **their own** invoices and receipts, read through the portal's existing access checks. No QuickBooks data is fetched live from the portal; it reads HAP's synced tables.
- Voided invoices disappear from the portal list but stay in the history with a note; credit notes appear as their own document.

---

## Finance dashboard (Operations tab)

**The full build spec for this dashboard is in `docs/finance-dashboard-spec.md`** (definitions, calculations, layout, data layer, settings, edge cases, build steps D1–D8 and acceptance tests). Read it before building M6, and follow it where it is more detailed than the summary below.

Add a **Finance** dashboard inside HAP's existing **Operations** tab (find where Operations lives in the navigation). Visible only to users with a new `finance` entry in `profiles.portals` (admins by default). Layout to fit the existing HAP dashboard style; propose it in Step 0.

- **Bank balance:** from QuickBooks, labelled with when the bank feed was last reviewed, plus items still in "For review" if readable.
- **Cash flow forecast:** 13-week chart (from the VFD's forecast model), money in vs out per week, the low point and the minimum balance line.
- **Project pipeline by stage**, with counts and values: leads, surveys booked, quotes sent, accepted, scheduled, installing, handed over, fully invoiced, fully paid. Click through to the list.
- **Money in:** invoiced this month, received this month, debtors with ageing (current, 1–30, 31–60, 60+ days), top overdue customers.
- **Money out:** bills due this week (from the weekly payments report), overdue bills, supplier invoices waiting for approval.
- **Project margins:** table of live projects with quoted value, quoted cost, committed cost (POs), actual cost (bills), margin % and overrun flag; filter by technology code.
- **Margin by technology** (PV, BS, EV, AC, HP, IR) this month and year to date.
- **P&L headline:** this month vs last month vs same month last year (income, cost of sales, gross margin, overheads, net).
- **Tax and compliance dates:** next VAT return / payment, CIS return, corporation tax estimate (marked as estimate).
- **Iris's insights:** the latest warnings and a button to "Ask Metis about this".
- Figures come from HAP's synced tables and `qbo_financial_snapshots`, never live QuickBooks calls on page load. Show "last updated" and a refresh button.
- Mobile-friendly; every number clicks through to the records behind it.

---

## Finance in: QuickBooks → HAP

- **Invoice status and payments:** when a Payment is received in QuickBooks (webhook or CDC), update `crm_invoices.status` and add a row to `crm_payments` with `method`, `reference` and `paid_on`, linked to the invoice. Don't create a duplicate if the payment was already recorded manually in HAP: match on amount + date + reference and ask me if unsure.
- When the **deposit invoice is paid**, set `crm_projects.deposit_paid_at` / `deposit_ref` and trigger whatever HAP already does on deposit paid. Don't change that existing logic.
- **Project page:** a "Finance" panel showing invoiced, paid, outstanding, overdue days, each invoice with its status and a link to open it in QuickBooks.
- **Contact / organisation page:** QuickBooks balance and open invoices.
- **Finance dashboard:** see "Finance dashboard (Operations tab)". Cache reports in `qbo_financial_snapshots`; refresh on demand or nightly, not on every page load.
- **Paid invoices:** when a payment clears an invoice, set it to `paid` everywhere at once: `crm_invoices`, the project Finance panel, the dashboard and the customer's portal.
- **Job profitability (best effort):** compare quote cost (`cost_pence`) with sell price per project. If bills/expenses in QuickBooks are tagged to the project's customer or class, show actual costs too, and label clearly which figures are estimates.

---

## Metis tools

Add these to Metis's existing toolset (same tool framework, logged to `ai_usage`):

- `finance_lookup`: "what does Henry Price owe?", "which invoices are overdue?", "how much did we take in November?" Reads from HAP's synced tables and snapshots first and only calls QuickBooks when the data is stale. For analysis (margins, trends, forecasts, "how is the business doing") Metis uses the VFD tools instead; see the VFD section.
- `prepare_invoice`: "raise the deposit invoice for HX-0170", "do the final invoice for the Ton Pentre job". Creates a **draft** in `crm_invoices` using the deterministic invoice builder, then shows a card with the customer, lines, VAT, deductions, total and any warnings, plus buttons "Review", "Push to QuickBooks".
- `draft_payment_chaser`: writes a polite chaser for an overdue invoice into `assistant_drafts` (status `draft`), with the amount and invoice number filled from data.

Metis **can't** push to QuickBooks, send an invoice, record a payment, issue a credit note or change a customer in QuickBooks. Those are buttons a human clicks.

---

## Finance inbox → QuickBooks Bills

### Intake
- Add the finance mailbox as a `mail_boxes` entry with a new `finance` kind. Reuse the existing Graph sync, filing and rules.
- For each new message, triage it as one of: **supplier invoice**, **subcontractor invoice**, **credit note**, **statement**, **remittance advice** (a customer telling us they've paid), **payment reminder / chaser**, or **not finance**. Log Claude calls to `ai_usage` with features `finance_triage` and `bill_read`.
- Read each PDF/image attachment and extract: supplier name, supplier VAT number, invoice number, invoice date, due date, PO number or job reference if shown, lines (description, qty, unit price, VAT rate), net, VAT, gross, CIS deduction if shown, and bank details **only for display, never auto-saved**.
- Store the original file in Supabase Storage and the extraction in a new `supplier_invoices` table (propose the name), with a confidence score per field. Anything below the threshold is marked for review, not guessed.
- **Check the arithmetic in code:** lines add up to net, net + VAT = gross. If the supplier's own figures don't add up, flag it.

### Matching
- Match the sender to `suppliers` / `subcontractors` (email domain, VAT number, name). If there's no match, propose a new supplier for me to confirm.
- Match the invoice to the job and PO using the matching order in "Project codes on supplier orders" (PO number, then HX code, then postcode, then supplier + amount + date). Show the **PO vs invoice difference** line by line (price changes, extra items, quantities against `received_qty`).
- For subcontractor invoices, check against the assignment / sign-off (`assignment_id`, `signoff_id`, `labour`) and calculate the **CIS deduction in code** from the subcontractor's verified `cis_rate`, labour-only. If the sub is unverified or the verification is out of date, flag it and use the rate HAP's existing rules say to use.
- **Duplicate check:** same supplier + same invoice number, or same supplier + same gross within 30 days, is flagged as a possible duplicate and never posted automatically.
- Remittance advices: match to our open customer invoices and feed into the reconciliation agent below.

### Posting
- A review screen per invoice: original PDF on the left, extracted data and the matched PO on the right, differences highlighted, editable fields.
- I click **Approve & post to QuickBooks**. HAP creates a QuickBooks **Bill** (vendor, `DocNumber` = supplier's invoice number, `TxnDate`, `DueDate`, lines with expense account or item from `qbo_item_map`, `TaxCodeRef` from `qbo_tax_code_map`, the HX project ref in the memo) and uploads the PDF as an **Attachable** linked to that Bill.
- Update the PO (`supplier_invoice_ref`, `supplier_invoice_pence`, `review_status`) and link the Bill in `qbo_entity_map`.
- **CIS in QuickBooks:** check in Step 0 how the API supports CIS on UK bills. If it doesn't support it cleanly, post the bill gross, record the CIS deduction in HAP, and tell me how the accountant wants it entered. Don't invent a workaround.
- **Bank details on a supplier invoice that differ from the ones we hold** are shown as a red warning ("possible invoice fraud: check by phone before paying"). HAP never changes a supplier's bank details from an email.

---

## Supplier and subcontractor accounts: terms and a live report

The `suppliers` table is empty today and has no terms fields; 7 subcontractors exist, with accounts details in `subcontractors.details` (`accountsEmail`, `primaryContact`, etc.). Build proper supplier accounts.

### Terms and contacts per supplier (and per subcontractor)
- **Payment terms**, picked from a list I manage: e.g. proforma / pay before dispatch, on delivery, 7 / 14 / 30 days from invoice, 30 days end of month, 60 days end of month, custom (number of days + from invoice date or month end).
- **Credit limit** and current account status (open / on stop / closed), **our account number** with them, **early-payment discount** (e.g. 2.5% if paid within 10 days) and **statement day** (when they send statements).
- **Contacts** with roles: accounts / credit control (who gets statement and balance requests), sales rep, orders, deliveries. Several per supplier. Only these stored contacts are ever emailed; never an address picked up from an incoming email.
- Bank details are held once, set by an admin, and changes need a second admin's approval and a recorded phone check. Never changed from an email.
- **QuickBooks:** sync each supplier to a QuickBooks **Vendor**, and their terms to a QuickBooks **Term** (`TermRef` on the vendor), so bills posted from HAP get the right due date in QuickBooks too. Subcontractors are vendors as well, with their CIS details.
- **Due dates:** when a supplier invoice is posted, HAP works out the due date from the terms. If the invoice states a different due date, flag the difference; use the earlier date unless I change it.

### Live supplier report
On each supplier's page, and as a **Suppliers** report under the Finance dashboard in Operations, updated in real time from HAP's synced data (webhooks / CDC, no live QuickBooks calls on page load):
- **Balance owed** now, and **ageing** (not yet due, due this week, overdue 1–30 / 31–60 / 60+ days)
- **Due this week** and next, with early-payment discounts we'd lose if we miss the date
- **Credit limit used** (balance + approved but unposted invoices + open POs) vs the limit, with a warning at 80% and when we'd go over on a new PO
- **Committed spend:** open POs not yet invoiced, by project
- **Spend** this month / year to date, by project and by technology code
- **Payment performance:** average days we take to pay vs their terms, and any late payments
- **Statement check:** the last statement received and whether it agreed with our ledger (see the VFD's statement requests)
- Invoices disputed or on hold, and credit notes owed to us
- Export to CSV / PDF

A **Suppliers overview** lists every supplier and subcontractor with balance, overdue, credit used and next payment date, sortable, with the total owed at the top.

---

## Reconciliation agent

### How it works with the existing QuickBooks bank feed
Our bank already feeds into QuickBooks, so **QuickBooks is where bank lines meet invoices and bills**. HAP has no bank connection of its own.

- **HAP's job is to make sure everything that should be in QuickBooks is already there before the money moves:** every customer invoice (deposit, stage, final) and every approved supplier/subcontractor Bill, with clear references. Then, when a bank line arrives in the feed, QuickBooks suggests a **Match** to the open invoice or bill, and one click records the Payment or BillPayment correctly.
- **HAP does not create Payments, BillPayments, Deposits or Purchases in QuickBooks for bank money.** Those are created by matching in the bank feed. That's what stops duplicates: anything created through the API goes straight into the ledger, so if HAP also recorded it, the feed would bring the same money in a second time.
- **Exception:** a payment that never touches the bank feed (e.g. cash, or a card terminal that settles elsewhere) can be recorded from HAP, behind the approval queue, with a warning that it must not also be matched in the feed.
- **The API (as far as we know) can't read the bank feed's "For review" list** or complete a bank reconciliation. Those stay in QuickBooks. Verify this in Step 0; if Intuit now exposes the feed, tell me before using it.
- **Help with matching:** put the HAP reference (HX ref and invoice number) in the invoice's payment instructions so customers use it as the bank reference, and give me suggested QuickBooks **bank rules** (as a list I set up by hand) for regular suppliers.
- HAP reads the results back: Payments, BillPayments and anything else posted to the bank account, via webhooks and CDC.
- **HAP never initiates a payment.**

### Fully automatic matching: QuickBooks matches, HAP checks
The goal is **no clicks for routine matches**. Split the work like this:

1. **HAP makes every match obvious.** Every customer invoice and approved bill is in QuickBooks before the money arrives, with exact amounts, the right customer/supplier, and the HX reference / invoice number in the payment reference. The more exact the records, the higher QuickBooks' confidence.
2. **QuickBooks' Accounting Agent does the matching in the bank feed.** QuickBooks Online now has AI matching on the bank transactions page, with "Ready to post" and an **auto-post** option that matches and posts high-confidence transactions automatically. In Step 0, confirm which of these are available on QuickBooks Online Plus in the UK and what the auto-post rules cover. Then give me a short setup checklist: which auto-post options to turn on, and which **bank rules** (with "automatically confirm") to create for regular costs such as fuel, software subscriptions, insurance and bank charges.
3. **HAP's reconciliation agent audits everything QuickBooks posted**, every day:
   - every bank movement posted in QuickBooks is checked against HAP's records: right invoice, right customer, right amount, right job
   - wrong matches (e.g. a payment applied to the wrong customer's invoice of the same amount) are flagged with the correct match and how to fix it
   - postings straight to income or expenses that should have been matched to an invoice or bill are flagged
   - anything still left unmatched for more than 3 working days is listed with the agent's best suggestion and its reason
4. **Corrections:** when the fix is a change to HAP's records, the agent makes it and logs it. When the fix is in QuickBooks, it goes into the approval queue with the exact change. HAP doesn't silently rewrite the books.

Don't build browser automation that clicks around the QuickBooks website, and don't disconnect the QuickBooks bank feed so HAP can post bank transactions itself. Both are fragile and would break QuickBooks' own reconciliation.

### What the agent does (daily, Vercel Cron, plus a "Run now" button)
1. **Customer money in:** read the Payments created in QuickBooks (from bank-feed matches) and apply them to HAP invoices; update invoice status, `crm_payments` and the deposit-paid trigger. Use remittance advices from the finance inbox to tell me what's on its way. Handle part payments, overpayments and one payment covering several invoices.
2. **Supplier money out:** read BillPayments and mark the Bills and POs paid (`purchase_orders.paid_on`).
3. **Money posted in QuickBooks that HAP can't place:** deposits or receipts posted to income or "uncategorised" instead of being matched to an invoice, and expenses posted directly instead of against an approved Bill. For each, suggest which HAP invoice or bill it probably belongs to and how to fix it in QuickBooks (e.g. "this £2,400 from H PRICE was added as income; undo it in the bank feed and match it to invoice 1042 instead").
4. **Exceptions it reports:**
   - money received that matches nothing (unknown payer)
   - invoices overdue, part-paid or overpaid
   - bills approved but not paid by their due date, and bills paid twice
   - POs delivered but never invoiced, and supplier invoices with no PO
   - deposits paid in QuickBooks but not marked paid in HAP (or the reverse)
   - CIS deducted that doesn't match the sub's verified rate
   - HAP vs QuickBooks totals that differ
   - open invoices or bills older than a few days that look like they've been paid but not matched in the bank feed (e.g. an unmatched posting of the same amount)
5. Each finding has a confidence score and a plain-English reason ("£2,400.00 from H PRICE ref HX0170 matches deposit invoice 1042 exactly").
6. **Writing:** the agent updates HAP's own records from what QuickBooks already shows. Anything it would write to QuickBooks (only the exceptions above, e.g. a non-bank payment) goes into an **approval queue**. No auto-posting to QuickBooks.
7. Every finding, approval and undo is logged in `qbo_sync_log` with who approved it.

The matching rules are deterministic code with tests. Claude is used only to read documents, explain exceptions and suggest a match when the rules can't decide, and its suggestions always go to the approval queue.

---

## Weekly payments report

- Runs **every Monday at 07:00 UK time** (Vercel Cron, Europe/London so it follows BST), and on demand from the finance dashboard.
- **To pay this week:** approved bills and subcontractor payments due in the next 7 days, grouped by due date, with supplier, invoice number, job, gross, CIS deducted and net payable. Total at the top.
- **Overdue to pay:** anything past its due date, oldest first.
- **Waiting for approval:** supplier invoices in the inbox not yet approved, with their due dates, so nothing goes overdue while it's sitting in review.
- **Due to come in:** customer invoices due this week and overdue, with days overdue and the last chaser sent.
- **Cash view:** the bank account balance from QuickBooks, minus payments due this week, plus receipts expected, so I can see the expected position at the end of the week. Label it "QuickBooks balance, as of [last bank feed review]": it's only as current as the transactions that have been accepted from the feed, and the number of items still in "For review" (if readable) should be shown next to it.
- **Flags:** possible duplicates, changed bank details, unverified CIS subs, and invoices with totals mismatches.
- Delivered as a page in HAP, an email to the finance roles (through HAP's mail system, the one automated send this brief allows, because it goes only to our own staff and an admin can turn it off), a notification, and a short Metis summary ("£X to pay this week across N bills; £Y overdue from customers").
- Figures come from HAP's synced tables, refreshed from QuickBooks just before the report runs. Mark any figure that's stale or estimated.
- HAP **never pays anything.** The report is for me to make the payments in the bank.

---

## Iris: the VFD (Virtual Finance Director), feeding Metis

The VFD is called **Iris**. Use that name in the UI, in Metis's replies ("Iris says…", "Iris flagged…") and on emails; "VFD" is only the internal name for the module and tables. Iris is Heliaxis's virtual finance director: a finance agent inside HAP that produces management reports, analyses how the business is doing, watches for problems, and answers questions like "are we making money on batteries?", "can we afford another installer in March?", "why was October's margin down?", "how is HX-0198PVBS doing against its quote?".

### How the VFD and Metis fit together
- **Metis stays the one assistant I talk to** (in HAP and in the desktop app). The VFD is a specialist behind her. I ask Metis; Metis asks the VFD; the VFD answers with figures, analysis and links; Metis gives me the overview in her own voice and says when a figure comes from the VFD.
- The VFD is a **server-side module in HAP** (its own folder, e.g. `src/lib/vfd/`), not a separate app and not a second chat assistant. It owns: the finance data pack builder, all finance calculations, the forecast model, scheduled reports and the insights store.
- **VFD tools for Metis** (added to her existing toolset):
  - `vfd_overview(period)`: headline position (sales, gross margin, overheads, profit, cash, debtors, creditors) for a week / month / quarter / year to date, with the key changes and what's driving them
  - `vfd_project_margin(project_ref)`: one project's quoted, committed and actual costs and income, margin, and any overrun
  - `vfd_margin_by(dimension, period)`: margin by technology code, by job, by lead source or by month
  - `vfd_cashflow(weeks)`: the cash forecast, with the low point and when it happens
  - `vfd_what_if(assumptions)`: runs the forecast model with changed assumptions (hire, price change, a big job slipping) and returns the difference
  - `vfd_alerts()`: open warnings
  - `vfd_ask(question)`: anything else, answered from the data pack with sources
- **Proactive:** the VFD writes **insights** into a `vfd_insights` table (kind, period, headline, detail, figures jsonb, severity, source links, created_at, read_at). Metis mentions unread important ones when I next talk to her ("Iris flagged that HX-0126PVBS is 14% over its quoted cost"), and urgent ones also go to `notifications`.
- **Warnings the VFD watches for**, with thresholds in settings:
  - a project's actual + committed costs going over its quoted cost by more than X%
  - a project's margin below the target for its technology
  - cash forecast dropping below the minimum balance
  - debtors overdue beyond X days, or one customer over X% of debtors
  - an overhead category jumping month on month
  - costs arriving without a project reference
- Same permissions as the rest of finance: only finance roles can reach VFD tools and insights, and Metis must refuse VFD questions for anyone else.

### Supplier statement and balance requests (the VFD's emails)
The VFD keeps our supplier balances honest by asking suppliers what they think we owe and checking it against our books.

- **What it sends:** a short, polite request to the supplier's stored **accounts contact** asking for a current statement of account or balance, quoting our account number with them. Optional second message if there's no reply after 7 days. Nothing else: no payment promises, no disputes, no negotiation, no bank details, no attachments except our own remittance summary if I turn that on.
- **When:** monthly after each supplier's statement day, or on demand ("ask Pentland for a statement" in Metis or a button on the supplier page), and automatically when the VFD sees a reason (e.g. a supplier's invoices stop matching our POs, or a statement hasn't arrived for 2 months).
- **Sending rules:** sent from the finance mailbox through HAP's mail system, signed **"Iris, Heliaxis Accounts"** with a short line saying the request was sent automatically by our accounts system and that replies go to the finance team (Iris must never claim to be a person), using **fixed templates I approve once** in settings (the VFD fills in names, account numbers and dates only). Each supplier has an on/off switch (default **off** until I turn it on for that supplier); a global pause switch; at most one request per supplier per month unless I ask. All sends appear in the supplier's mail thread and in `qbo_sync_log`. This is the second automatic send this brief allows; everything else still needs a Send click.
- **When the reply comes in** (finance inbox triage recognises statements): read the statement and **reconcile it against our ledger** (QuickBooks Bills, BillPayments and credit notes for that vendor), then report:
  - invoices on their statement that we don't have (missing invoices, chase a copy)
  - invoices we have that aren't on their statement
  - payments we made that they haven't applied
  - amount differences and credit notes not yet received
  - their balance vs ours, and whether it agrees
- The result goes on the supplier page ("statement agreed on 3 Dec" or the differences), into `vfd_insights`, and to Metis. Drafting a reply about a difference is a **draft** for me to send (`assistant_drafts`).
- **Fraud guard:** if a reply asks us to change bank details or pay a different account, the VFD doesn't act on it, flags it red to admins and suggests phoning the supplier on the number we already hold.

### Rules for the VFD
- **Every number is calculated in code** from QuickBooks reports and HAP data, then handed to Claude. Claude writes the commentary, explains the causes and suggests actions. It never calculates a figure itself and never states a number that isn't in the data it was given.
- Each claim in the commentary links to the figure behind it (click through to the report, job or transaction).
- Recommendations are labelled as suggestions. Tax and statutory items are flagged "check with our accountant". It's management information, not audited accounts or regulated financial advice.
- Use the strongest Claude model HAP already uses for analysis, with prompt caching on the data pack. Log to `ai_usage` as feature `vfd_report` / `vfd_ask` (with the calling Metis thread in `ref`).

### Data the VFD works from
- **QuickBooks:** ProfitAndLoss (monthly, and by Class and by Customer), BalanceSheet, CashFlow, AgedReceivables, AgedPayables, plus the Bills, Invoices and Payments already synced.
- **HAP:** enquiries and lead sources, quotes (sent, accepted, lost and why), pipeline value and expected install dates, accepted quote costs vs sell prices, purchase orders, subcontractor costs and CIS, install days and teams, marketing spend (`pv_settings.spend`, if that's what it holds).
- **Classes:** a QuickBooks **Class per technology code** (PV Solar, BS Battery, EV Chargers, AC General electrics, HP Heat pumps, IR Infrared, and Overheads) set **per line** on every invoice and bill line pushed from HAP, so a `HX-0198PVBS` project's panels and battery land in their own classes and the P&L can be split by technology. Lines that can't be split (e.g. scaffolding on a PV + battery job) go to the project's first technology, or are apportioned by a rule I set. Classes are included in Plus and are a standard (not premium) API field; give me the steps to switch class tracking on (per line) if it's off.

### Reports
- **Weekly flash** (with the Monday payments report): cash position, money in and out last week, invoices raised, quotes sent and accepted, anything urgent.
- **Monthly management pack** (by the 5th working day, for the previous month), as a HAP page with a PDF export in Heliaxis branding:
  1. One-paragraph summary: how the month went and the three things that matter most
  2. P&L vs last month, the same month last year and budget (if a budget is entered)
  3. Gross margin by technology and by job: quoted margin vs actual margin, worst five jobs and why
  4. Overheads trend and any cost that jumped
  5. Cash: bank balance, debtor days, creditor days, overdue debt, and a **13-week cash flow forecast** built from accepted quotes and their payment stages, pipeline weighted by win rate, bills due, payroll/recurring costs and VAT/CIS payment dates
  6. Sales: enquiries by source, conversion rate, average job value, quote-to-cash time, lost reasons, cost per won job by lead source
  7. Operations: install days booked vs capacity, revenue per install day
  8. Tax and compliance diary: VAT return and payment dates, monthly CIS return date, corporation tax estimate (clearly marked as an estimate)
  9. Risks and suggestions: e.g. one customer is 30% of debtors; margin on infrared is below target; cash dips below £X in week 9
- **Ask the VFD through Metis:** in Metis chat (and the desktop app), questions answered from the same data, with figures and links. "What if" questions ("what if we hire another installer at £X?") run through a deterministic forecast model with the assumptions shown and editable.

### Settings
- Budget by month and category (entered by me, or imported from a spreadsheet).
- Targets: gross margin per technology, debtor days, minimum cash balance. The VFD reports against them.
- Recurring costs not yet in QuickBooks as bills (payroll, rent, finance repayments) for the forecast.

---

## Settings screen (admin only)

- Connect / Disconnect QuickBooks (OAuth), company name, realm ID, connection status, refresh-token expiry date, last sync and last error.
- VAT rate → TaxCode mapping and line category → Item/account mapping, with dropdowns loaded from QuickBooks (`TaxCode`, `Item`, `Account` queries).
- Default payment terms and due-date rule; who can push invoices.
- "Run reconciliation now" button and a view of `qbo_sync_log` with filters.

---

## Safety rules

- **Nothing is emailed or messaged to a customer or supplier** (invoice email, chaser, reminder, reply to the finance inbox) without an explicit **Send** click. The only automatic outward actions are: publishing a pushed invoice, a receipt or a paid status to that customer's own portal, and the VFD's templated statement / balance requests to suppliers that I've switched on.
- **HAP never makes or schedules a payment** and never stores or changes supplier bank details from an email.
- **Nothing is written to QuickBooks** without an explicit **Push** click by a user with the right role. Show exactly what will be created before the push.
- No deletes in QuickBooks. Voids and credit notes only, each behind a confirmation dialog stating what changes.
- Every push and pull is logged with who did it. Errors show a clear message (expired connection, unmapped VAT rate, customer conflict, API limit) and never a blank screen or a silent failure.
- Finance data respects `profiles`: only users with the `finance` portal see the dashboard, margins, P&L and the VFD; installers and subcontractors never see balances, margins or P&L.
- No tokens, client secrets or full API payloads in logs or error messages sent to the browser.

---

## Phase 2 (design for it, don't build yet)

- QuickBooks Payments "Pay now" links on invoices (needs the payments scope and QuickBooks Payments enabled).
- Real job costing: actual bills and subcontractor costs per project against the quoted cost.
- Metis morning summary: "3 invoices overdue, £X outstanding, £Y received yesterday".

---

## Milestones (each must run before the next)

| # | Milestone |
|---|---|
| M0 | **Part A in HAP:** customer refs (`HX-0198`), leads separated from projects, project refs from the technology codes (`HX-0198PV`, `HX-0198PVBS`, `HX-0198HP`…), approved migration with legacy refs kept, every screen/document/integration updated |
| M1 | Sandbox connection: OAuth connect/disconnect, encrypted token storage, locked refresh with rotation, `invalid_grant` handling, settings page |
| M2 | Customer matching and push (with the "pick a candidate" UI); project sub-customers named by HX ref, created on acceptance, plus the approved backfill; tax code and item mapping screens; HX ref on PO PDFs |
| M3 | Invoice builder (deposit, stage, final, credit note) with unit tests, plus a **dry run** over every accepted quote that reports HAP vs QuickBooks totals without writing anything |
| M4 | Push to QuickBooks against the project, one official PDF (same file for us, QuickBooks and the customer), automatic portal publishing, separate Send flow |
| M5 | Webhooks (CloudEvents + signature check) and CDC reconciliation; payments into `crm_payments`; invoices marked paid in HAP and the portal with a receipt; deposit-paid trigger |
| M6 | Project/contact finance panels, portal Invoices section, and the Finance dashboard in the Operations tab (`finance` portal permission) |
| M7 | Metis tools (`finance_lookup`, `prepare_invoice`, `draft_payment_chaser`) |
| M8 | Supplier & subcontractor accounts (terms, credit limits, contacts, QuickBooks Vendors + Terms), then the finance inbox: triage, extraction, supplier/PO/subcontractor matching, due dates from terms, duplicate and bank-detail checks, review screen, post as Bill with attachment; live supplier report |
| M9 | Reconciliation: QuickBooks auto-post setup checklist and bank rules list, then HAP's audit agent (wrong matches, unmatched items, fix-it suggestions, approval queue) |
| M10 | Weekly payments report (page, email, notification, Metis summary) |
| M11 | VFD: Classes on pushed lines, data pack builder and calculations with tests, project margins (quoted vs committed vs actual), weekly flash and monthly management pack |
| M12 | VFD → Metis: the `vfd_*` tools, `vfd_insights` and warnings, supplier statement requests and statement reconciliation, 13-week cash flow forecast, budget and targets, what-if model; then production keys |

### Tests
- Pence ↔ pounds conversion and rounding; VAT per line vs QuickBooks' calculation.
- Final invoice = quote total − deposits − stage invoices, including part-paid cases.
- Token refresh: concurrent refreshes, rotated token saved, `invalid_grant` disconnects cleanly.
- Webhook signature: valid, invalid, wrong content type, duplicate event.
- `requestid` idempotency: a retried push never makes a second invoice.
- Permissions: roles without finance access get nothing; Metis can't push or send.
- Supplier invoice extraction: arithmetic checks, low-confidence fields go to review, duplicate detection, changed bank details warning.
- CIS deduction: labour-only, verified vs unverified rates, against HAP's existing rules.
- Reconciliation: exact, part, over and multi-invoice payments read back from QuickBooks; HAP never creates a Payment/BillPayment for money that comes through the bank feed; a sandbox test showing a feed transaction matches the HAP-created invoice/bill with no duplicate.
- Weekly report: due-date windows across BST/GMT changes; totals equal the sum of the lines.
- Suppliers: due date from each terms type (incl. end of month); credit limit warning including open POs; statement reconciliation finds a missing invoice, an unapplied payment and an amount difference; requests only go to stored accounts contacts, only for suppliers switched on, at most monthly; a bank-change request is flagged and never acted on.
- Migration: 185 rows become customers with leads and keep every quote, email, diary entry and document; exactly the real jobs become projects; before/after counts match.
- Portal: a pushed invoice appears under the right project for that customer only; the portal PDF has the same sha256 as the HAP and QuickBooks copies; a payment in QuickBooks marks it Paid in the portal with a receipt; part payments show the right balance; another customer's portal never shows it.
- Reconciliation audit: a deliberately wrong sandbox match (same amount, wrong customer) is caught.
- Projects: one QuickBooks customer per customer ref and one QuickBooks project per project ref (no duplicates on retry or backfill); a solar + battery + heat pump quote creates `HX-0198PVBSHP` by default, or `HX-0198PVBS` + `HX-0198HP` with the deposit split correctly when I split it; codes always join in the fixed order; bill lines carry the project and Class; supplier invoices matched by HX code in the header, order ref or delivery address; unknown or closed HX codes are flagged.
- VFD: every figure in the commentary exists in the data pack (automated check that rejects a report with an unsourced number); forecast arithmetic; margin by technology adds up to the P&L total; Metis only reaches VFD tools for finance roles; a cost overrun on a test project raises an insight that Metis then mentions.

At the end, update the README with how to connect a sandbox company, how to set the env vars (`QBO_CLIENT_ID`, `QBO_CLIENT_SECRET`, `QBO_REDIRECT_URI`, `QBO_WEBHOOK_VERIFIER`, `QBO_ENV`, token encryption key), how to map a new VAT rate or item, and how to reconnect when the connection drops.

---

## How to work

- Ask me at most **3 questions**, and only if the answer changes the architecture. Otherwise pick sensible defaults and tell me what you chose.
- Keep changes in small, reviewable commits per milestone.
- Don't change existing HAP behaviour except where this brief says to.
- Don't give tax or accounting conclusions in code comments or UI copy. Where a VAT or accounting treatment is a judgement call, make it a setting and flag it to me to check with our accountant.
