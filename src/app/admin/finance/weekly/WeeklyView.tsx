import { gbp2, longDay, shortDay } from '@/lib/finance/format';
import { asOfWords, type InLine, type PayLine, type WeeklyReport } from '@/lib/finance/weekly-report';
import { EmailSwitch, PrintButton, RunNowButton } from './WeeklyActions';

/** The weekly payments report page body. A server component apart from the three buttons; shared by the page and the render test. */

export type WeeklyViewProps = {
  report: WeeklyReport | null;
  builtAt: string | null;
  emailedAt: string | null;
  emailOn: boolean;
  isAdmin: boolean;
  setUp: boolean;
};

function PayTable({ lines, overdue }: { lines: PayLine[]; overdue?: boolean }) {
  return (
    <table className="fn-table is-cards wk-table">
      <thead>
        <tr><th>Supplier</th><th>Invoice</th><th>Job</th>{overdue && <th>Due</th>}<th className="fn-num">Gross</th><th className="fn-num">CIS deducted</th><th className="fn-num">Net payable</th></tr>
      </thead>
      <tbody>
        {lines.map((l) => (
          <tr key={l.qbo_id}>
            <td data-label="Supplier">{l.supplier}</td>
            <td data-label="Invoice">{l.invoice_number ?? '–'}</td>
            <td data-label="Job">{l.job_ref ?? '–'}</td>
            {overdue && <td data-label="Due"><span className="fn-over">{shortDay(l.due_date)}, {l.days_overdue} days overdue</span></td>}
            <td data-label="Gross" className="fn-num">{gbp2(l.gross_pence)}</td>
            <td data-label="CIS deducted" className="fn-num">{l.cis_pence ? gbp2(l.cis_pence) : '–'}</td>
            <td data-label="Net payable" className="fn-num"><b>{gbp2(l.net_pence)}</b>{l.part_paid && <small> (part paid)</small>}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function InTable({ lines }: { lines: InLine[] }) {
  return (
    <table className="fn-table is-cards wk-table">
      <thead>
        <tr><th>Customer</th><th>Invoice</th><th>Due</th><th className="fn-num">Days overdue</th><th className="fn-num">Owed</th><th>Last chaser</th></tr>
      </thead>
      <tbody>
        {lines.map((l) => (
          <tr key={l.qbo_id}>
            <td data-label="Customer">{l.customer}{l.job_ref && !l.customer.includes(l.job_ref) ? ` (${l.job_ref})` : ''}</td>
            <td data-label="Invoice">{l.invoice_number ?? '–'}</td>
            <td data-label="Due">{shortDay(l.due_date)}</td>
            <td data-label="Days overdue" className="fn-num">{l.days_overdue > 0 ? <span className="fn-over">{l.days_overdue} overdue</span> : 'not yet due'}</td>
            <td data-label="Owed" className="fn-num">{gbp2(l.balance_pence)}</td>
            <td data-label="Last chaser">{l.last_chaser ? shortDay(l.last_chaser) : 'Not recorded'}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function WeeklyView({ report: r, builtAt, emailedAt, emailOn, isAdmin, setUp }: WeeklyViewProps) {
  return (
    <>
      <div className="fn-actions wk-actions">
        <RunNowButton />
        {r && <PrintButton />}
        {r && <a className="crm-btn crm-btn--ghost crm-btn--small" href="/api/admin/finance/weekly/export" download>Export CSV</a>}
        {isAdmin && <EmailSwitch on={emailOn} />}
      </div>

      {!setUp && <p className="fn-note is-warn" role="status">The weekly report table is not set up yet: run supabase/weekly-report.sql, then press Run now.</p>}
      {setUp && !r && <p className="fn-empty">No report yet. It is built every Monday at 07:00, or press Run now.</p>}

      {r && (
        <>
          <p className="fn-range">
            Week of {longDay(r.week_start)}. Built {builtAt ? asOfWords(builtAt) : 'just now'}, covering {longDay(r.window.from)} to {longDay(r.window.to)}.
            {emailedAt ? ` Emailed to finance staff ${asOfWords(emailedAt)}.` : ''}
          </p>
          <p className="wk-summary"><b>{r.summary}</b></p>
          {r.stale && <p className="fn-warn" role="status"><b>May be out of date.</b> {r.notes[0]}</p>}
          <p className="fn-note">HAP never pays anything. This is a list to pay from the bank.</p>

          <section className="fn-card" aria-labelledby="wk-pay">
            <h2 id="wk-pay">To pay this week: {gbp2(r.to_pay.net_pence)}</h2>
            <p className="fn-small">{r.to_pay.count} bill{r.to_pay.count === 1 ? '' : 's'} due {shortDay(r.window.from)} to {shortDay(r.window.to)}. Gross {gbp2(r.to_pay.gross_pence)}, CIS deducted {gbp2(r.to_pay.cis_pence)}.</p>
            {r.to_pay.groups.length === 0 ? (
              <p className="fn-empty">Nothing due this week.</p>
            ) : (
              r.to_pay.groups.map((g) => (
                <div key={g.due_date} className="wk-group">
                  <h3>Due {longDay(g.due_date)}: {gbp2(g.totals.net_pence)}</h3>
                  <PayTable lines={g.lines} />
                </div>
              ))
            )}
          </section>

          <section className="fn-card" aria-labelledby="wk-over">
            <h2 id="wk-over">Overdue to pay: {gbp2(r.overdue_to_pay.net_pence)}</h2>
            {r.overdue_to_pay.lines.length === 0 ? <p className="fn-empty">Nothing overdue.</p> : <PayTable lines={r.overdue_to_pay.lines} overdue />}
          </section>

          <section className="fn-card" aria-labelledby="wk-appr">
            <h2 id="wk-appr">Waiting for approval</h2>
            {!r.awaiting_approval.available ? (
              <p className="fn-empty">{r.awaiting_approval.note}</p>
            ) : r.awaiting_approval.lines.length === 0 ? (
              <p className="fn-empty">Nothing waiting.</p>
            ) : (
              <table className="fn-table is-cards wk-table">
                <thead><tr><th>Supplier</th><th>Invoice</th><th>Due</th><th className="fn-num">Gross</th></tr></thead>
                <tbody>
                  {r.awaiting_approval.lines.map((a) => (
                    <tr key={a.id}><td data-label="Supplier">{a.supplier}</td><td data-label="Invoice">{a.invoice_number ?? '–'}</td><td data-label="Due">{shortDay(a.due_date)}</td><td data-label="Gross" className="fn-num">{gbp2(a.gross_pence)}</td></tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>

          <section className="fn-card" aria-labelledby="wk-in">
            <h2 id="wk-in">Due to come in: {gbp2(r.due_in.total_pence)}</h2>
            <p className="fn-small">Overdue {gbp2(r.due_in.overdue_pence)}; due this week {gbp2(r.due_in.this_week_pence)}.</p>
            {r.due_in.count === 0 ? <p className="fn-empty">No customer invoices due this week or overdue.</p> : <InTable lines={[...r.due_in.overdue, ...r.due_in.this_week]} />}
          </section>

          <section className="fn-card" aria-labelledby="wk-cash">
            <h2 id="wk-cash">Cash view</h2>
            {!r.cash.available ? (
              <p className="fn-empty"><b>Not available.</b> The bank balance needs QuickBooks connected and synced.</p>
            ) : (
              <table className="fn-table wk-cash">
                <tbody>
                  <tr><td>{r.cash.label}{r.cash.for_review_count !== null ? ` (${r.cash.for_review_count} items still in For review)` : ''}{r.stale ? ' (may be out of date)' : ''}</td><td className="fn-num">{gbp2(r.cash.bank_pence)}</td></tr>
                  <tr><td>Minus payments due this week</td><td className="fn-num">−{gbp2(r.cash.minus_to_pay_pence)}</td></tr>
                  <tr><td>Plus receipts expected this week</td><td className="fn-num">+{gbp2(r.cash.plus_receipts_pence)}</td></tr>
                  <tr><td><b>Expected end-of-week position (estimate)</b></td><td className="fn-num"><b>{gbp2(r.cash.expected_end_pence)}</b></td></tr>
                  <tr><td>Not counted above: overdue to pay {gbp2(r.cash.overdue_to_pay_pence)}, overdue from customers {gbp2(r.cash.overdue_in_pence)}</td><td /></tr>
                </tbody>
              </table>
            )}
            <p className="fn-small">The QuickBooks balance is only as current as the bank feed transactions accepted in QuickBooks; the number still in For review cannot be read through QuickBooks yet.</p>
          </section>

          <section className="fn-card" aria-labelledby="wk-flags">
            <h2 id="wk-flags">Flags</h2>
            {r.flags.length === 0 ? (
              <p className="fn-empty">No flags. Possible duplicates, changed bank details and unverified CIS subcontractors are checked once the finance inbox is set up.</p>
            ) : (
              <ul className="wk-flags">{r.flags.map((f, i) => <li key={i}>{f.text}</li>)}</ul>
            )}
          </section>

          {r.notes.length > 0 && (
            <section className="fn-card" aria-label="Notes on the figures">
              <h2>Notes on the figures</h2>
              <ul className="wk-notes">{r.notes.map((n) => <li key={n}>{n}</li>)}</ul>
            </section>
          )}
        </>
      )}
    </>
  );
}
