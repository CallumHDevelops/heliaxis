import { penceCell, toCsv } from '@/lib/finance/csv';
import type { OverviewRow, SupplierReport } from './report';

/** CSV exports of the supplier overview and one supplier's report. Pure. Amounts as pounds with 2 decimals (from pence). */

const STATEMENT: Record<string, string> = { agreed: 'Agreed', differences: 'Differences', none: 'None received' };

export function overviewCsv(rows: OverviewRow[]): string {
  return toCsv(
    ['Supplier', 'Kind', 'Linked to QuickBooks', 'Status', 'Terms', 'Balance (inc VAT)', 'Not due', 'Due this week', 'Overdue 1-30', 'Overdue 31-60', 'Overdue 60+', 'Credit limit', 'Credit used %', 'Next payment', 'Statement', 'Statement requests'],
    rows.map((r) => [
      r.name,
      r.kind === 'supplier' ? 'Supplier' : 'Subcontractor',
      r.linked ? 'Yes' : 'No',
      r.status,
      r.terms,
      penceCell(r.balance),
      penceCell(r.not_due),
      penceCell(r.due_this_week),
      penceCell(r.d1_30),
      penceCell(r.d31_60),
      penceCell(r.d60plus),
      penceCell(r.credit_limit),
      r.credit_pct === null ? '' : r.credit_pct,
      r.next_payment ?? '',
      STATEMENT[r.statement] ?? r.statement,
      r.statement_requests_on ? 'On' : 'Off',
    ]),
  );
}

/** One table, a row per figure: Section, Item, Date, Due, Amount, Note. */
export function reportCsv(name: string, r: SupplierReport): string {
  const rows: unknown[][] = [];
  const add = (section: string, item: string, amount: number | null, opts: { date?: string | null; due?: string | null; note?: string } = {}) =>
    rows.push([name, section, item, opts.date ?? '', opts.due ?? '', penceCell(amount), opts.note ?? '']);
  const a = r.ageing;
  add('Balance', 'Balance owed (inc VAT)', a.balance, { date: r.today });
  add('Ageing', 'Not yet due', a.not_due);
  add('Ageing', 'Due this week', a.due_this_week);
  add('Ageing', 'Overdue 1-30 days', a.d1_30);
  add('Ageing', 'Overdue 31-60 days', a.d31_60);
  add('Ageing', 'Overdue 60+ days', a.d60plus);
  add('Ageing', 'Credit notes owed to us', a.credits);
  for (const [label, w] of [['Due this week', r.due.thisWeek], ['Due next week', r.due.nextWeek]] as const) {
    for (const b of w.rows) add(label, `Bill ${b.doc_number ?? b.qbo_id}`, b.balance_pence, { date: b.txn_date, due: b.due_date, note: b.discount?.available ? `Discount ${penceCell(b.discount.pence)} if paid by ${b.discount.deadline}` : '' });
  }
  for (const b of r.due.overdue.rows) add('Overdue', `Bill ${b.doc_number ?? b.qbo_id}`, b.balance_pence, { date: b.txn_date, due: b.due_date });
  add('Credit limit', 'Limit', r.credit.limit, { note: r.credit.limit === null ? 'No limit set' : '' });
  add('Credit limit', 'Used (balance + unposted invoices + open POs)', r.credit.used, { note: r.credit.pct === null ? '' : `${r.credit.pct}%` });
  add('Credit limit', 'Open POs not yet invoiced', r.credit.open_pos);
  add('Credit limit', 'Approved invoices not yet posted', r.credit.unposted);
  for (const p of r.committed.projects) add('Committed spend', p.ref, p.pence, { note: `${p.count} open PO${p.count === 1 ? '' : 's'}` });
  for (const p of r.spend.month.byProject) add('Spend this month (ex VAT)', p.label, p.pence, { date: r.spend.monthFrom });
  for (const p of r.spend.ytd.byProject) add('Spend year to date (ex VAT)', p.label, p.pence, { date: r.spend.ytdFrom });
  for (const t of r.spend.ytd.byTech) add('Spend year to date by technology (ex VAT)', t.key, t.pence, { date: r.spend.ytdFrom });
  const pf = r.performance;
  rows.push([name, 'Payment performance', 'Bills paid', '', '', pf.paid, '']);
  rows.push([name, 'Payment performance', 'Average days to pay', '', '', pf.avg_days_to_pay ?? '', `Terms allow ${pf.avg_days_allowed ?? '-'} days on average`]);
  rows.push([name, 'Payment performance', 'Paid late', '', '', pf.late, pf.avg_days_late === null ? '' : `${pf.avg_days_late} days late on average`]);
  rows.push([name, 'Statement', STATEMENT[r.statement.status], r.statement.statement_date ?? '', '', penceCell(r.statement.difference_pence), r.statement.received_at ? `Received ${r.statement.received_at.slice(0, 10)}` : '']);
  return toCsv(['Supplier', 'Section', 'Item', 'Date', 'Due', 'Amount (£)', 'Note'], rows);
}
