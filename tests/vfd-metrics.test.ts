import { describe, expect, it } from 'vitest';
import { averageDaysToPay, bankBalance, bucketOf, concentration, daysOverdue, debtorDays, dueThisWeek, partyBalances, totalAgeing, type Doc } from '@/lib/vfd/metrics';
import { buildForecast, occurrences } from '@/lib/vfd/forecast';

const d = (o: Partial<Doc>): Doc => ({ qbo_id: String(Math.random()), doc_number: null, txn_date: '2026-10-01', due_date: null, total_pence: 0, balance_pence: 0, party_id: 'c1', party_name: 'Customer 1', active: true, ...o });
const TODAY = '2026-11-30'; // a Monday

describe('bank balance', () => {
  it('adds up bank accounts only (not credit cards) and only active ones', () => {
    const acc = (id: string, name: string, type: string, bal: number, active = true) => d({ qbo_id: id, party_name: name, total_pence: bal, active, doc: { AccountType: type } });
    const r = bankBalance([acc('1', 'Current', 'Bank', 5_445_825), acc('2', 'Visa', 'Credit Card', -321_000), acc('3', 'Old', 'Bank', 100, false), acc('4', 'Savings', 'Bank', 1_000_000)]);
    expect(r.total).toBe(6_445_825);
    expect(r.accounts.map((a) => a.name)).toEqual(['Current', 'Savings']);
  });
});

describe('ageing', () => {
  it('days overdue and buckets', () => {
    expect(daysOverdue({ due_date: '2026-11-20', txn_date: null }, TODAY)).toBe(10);
    expect(daysOverdue({ due_date: '2026-12-05', txn_date: null }, TODAY)).toBe(-5);
    expect(daysOverdue({ due_date: null, txn_date: '2026-11-20' }, TODAY)).toBe(10); // no due date: from its own date
    expect([-5, 0, 1, 30, 31, 60, 61, 90, 91].map(bucketOf)).toEqual(['current', 'current', 'd1_30', 'd1_30', 'd31_60', 'd31_60', 'd61_90', 'd61_90', 'd90plus']);
  });

  const invoices = [
    d({ party_id: 'a', party_name: 'A', due_date: '2026-12-10', balance_pence: 100_000 }), // current
    d({ party_id: 'a', party_name: 'A', due_date: '2026-11-10', balance_pence: 50_000 }), // 20 days
    d({ party_id: 'b', party_name: 'B', due_date: '2026-08-01', balance_pence: 200_000 }), // 121 days
    d({ party_id: 'b', party_name: 'B', due_date: '2026-10-01', balance_pence: 0 }), // paid: ignored
    d({ party_id: 'b', party_name: 'B', due_date: '2026-10-01', balance_pence: 900, active: false }), // voided: ignored
  ];

  it('balances per customer, split into buckets, biggest first', () => {
    const p = partyBalances(invoices, [], TODAY);
    expect(p.map((x) => [x.party_name, x.total, x.overdue])).toEqual([['B', 200_000, 200_000], ['A', 150_000, 50_000]]);
    expect(p[1].buckets).toMatchObject({ current: 100_000, d1_30: 50_000 });
    expect(p[0].buckets.d90plus).toBe(200_000);
    expect(p[0].oldest_overdue_days).toBe(121);
    const t = totalAgeing(p);
    expect(t).toMatchObject({ total: 350_000, overdue: 250_000 });
    expect(Object.values(t.buckets).reduce((x, y) => x + y, 0)).toBe(t.total); // buckets always add up to the total
  });

  it('credit notes and unapplied payments reduce what is owed; part payments leave the balance', () => {
    const p = partyBalances(invoices, [d({ party_id: 'a', party_name: 'A', balance_pence: 20_000 })], TODAY);
    expect(p.find((x) => x.party_id === 'a')).toMatchObject({ total: 130_000, credits: 20_000 });
    const part = partyBalances([d({ party_id: 'z', party_name: 'Z', total_pence: 100_000, balance_pence: 40_000, due_date: '2026-11-01' })], [], TODAY);
    expect(part[0].total).toBe(40_000); // £400 of £1,000 still to pay
  });

  it('last payment date, and concentration', () => {
    const p = partyBalances(invoices, [], TODAY, [d({ party_id: 'a', txn_date: '2026-11-02' }), d({ party_id: 'a', txn_date: '2026-11-20' })]);
    expect(p.find((x) => x.party_id === 'a')!.last_payment).toBe('2026-11-20');
    expect(concentration(p)).toEqual({ name: 'B', pct: 57.1 });
    expect(concentration([])).toBeNull();
  });

  it('debtor days = debtors ÷ last-90-day sales × 90', () => {
    const sales = [d({ txn_date: '2026-11-01', total_pence: 900_000 }), d({ txn_date: '2026-05-01', total_pence: 5_000_000 }), d({ txn_date: '2026-10-01', total_pence: 900_000, active: false })];
    expect(debtorDays(300_000, sales, TODAY)).toBe(30);
    expect(debtorDays(300_000, [], TODAY)).toBeNull();
    expect(averageDaysToPay([{ invoiced: '2026-10-01', paid: '2026-10-31' }, { invoiced: '2026-10-01', paid: '2026-11-10' }])).toBe(35);
    expect(averageDaysToPay([])).toBeNull();
  });

  it('bills due this week (Monday to Sunday) and overdue', () => {
    const bills = [
      d({ due_date: '2026-11-29', balance_pence: 1_000 }), // Sunday before: overdue
      d({ due_date: '2026-11-30', balance_pence: 2_000 }), // Monday
      d({ due_date: '2026-12-06', balance_pence: 3_000 }), // Sunday
      d({ due_date: '2026-12-07', balance_pence: 4_000 }), // next Monday
      d({ due_date: '2026-12-02', balance_pence: 0 }), // paid
    ];
    const r = dueThisWeek(bills, '2026-12-03');
    expect([r.from, r.to]).toEqual(['2026-11-30', '2026-12-06']);
    expect([r.weekTotal, r.overdueTotal]).toEqual([5_000, 1_000]);
  });
});

describe('13-week cash forecast', () => {
  const base = { today: TODAY, bank_pence: 1_000_000, invoices: [] as Doc[], bills: [] as Doc[] };

  it('week 1 opens at the bank balance and every week closes at opening + in − out', () => {
    const f = buildForecast({
      ...base,
      invoices: [d({ qbo_id: 'i1', party_id: 'a', due_date: '2026-12-02', balance_pence: 500_000 }), d({ qbo_id: 'i2', party_id: 'a', due_date: '2026-12-20', balance_pence: 250_000 })],
      bills: [d({ due_date: '2026-12-03', balance_pence: 300_000 }), d({ due_date: '2027-01-05', balance_pence: 100_000 })],
      manual_in: [{ name: 'Grant', amount_pence: 40_000, date: '2027-01-12' }],
      manual_out: [{ name: 'Tools', amount_pence: 10_000, date: '2026-12-10' }],
    });
    expect(f.weeks).toHaveLength(13);
    expect(f.weeks[0].opening).toBe(1_000_000);
    for (let k = 0; k < 13; k++) {
      const w = f.weeks[k];
      expect(w.closing).toBe(w.opening + w.in_ - w.out);
      if (k) expect(w.opening).toBe(f.weeks[k - 1].closing);
    }
    expect(f.weeks[0]).toMatchObject({ in_: 500_000, out: 300_000, closing: 1_200_000 });
    expect(f.weeks[1].out).toBe(10_000);
    expect(f.weeks[2]).toMatchObject({ in_: 250_000, from: '2026-12-14', to: '2026-12-20' }); // due on Sunday the 20th: still that week
  });

  it('weeks are Monday to Sunday across the clocks going back (25 October 2026)', () => {
    const f = buildForecast({ ...base, today: '2026-10-21' });
    expect(f.weeks[0]).toMatchObject({ from: '2026-10-19', to: '2026-10-25' });
    expect(f.weeks[1]).toMatchObject({ from: '2026-10-26', to: '2026-11-01' });
    for (const w of f.weeks) expect(new Date(`${w.from}T12:00:00Z`).getUTCDay()).toBe(1);
  });

  it('overdue invoices land in week 1, or week 2 by the setting or for customers who pay late', () => {
    const overdue = d({ party_id: 'a', due_date: '2026-11-01', balance_pence: 100_000 });
    expect(buildForecast({ ...base, invoices: [overdue] }).weeks[0].in_).toBe(100_000);
    const w1 = buildForecast({ ...base, invoices: [overdue] }).weeks[0].items_in[0];
    expect(w1.overdue_expected).toBe(true);
    expect(buildForecast({ ...base, invoices: [overdue], overdue_in: 'week2' }).weeks[1].in_).toBe(100_000);
    expect(buildForecast({ ...base, invoices: [overdue], avg_days_late: { a: 10 } }).weeks[1].in_).toBe(100_000);
  });

  it('expected payment = due date + that customer’s average days late, capped at 60', () => {
    const inv = d({ party_id: 'a', due_date: '2026-12-02', balance_pence: 100_000 });
    expect(buildForecast({ ...base, invoices: [inv], avg_days_late: { a: 14 } }).weeks[2].in_).toBe(100_000); // 16 Dec
    expect(buildForecast({ ...base, invoices: [inv], avg_days_late: { a: 500 } }).weeks[8].in_).toBe(100_000); // capped at 60 days: due 2 Dec, expected 31 Jan
    expect(buildForecast({ ...base, invoices: [inv], extra_days_late: 14 }).weeks[2].in_).toBe(100_000); // scenario
  });

  it('the pipeline layer is off by default and only counts when switched on', () => {
    const pipeline = [{ name: 'Deposit: Q-0009', amount_pence: 80_000, date: '2026-12-15' }];
    expect(buildForecast({ ...base, pipeline }).weeks.reduce((n, w) => n + w.in_, 0)).toBe(0);
    expect(buildForecast({ ...base, pipeline, include_pipeline: true }).weeks.reduce((n, w) => n + w.in_, 0)).toBe(80_000);
  });

  it('low point and weeks below the minimum balance', () => {
    const f = buildForecast({ ...base, bank_pence: 100_000, bills: [d({ due_date: '2026-12-09', balance_pence: 250_000 })], manual_in: [{ name: 'Big job', amount_pence: 400_000, date: '2027-01-20' }], minimum_balance_pence: 50_000 });
    expect(f.low_point).toMatchObject({ week: 2, closing: -150_000 });
    expect(f.below_minimum_weeks).toEqual([2, 3, 4, 5, 6, 7]); // the 20 Jan receipt is in week 8
    expect(f.weeks[7].below_minimum).toBe(false);
  });

  it('recurring costs repeat on their dates, and a month-end keeps its day where it exists', () => {
    expect(occurrences({ name: 'Rent', amount_pence: 1, frequency: 'monthly', next_date: '2026-12-31' }, '2026-11-30', '2027-03-01')).toEqual(['2026-12-31', '2027-01-31', '2027-02-28']);
    expect(occurrences({ name: 'Payroll', amount_pence: 1, frequency: 'weekly', next_date: '2026-12-04' }, '2026-11-30', '2026-12-20')).toEqual(['2026-12-04', '2026-12-11', '2026-12-18']);
    const f = buildForecast({ ...base, recurring: [{ name: 'Payroll', amount_pence: 100_000, frequency: 'weekly', next_date: '2026-12-04' }] });
    expect(f.weeks.every((w) => w.out === 100_000)).toBe(true);
  });

  it('unapproved supplier invoices, open POs, CIS and VAT estimates are separate lines in money out', () => {
    const f = buildForecast({ ...base, awaiting_approval: [{ name: 'Pentland', amount_pence: 5_000, due_date: '2026-12-02' }], open_pos: [{ name: 'PO-0001', amount_pence: 7_000, date: '2026-12-02' }], cis: [{ name: 'CIS to HMRC', amount_pence: 3_000, date: '2026-12-02' }], vat: [{ name: 'VAT', amount_pence: 11_000, date: '2026-12-02' }] });
    expect(f.weeks[0].items_out.map((x) => x.kind).sort()).toEqual(['cis', 'po', 'unapproved', 'vat']);
    expect(f.weeks[0].out).toBe(26_000);
    expect(f.weeks[0].items_out.find((x) => x.kind === 'vat')!.label).toContain('estimate');
  });

  it('voided invoices and paid bills never appear', () => {
    const f = buildForecast({ ...base, invoices: [d({ due_date: '2026-12-02', balance_pence: 1_000, active: false })], bills: [d({ due_date: '2026-12-02', balance_pence: 0 })] });
    expect(f.weeks[0].in_ + f.weeks[0].out).toBe(0);
  });
});

import { changePct, pnlForPeriod } from '@/lib/vfd/metrics';

describe('profit and loss for a period', () => {
  const pnl = {
    columns: [
      { title: 'Sep 2026', start: '2026-09-01', end: '2026-09-30' },
      { title: 'Oct 2026', start: '2026-10-01', end: '2026-10-31' },
      { title: 'Nov 2026', start: '2026-11-01', end: '2026-11-30' },
      { title: 'Total', start: null, end: null },
    ],
    totals: { Income: [1_000_000, 2_000_000, 3_000_000, 6_000_000], COGS: [600_000, 1_000_000, 1_800_000, 3_400_000], Expenses: [100, 200, 300, 600], NetIncome: [50, 60, 70, 180] },
  };
  it('sums whole months inside the period and gives gross margin', () => {
    const r = pnlForPeriod(pnl, '2026-10-01', '2026-11-30');
    expect(r).toMatchObject({ income: 5_000_000, cogs: 2_800_000, gross_profit: 2_200_000, expenses: 500, net: 130, gross_margin_pct: 44, months: 2, approximate: false });
  });
  it('never includes the Total column, and says so when the period does not line up with months', () => {
    const r = pnlForPeriod(pnl, '2026-09-01', '2026-11-30');
    expect(r.income).toBe(6_000_000);
    const half = pnlForPeriod(pnl, '2026-10-10', '2026-10-20');
    expect(half.approximate).toBe(true);
    expect(pnlForPeriod(pnl, '2027-01-01', '2027-01-31')).toMatchObject({ income: 0, months: 0, gross_margin_pct: null });
  });
  it('percentage change, and nothing when there is nothing to compare with', () => {
    expect(changePct(150, 100)).toBe(50);
    expect(changePct(50, 100)).toBe(-50);
    expect(changePct(10, 0)).toBeNull();
    expect(changePct(10, null)).toBeNull();
  });
});
