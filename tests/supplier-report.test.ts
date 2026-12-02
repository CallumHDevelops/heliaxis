import { describe, expect, it } from 'vitest';
import type { Doc } from '@/lib/vfd/metrics';
import { ageing, committedByProject, creditUse, discountFor, newPoCheck, overviewRow, overviewTotals, paymentPerformance, sortOverview, spend, supplierReport, type PoRow, type ReportInput } from '@/lib/suppliers/report';
import { overviewCsv, reportCsv } from '@/lib/suppliers/csv';

const TODAY = '2026-12-02'; // a Wednesday: this week is 30 Nov – 6 Dec, next week 7 – 13 Dec

const line = (amount: number, cust?: string, cls?: string) => ({
  Amount: amount,
  DetailType: 'AccountBasedExpenseLineDetail',
  AccountBasedExpenseLineDetail: { ...(cust ? { CustomerRef: { value: cust } } : {}), ...(cls ? { ClassRef: { value: cls } } : {}) },
});
const bill = (id: string, txn: string, due: string | null, total: number, balance: number, lines: unknown[] = [], active = true): Doc => ({
  qbo_id: id, doc_number: `INV-${id}`, txn_date: txn, due_date: due, total_pence: total, balance_pence: balance, party_id: 'v1', party_name: 'CEF', active, doc: { Line: lines },
});

const BILLS: Doc[] = [
  bill('b1', '2026-11-25', '2026-12-04', 120000, 120000, [line(1000, 'c1', 'k1')]), // due this week
  bill('b2', '2026-10-01', '2026-11-15', 50000, 50000), // 17 days overdue
  bill('b3', '2026-08-01', '2026-09-15', 30000, 20000), // 78 days overdue, part paid
  bill('b4', '2026-11-28', '2026-12-10', 80000, 80000, [line(400, 'c1', 'k2'), line(266.67)]), // next week
  bill('b5', '2026-09-20', '2026-10-25', 10000, 10000), // 38 days overdue
  bill('b6', '2026-11-01', '2026-11-30', 40000, 0, [line(333.33, 'c1', 'k1')]), // paid a day late
  bill('b7', '2026-09-10', '2026-10-10', 25000, 0, [line(208.33, undefined, 'k1')]), // paid on time
  bill('b8', '2026-11-01', '2026-11-20', 99999, 99999, [line(999.99, 'c1', 'k1')], false), // voided: ignored
  bill('b9', '2026-12-01', '2026-12-31', 12000, 12000, [line(100, 'c2')]), // this month, a QuickBooks customer that is not a HAP project
];
const CREDITS: Doc[] = [{ qbo_id: 'vc1', doc_number: 'CN-1', txn_date: '2026-11-20', due_date: null, total_pence: 5000, balance_pence: 5000, party_id: 'v1', party_name: 'CEF', active: true }];
const pay = (id: string, date: string, bills: string[]): Doc => ({ qbo_id: id, doc_number: null, txn_date: date, due_date: null, total_pence: 0, balance_pence: 0, party_id: 'v1', party_name: 'CEF', active: true, doc: { Line: [{ LinkedTxn: bills.map((b) => ({ TxnId: b, TxnType: 'Bill' })) }] } });
const PAYMENTS = [pay('p1', '2026-12-01', ['b6']), pay('p2', '2026-10-05', ['b7']), pay('p3', '2026-09-01', ['b3'])];

const po = (id: string, status: string, gross: number, project: string | null, ref: string | null, inv: string | null = null): PoRow => ({ id, po_number: `PO-${id}`, project_id: project, project_ref: ref, status, gross_pence: gross, supplier_invoice_ref: inv, created_at: '2026-11-01T10:00:00Z' });
const POS = [po('1', 'sent', 60000, 'p1', 'HX-0198PV'), po('2', 'confirmed', 30000, 'p2', 'HX-0201BS'), po('3', 'delivered', 99000, 'p1', 'HX-0198PV', 'INV9'), po('4', 'draft', 5000, 'p1', 'HX-0198PV'), po('5', 'cancelled', 7000, 'p2', 'HX-0201BS')];

const input = (over: Partial<ReportInput> = {}): ReportInput => ({
  today: TODAY,
  fyStartMonth: 9,
  terms: { kind: 'days_from_invoice', days: 30 },
  credit_limit_pence: 500000,
  discount: { pct: 2.5, days: 10 },
  bills: BILLS,
  vendorCredits: CREDITS,
  billPayments: PAYMENTS,
  pos: POS,
  unposted: [{ ref: 'X1', gross_pence: 10000 }],
  projectByQboCustomer: { c1: { id: 'p1', ref: 'HX-0198PV' } },
  techByQboClass: { k1: 'PV', k2: 'BS' },
  statement: null,
  ...over,
});

describe('ageing', () => {
  it('not due / due this week / 1–30 / 31–60 / 60+, credits off the balance, voided bills ignored', () => {
    expect(ageing(BILLS, CREDITS, TODAY)).toEqual({ not_due: 92000, due_this_week: 120000, d1_30: 50000, d31_60: 10000, d60plus: 20000, credits: 5000, overdue: 80000, balance: 287000 });
  });
  it('a bill due earlier this week is overdue, not "due this week"', () => {
    const a = ageing([bill('x', '2026-11-01', '2026-11-30', 100, 100)], [], TODAY);
    expect(a).toMatchObject({ d1_30: 100, due_this_week: 0 });
  });
  it('a bill due today and one due on Sunday are due this week; Monday is not', () => {
    const a = ageing([bill('a', '2026-11-01', TODAY, 100, 100), bill('b', '2026-11-01', '2026-12-06', 10, 10), bill('c', '2026-11-01', '2026-12-07', 1, 1)], [], TODAY);
    expect(a).toMatchObject({ due_this_week: 110, not_due: 1 });
  });
});

describe('the report', () => {
  const r = supplierReport(input());

  it('balance, terms label and next payment date', () => {
    expect(r.ageing.balance).toBe(287000);
    expect(r.terms).toBe('30 days');
    expect(r.next_payment).toBe('2026-12-04');
    expect(r.open_bills).toBe(6);
    expect(r.credit_notes).toEqual([{ qbo_id: 'vc1', doc_number: 'CN-1', txn_date: '2026-11-20', balance_pence: 5000 }]);
  });

  it('due this week and next, with the early-payment discounts we would lose', () => {
    expect(r.due.thisWeek.rows.map((b) => b.qbo_id)).toEqual(['b1']);
    expect(r.due.nextWeek.rows.map((b) => b.qbo_id)).toEqual(['b4']);
    expect(r.due.overdue.rows.map((b) => b.qbo_id)).toEqual(['b3', 'b5', 'b2']);
    expect(r.due.discountsAtRisk.rows.map((b) => [b.qbo_id, b.discount!.deadline, b.discount!.pence])).toEqual([
      ['b1', '2026-12-05', 3000],
      ['b4', '2026-12-08', 2000],
      ['b9', '2026-12-11', 300],
    ]);
    expect(r.due.discountsAtRisk.total).toBe(5300);
    expect(r.due.discountsAtRisk.thisWeekTotal).toBe(3000);
  });

  it('credit used = balance + unposted + open POs not invoiced', () => {
    expect(r.committed.total).toBe(90000);
    expect(r.credit).toMatchObject({ limit: 500000, used: 387000, open_pos: 90000, unposted: 10000, pct: 77.4, level: 'ok', headroom: 113000 });
  });

  it('committed spend by project: only sent / confirmed / delivered POs with no supplier invoice', () => {
    expect(r.committed.projects).toEqual([
      { project_id: 'p1', ref: 'HX-0198PV', pence: 60000, count: 1 },
      { project_id: 'p2', ref: 'HX-0201BS', pence: 30000, count: 1 },
    ]);
  });

  it('spend this month and year to date (financial year from 1 September), by project and technology', () => {
    expect(r.spend.monthFrom).toBe('2026-12-01');
    expect(r.spend.ytdFrom).toBe('2026-09-01');
    expect(r.spend.month.total).toBe(10000);
    expect(r.spend.ytd.total).toBe(230833);
    expect(r.spend.ytd.byProject).toEqual([
      { key: 'p1', label: 'HX-0198PV', pence: 173333 },
      { key: '-', label: 'No project', pence: 47500 },
      { key: 'qbo-c2', label: 'Not a HAP project', pence: 10000 },
    ]);
    expect(r.spend.ytd.byTech).toEqual([
      { key: 'PV', pence: 154166 },
      { key: 'BS', pence: 40000 },
      { key: 'No technology', pence: 36667 },
    ]);
    // Each line counts once in each grouping: the totals agree.
    expect(r.spend.ytd.byProject.reduce((n, p) => n + p.pence, 0)).toBe(r.spend.ytd.total);
    expect(r.spend.ytd.byTech.reduce((n, p) => n + p.pence, 0)).toBe(r.spend.ytd.total);
  });

  it('payment performance against terms', () => {
    expect(r.performance).toMatchObject({ paid: 2, avg_days_to_pay: 27.5, avg_days_allowed: 29.5, late: 1, avg_days_late: 1 });
    expect(r.performance.late_list).toEqual([{ qbo_id: 'b6', doc_number: 'INV-b6', due_date: '2026-11-30', paid_on: '2026-12-01', days_late: 1 }]);
  });

  it('statement status: none, agreed, differences with the difference', () => {
    expect(r.statement.status).toBe('none');
    const s = supplierReport(input({ statement: { statement_date: '2026-11-30', received_at: '2026-12-01T09:00:00Z', status: 'differences', their_balance_pence: 290000, our_balance_pence: 287000 } })).statement;
    expect(s).toEqual({ status: 'differences', received_at: '2026-12-01T09:00:00Z', statement_date: '2026-11-30', difference_pence: 3000 });
  });
});

describe('credit limit', () => {
  it('warns at 80%, and when a new PO would go over', () => {
    const c = creditUse(500000, 287000, 90000, 10000);
    expect(newPoCheck(c, 20000)).toMatchObject({ after: 407000, pct: 81.4, level: 'warn', exceeds: false, message: 'This order would use 81.4% of the credit limit.' });
    expect(newPoCheck(c, 200000)).toMatchObject({ after: 587000, level: 'over', exceeds: true, message: 'This order would take the account over its credit limit by £870.00.' });
    expect(newPoCheck(c, 1000)).toMatchObject({ level: 'ok', message: null });
  });
  it('exactly 80% warns; exactly 100% warns but is not over', () => {
    expect(creditUse(1000, 800, 0, 0).level).toBe('warn');
    expect(creditUse(1000, 799, 0, 0).level).toBe('ok');
    expect(creditUse(1000, 1000, 0, 0).level).toBe('warn');
    expect(creditUse(1000, 1001, 0, 0).level).toBe('over');
  });
  it('no limit: no percent, no warning', () => {
    expect(creditUse(null, 500, 500, 0)).toMatchObject({ pct: null, level: 'no_limit', headroom: null });
    expect(newPoCheck(creditUse(null, 0, 0, 0), 1e9)).toMatchObject({ exceeds: false, message: null });
  });
  it('a zero limit (proforma only) is over with any spend', () => {
    expect(creditUse(0, 0, 0, 0).level).toBe('ok');
    expect(creditUse(0, 0, 1, 0).level).toBe('over');
  });
  it('a credit balance in our favour does not reduce the credit used below the open orders', () => {
    expect(creditUse(1000, -500, 300, 0).used).toBe(300);
  });
});

describe('discounts', () => {
  it('none on a part-paid bill, rounded to the penny, gone after the deadline', () => {
    expect(discountFor(bill('x', '2026-11-01', null, 1000, 500), { pct: 2, days: 10 }, TODAY)).toBeNull();
    expect(discountFor(bill('x', '2026-11-30', null, 12345, 12345), { pct: 2.5, days: 10 }, TODAY)!.pence).toBe(309); // 308.625
    expect(discountFor(bill('x', '2026-11-01', null, 1000, 1000), { pct: 2, days: 10 }, TODAY)).toMatchObject({ deadline: '2026-11-11', available: false });
    expect(discountFor(bill('x', '2026-11-01', null, 1000, 1000), null, TODAY)).toBeNull();
  });
});

describe('the pieces on their own', () => {
  it('committedByProject groups POs with no project', () => {
    expect(committedByProject([po('a', 'sent', 100, null, null)]).projects).toEqual([{ project_id: null, ref: 'No project', pence: 100, count: 1 }]);
  });
  it('a paid PO (a labour PO standing in for the invoice) or one with an invoice total is not committed', () => {
    const paidLabour: PoRow = { ...po('l', 'delivered', 50000, 'p', 'HX'), paid_on: '2026-11-20' };
    const invoicedNoRef: PoRow = { ...po('m', 'sent', 30000, 'p', 'HX'), supplier_invoice_pence: 30000 };
    expect(committedByProject([paidLabour, invoicedNoRef, po('o', 'sent', 100, 'p', 'HX')]).total).toBe(100);
    expect(committedByProject([{ ...po('n', 'sent', 100, 'p', 'HX'), paid_on: null, supplier_invoice_pence: null }]).total).toBe(100);
  });
  it('a bill entered inclusive of tax counts its spend ex VAT', () => {
    const inc = (lines: unknown[], total: number, tax: number): Doc => ({
      ...bill('ti', '2026-12-01', null, 0, 0),
      doc: { GlobalTaxCalculation: 'TaxInclusive', TotalAmt: total, TxnTaxDetail: { TotalTax: tax }, Line: lines },
    });
    // gross line amounts (120 + 60.01 = 180.01 inc VAT, 30.00 VAT): net 150.01 shared across the lines, adding up exactly
    const s = spend([inc([line(120, 'c1', 'k1'), line(60.01, 'c2', 'k2')], 180.01, 30)], '2026-12-01', '2026-12-31', { c1: { id: 'P1', ref: 'HX-1' } }, { k1: 'Solar' });
    expect(s.total).toBe(15001);
    expect(s.byProject.reduce((n, p) => n + p.pence, 0)).toBe(15001);
    expect(s.byTech.find((t) => t.key === 'Solar')!.pence).toBe(10000);
    // lines already net (they add up to the total less VAT): left as they are
    expect(spend([inc([line(100)], 120, 20)], '2026-12-01', '2026-12-31', {}, {}).total).toBe(10000);
    // tax-excluded bills are unchanged
    expect(spend([{ ...bill('te', '2026-12-01', null, 0, 0), doc: { GlobalTaxCalculation: 'TaxExcluded', TotalAmt: 120, TxnTaxDetail: { TotalTax: 20 }, Line: [line(100)] } }], '2026-12-01', '2026-12-31', {}, {}).total).toBe(10000);
  });
  it('a supplier invoice ref of only spaces still counts as not invoiced', () => {
    expect(committedByProject([po('a', 'sent', 100, 'p', 'HX', '  ')]).total).toBe(100);
  });
  it('spend skips bills outside the range and non-expense lines', () => {
    const b = bill('s', '2026-12-01', null, 0, 0, [line(10), { Amount: 99, DetailType: 'SubTotalLineDetail' }]);
    expect(spend([b], '2026-12-01', '2026-12-31', {}, {}).total).toBe(1000);
    expect(spend([b], '2026-11-01', '2026-11-30', {}, {}).total).toBe(0);
  });
  it('payment performance uses the terms when QuickBooks has no due date', () => {
    const b = bill('n', '2026-11-01', null, 100, 0);
    const p = paymentPerformance([b], [pay('q', '2026-11-20', ['n'])], { kind: 'days_from_invoice', days: 14 });
    expect(p).toMatchObject({ paid: 1, avg_days_to_pay: 19, avg_days_allowed: 14, late: 1 });
  });
});

describe('the overview', () => {
  const r = supplierReport(input());
  const row = overviewRow({ key: 'supplier-x', kind: 'supplier', name: 'CEF', linked: true, status: 'open', statement_requests_on: false }, r);
  const rows = [row, { ...row, key: 'b', name: 'Abbey', balance: 1, overdue: 0, credit_pct: null, next_payment: null }];

  it('rows, totals and creditor days', () => {
    expect(row).toMatchObject({ balance: 287000, due_this_week: 120000, overdue: 80000, credit_pct: 77.4, next_payment: '2026-12-04', discounts_this_week: 3000 });
    const t = overviewTotals(rows, BILLS, TODAY);
    expect(t).toMatchObject({ owed: 287001, overdue: 80000, near_limit: 0, over_limit: 0 });
    expect(t.creditor_days).not.toBeNull();
  });
  it('sorts', () => {
    expect(sortOverview(rows, 'name').map((r) => r.name)).toEqual(['Abbey', 'CEF']);
    expect(sortOverview(rows, 'balance').map((r) => r.name)).toEqual(['CEF', 'Abbey']);
    expect(sortOverview(rows, 'next').map((r) => r.name)).toEqual(['CEF', 'Abbey']);
    expect(sortOverview(rows, 'balance', 'asc').map((r) => r.name)).toEqual(['Abbey', 'CEF']);
  });
  it('CSV exports, with formula-looking names neutralised', () => {
    const csv = overviewCsv([{ ...row, name: '=HYPERLINK("x")' }]);
    expect(csv.split('\r\n')[0]).toContain('"Balance (inc VAT)"');
    expect(csv).toContain(`"'=HYPERLINK(""x"")"`);
    expect(csv).toContain('"2870.00"');
    const rep = reportCsv('CEF', r);
    expect(rep).toContain('"Balance owed (inc VAT)"');
    expect(rep).toContain('"Discount 30.00 if paid by 2026-12-05"');
    expect(rep).toContain('"HX-0198PV"');
    expect(rep).toContain('"None received"');
  });
});
