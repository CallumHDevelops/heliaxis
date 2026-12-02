import { describe, expect, it } from 'vitest';
import { buildWeeklyReport, cisOf, isReportHour, jobRefOf, reportDay, summaryLine, weeklyReportCsv, type WeeklyInputs } from '@/lib/finance/weekly-report';
import { dueThisWeek, type Doc } from '@/lib/vfd/metrics';

const doc = (o: Partial<Doc>): Doc => ({ qbo_id: 'x', doc_number: null, txn_date: '2026-11-01', due_date: null, total_pence: 0, balance_pence: 0, party_id: 'p', party_name: 'Party', active: true, ...o });

const MONDAY = '2026-11-30';
const bills: Doc[] = [
  doc({ qbo_id: 'b1', doc_number: 'INV-77', party_name: 'Pentland Solar', total_pence: 480_000, balance_pence: 480_000, due_date: '2026-12-02', doc: { PrivateNote: 'Order for hx-0198pvbs panels' } }),
  doc({ qbo_id: 'b2', doc_number: 'S-9', party_name: 'Scaffold Co', total_pence: 150_000, balance_pence: 150_000, due_date: '2026-11-20' }),
  doc({ qbo_id: 'b3', doc_number: 'W-3', party_name: 'Pentland Solar', total_pence: 90_000, balance_pence: 90_000, due_date: '2027-01-10' }),
  // A subcontractor bill with CIS deducted: £1,000 labour, £200 CIS line, so QuickBooks' total is £800.
  doc({
    qbo_id: 'b4', doc_number: 'SUB-12', party_name: 'Valley Roofing', total_pence: 80_000, balance_pence: 80_000, due_date: '2026-12-02',
    doc: { Line: [{ Amount: 1000, Description: 'Labour HX-0170PV', AccountBasedExpenseLineDetail: { AccountRef: { name: 'Subcontractors' } } }, { Amount: -200, Description: 'CIS deduction 20%', AccountBasedExpenseLineDetail: { AccountRef: { name: 'CIS Suffered' } } }] },
  }),
  doc({ qbo_id: 'b5', doc_number: 'E-1', party_name: 'Electric Ltd', total_pence: 30_000, balance_pence: 12_345, due_date: '2026-12-06' }), // Sunday: last day of the window, part paid
  doc({ qbo_id: 'b6', doc_number: 'E-2', party_name: 'Electric Ltd', total_pence: 10_000, balance_pence: 10_000, due_date: '2026-12-07' }), // next Monday: outside
  doc({ qbo_id: 'b7', doc_number: 'S-1', party_name: 'Scaffold Co', total_pence: 5_000, balance_pence: 5_000, due_date: '2026-10-01' }), // older overdue
  doc({ qbo_id: 'b8', doc_number: 'PAID', party_name: 'Paid Ltd', total_pence: 5_000, balance_pence: 0, due_date: '2026-12-01' }), // paid: ignored
  doc({ qbo_id: 'b9', doc_number: 'GONE', party_name: 'Deleted Ltd', total_pence: 5_000, balance_pence: 5_000, due_date: '2026-12-01', active: false }), // deleted in QuickBooks
];
const invoices: Doc[] = [
  doc({ qbo_id: 'i1', doc_number: '1042', party_name: 'HX-0183 · Henry Price', total_pence: 724_680, balance_pence: 724_680, due_date: '2026-12-03' }),
  doc({ qbo_id: 'i2', doc_number: '1031', party_name: 'HX-0114 · What! Stores', total_pence: 1_200_000, balance_pence: 800_000, due_date: '2026-10-20' }),
  doc({ qbo_id: 'i3', doc_number: '1010', party_name: 'HX-0113 · Craig Preece', total_pence: 250_000, balance_pence: 250_000, due_date: '2026-08-15' }),
  doc({ qbo_id: 'i4', doc_number: '1050', party_name: 'HX-0190 · Later', total_pence: 99_999, balance_pence: 99_999, due_date: '2026-12-20' }),
];
const inputs = (o: Partial<WeeklyInputs> = {}): WeeklyInputs => ({
  openBills: bills,
  openInvoices: invoices,
  bank: { total: 5_445_825, accounts: [{ id: 'a1', name: 'Current', balance_pence: 5_445_825 }] },
  freshness: { syncedAt: '2026-11-30T07:01:00Z', stale: false, connected: true },
  lastChasers: { i2: '2026-11-25' },
  ...o,
});

describe('reading bills', () => {
  it('finds the HX job reference in the memo, the lines, or the party name', () => {
    expect(jobRefOf(bills[0])).toBe('HX-0198PVBS');
    expect(jobRefOf(bills[3])).toBe('HX-0170PV');
    expect(jobRefOf(invoices[0])).toBe('HX-0183');
    expect(jobRefOf(bills[1])).toBeNull();
  });
  it('CIS deducted is the negative lines marked CIS, in pence', () => {
    expect(cisOf(bills[3])).toBe(20_000);
    expect(cisOf(bills[0])).toBe(0);
    expect(cisOf(doc({ doc: { Line: [{ Amount: -10, Description: 'Discount' }] } }))).toBe(0);
  });
});

describe('buildWeeklyReport', () => {
  const r = buildWeeklyReport(inputs(), MONDAY);

  it('to pay this week: open bills due in the next 7 days, grouped by due date, with gross, CIS and net', () => {
    expect(r.window).toEqual({ from: '2026-11-30', to: '2026-12-06' });
    expect(r.to_pay.groups.map((g) => g.due_date)).toEqual(['2026-12-02', '2026-12-06']);
    expect(r.to_pay.groups[0].lines.map((l) => l.qbo_id)).toEqual(['b1', 'b4']);
    const sub = r.to_pay.groups[0].lines[1];
    expect(sub).toMatchObject({ supplier: 'Valley Roofing', invoice_number: 'SUB-12', job_ref: 'HX-0170PV', gross_pence: 100_000, cis_pence: 20_000, net_pence: 80_000 });
    expect(r.to_pay.groups[1].lines[0]).toMatchObject({ qbo_id: 'b5', net_pence: 12_345, part_paid: true });
    expect(r.to_pay.count).toBe(3);
  });

  it('every total equals the sum of its lines', () => {
    const lines = r.to_pay.groups.flatMap((g) => g.lines);
    expect(r.to_pay.net_pence).toBe(lines.reduce((n, l) => n + l.net_pence, 0));
    expect(r.to_pay.gross_pence).toBe(lines.reduce((n, l) => n + l.gross_pence, 0));
    expect(r.to_pay.cis_pence).toBe(lines.reduce((n, l) => n + l.cis_pence, 0));
    for (const g of r.to_pay.groups) expect(g.totals.net_pence).toBe(g.lines.reduce((n, l) => n + l.net_pence, 0));
    expect(r.to_pay.groups.reduce((n, g) => n + g.totals.net_pence, 0)).toBe(r.to_pay.net_pence);
    expect(r.to_pay.net_pence).toBe(480_000 + 80_000 + 12_345);
    expect(r.overdue_to_pay.net_pence).toBe(r.overdue_to_pay.lines.reduce((n, l) => n + l.net_pence, 0));
    expect(r.due_in.this_week_pence).toBe(r.due_in.this_week.reduce((n, l) => n + l.balance_pence, 0));
    expect(r.due_in.overdue_pence).toBe(r.due_in.overdue.reduce((n, l) => n + l.balance_pence, 0));
    expect(r.due_in.total_pence).toBe(r.due_in.this_week_pence + r.due_in.overdue_pence);
  });

  it('overdue to pay: oldest first, with days overdue; paid and deleted bills never appear', () => {
    expect(r.overdue_to_pay.lines.map((l) => [l.qbo_id, l.days_overdue])).toEqual([['b7', 60], ['b2', 10]]);
    const all = [...r.to_pay.groups.flatMap((g) => g.lines), ...r.overdue_to_pay.lines].map((l) => l.qbo_id);
    expect(all).not.toContain('b8');
    expect(all).not.toContain('b9');
    expect(all).not.toContain('b3');
    expect(all).not.toContain('b6');
  });

  it('waiting for approval is an empty list with a note until the finance inbox exists', () => {
    expect(r.awaiting_approval).toMatchObject({ available: false, lines: [], total_pence: 0 });
    expect(r.awaiting_approval.note).toMatch(/finance inbox/);
    const w = buildWeeklyReport(inputs({ awaitingApproval: [{ id: 'x', supplier: 'A', invoice_number: '1', due_date: '2026-12-10', gross_pence: 500, job_ref: null }] }), MONDAY);
    expect(w.awaiting_approval).toMatchObject({ available: true, total_pence: 500 });
  });

  it('due to come in: this week and overdue (oldest first), with days overdue and the last chaser', () => {
    expect(r.due_in.this_week.map((l) => l.qbo_id)).toEqual(['i1']);
    expect(r.due_in.overdue.map((l) => [l.qbo_id, l.days_overdue, l.last_chaser])).toEqual([['i3', 107, null], ['i2', 41, '2026-11-25']]);
    expect(r.due_in.overdue_pence).toBe(1_050_000);
  });

  it('cash view: QuickBooks balance minus payments due plus receipts expected', () => {
    expect(r.cash.label).toBe('QuickBooks balance, as of Mon, 30 Nov 2026, 07:01');
    expect(r.cash.minus_to_pay_pence).toBe(r.to_pay.net_pence);
    expect(r.cash.plus_receipts_pence).toBe(724_680);
    expect(r.cash.expected_end_pence).toBe(5_445_825 - 572_345 + 724_680);
    expect(r.cash.available).toBe(true);
    expect(buildWeeklyReport(inputs({ bank: { total: 0, accounts: [] } }), MONDAY).cash.available).toBe(false);
  });

  it('flags invoices with totals mismatches', () => {
    expect(r.flags).toEqual([]);
    const f = buildWeeklyReport(inputs({ mismatches: [{ id: 'u', doc_number: '1061', title: null, gross_pence: 120_000, qbo_total_pence: 119_999, project_ref: 'HX-0198PV' }] }), MONDAY);
    expect(f.flags).toEqual([{ kind: 'totals_mismatch', text: 'Invoice 1061 (HX-0198PV): HAP says £1,200.00, QuickBooks says £1,199.99.', href: null }]);
  });

  it('marks figures out of date when stale, not connected or the refresh failed', () => {
    expect(r.stale).toBe(false);
    expect(buildWeeklyReport(inputs({ refreshError: 'The refresh did not finish.' }), MONDAY).stale).toBe(true);
    const s = buildWeeklyReport(inputs({ freshness: { syncedAt: null, stale: true, connected: false } }), MONDAY);
    expect(s.stale).toBe(true);
    expect(s.cash.available).toBe(false);
    expect(s.notes[0]).toMatch(/not connected/);
    expect(s.summary).toMatch(/may be out of date/);
  });

  it('the Metis summary line', () => {
    expect(r.summary).toBe('£5,723.45 to pay this week across 3 bills; £10,500.00 overdue from customers');
    expect(summaryLine({ to_pay: { ...r.to_pay, net_pence: 100, count: 1 }, due_in: { ...r.due_in, overdue_pence: 0 }, stale: false })).toBe('£1.00 to pay this week across 1 bill; £0.00 overdue from customers');
  });

  it('CSV: one row per line plus totals that match the report', () => {
    const csv = weeklyReportCsv(r);
    expect(csv.split('\r\n')[0]).toContain('"Net payable / owed"');
    expect(csv).toContain('"To pay this week: total","","","","","","6100.00","200.00","5723.45",""');
    expect(csv).toContain('"Valley Roofing","SUB-12","HX-0170PV","2026-12-02","0","1000.00","200.00","800.00"');
    expect(csv).toContain('"Cash","Minus payments due this week","","","","","","","5723.45"');
    expect(csv).toContain('Expected end-of-week position (estimate)","","","","","","","55981.60"');
  });
});

describe('agrees with the Finance dashboard (shared dueThisWeek)', () => {
  // Run now on Wednesday 2 Dec 2026: the week is still Mon 30 Nov to Sun 6 Dec, as on the dashboard.
  const WEDNESDAY = '2026-12-02';
  const extra: Doc[] = [
    doc({ qbo_id: 'mon', doc_number: 'M-1', party_name: 'Monday Ltd', total_pence: 7_000, balance_pence: 7_000, due_date: '2026-11-30' }),
    doc({ qbo_id: 'nodue', doc_number: 'N-1', party_name: 'No Due Ltd', total_pence: 3_000, balance_pence: 3_000, due_date: null, txn_date: '2026-12-01' }),
  ];
  const all = [...bills, ...extra];
  const r = buildWeeklyReport(inputs({ openBills: all, openInvoices: [...invoices, doc({ qbo_id: 'inod', balance_pence: 1_000, total_pence: 1_000, due_date: null })] }), WEDNESDAY);
  const shared = dueThisWeek(all.filter((b) => (b.balance_pence ?? 0) > 0), WEDNESDAY);

  it('mid-week, the to-pay and overdue totals equal dueThisWeek', () => {
    expect(r.window).toEqual({ from: shared.from, to: shared.to });
    expect(r.window).toEqual({ from: '2026-11-30', to: '2026-12-06' });
    expect(r.to_pay.net_pence).toBe(shared.weekTotal);
    expect(r.overdue_to_pay.net_pence).toBe(shared.overdueTotal);
    expect(r.to_pay.groups.flatMap((g) => g.lines).map((l) => l.qbo_id).sort()).toEqual(shared.week.map((b) => b.qbo_id).sort());
    expect(r.overdue_to_pay.lines.map((l) => l.qbo_id)).toEqual(shared.overdue.map((b) => b.qbo_id));
  });

  it('a bill due on the Monday stays in this week, not overdue; next Monday is outside', () => {
    const ids = r.to_pay.groups.flatMap((g) => g.lines).map((l) => l.qbo_id);
    expect(ids).toContain('mon');
    expect(ids).not.toContain('b6');
    expect(r.overdue_to_pay.lines.map((l) => l.qbo_id)).not.toContain('mon');
  });

  it('records with no due date are in neither list, and a note says so', () => {
    const ids = [...r.to_pay.groups.flatMap((g) => g.lines), ...r.overdue_to_pay.lines].map((l) => l.qbo_id);
    expect(ids).not.toContain('nodue');
    expect(r.notes).toContain('1 open bill (£30.00) has no due date in QuickBooks, so it is not in this week or overdue (as on the Finance dashboard).');
    expect(r.notes.some((n) => n.startsWith('1 open customer invoice (£10.00) has no due date'))).toBe(true);
    expect([...r.due_in.this_week, ...r.due_in.overdue].map((l) => l.qbo_id)).not.toContain('inod');
  });

  it('invoices use the same Monday-to-Sunday window', () => {
    const inv = dueThisWeek(invoices, WEDNESDAY);
    expect(r.due_in.this_week_pence).toBe(inv.weekTotal);
    expect(r.due_in.overdue_pence).toBe(inv.overdueTotal);
  });

  it('says that HAP-only subcontractor payments and HAP-recorded CIS are not included yet', () => {
    expect(r.notes.some((n) => /labour purchase orders/.test(n) && /CIS deduction recorded in HAP/.test(n))).toBe(true);
  });
});

describe('dates across the BST/GMT change', () => {
  it('the 7-day window is seven calendar days when the clocks go back inside it (25 Oct 2026)', () => {
    const b = [doc({ qbo_id: 'sun', balance_pence: 100, total_pence: 100, due_date: '2026-10-25' }), doc({ qbo_id: 'next', balance_pence: 100, total_pence: 100, due_date: '2026-10-26' })];
    const r = buildWeeklyReport(inputs({ openBills: b, openInvoices: [] }), '2026-10-19');
    expect(r.window).toEqual({ from: '2026-10-19', to: '2026-10-25' });
    expect(r.to_pay.groups.flatMap((g) => g.lines).map((l) => l.qbo_id)).toEqual(['sun']);
  });

  it('the report day is the London day: 23:30 UTC on a Sunday in summer is already Monday in London', () => {
    expect(reportDay(Date.parse('2027-03-28T23:30:00Z'))).toEqual({ day: '2027-03-29', week_start: '2027-03-29' }); // BST from 28 Mar 2027
    expect(reportDay(Date.parse('2026-11-29T23:30:00Z'))).toEqual({ day: '2026-11-29', week_start: '2026-11-23' }); // GMT: still Sunday
  });

  it('the cron acts only at 07:xx London time on a Monday: 06:00 UTC in BST, 07:00 UTC in GMT', () => {
    // Summer (BST): the 06:00 UTC cron is 07:00 London; the 07:00 UTC one is 08:00 and does nothing.
    expect(isReportHour(Date.parse('2026-06-01T06:00:00Z'))).toBe(true);
    expect(isReportHour(Date.parse('2026-06-01T07:00:00Z'))).toBe(false);
    // Winter (GMT): the other way round.
    expect(isReportHour(Date.parse('2026-11-30T06:00:00Z'))).toBe(false);
    expect(isReportHour(Date.parse('2026-11-30T07:00:00Z'))).toBe(true);
    // The first Monday after each change.
    expect(isReportHour(Date.parse('2026-10-26T07:00:00Z'))).toBe(true);
    expect(isReportHour(Date.parse('2026-10-26T06:00:00Z'))).toBe(false);
    expect(isReportHour(Date.parse('2027-03-29T06:00:00Z'))).toBe(true);
    expect(isReportHour(Date.parse('2027-03-29T07:00:00Z'))).toBe(false);
    // Not on a Tuesday.
    expect(isReportHour(Date.parse('2026-12-01T07:00:00Z'))).toBe(false);
  });
});
