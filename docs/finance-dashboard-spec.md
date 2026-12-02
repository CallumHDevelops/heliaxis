# HAP Finance dashboard: build spec

Companion to `docs/quickbooks-integration-brief.md`. Read that first: this spec uses its data model (`crm_invoices`, `qbo_entity_map`, `qbo_financial_snapshots`, supplier accounts, `vfd_insights`), its reference scheme (customer `HX-0198`, project `HX-0198PVBS`) and its rules (code calculates, Iris / Metis explain; nothing live from QuickBooks on page load).

**Goal:** one place in HAP where I can see, in under a minute, how much cash we have, what's coming in and going out, how every live job is doing against its quote, and what Iris thinks needs my attention.

---

## 1. Where it lives and who sees it

- **Location:** HAP → **Operations** → **Finance**. Find where the Operations tab is built and follow its existing layout, components, typography and chart library. Don't add a new UI framework or chart library unless HAP has none; if so, propose one in Step 0.
- **Access:** only users with `finance` in `profiles.portals` (admins get it by default). Everyone else gets no Finance menu item, and the API routes return 403. Check this server-side, not just by hiding the menu.
- **Sub-tabs:**
  1. **Overview**
  2. **Cash**
  3. **Projects**
  4. **Customers** (money owed to us)
  5. **Suppliers** (money we owe)
  6. **Reports** (P&L and Iris's packs)
- The URL holds the sub-tab and filters (e.g. `/admin/operations/finance/projects?tech=PV&period=ytd`) so I can bookmark and share a view with another finance user.

---

## 2. Global filters and conventions

- **Period:** This week, This month, Last month, This quarter, Year to date (financial year), Last 12 months, Custom. Week = Monday to Sunday, Europe/London.
- **Financial year:** starts **1 September** (year end 31 August), held in settings so it can be changed. I think that's right but haven't confirmed it: in Step 0, check it against QuickBooks (Settings › Advanced › Accounting, "First month of financial year") and tell me if they differ. Year-to-date figures, comparisons with last year, budgets and Iris's reports all use this year.
- **Compare to:** previous period / same period last year / budget (if entered) / none.
- **Technology filter:** All, PV, BS, EV, AC, HP, IR (from the codes settings table). A project with several codes (e.g. `PVBS`) appears under each of its codes; margin-by-technology uses per-line Classes so totals aren't double counted. Say so in a tooltip.
- **Money:** stored and calculated in **integer pence**; shown as £ with thousands separators, no pence on tiles (pence in tables). **Ex VAT** everywhere except bank balance, cash forecast, customer balances and supplier balances, which are **gross** because that's the cash that moves. Every figure says which ("ex VAT" / "inc VAT") in its label or tooltip.
- **Freshness:** every tile, chart and table shows "Updated hh:mm" from its data's `fetched_at` / last sync time. Older than 24 hours turns amber with "may be out of date"; a refresh button re-syncs (rate-limited to once every 5 minutes per user).
- **Drill-down:** every number is clickable and opens the records behind it (filtered list, project, invoice, bill, QuickBooks link).
- **Colours:** use HAP's existing palette. Red = needs action (overdue, overrun, below minimum), amber = warning (approaching threshold), neutral otherwise. Never rely on colour alone: add an icon or a word.

---

## 3. Data layer

### 3.1 Sources
- **HAP tables:** customers / leads / projects (after Part A), `crm_quotes`, `crm_invoices`, `crm_payments`, `purchase_orders` + lines, supplier invoices, suppliers / subcontractors with terms, `vfd_insights`, settings.
- **QuickBooks (via sync, never live on page load):** bank account balances (`Account` where `AccountType = Bank`), ProfitAndLoss (monthly, by Class, by Customer), BalanceSheet, AgedReceivables, AgedPayables, plus synced Invoices, Payments, Bills, BillPayments, Vendors.

### 3.2 Finance read model
Build a read model in Postgres so the dashboard queries are simple and fast:
- **Views / functions** (or materialised views refreshed by triggers / cron, your choice; explain it) named `fin_*`, e.g.:
  - `fin_bank_balance` (per account and total, with as-of time)
  - `fin_customer_balances` (per customer and per project: invoiced, paid, balance, ageing bucket)
  - `fin_supplier_balances` (per supplier: balance, ageing, due dates, credit used)
  - `fin_project_margin` (one row per project, definitions in §5)
  - `fin_pipeline` (counts and values per stage)
  - `fin_cash_forecast` (13 weekly rows, definitions in §4.2)
  - `fin_pnl_monthly` (from QuickBooks snapshots, by month and Class)
- All calculations live in one place (SQL functions or a single TypeScript module, e.g. `src/lib/vfd/metrics.ts`) and are **shared with Iris**: the dashboard and Iris must never disagree about a number. Unit-test every calculation with fixed fixture data.
- RLS: `fin_*` objects are readable only through server routes running as the signed-in finance user, or with security-definer functions that check the `finance` permission.

### 3.3 Refresh
- Webhooks and CDC (from the main brief) keep invoices, payments, bills and vendors current within minutes.
- Reports (P&L, balance sheet, ageing) are snapshotted **nightly at 02:00** and on demand, stored in `qbo_financial_snapshots`.
- Bank balances refresh every 2 hours during working hours (07:00–19:00 UK) and on demand.
- Log every refresh with its CorePlus call count so I can see API usage.

### 3.4 API
- Server route handlers under the existing admin API pattern, e.g. `GET /api/admin/finance/overview?period=…&compare=…&tech=…`, one per sub-tab, returning ready-to-render JSON (no calculation in the browser).
- Responses cached per filter combination for 60 seconds; busted when a relevant sync lands.
- Target: each sub-tab loads in **under 1.5 s** with a year of data.

---

## 4. Sub-tabs

### 4.1 Overview
**Top row: six KPI tiles**, each with value, comparison (arrow + %), sparkline (last 12 weeks or months) and drill-down:

| Tile | Definition | Drill-down |
|---|---|---|
| **Bank balance** | Sum of QuickBooks bank account balances (gross), as of the last sync. Subtitle: "Bank feed last reviewed …" if known, and items still "For review" if the API exposes them | Cash tab |
| **Owed to us** | Total customer balances (gross); subtitle: of which overdue | Customers tab, filtered overdue |
| **We owe this week** | Approved supplier and subcontractor payments due Mon–Sun this week (gross, after CIS); subtitle: overdue | Suppliers tab, due this week |
| **Cash low point** | Lowest closing balance in the 13-week forecast, and the week it happens. Red if below the minimum balance setting | Cash tab |
| **Gross margin** | (Income − cost of sales) ÷ income for the period, from QuickBooks P&L; subtitle: £ gross profit | Reports tab, P&L |
| **Weighted pipeline** | Sum of open quote values × win probability by stage (§4.3), ex VAT | Projects tab, pipeline |

**Below the tiles:**
- **Cash forecast chart** (compact version of §4.2): 13 weekly bars of money in and money out, line for closing balance, dashed line for the minimum balance.
- **Pipeline by stage** (§4.3): horizontal bars with count and value per stage.
- **Iris's insights:** the 5 most important open items from `vfd_insights` (severity, headline, figure, link), each with "Ask Metis about this" (opens Metis with the insight preloaded) and "Dismiss" (records who dismissed it and when).
- **This week:** two short tables side by side: *To pay* (supplier, project ref, due, amount) and *Due in* (customer, project ref, invoice, due, amount, days overdue).
- **Debtor ageing bar:** current / 1–30 / 31–60 / 61–90 / 90+ days.

### 4.2 Cash
- **13-week forecast table and chart**, weeks Mon–Sun, starting with the current week:
  - **Opening balance:** week 1 = bank balance; each later week = previous week's closing.
  - **Money in:**
    - open customer invoices by **expected payment date** = due date + that customer's average days late (default 0; cap at 60). Already overdue: in week 1, or week 2 if the customer has a history of paying late. Show them as "overdue, expected"
    - **scheduled but not yet invoiced** stage payments on accepted projects (from the payment schedule and install dates)
    - **weighted pipeline** deposits: open quotes × win probability, deposit timed at expected acceptance + 7 days. Separate layer, **off by default**, toggle "include pipeline"
    - other expected receipts entered manually (e.g. a grant payment)
  - **Money out:**
    - approved supplier and subcontractor bills by due date (net of CIS)
    - supplier invoices awaiting approval, by due date (separate shade: "not yet approved")
    - open POs not yet invoiced, by expected invoice date (PO required-by date) + supplier terms
    - CIS payments to HMRC (monthly, by the date in settings)
    - VAT payments (estimated amount and due date per VAT period, marked "estimate")
    - recurring costs from settings: payroll, rent, finance repayments, subscriptions, insurance (amount, frequency, next date)
    - other expected payments entered manually
  - **Closing balance** = opening + in − out.
- Each cell drills down to its items. Hovering a week shows the biggest items in and out.
- **Scenario toggles** (don't change stored data): include pipeline; customers pay X days late; delay a project's payments by N weeks. Changes show as a second line on the chart.
- **Minimum balance** line from settings; weeks below it are red.
- **Actual vs forecast:** for past weeks (last 8), show what we forecast vs what actually happened, so I can see how reliable the forecast is.
- **Settings link:** recurring costs, minimum balance, VAT/CIS dates, default late-payment assumption.

### 4.3 Projects
**Pipeline by stage** (counts, value ex VAT, and average days in stage):

| Stage | Source | Value used | Win probability (default, editable in settings) |
|---|---|---|---|
| Leads (no quote) | leads with no quote | none (count only) | none |
| Survey booked | leads with a survey booked | none (count only) | none |
| Quote sent | leads with a sent, unexpired quote | latest quote total | 30% |
| Accepted | projects created, no install date | accepted quote total | 100% |
| Scheduled | projects with an install date | accepted quote total | 100% |
| Installing | projects in progress | accepted quote total | 100% |
| Handed over | handover done, balance still to invoice or collect | accepted quote total | 100% |
| Fully invoiced | invoiced = contract value, balance outstanding | balance outstanding | 100% |
| Fully paid | closed in the period | contract value | 100% |

After a year of data, replace the default "quote sent" probability with our actual win rate (quotes accepted ÷ quotes sent, last 12 months), shown next to the default so I can choose.

**Project margin table:** one row per live project (and closed ones in the period, via a filter):

| Column | Definition |
|---|---|
| Project ref / customer / technologies / stage | from HAP |
| Contract value | accepted quote total ex VAT, plus approved variations |
| Quoted cost | Σ quote line `cost_pence × qty` for the accepted quote (+ variations) |
| Committed cost | open PO lines not yet invoiced, ex VAT |
| Actual cost | supplier / subcontractor bills assigned to the project, ex VAT. Subcontractor labour at its **gross** value: CIS is a deduction paid to HMRC, not a saving |
| Forecast final cost | max(quoted cost, actual + committed), unless the project is marked complete, then actual |
| Forecast margin £ / % | contract value − forecast final cost; ÷ contract value |
| Quoted margin % | (contract value − quoted cost) ÷ contract value |
| Variance | forecast margin % − quoted margin % (percentage points) |
| Invoiced / paid / balance | from `crm_invoices` |
| Flag | red if actual + committed > quoted cost by more than the overrun threshold (default 5%), or forecast margin below the technology target; amber within 2 points of either |

- Sort by any column; default sort: worst variance first.
- Filters: technology code, stage, owner, period, "only flagged".
- Row click opens the project's Finance panel: cost lines by category (materials, labour, scaffolding, hire, other), quoted vs actual per category, the POs and bills behind them, unassigned costs that might belong to it (suggested by Iris).
- Totals row at the bottom.

**Margin by technology:** bar chart for the period: income, cost and gross margin % per technology code (from QuickBooks P&L by Class), with the target per technology as a marker.

### 4.4 Customers (money owed to us)
- **Summary:** total owed, overdue, debtor days (trade debtors ÷ invoiced sales in the last 90 days × 90), average days to pay.
- **Ageing table** per customer: customer ref, name, projects, current, 1–30, 31–60, 61–90, 90+, total, last payment date, last chaser sent.
- **Concentration warning** if one customer is more than the threshold (default 25%) of total debtors.
- **Invoice list** with status (Draft, Pushed, Sent, Part paid, Paid, Overdue, Void), filters, and actions that already exist in the main brief (open, view in portal, draft chaser via Metis). No new send actions here.

### 4.5 Suppliers (money we owe)
Uses the supplier accounts from the main brief:
- **Summary:** total owed, due this week, overdue, creditor days, early-payment discounts available this week.
- **Suppliers overview table:** supplier / subcontractor, terms, balance, not due, due this week, overdue (1–30 / 31–60 / 60+), credit limit and % used (incl. open POs and unapproved invoices), next payment date, last statement status (agreed / differences / none received), statement requests on/off.
- **Supplier detail page** (click a row): everything in the main brief's "Live supplier report", plus the history of Iris's statement requests and the reconciliation results.
- **Waiting for approval:** supplier invoices in the finance inbox not yet approved, sorted by due date.
- **Payment run view:** a printable / CSV list of what to pay this week (supplier, invoice numbers, amount, our account number with them, the bank details on file, last verified date). It's a list for me to pay from the bank; HAP doesn't pay anything.

### 4.6 Reports
- **P&L:** monthly table for the period (income, cost of sales, gross profit, overheads by category, net profit), with the comparison column and variance; by technology (Class) as a toggle. From QuickBooks snapshots.
- **Balance sheet summary:** cash, debtors, creditors, VAT owed, CIS owed, loans, net assets, from the latest snapshot.
- **Iris's packs:** list of weekly flashes and monthly management packs with date, a one-line summary and links to the page / PDF.
- **Budget vs actual** (when a budget is entered): by month and category, variance £ and %.
- **Exports:** every table exports to CSV; the P&L, cash forecast and project margin table also export to a Heliaxis-branded PDF.

---

## 5. Settings used by the dashboard (Finance settings page)
- Financial year start (default 1 September)
- Minimum cash balance
- Overrun threshold % (default 5) and amber band (default 2 points)
- Target gross margin % per technology code
- Win probability per pipeline stage
- Default customer late-payment days for the forecast; overdue invoices in week 1 or 2
- Recurring costs (name, amount, frequency, next date, category, technology or overhead)
- VAT period end dates and payment lag; CIS payment day
- Concentration warning %
- Data freshness warning (default 24 h)

All settings changes are logged (who, when, old → new).

---

## 6. States and edge cases
- **QuickBooks not connected / disconnected:** show HAP-only figures (pipeline, project margins from HAP data) and a clear banner "QuickBooks disconnected: bank, P&L and balances unavailable" with a Reconnect button for admins. No zeros pretending to be real.
- **No data yet** (new install): friendly empty states that say what will appear and when.
- **Partial data:** if a report snapshot failed, show the last good one with its date and the error to admins.
- **Projects migrated in Part A:** use their new refs; legacy refs searchable in every table.
- **Credit notes and voids:** reduce invoiced and balances correctly; voided items excluded from totals but visible with a filter.
- **Part payments, overpayments, one payment across several invoices:** balances per invoice and per project stay correct.
- **Multi-technology projects:** appear under each code in filters; totals never double count.
- **Mobile:** tiles stack, tables become cards with the key columns, charts stay readable at 380 px wide.
- **Accessibility:** keyboard navigation, visible focus, text alternatives for charts (a "view as table" toggle on every chart).

---

## 7. Metis and Iris integration
- Each tile, chart and table row has "Ask Metis" which opens Metis with the context (e.g. "Explain the cash low point in week 9"); Metis answers using the same `vfd_*` tools, so the numbers match.
- Iris's insights link back into the dashboard view that shows the problem.
- When I'm on a project's Finance panel, Metis's `vfd_project_margin` answer and the panel must show identical figures (test this).

---

## 8. Build order (inside milestones M6, M11 and M12 of the main brief)

| Step | What | Done when |
|---|---|---|
| D1 | `finance` permission, Operations → Finance shell with sub-tabs, filters in the URL | A non-finance user can't see the menu or call the API; a finance user sees empty states |
| D2 | Read model `fin_*` + shared metrics module + fixtures and unit tests | All definitions in §4–5 pass tests on fixture data |
| D3 | Customers and Suppliers tabs (balances, ageing, invoice list, suppliers overview, payment run view) | Figures match QuickBooks' AgedReceivables / AgedPayables for the sandbox to the penny |
| D4 | Projects tab: pipeline and project margin table, project Finance panel | A test project with a PO and a bill shows correct committed, actual, forecast and flag |
| D5 | Cash tab: 13-week forecast, scenarios, actual vs forecast | Forecast arithmetic tests pass; low point and minimum balance highlighted correctly |
| D6 | Overview tab: tiles, compact charts, this week tables, Iris's insights | Every tile drills down to records that add up to the tile |
| D7 | Reports tab: P&L, balance sheet summary, budget vs actual, exports | P&L totals equal QuickBooks' report for the period |
| D8 | Ask Metis links, freshness / disconnected states, mobile and accessibility pass | Manual check on desktop and phone; screenshots in the PR |

---

## 9. Acceptance tests (in addition to the main brief)
- Every tile's value equals the sum of the records in its drill-down.
- Dashboard and Iris return the same figure for the same question and filters.
- Customer and supplier balances equal QuickBooks' aged reports for the sandbox company.
- Project margin: quoted, committed, actual and forecast cost are correct for projects with POs only, bills only, both, a variation, a credit note and a subcontractor with CIS.
- Cash forecast: week boundaries correct across the BST/GMT change; overdue invoices placed per the setting; pipeline layer off by default; closing = opening + in − out for every week.
- Multi-technology project (`PVBS`) counted once in totals and under both codes in filters.
- Disconnected QuickBooks shows the banner and no fake zeros.
- Non-finance users get 403 from every finance API route.
- Each sub-tab loads in under 1.5 s with a year of seeded data.

---

## 10. How to work
- In Step 0, show me a low-fidelity layout of the Overview and Projects tabs (a screenshot of a static page or a quick sketch) before building them properly.
- Ask at most **3 questions** for this part, and only if the answer changes the build. (Financial year: use 1 September unless QuickBooks says otherwise.)
- Small, reviewable commits per step (D1–D8).
