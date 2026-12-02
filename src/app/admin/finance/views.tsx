import Link from 'next/link';
import { BUCKETS, BUCKET_LABEL, changePct, daysOverdue, type Doc } from '@/lib/vfd/metrics';
import { buildForecast } from '@/lib/vfd/forecast';
import { type FinanceFilters, type Range } from '@/lib/finance/filters';
import { gbp, gbp2, longDay, qboLink, shortDay } from '@/lib/finance/format';
import { weightedPipeline, type PipelineRow } from '@/lib/finance/pipeline';
import type { FinanceModel } from '@/lib/finance/read-model';
import { qboEnv } from '@/lib/qbo/config';
import type { PnlGroup } from '@/lib/qbo/reports';
import { AgeingBar, ExportLink, ForecastChart, Freshness, Tile, Unavailable } from './parts';

/** The six Finance tabs. Each takes the finance read model; none calls QuickBooks. */

type P = { m: FinanceModel; f: FinanceFilters; range: Range; cmp: Range | null; q: string };
const env = () => qboEnv();
const tab = (t: string, q: string) => `/admin/finance/${t}${q}`;

const SOURCE = 'Source: QuickBooks, synced';
function Fresh({ m }: { m: FinanceModel }) {
  return <Freshness at={m.freshness.syncedAt} staleAfterHours={m.settings.freshness_hours} />;
}

/** Overdue invoices and bills with days overdue, linked to QuickBooks. */
function DocRows({ docs, kind, today }: { docs: Doc[]; kind: 'Invoice' | 'Bill'; today: string }) {
  return (
    <>
      {docs.map((d) => {
        const over = daysOverdue(d, today);
        return (
          <tr key={d.qbo_id}>
            <td data-label={kind === 'Invoice' ? 'Customer' : 'Supplier'}>{d.party_name}</td>
            <td data-label="Number"><a className="fn-link" href={qboLink(kind, d.qbo_id, env())} target="_blank" rel="noreferrer">{d.doc_number ?? '–'}</a></td>
            <td data-label="Due">{shortDay(d.due_date)}</td>
            <td data-label="Days overdue" className={over > 0 ? 'fn-over' : ''}>{over > 0 ? `${over} overdue` : 'Not yet due'}</td>
            <td data-label="Amount" className="fn-num">{gbp2(d.balance_pence)}</td>
          </tr>
        );
      })}
    </>
  );
}

export function Overview({ m, f, q, pipeline }: P & { pipeline: PipelineRow[] }) {
  const { pnl } = m;
  const gm = pnl.now?.gross_margin_pct ?? null;
  const gmChange = pnl.now && pnl.prev && pnl.now.gross_margin_pct !== null && pnl.prev.gross_margin_pct !== null ? changePct(pnl.now.gross_margin_pct, pnl.prev.gross_margin_pct) : null;
  const low = m.forecast?.low_point;
  const belowMin = !!m.forecast && m.forecast.below_minimum_weeks.length > 0;
  const week = m.suppliers.week;
  const dueIn = m.openInvoices
    .filter((d) => d.due_date && d.due_date <= week.to)
    .sort((a, b) => ((a.due_date ?? '') < (b.due_date ?? '') ? -1 : 1))
    .slice(0, 8);
  return (
    <>
      <Fresh m={m} />
      <div className="fn-tiles">
        <Tile label="Bank balance (inc VAT)" value={m.hasData ? gbp(m.bank.total) : '–'} sub={m.hasData ? `${m.bank.accounts.length} account${m.bank.accounts.length === 1 ? '' : 's'}, as of the last sync` : 'Needs QuickBooks'} href={tab('cash', q)} />
        <Tile label="Owed to us (inc VAT)" value={m.hasData ? gbp(m.customers.ageing.total) : '–'} sub={m.hasData ? `${gbp(m.customers.ageing.overdue)} overdue` : 'Needs QuickBooks'} href={tab('customers', q)} tone={m.customers.ageing.overdue > 0 ? 'amber' : undefined} />
        <Tile label="We owe this week (inc VAT)" value={m.hasData ? gbp(week.weekTotal) : '–'} sub={m.hasData ? `${gbp(week.overdueTotal)} overdue` : 'Needs QuickBooks'} href={tab('suppliers', q)} tone={week.overdueTotal > 0 ? 'amber' : undefined} />
        <Tile label="Cash low point (inc VAT)" value={low ? gbp(low.closing) : '–'} sub={low ? `Week ${low.week}, from ${shortDay(low.from)}${m.settings.minimum_balance_pence ? ` · minimum ${gbp(m.settings.minimum_balance_pence)}` : ''}` : 'Needs QuickBooks'} href={tab('cash', q)} tone={belowMin ? 'red' : undefined} />
        <Tile label="Gross margin (ex VAT)" value={gm === null ? '–' : `${gm}%`} sub={pnl.now ? `${gbp(pnl.now.gross_profit)} gross profit${pnl.now.approximate ? ' (nearest whole months)' : ''}` : 'Needs the QuickBooks P&L report'} href={tab('reports', q)} change={gmChange} />
        <Tile label="Weighted pipeline (ex VAT)" value={gbp(weightedPipeline(pipeline))} sub="Open quotes × win probability" href={tab('projects', q)} />
      </div>
      {m.hasData && m.forecast && (
        <section className="fn-card" aria-label="Cash forecast">
          <h2>Cash forecast, 13 weeks</h2>
          <ForecastChart forecast={m.forecast} compact />
          <p className="fn-small"><Link className="fn-link" href={tab('cash', q)}>Open the full forecast</Link></p>
        </section>
      )}
      {!m.hasData && <Unavailable what="Cash forecast" needs="Needs the QuickBooks bank balance, invoices and bills. Connect QuickBooks, then press Refresh." />}
      <div className="fn-two">
        <section className="fn-card" aria-label="To pay this week">
          <h2>To pay this week</h2>
          {week.week.length === 0 ? <p className="fn-empty">Nothing due {shortDay(week.from)} to {shortDay(week.to)}.</p> : (
            <table className="fn-table is-cards"><thead><tr><th>Supplier</th><th>Bill</th><th>Due</th><th>Status</th><th>Amount</th></tr></thead><tbody><DocRows docs={week.week.slice(0, 8)} kind="Bill" today={m.today} /></tbody></table>
          )}
        </section>
        <section className="fn-card" aria-label="Due in">
          <h2>Due in (and overdue)</h2>
          {dueIn.length === 0 ? <p className="fn-empty">Nothing due.</p> : (
            <table className="fn-table is-cards"><thead><tr><th>Customer</th><th>Invoice</th><th>Due</th><th>Status</th><th>Amount</th></tr></thead><tbody><DocRows docs={dueIn} kind="Invoice" today={m.today} /></tbody></table>
          )}
        </section>
      </div>
      <section className="fn-card" aria-label="Debtor ageing">
        <h2>Debtor ageing (inc VAT)</h2>
        <AgeingBar buckets={m.customers.ageing.buckets} total={m.customers.ageing.total} label="Debtor ageing" />
      </section>
      <section className="fn-card" aria-label="Iris">
        <h2>Iris’s insights</h2>
        <p className="fn-empty">Iris, the virtual finance director, adds warnings here (a project over its quoted cost, cash dipping below the minimum, one customer owing too much). Coming with the Iris module.</p>
      </section>
      <p className="fn-small">{SOURCE}. {f.tech ? `Technology filter ${f.tech} applies to the pipeline and margin figures.` : ''}</p>
    </>
  );
}
export function Cash({ m, scenario }: P & { scenario: { late: number } }) {
  if (!m.hasData || !m.forecast) return <><Fresh m={m} /><Unavailable what="13-week cash forecast" needs="Needs the QuickBooks bank balance, customer invoices and supplier bills. Connect QuickBooks, then press Refresh." /></>;
  const base = m.forecast;
  const scn = scenario.late > 0 ? buildForecast({ today: m.today, bank_pence: m.bank.total, invoices: m.openInvoices, bills: m.openBills, default_days_late: m.settings.default_days_late, overdue_in: m.settings.overdue_in, minimum_balance_pence: m.settings.minimum_balance_pence, recurring: m.settings.recurring, vat: m.settings.vat_payments, extra_days_late: scenario.late }) : null;
  return (
    <>
      <Fresh m={m} />
      <div className="fn-tiles">
        <Tile label="Bank balance now" value={gbp(m.bank.total)} sub="Opening balance, week 1" />
        <Tile label="Low point" value={gbp(base.low_point.closing)} sub={`Week ${base.low_point.week}, from ${shortDay(base.low_point.from)}`} tone={base.below_minimum_weeks.length ? 'red' : undefined} />
        <Tile label="Weeks below the minimum" value={String(base.below_minimum_weeks.length)} sub={m.settings.minimum_balance_pence ? `Minimum ${gbp(m.settings.minimum_balance_pence)}` : 'No minimum set yet (Finance settings)'} />
      </div>
      <form className="fn-scn" method="get" aria-label="Scenario">
        <label>If customers pay this many days late
          <input className="crm-input" type="number" name="late" min={0} max={60} defaultValue={scenario.late} />
        </label>
        <button type="submit" className="crm-btn crm-btn--ghost crm-btn--small">Show scenario</button>
        {scn && <Link className="fn-link" href={tab('cash', '')}>Clear</Link>}
        <small>A scenario only changes this view. Nothing is saved.</small>
      </form>
      <section className="fn-card" aria-label="Forecast">
        <h2>13 weeks, Monday to Sunday</h2>
        <ForecastChart forecast={base} compare={scn} />
        {scn && <p className="fn-small">Scenario low point: <b>{gbp(scn.low_point.closing)}</b> in week {scn.low_point.week} (base {gbp(base.low_point.closing)}).</p>}
      </section>
      <section className="fn-card" aria-label="Week by week">
        <h2>Week by week</h2>
        {base.weeks.map((w) => (
          <details key={w.index} className="fn-week">
            <summary>
              <b>Week {w.index}</b> · {shortDay(w.from)} to {shortDay(w.to)} · in {gbp(w.in_)} · out {gbp(w.out)} · closing <b className={w.below_minimum ? 'fn-over' : ''}>{gbp(w.closing)}{w.below_minimum ? ' ⚠ below minimum' : ''}</b>
            </summary>
            <div className="fn-two">
              <div><h3>Money in</h3>{w.items_in.length === 0 ? <p className="fn-empty">Nothing expected.</p> : <ul>{w.items_in.sort((a, b) => b.amount_pence - a.amount_pence).map((i, k) => <li key={k}>{i.label}{i.overdue_expected ? ' (overdue, expected)' : ''}: <b>{gbp2(i.amount_pence)}</b></li>)}</ul>}</div>
              <div><h3>Money out</h3>{w.items_out.length === 0 ? <p className="fn-empty">Nothing due.</p> : <ul>{w.items_out.sort((a, b) => b.amount_pence - a.amount_pence).map((i, k) => <li key={k}>{i.label}: <b>{gbp2(i.amount_pence)}</b></li>)}</ul>}</div>
            </div>
          </details>
        ))}
      </section>
      <p className="fn-small">
        Money in: open QuickBooks invoices on their due date plus how late each customer usually pays (capped at 60 days); overdue ones in week {m.settings.overdue_in === 'week2' ? '2' : '1'}. Money out: open bills by due date, recurring costs and VAT estimates from Finance settings.
        Not included yet: stage payments not yet invoiced, open purchase orders, invoices awaiting approval and the pipeline layer. Past-weeks “forecast vs actual” starts once forecasts are being saved each week.
      </p>
      <p className="fn-actions"><ExportLink table="forecast" label="Export CSV" /></p>
    </>
  );
}

export function Projects({ m, pipeline, q }: P & { pipeline: PipelineRow[] }) {
  const cls = m.pnl.byClass;
  return (
    <>
      <Fresh m={m} />
      <p className="fn-warn">The project margin table (quoted, committed and actual cost per project) needs supplier bills assigned to projects. That arrives with the finance inbox. The pipeline and the margin by technology below are live.</p>
      <PipelineTable rows={pipeline} />
      <section className="fn-card" aria-label="Margin by technology">
        <h2>Margin by technology (ex VAT)</h2>
        {!cls ? <p className="fn-empty"><b>Not available yet.</b> Needs the QuickBooks profit and loss report by Class, which needs Classes set on invoice and bill lines.</p> : (
          <table className="fn-table"><thead><tr><th>Class</th><th>Income</th><th>Cost of sales</th><th>Gross margin</th><th>Target</th></tr></thead><tbody>
            {cls.columns.map((c, i) => {
              if (c.title === 'Total') return null;
              const inc = cls.totals.Income[i] ?? 0;
              const cogs = cls.totals.COGS[i] ?? 0;
              const pct = inc > 0 ? Math.round(((inc - cogs) / inc) * 1000) / 10 : null;
              const target = m.settings.target_margin_pct[c.title.split(' ')[0].toUpperCase()] ?? null;
              return <tr key={c.title}><td>{c.title}</td><td className="fn-num">{gbp(inc)}</td><td className="fn-num">{gbp(cogs)}</td><td className="fn-num">{pct === null ? '–' : `${pct}%`}{pct !== null && target !== null && pct < target ? ' ⚠ below target' : ''}</td><td className="fn-num">{target === null ? '–' : `${target}%`}</td></tr>;
            })}
          </tbody></table>
        )}
        <p className="fn-small">A project with several technologies (such as PVBS) shows under each code in filters; margin by technology uses per-line Classes, so totals never double count.</p>
      </section>
      <p className="fn-small">Filters in the URL: <code>{tab('projects', q) || ''}</code></p>
    </>
  );
}

export function PipelineTable({ rows }: { rows: PipelineRow[] }) {
  const max = Math.max(1, ...rows.map((r) => r.count));
  return (
    <section className="fn-card" aria-label="Pipeline by stage">
      <h2>Pipeline by stage</h2>
      <table className="fn-table">
        <thead><tr><th>Stage</th><th></th><th>Count</th><th>Value (ex VAT)</th><th>Chance</th><th>Weighted</th></tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.stage}>
              <td>{r.label}</td>
              <td className="fn-bar" aria-hidden="true"><i style={{ width: `${(r.count / max) * 100}%` }} /></td>
              <td>{r.needsQuickBooks ? 'Needs QuickBooks' : r.count}</td>
              <td>{r.value === null ? 'count only' : r.needsQuickBooks ? '–' : gbp(r.value)}</td>
              <td>{r.probability === null ? '–' : `${r.probability}%`}</td>
              <td>{r.weighted === null || r.needsQuickBooks ? '–' : gbp(r.weighted)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="fn-small">From the CRM. The “quote sent” chance defaults to 30% (Finance settings).</p>
    </section>
  );
}

export function Customers({ m, q }: P) {
  const c = m.customers;
  if (!m.hasData) return <><Fresh m={m} /><Unavailable what="Money owed to us" needs="Needs invoices in QuickBooks. Connect QuickBooks, then press Refresh." /></>;
  const diff = c.reportTotal === null ? null : c.ageing.total - c.reportTotal;
  const warnPct = m.settings.concentration_pct;
  return (
    <>
      <Fresh m={m} />
      <div className="fn-tiles">
        <Tile label="Total owed (inc VAT)" value={gbp(c.ageing.total)} sub={`${c.parties.length} customer${c.parties.length === 1 ? '' : 's'}`} />
        <Tile label="Overdue" value={gbp(c.ageing.overdue)} tone={c.ageing.overdue > 0 ? 'amber' : undefined} />
        <Tile label="Debtor days" value={c.debtorDays === null ? '–' : String(c.debtorDays)} sub="Debtors ÷ last 90 days’ sales × 90" />
        <Tile label="Average days to pay" value={c.avgDaysToPay === null ? '–' : String(c.avgDaysToPay)} sub="Invoice date to payment, paid invoices" />
      </div>
      {c.concentration && c.concentration.pct > warnPct && <p className="fn-warn" role="status">⚠ {c.concentration.name} is {c.concentration.pct}% of everything owed (warning level {warnPct}%).</p>}
      {diff !== null && diff !== 0 && <p className="fn-warn" role="status">Our total differs from QuickBooks’ Aged Receivables report by {gbp2(diff)}. QuickBooks ages unapplied credits inside its buckets; we show them separately. Open the report in QuickBooks to compare.</p>}
      {diff === 0 && <p className="fn-small">✓ Agrees with QuickBooks’ Aged Receivables report to the penny.</p>}
      <section className="fn-card" aria-label="Ageing by customer">
        <h2>Ageing by customer (inc VAT)</h2>
        <AgeingBar buckets={c.ageing.buckets} total={c.ageing.total} label="Debtor ageing" />
        <table className="fn-table is-cards"><thead><tr><th>Customer</th>{BUCKETS.map((b) => <th key={b}>{BUCKET_LABEL[b]}</th>)}<th>Credits</th><th>Total</th><th>Last payment</th></tr></thead><tbody>
          {c.parties.map((p) => (
            <tr key={p.party_id}>
              <td data-label="Customer"><a className="fn-link" href={qboLink('Customer', p.party_id, env())} target="_blank" rel="noreferrer">{p.party_name}</a></td>
              {BUCKETS.map((b) => <td key={b} data-label={BUCKET_LABEL[b]} className={`fn-num${b !== 'current' && p.buckets[b] > 0 ? ' fn-over' : ''}`}>{p.buckets[b] ? gbp2(p.buckets[b]) : '–'}</td>)}
              <td data-label="Credits" className="fn-num">{p.credits ? gbp2(-p.credits) : '–'}</td>
              <td data-label="Total" className="fn-num"><b>{gbp2(p.total)}</b></td>
              <td data-label="Last payment">{longDay(p.last_payment)}</td>
            </tr>
          ))}
        </tbody></table>
        <p className="fn-actions"><ExportLink table="customers" label="Export CSV" /></p>
      </section>
      <section className="fn-card" aria-label="Open invoices">
        <h2>Open invoices</h2>
        <table className="fn-table is-cards"><thead><tr><th>Customer</th><th>Invoice</th><th>Due</th><th>Status</th><th>Amount owing</th></tr></thead><tbody>
          {m.openInvoices.sort((a, b) => ((a.due_date ?? '') < (b.due_date ?? '') ? -1 : 1)).map((d) => {
            const over = daysOverdue(d, m.today);
            const part = (d.balance_pence ?? 0) < (d.total_pence ?? 0);
            return (
              <tr key={d.qbo_id}>
                <td data-label="Customer">{d.party_name}</td>
                <td data-label="Invoice"><a className="fn-link" href={qboLink('Invoice', d.qbo_id, env())} target="_blank" rel="noreferrer">{d.doc_number ?? '–'}</a></td>
                <td data-label="Due">{shortDay(d.due_date)}</td>
                <td data-label="Status" className={over > 0 ? 'fn-over' : ''}>{over > 0 ? `Overdue ${over} days` : part ? 'Part paid' : 'Due'}{over > 0 && part ? ' · Part paid' : ''}</td>
                <td data-label="Amount owing" className="fn-num">{gbp2(d.balance_pence)}</td>
              </tr>
            );
          })}
        </tbody></table>
        <p className="fn-small">Opening an invoice takes you to QuickBooks. Chasers are drafted for you to send; nothing is sent from here. <Link className="fn-link" href={tab('overview', q)}>Back to overview</Link></p>
      </section>
    </>
  );
}

export function Suppliers({ m, hapLinks = {} }: P & { hapLinks?: Record<string, string> }) {
  const s = m.suppliers;
  if (!m.hasData) return <><Fresh m={m} /><Unavailable what="Money we owe" needs="Needs bills in QuickBooks. Connect QuickBooks, then press Refresh." /></>;
  const weekBySupplier = new Map<string, number>();
  for (const b of s.week.week) weekBySupplier.set(b.party_id ?? '', (weekBySupplier.get(b.party_id ?? '') ?? 0) + (b.balance_pence ?? 0));
  const diff = s.reportTotal === null ? null : s.ageing.total - s.reportTotal;
  return (
    <>
      <Fresh m={m} />
      <div className="fn-tiles">
        <Tile label="Total owed (inc VAT)" value={gbp(s.ageing.total)} sub={`${s.parties.length} supplier${s.parties.length === 1 ? '' : 's'}`} />
        <Tile label="Due this week" value={gbp(s.week.weekTotal)} sub={`${shortDay(s.week.from)} to ${shortDay(s.week.to)}`} />
        <Tile label="Overdue" value={gbp(s.ageing.overdue)} tone={s.ageing.overdue > 0 ? 'amber' : undefined} />
      </div>
      {diff !== null && diff !== 0 && <p className="fn-warn" role="status">Our total differs from QuickBooks’ Aged Payables report by {gbp2(diff)}. Check unapplied vendor credits in QuickBooks.</p>}
      {diff === 0 && <p className="fn-small">✓ Agrees with QuickBooks’ Aged Payables report to the penny.</p>}
      <section className="fn-card" aria-label="Suppliers">
        <h2>Suppliers (inc VAT)</h2>
        <table className="fn-table is-cards"><thead><tr><th>Supplier</th><th>Balance</th><th>Not due</th><th>Due this week</th><th>1–30</th><th>31–60</th><th>60+</th></tr></thead><tbody>
          {s.parties.map((p) => (
            <tr key={p.party_id}>
              <td data-label="Supplier">{hapLinks[p.party_id] ? <Link className="fn-link" href={hapLinks[p.party_id]}>{p.party_name}</Link> : <a className="fn-link" href={qboLink('Vendor', p.party_id, env())} target="_blank" rel="noreferrer">{p.party_name}</a>}</td>
              <td data-label="Balance" className="fn-num"><b>{gbp2(p.total)}</b></td>
              <td data-label="Not due" className="fn-num">{gbp2(p.buckets.current)}</td>
              <td data-label="Due this week" className="fn-num">{weekBySupplier.get(p.party_id) ? gbp2(weekBySupplier.get(p.party_id)) : '–'}</td>
              <td data-label="1–30" className={`fn-num${p.buckets.d1_30 ? ' fn-over' : ''}`}>{p.buckets.d1_30 ? gbp2(p.buckets.d1_30) : '–'}</td>
              <td data-label="31–60" className={`fn-num${p.buckets.d31_60 ? ' fn-over' : ''}`}>{p.buckets.d31_60 ? gbp2(p.buckets.d31_60) : '–'}</td>
              <td data-label="60+" className={`fn-num${p.buckets.d61_90 + p.buckets.d90plus ? ' fn-over' : ''}`}>{p.buckets.d61_90 + p.buckets.d90plus ? gbp2(p.buckets.d61_90 + p.buckets.d90plus) : '–'}</td>
            </tr>
          ))}
        </tbody></table>
        <p className="fn-small">Credit limits, terms, statement status and early-payment discounts arrive with supplier accounts.</p>
      </section>
      <section className="fn-card" aria-label="Payment run">
        <h2>Payment run: this week</h2>
        {s.week.week.length + s.week.overdue.length === 0 ? <p className="fn-empty">Nothing to pay this week.</p> : (
          <table className="fn-table is-cards"><thead><tr><th>Supplier</th><th>Bill</th><th>Due</th><th>Status</th><th>Amount</th></tr></thead><tbody><DocRows docs={[...s.week.overdue, ...s.week.week]} kind="Bill" today={m.today} /></tbody></table>
        )}
        <p className="fn-small">A list for you to pay from your bank. HAP never pays anything. Bank details are not shown or stored here.</p>
        <p className="fn-actions"><ExportLink table="payment-run" label="Export CSV" /> <ExportLink table="suppliers" label="Export suppliers CSV" /></p>
      </section>
      <Unavailable what="Waiting for approval" needs="Supplier invoices in the finance inbox that are not yet approved appear here once the inbox is connected." />
    </>
  );
}

export function Reports({ m, range }: P) {
  const p = m.pnl.monthly;
  if (!p) {
    return (
      <>
        <Fresh m={m} />
        <Unavailable what="Profit and loss" needs={m.pnl.error ? `The last read of the QuickBooks report failed: ${m.pnl.error}` : 'Needs the QuickBooks profit and loss report. Connect QuickBooks, then press Refresh.'} />
        <Unavailable what="Iris’s reports" needs="The weekly flash and monthly management pack arrive with the Iris module." />
      </>
    );
  }
  const months = p.columns.map((c, i) => ({ c, i })).filter((x) => x.c.start && x.c.end && x.c.end >= range.from && x.c.start <= range.to);
  const rows: { label: string; key: PnlGroup; bold?: boolean }[] = [{ label: 'Income', key: 'Income' }, { label: 'Cost of sales', key: 'COGS' }, { label: 'Gross profit', key: 'GrossProfit', bold: true }, { label: 'Overheads', key: 'Expenses' }, { label: 'Net profit', key: 'NetIncome', bold: true }];
  return (
    <>
      <Fresh m={m} />
      <section className="fn-card" aria-label="Profit and loss">
        <h2>Profit and loss (ex VAT)</h2>
        <table className="fn-table"><thead><tr><th></th>{months.map(({ c }) => <th key={c.title}>{c.title}</th>)}<th>Period</th><th>Compared</th><th>Change</th></tr></thead><tbody>
          {rows.map((r) => {
            const total = months.reduce((n, { i }) => n + (p.totals[r.key]?.[i] ?? 0), 0);
            const prev = m.pnl.prev ? ({ Income: m.pnl.prev.income, COGS: m.pnl.prev.cogs, GrossProfit: m.pnl.prev.gross_profit, Expenses: m.pnl.prev.expenses, NetIncome: m.pnl.prev.net } as Record<PnlGroup, number>)[r.key] : null;
            const ch = changePct(total, prev);
            return (
              <tr key={r.key} style={r.bold ? { fontWeight: 700 } : undefined}>
                <td>{r.label}</td>
                {months.map(({ i }, k) => <td key={k} className="fn-num">{gbp(p.totals[r.key]?.[i] ?? 0)}</td>)}
                <td className="fn-num">{gbp(total)}</td>
                <td className="fn-num">{prev === null || prev === undefined ? '–' : gbp(prev)}</td>
                <td className="fn-num">{ch === null ? '–' : `${ch > 0 ? '▲' : ch < 0 ? '▼' : '■'} ${Math.abs(ch)}%`}</td>
              </tr>
            );
          })}
        </tbody></table>
        <p className="fn-small">Read from QuickBooks {m.pnl.fetchedAt ? `at ${new Date(m.pnl.fetchedAt).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/London' })}` : ''}. Months only; a period that cuts a month uses the nearest whole months. Tax and VAT treatment: check with your accountant.</p>
        <p className="fn-actions"><ExportLink table="pnl" label="Export CSV" /></p>
      </section>
      <Unavailable what="Balance sheet summary, budget vs actual and Iris’s reports" needs="Balance sheet and budgets are stored but not shown yet. Iris’s weekly flash and monthly pack arrive with the Iris module." />
    </>
  );
}
