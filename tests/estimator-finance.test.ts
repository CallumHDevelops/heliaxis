import { describe, expect, it } from 'vitest';
import { cleanFinanceOptions } from '@/lib/estimator/calc';
import { financePlan, financeTerms, monthlyPayment } from '@/lib/estimator/pricing';
import { explainIncluded, includedItems } from '@/lib/estimator/included';

describe('finance terms', () => {
  it('keeps only sensible terms, once each, longest first', () => {
    expect(cleanFinanceOptions([{ months: 60, aprPct: 0 }, { months: 60, aprPct: 5 }, { months: 3, aprPct: 0 }, { months: 180, aprPct: 9.9 }, { months: 36, aprPct: -1 }, 'x'])).toEqual([
      { months: 180, aprPct: 9.9 },
      { months: 60, aprPct: 0 },
    ]);
    expect(cleanFinanceOptions(undefined)).toEqual([]);
  });
  it('puts the representative term among the others, and does not repeat it', () => {
    const t = financeTerms({ aprPct: 9.9, termYears: 10, options: [{ months: 120, aprPct: 1 }, { months: 60, aprPct: 0 }] });
    expect(t.map((x) => [x.months, x.aprPct, x.main])).toEqual([
      [120, 9.9, true],
      [60, 0, false],
    ]);
  });
});

describe('a finance plan', () => {
  it('borrows the price less the deposit, and adds the deposit to the total payable', () => {
    const p = financePlan(9400, 2000, 120, 9.9);
    expect(p.loan).toBe(7400);
    expect(p.monthly).toBeCloseTo(monthlyPayment(7400, 9.9, 10), 6);
    expect(p.totalPayable).toBeCloseTo(2000 + p.monthly * 120, 6);
    expect(p.interest).toBeCloseTo(p.monthly * 120 - 7400, 6);
  });
  it('at 0% APR pays the loan back in equal parts with no interest', () => {
    const p = financePlan(6000, 0, 60, 0);
    expect(p.monthly).toBeCloseTo(100, 6);
    expect(p.interest).toBeCloseTo(0, 6);
  });
  it('a deposit of the whole price leaves nothing to borrow', () => {
    const p = financePlan(5000, 9000, 60, 9.9);
    expect(p.deposit).toBe(5000);
    expect(p.monthly).toBe(0);
    expect(p.totalPayable).toBe(5000);
  });
});

describe('what is included, explained', () => {
  it('has a plain line for every standard item, and claims no warranty length of its own', () => {
    const items = includedItems({ panels: 10, inverter: 'GoodWe 3.6 kW hybrid inverter', batteryName: 'GoodWe 5 kWh battery', scaffolding: true, workmanshipYears: 0, panelModel: '' });
    for (const x of items) expect(explainIncluded(x), x).toBeTruthy();
    expect(explainIncluded('GoodWe manufacturer warranty')).not.toMatch(/\d+.year/);
    expect(explainIncluded('Something the admin wrote')).toBeNull();
  });
});
