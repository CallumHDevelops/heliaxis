import { describe, expect, it } from 'vitest';
import { cleanTerms, compareDueDates, dueDate, isDay, monthEnd, nominalDays, qboTermPayload, termsLabel, type Terms } from '@/lib/suppliers/terms';

const due = (inv: string, t: Terms, delivery?: string | null) => dueDate(inv, t, { deliveryDate: delivery }).due;

describe('dueDate: every kind of terms', () => {
  it('proforma: due on the invoice date', () => {
    expect(due('2026-12-02', { kind: 'proforma', days: null })).toBe('2026-12-02');
  });

  it('on delivery: the delivery date, or the invoice date when the delivery date is not known', () => {
    expect(due('2026-12-02', { kind: 'on_delivery', days: null }, '2026-12-09')).toBe('2026-12-09');
    expect(due('2026-12-02', { kind: 'on_delivery', days: null }, null)).toBe('2026-12-02');
    expect(due('2026-12-02', { kind: 'on_delivery', days: null }, 'not a date')).toBe('2026-12-02');
  });

  it('7 / 14 / 30 days from invoice, across month and year ends', () => {
    expect(due('2026-12-02', { kind: 'days_from_invoice', days: 7 })).toBe('2026-12-09');
    expect(due('2026-12-20', { kind: 'days_from_invoice', days: 14 })).toBe('2027-01-03');
    expect(due('2027-01-31', { kind: 'days_from_invoice', days: 30 })).toBe('2027-03-02');
    expect(due('2028-01-31', { kind: 'days_from_invoice', days: 30 })).toBe('2028-03-01'); // 2028 is a leap year
    expect(due('2026-12-02', { kind: 'days_from_invoice', days: 0 })).toBe('2026-12-02');
  });

  it('30 / 60 days end of month, default reading: N days after the last day of the invoice month', () => {
    const eom30: Terms = { kind: 'days_end_of_month', days: 30 };
    const eom60: Terms = { kind: 'days_end_of_month', days: 60 };
    expect(due('2027-01-15', eom30)).toBe('2027-03-02'); // 31 Jan + 30
    expect(due('2027-01-01', eom30)).toBe('2027-03-02'); // any day in January gives the same date
    expect(due('2027-01-31', eom30)).toBe('2027-03-02');
    expect(due('2028-01-15', eom30)).toBe('2028-03-01'); // leap year: Feb has 29 days
    expect(due('2026-12-10', eom30)).toBe('2027-01-30'); // December → January
    expect(due('2026-11-30', eom30)).toBe('2026-12-30');
    expect(due('2027-01-15', eom60)).toBe('2027-04-01');
    expect(due('2026-12-10', eom60)).toBe('2027-03-01'); // 31 Dec + 60, 2027 not a leap year
    expect(due('2027-02-14', eom30)).toBe('2027-03-30'); // 28 Feb + 30
    expect(due('2028-02-14', eom30)).toBe('2028-03-30'); // 29 Feb + 30
  });

  it('end of month, "last day of the month N/30 months on" reading (a setting on the term)', () => {
    const r30: Terms = { kind: 'days_end_of_month', days: 30, eom_rule: 'month_end_after' };
    const r60: Terms = { kind: 'days_end_of_month', days: 60, eom_rule: 'month_end_after' };
    expect(due('2027-01-15', r30)).toBe('2027-02-28');
    expect(due('2028-01-15', r30)).toBe('2028-02-29'); // leap year
    expect(due('2027-01-15', r60)).toBe('2027-03-31');
    expect(due('2026-12-10', r30)).toBe('2027-01-31'); // December → January
    expect(due('2026-11-03', r60)).toBe('2027-01-31');
    expect(due('2027-12-31', { kind: 'days_end_of_month', days: 90, eom_rule: 'month_end_after' })).toBe('2028-03-31');
    // Not a whole number of months: refused, never guessed.
    const r = dueDate('2027-01-15', { kind: 'days_end_of_month', days: 45, eom_rule: 'month_end_after' });
    expect(r.due).toBeNull();
    expect(r.explain).toContain('not a whole number of months');
  });

  it('custom: N days from the invoice date or from the month end', () => {
    expect(due('2027-01-15', { kind: 'custom', days: 21, basis: 'invoice_date' })).toBe('2027-02-05');
    expect(due('2027-01-15', { kind: 'custom', days: 45, basis: 'month_end' })).toBe('2027-03-17');
    expect(due('2027-01-15', { kind: 'custom', days: 21, basis: null })).toBe('2027-02-05'); // no basis: from the invoice
  });

  it('no invoice date, no terms or no days: no due date, with a reason', () => {
    expect(dueDate(null, { kind: 'proforma', days: null })).toEqual({ due: null, explain: expect.stringContaining('No invoice date') });
    expect(dueDate('2027-02-30', { kind: 'proforma', days: null }).due).toBeNull(); // not a real day
    expect(dueDate('2027-01-15', null)).toEqual({ due: null, explain: expect.stringContaining('No payment terms') });
    expect(dueDate('2027-01-15', { kind: 'days_from_invoice', days: null }).due).toBeNull();
    expect(dueDate('2027-01-15', { kind: 'days_end_of_month', days: -3 }).due).toBeNull();
    expect(dueDate('2027-01-15', { kind: 'days_from_invoice', days: 2.5 }).due).toBeNull();
  });
});

describe('compareDueDates: use the earlier, flag a difference', () => {
  it('the same day: no flag', () => {
    expect(compareDueDates('2027-03-02', '2027-03-02')).toMatchObject({ use: '2027-03-02', source: 'same', differs: false });
  });
  it('the invoice asks sooner: use the invoice, flagged', () => {
    const r = compareDueDates('2027-02-15', '2027-03-02');
    expect(r).toMatchObject({ use: '2027-02-15', source: 'stated', differs: true, diffDays: -15 });
    expect(r.message).toContain('15 days sooner');
  });
  it('the invoice allows longer: use the terms, flagged', () => {
    const r = compareDueDates('2027-03-05', '2027-03-02');
    expect(r).toMatchObject({ use: '2027-03-02', source: 'computed', differs: true, diffDays: 3 });
    expect(r.message).toContain('3 days later');
  });
  it('one side missing: the other is used, no flag', () => {
    expect(compareDueDates(null, '2027-03-02')).toMatchObject({ use: '2027-03-02', source: 'computed', differs: false });
    expect(compareDueDates('2027-03-02', null)).toMatchObject({ use: '2027-03-02', source: 'stated', differs: false });
    expect(compareDueDates('rubbish', undefined)).toMatchObject({ use: null, source: 'none' });
  });
  it('one day apart across a year end', () => {
    expect(compareDueDates('2026-12-31', '2027-01-01')).toMatchObject({ use: '2026-12-31', differs: true, diffDays: -1 });
    expect(compareDueDates('2026-12-31', '2027-01-01').message).toContain('1 day sooner');
  });
});

describe('helpers', () => {
  it('isDay and monthEnd', () => {
    expect(isDay('2028-02-29')).toBe(true);
    expect(isDay('2027-02-29')).toBe(false);
    expect(isDay('2026-13-01')).toBe(false);
    expect(monthEnd('2027-12-05')).toBe('2027-12-31');
    expect(monthEnd('2027-12-05', 1)).toBe('2028-01-31');
    expect(monthEnd('2027-12-05', 2)).toBe('2028-02-29');
    expect(monthEnd('2100-01-10', 1)).toBe('2100-02-28'); // 2100 is not a leap year
  });

  it('labels and nominal days', () => {
    expect(termsLabel({ kind: 'days_end_of_month', days: 30 })).toBe('30 days end of month');
    expect(termsLabel({ kind: 'days_from_invoice', days: 14 })).toBe('14 days');
    expect(termsLabel({ kind: 'custom', days: 45, basis: 'month_end' })).toBe('45 days from month end');
    expect(termsLabel(null)).toBe('No terms set');
    expect(nominalDays({ kind: 'proforma', days: null })).toBe(0);
    expect(nominalDays({ kind: 'days_from_invoice', days: 30 })).toBe(30);
  });
});

describe('cleanTerms', () => {
  it('accepts each kind', () => {
    expect(cleanTerms({ name: ' Proforma ', kind: 'proforma', days: 9 })).toEqual({ ok: true, terms: { name: 'Proforma', kind: 'proforma', days: null, basis: null, eom_rule: 'days_after_month_end' } });
    expect(cleanTerms({ name: '30 EOM', kind: 'days_end_of_month', days: '30' })).toMatchObject({ ok: true, terms: { days: 30 } });
    expect(cleanTerms({ name: 'Custom', kind: 'custom', days: 45, basis: 'month_end' })).toMatchObject({ ok: true, terms: { basis: 'month_end' } });
  });
  it('refuses what cannot work', () => {
    expect(cleanTerms({ name: '', kind: 'proforma' }).ok).toBe(false);
    expect(cleanTerms({ name: 'x', kind: 'weekly' }).ok).toBe(false);
    expect(cleanTerms({ name: 'x', kind: 'days_from_invoice', days: '' }).ok).toBe(false);
    expect(cleanTerms({ name: 'x', kind: 'days_from_invoice', days: 400 }).ok).toBe(false);
    expect(cleanTerms({ name: 'x', kind: 'custom', days: 10 }).ok).toBe(false); // no basis
    expect(cleanTerms({ name: 'x', kind: 'days_end_of_month', days: 45, eom_rule: 'month_end_after' }).ok).toBe(false);
  });
});

describe('the QuickBooks Term', () => {
  it('invoice-based terms are STANDARD with DueDays', () => {
    expect(qboTermPayload('30 days', { kind: 'days_from_invoice', days: 30 })).toEqual({ Name: '30 days', Type: 'STANDARD', DueDays: 30, Active: true });
    expect(qboTermPayload('Proforma', { kind: 'proforma', days: null })).toMatchObject({ DueDays: 0 });
    expect(qboTermPayload('21 days', { kind: 'custom', days: 21, basis: 'invoice_date' })).toMatchObject({ DueDays: 21 });
  });
  it('end-of-month terms cannot be held exactly, so none is sent', () => {
    expect(qboTermPayload('30 EOM', { kind: 'days_end_of_month', days: 30 })).toBeNull();
    expect(qboTermPayload('45 from ME', { kind: 'custom', days: 45, basis: 'month_end' })).toBeNull();
  });
  it('names are cleaned and kept within 31 characters', () => {
    expect(qboTermPayload('A: very long name for some payment terms', { kind: 'days_from_invoice', days: 7 })!.Name).toHaveLength(31);
  });
});
