import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS } from '@/lib/finance/settings';
import { changedSettings, describeSetting, isIsoDate, parsePounds, settingsToForm, stableJson, validateSettings } from '@/lib/finance/settings-validate';

const ok = (input: unknown) => {
  const r = validateSettings(input);
  if (!r.ok) throw new Error(`expected ok, got ${JSON.stringify(r.errors)}`);
  return r.values;
};
const bad = (input: unknown) => {
  const r = validateSettings(input);
  if (r.ok) throw new Error(`expected errors, got ${JSON.stringify(r.values)}`);
  return r.errors;
};

describe('Finance settings validator: money', () => {
  it('turns pounds as typed into integer pence', () => {
    expect(parsePounds('1250.50', 'x')).toBe(125050);
    expect(parsePounds('£1,250.5', 'x')).toBe(125050);
    expect(parsePounds('1,000,000', 'x')).toBe(100000000);
    expect(parsePounds(' 0 ', 'x')).toBe(0);
    expect(parsePounds(19.99, 'x')).toBe(1999);
    expect(parsePounds('0.1', 'x')).toBe(10);
    expect(parsePounds(0.07, 'x')).toBe(7); // binary float noise (0.07 × 100 = 7.000000000000001) is handled by toPence
    expect(parsePounds('1.15', 'x')).toBe(115);
  });

  it('refuses a third decimal place, blanks, words, exponent and out-of-range amounts', () => {
    expect(() => parsePounds('12.345', 'x')).toThrow();
    expect(() => parsePounds(12.345, 'x')).toThrow(/2 decimal places/);
    expect(() => parsePounds('', 'x')).toThrow();
    expect(() => parsePounds('ten', 'x')).toThrow();
    expect(() => parsePounds('1e3', 'x')).toThrow();
    expect(() => parsePounds('1,25', 'x')).toThrow();
    expect(() => parsePounds(Number.NaN, 'x')).toThrow();
    expect(() => parsePounds('-5', 'x')).toThrow(/between/);
    expect(() => parsePounds('100000000.01', 'x')).toThrow(/between/);
    expect(() => parsePounds(null, 'x')).toThrow();
  });

  it('stores the minimum balance in pence', () => {
    expect(ok({ minimum_balance_pounds: '5,000.00' })).toEqual({ minimum_balance_pence: 500000 });
    expect(bad({ minimum_balance_pounds: '-1' }).minimum_balance_pounds).toMatch(/between/);
  });
});

describe('Finance settings validator: numbers and ranges', () => {
  it('financial year start month is a whole month 1–12', () => {
    expect(ok({ fy_start_month: 9 })).toEqual({ fy_start_month: 9 });
    expect(ok({ fy_start_month: '1' })).toEqual({ fy_start_month: 1 });
    expect(bad({ fy_start_month: 0 }).fy_start_month).toBeDefined();
    expect(bad({ fy_start_month: 13 }).fy_start_month).toBeDefined();
    expect(bad({ fy_start_month: 9.5 }).fy_start_month).toMatch(/whole/);
    expect(bad({ fy_start_month: 'Sept' }).fy_start_month).toMatch(/number/);
  });

  it('percentages and points are within range, at most 2 decimal places', () => {
    expect(ok({ overrun_pct: '7.5', amber_points: 2, concentration_pct: 25 })).toEqual({ overrun_pct: 7.5, amber_points: 2, concentration_pct: 25 });
    expect(bad({ overrun_pct: 101 }).overrun_pct).toBeDefined();
    expect(bad({ overrun_pct: -1 }).overrun_pct).toBeDefined();
    expect(bad({ overrun_pct: 5.123 }).overrun_pct).toMatch(/decimal/);
    expect(bad({ amber_points: 51 }).amber_points).toBeDefined();
    expect(bad({ concentration_pct: 0 }).concentration_pct).toBeDefined();
  });

  it('days late 0–60, freshness 1–720 hours, CIS day 1–28, all whole numbers', () => {
    expect(ok({ default_days_late: 14, freshness_hours: 48, cis_payment_day: 22 })).toEqual({ default_days_late: 14, freshness_hours: 48, cis_payment_day: 22 });
    expect(bad({ default_days_late: 61 }).default_days_late).toBeDefined();
    expect(bad({ default_days_late: 1.5 }).default_days_late).toBeDefined();
    expect(bad({ freshness_hours: 0 }).freshness_hours).toBeDefined();
    expect(bad({ freshness_hours: 721 }).freshness_hours).toBeDefined();
    expect(bad({ cis_payment_day: 29 }).cis_payment_day).toBeDefined();
    expect(bad({ cis_payment_day: 0 }).cis_payment_day).toBeDefined();
  });

  it('overdue invoices go in week 1 or week 2 only', () => {
    expect(ok({ overdue_in: 'week2' })).toEqual({ overdue_in: 'week2' });
    expect(bad({ overdue_in: 'week3' }).overdue_in).toBeDefined();
  });

  it('a blank number is an error, not zero', () => {
    expect(bad({ overrun_pct: '' }).overrun_pct).toMatch(/number/);
    expect(bad({ default_days_late: null }).default_days_late).toMatch(/number/);
  });
});

describe('Finance settings validator: per technology and per stage', () => {
  it('target margins only for known technology codes', () => {
    expect(ok({ target_margin_pct: { PV: '30', BS: 22.5 } })).toEqual({ target_margin_pct: { PV: 30, BS: 22.5 } });
    expect(bad({ target_margin_pct: { XX: 10 } }).target_margin_pct).toMatch(/XX/);
    expect(bad({ target_margin_pct: { PV: 120 } }).target_margin_pct).toMatch(/PV/);
    expect(bad({ target_margin_pct: [30] }).target_margin_pct).toBeDefined();
  });

  it('win probability needs quote sent, whole percentages, only stages with a value', () => {
    expect(ok({ win_probability: { quote_sent: '40', accepted: 100 } })).toEqual({ win_probability: { quote_sent: 40, accepted: 100 } });
    expect(bad({ win_probability: { accepted: 100 } }).win_probability).toMatch(/quote sent/);
    expect(bad({ win_probability: { quote_sent: 30, leads: 5 } }).win_probability).toMatch(/leads/);
    expect(bad({ win_probability: { quote_sent: 30.5 } }).win_probability).toMatch(/whole/);
    expect(bad({ win_probability: { quote_sent: 101 } }).win_probability).toBeDefined();
  });
});

describe('Finance settings validator: recurring costs and VAT payments', () => {
  it('recurring rows: name, pounds → pence, frequency, real date, optional category', () => {
    const v = ok({
      recurring: [
        { name: '  Rent  ', amount_pounds: '1,500.00', frequency: 'monthly', next_date: '2026-12-28', category: 'Rent' },
        { name: 'Insurance', amount_pounds: 2400, frequency: 'yearly', next_date: '2027-03-01', category: '' },
      ],
    });
    expect(v.recurring).toEqual([
      { name: 'Rent', amount_pence: 150000, frequency: 'monthly', next_date: '2026-12-28', category: 'Rent' },
      { name: 'Insurance', amount_pence: 240000, frequency: 'yearly', next_date: '2027-03-01' },
    ]);
  });

  it('recurring rows are refused with a clear row number', () => {
    expect(bad({ recurring: [{ name: '', amount_pounds: '10', frequency: 'monthly', next_date: '2026-12-01' }] }).recurring).toMatch(/Recurring cost 1: name/);
    expect(bad({ recurring: [{ name: 'A', amount_pounds: '0', frequency: 'monthly', next_date: '2026-12-01' }] }).recurring).toMatch(/amount/);
    expect(bad({ recurring: [{ name: 'A', amount_pounds: '10', frequency: 'daily', next_date: '2026-12-01' }] }).recurring).toMatch(/weekly, monthly/);
    expect(bad({ recurring: [{ name: 'A', amount_pounds: '10', frequency: 'weekly', next_date: '01/12/2026' }] }).recurring).toMatch(/YYYY-MM-DD/);
    expect(bad({ recurring: [{ name: 'A', amount_pounds: '10', frequency: 'weekly', next_date: '2026-02-30' }] }).recurring).toMatch(/YYYY-MM-DD/);
    expect(bad({ recurring: [{ name: 'x'.repeat(81), amount_pounds: '10', frequency: 'weekly', next_date: '2026-12-01' }] }).recurring).toMatch(/80/);
    expect(bad({ recurring: 'rent' }).recurring).toMatch(/list/);
    expect(bad({ recurring: Array.from({ length: 101 }, () => ({})) }).recurring).toMatch(/100/);
  });

  it('VAT payments: name, amount (may be zero), date', () => {
    expect(ok({ vat_payments: [{ name: 'Q3', amount_pounds: '4,321.09', date: '2027-01-07' }] })).toEqual({ vat_payments: [{ name: 'Q3', amount_pence: 432109, date: '2027-01-07' }] });
    expect(ok({ vat_payments: [] })).toEqual({ vat_payments: [] });
    expect(bad({ vat_payments: [{ name: 'Q3', amount_pounds: '10', date: '2027-13-01' }] }).vat_payments).toMatch(/VAT payment 1: date/);
  });

  it('isIsoDate accepts only real calendar dates', () => {
    expect(isIsoDate('2028-02-29')).toBe(true);
    expect(isIsoDate('2027-02-29')).toBe(false);
    expect(isIsoDate('2026-1-01')).toBe(false);
    expect(isIsoDate(20261201)).toBe(false);
  });
});

describe('Finance settings validator: the whole request', () => {
  it('unknown keys, an empty or missing body are errors', () => {
    expect(bad({ hacked: true }).hacked).toBeDefined();
    expect(bad({ minimum_balance_pence: 100 }).minimum_balance_pence).toBeDefined(); // pence are never typed in directly
    expect(bad({})._).toBeDefined();
    expect(bad(null)._).toBeDefined();
    expect(bad([1])._).toBeDefined();
  });

  it('all or nothing: one bad field returns every error and no values', () => {
    const r = validateSettings({ fy_start_month: 9, overrun_pct: 500, cis_payment_day: 40 });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(Object.keys(r.errors).sort()).toEqual(['cis_payment_day', 'overrun_pct']);
  });

  it('the stored settings round-trip through the form unchanged', () => {
    const s = { ...DEFAULT_SETTINGS, minimum_balance_pence: 1234567, recurring: [{ name: 'Rent', amount_pence: 150001, frequency: 'monthly' as const, next_date: '2026-12-28', category: 'Rent' }], vat_payments: [{ name: 'Q3', amount_pence: 99, date: '2027-01-07' }] };
    const form = settingsToForm(s);
    expect(form.minimum_balance_pounds).toBe('12345.67');
    expect(form.recurring[0].amount_pounds).toBe('1500.01');
    const back = ok(form);
    expect(stableJson(back)).toBe(stableJson(s));
    expect(changedSettings(s, back)).toEqual({});
  });
});

describe('changedSettings and stableJson', () => {
  it('only keys whose value really changed, whatever the key order', () => {
    const cur = { ...DEFAULT_SETTINGS, target_margin_pct: { PV: 25, BS: 25 } };
    expect(changedSettings(cur, { target_margin_pct: { BS: 25, PV: 25 }, overrun_pct: 5 })).toEqual({});
    expect(changedSettings(cur, { overrun_pct: 6, fy_start_month: 9 })).toEqual({ overrun_pct: 6 });
  });
  it('stableJson sorts keys and drops undefined', () => {
    expect(stableJson({ b: 1, a: [{ d: 1, c: undefined }] })).toBe('{"a":[{"d":1}],"b":1}');
  });
});

describe('describeSetting (change log)', () => {
  it('shows values in words, money as pounds', () => {
    expect(describeSetting('fy_start_month', 9)).toBe('September');
    expect(describeSetting('minimum_balance_pence', 500000)).toBe('£5,000.00');
    expect(describeSetting('overrun_pct', 5)).toBe('5%');
    expect(describeSetting('overdue_in', 'week2')).toBe('week 2');
    expect(describeSetting('win_probability', { quote_sent: 30 })).toBe('quote sent 30%');
    expect(describeSetting('recurring', [])).toBe('none');
    expect(describeSetting('recurring', [{ name: 'Rent', amount_pence: 150000 }])).toBe('1 row: Rent £1,500.00');
    expect(describeSetting('vat_payments', [1, 2, 3, 4].map((i) => ({ name: `Q${i}`, amount_pence: 100 })))).toMatch(/^4 rows: Q1 £1.00; Q2 £1.00; Q3 £1.00; …$/);
    expect(describeSetting('anything', null)).toBe('not set');
  });
});
