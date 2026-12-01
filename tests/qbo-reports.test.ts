import { describe, expect, it } from 'vitest';
import { parseAged, parsePnl, parseBalanceSheet } from '@/lib/qbo/reports';
import pnl from './fixtures/qbo-pnl.json';
import aged from './fixtures/qbo-aged.json';

describe('QuickBooks profit and loss', () => {
  const p = parsePnl(pnl as never);
  it('reads the month columns', () => {
    expect(p.columns).toEqual([{ title: 'Sep 2026', start: '2026-09-01', end: '2026-09-30' }, { title: 'Oct 2026', start: '2026-10-01', end: '2026-10-31' }, { title: 'Total', start: null, end: null }]);
  });
  it('section totals in pence, per column', () => {
    expect(p.totals.Income).toEqual([1_250_050, 330_900, 1_580_950]);
    expect(p.totals.COGS).toEqual([600_025, 150_000, 750_025]);
    expect(p.totals.GrossProfit).toEqual([650_025, 180_900, 830_925]);
    expect(p.totals.NetIncome).toEqual([600_025, -392_700, 207_325]);
    expect(p.totals.OtherIncome).toEqual([0, 0, 0]); // a section QuickBooks left out is zeros, not missing
  });
  it('gross profit = income − cost of sales, in every column (it adds up)', () => {
    for (let i = 0; i < 3; i++) expect(p.totals.Income[i] - p.totals.COGS[i]).toBe(p.totals.GrossProfit[i]);
  });
  it('category lines add up to their section', () => {
    for (const g of ['Income', 'COGS', 'Expenses'] as const) {
      for (let i = 0; i < 3; i++) expect(p.lines[g].reduce((n, l) => n + l.values[i], 0)).toBe(p.totals[g][i]);
    }
    expect(p.lines.Income.map((l) => l.name)).toEqual(['Solar installs', 'Battery']);
  });
});

describe('QuickBooks aged reports', () => {
  const a = parseAged(aged as never);
  it('one row per customer with its buckets and total, and the grand total', () => {
    expect(a.columns).toEqual(['Current', '1 - 30', '31 - 60', '61 - 90', '91 and over', 'Total']);
    expect(a.rows[0]).toEqual({ name: 'HX-0183 · Henry Price', id: '58', buckets: [100_000, 50_050, 0, 0, 0], total: 150_050 });
    expect(a.total).toBe(350_050);
    expect(a.rows.reduce((n, r) => n + r.total, 0)).toBe(a.total);
  });
});

describe('balance sheet headline lines', () => {
  it('finds the lines by name and leaves the rest null', () => {
    const bs = parseBalanceSheet({ Rows: { Row: [{ type: 'Section', Header: { ColData: [{ value: 'Bank Accounts' }] }, Rows: { Row: [{ type: 'Data', ColData: [{ value: 'Current' }, { value: '540.00' }] }] }, Summary: { ColData: [{ value: 'Total Bank Accounts' }, { value: '540.00' }] } }, { type: 'Data', ColData: [{ value: 'Accounts Receivable (A/R)' }, { value: '3500.50' }] }] } });
    expect(bs).toMatchObject({ cash: 54_000, debtors: 350_050, loans: null, netAssets: null });
  });
});
