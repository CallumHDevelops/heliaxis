import { describe, expect, it } from 'vitest';
import { addDays, compareRange, filtersQuery, fyStart, londonDay, mondayOf, parseFilters, periodRange } from '@/lib/finance/filters';

const at = (iso: string) => Date.parse(iso);

describe('finance period filters', () => {
  it('weeks run Monday to Sunday', () => {
    // Wednesday 2026-12-02
    expect(periodRange({ period: 'week', from: null, to: null }, at('2026-12-02T12:00:00Z'))).toEqual({ from: '2026-11-30', to: '2026-12-06' });
    expect(mondayOf('2026-12-06')).toBe('2026-11-30'); // a Sunday belongs to the week that began the Monday before
    expect(mondayOf('2026-11-30')).toBe('2026-11-30');
  });

  it('the week boundary is correct across the clocks going back (Sunday 25 October 2026)', () => {
    expect(periodRange({ period: 'week', from: null, to: null }, at('2026-10-25T00:30:00Z'))).toEqual({ from: '2026-10-19', to: '2026-10-25' });
    // 23:30 UTC on Saturday 24 Oct is 00:30 BST on Sunday 25 Oct... still that same week, and Monday 26 starts a new one
    expect(londonDay(at('2026-10-25T23:30:00Z'))).toBe('2026-10-25');
    expect(periodRange({ period: 'week', from: null, to: null }, at('2026-10-26T00:30:00Z'))).toEqual({ from: '2026-10-26', to: '2026-11-01' });
  });

  it('London midnight in summer is the day before in UTC', () => {
    expect(londonDay(at('2026-06-30T23:30:00Z'))).toBe('2026-07-01'); // 00:30 BST
    expect(periodRange({ period: 'month', from: null, to: null }, at('2026-06-30T23:30:00Z'))).toEqual({ from: '2026-07-01', to: '2026-07-31' });
  });

  it('months and last month, including February in a leap year', () => {
    expect(periodRange({ period: 'month', from: null, to: null }, at('2026-11-30T12:00:00Z'))).toEqual({ from: '2026-11-01', to: '2026-11-30' });
    expect(periodRange({ period: 'lastmonth', from: null, to: null }, at('2026-01-15T12:00:00Z'))).toEqual({ from: '2025-12-01', to: '2025-12-31' });
    expect(periodRange({ period: 'lastmonth', from: null, to: null }, at('2028-03-10T12:00:00Z'))).toEqual({ from: '2028-02-01', to: '2028-02-29' });
  });

  it('the financial year starts on 1 September by default', () => {
    expect(fyStart('2026-11-30')).toBe('2026-09-01');
    expect(fyStart('2026-08-31')).toBe('2025-09-01');
    expect(fyStart('2026-09-01')).toBe('2026-09-01');
    expect(periodRange({ period: 'ytd', from: null, to: null }, at('2026-11-30T12:00:00Z'))).toEqual({ from: '2026-09-01', to: '2026-11-30' });
    expect(periodRange({ period: 'ytd', from: null, to: null }, at('2026-03-10T12:00:00Z'))).toEqual({ from: '2025-09-01', to: '2026-03-10' });
  });

  it('the financial year start is a setting', () => {
    expect(periodRange({ period: 'ytd', from: null, to: null }, at('2026-11-30T12:00:00Z'), 4)).toEqual({ from: '2026-04-01', to: '2026-11-30' });
  });

  it('quarters follow the financial year, not the calendar', () => {
    expect(periodRange({ period: 'quarter', from: null, to: null }, at('2026-11-30T12:00:00Z'))).toEqual({ from: '2026-09-01', to: '2026-11-30' });
    expect(periodRange({ period: 'quarter', from: null, to: null }, at('2026-12-01T12:00:00Z'))).toEqual({ from: '2026-12-01', to: '2027-02-28' });
    expect(periodRange({ period: 'quarter', from: null, to: null }, at('2026-07-04T12:00:00Z'))).toEqual({ from: '2026-06-01', to: '2026-08-31' });
  });

  it('last 12 months starts on the first of the month eleven months back', () => {
    expect(periodRange({ period: 'l12m', from: null, to: null }, at('2026-11-30T12:00:00Z'))).toEqual({ from: '2025-12-01', to: '2026-11-30' });
  });

  it('comparison periods', () => {
    const month = { from: '2026-11-01', to: '2026-11-30' };
    expect(compareRange(month, 'prev')).toEqual({ from: '2026-10-02', to: '2026-10-31' }); // the 30 days before
    expect(compareRange(month, 'yoy')).toEqual({ from: '2025-11-01', to: '2025-11-30' });
    expect(compareRange({ from: '2028-02-29', to: '2028-02-29' }, 'yoy')).toEqual({ from: '2027-02-28', to: '2027-02-28' });
    expect(compareRange(month, 'none')).toBeNull();
    expect(compareRange(month, 'budget')).toBeNull();
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
  });

  it('filters round-trip through the URL, ignoring junk', () => {
    const f = parseFilters({ tech: 'pv', period: 'ytd' });
    expect(f).toMatchObject({ tech: 'PV', period: 'ytd', compare: 'prev' });
    expect(filtersQuery(f)).toBe('?period=ytd&tech=PV');
    expect(parseFilters({ tech: 'ZZ', period: 'nonsense', compare: 'x' })).toMatchObject({ tech: null, period: 'month', compare: 'prev' });
    expect(parseFilters({ period: 'custom', from: '2026-01-01', to: '2025-01-01' }).period).toBe('month'); // end before start
    expect(parseFilters({ period: 'custom', from: '2026-01-01', to: '2026-02-01' })).toMatchObject({ period: 'custom', from: '2026-01-01', to: '2026-02-01' });
    expect(filtersQuery({})).toBe('');
  });
});
