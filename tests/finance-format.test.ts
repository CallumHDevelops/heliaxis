import { describe, expect, it } from 'vitest';
import { gbp, gbp2, updatedLabel, qboLink, trend, shortDay } from '@/lib/finance/format';
import { csvCell, penceCell, toCsv } from '@/lib/finance/csv';

describe('finance formatting', () => {
  it('whole pounds on tiles, pence in tables, thousands separators, a proper minus', () => {
    expect(gbp(123456)).toBe('£1,235');
    expect(gbp2(123456)).toBe('£1,234.56');
    expect(gbp(-5_000_000)).toBe('−£50,000');
    expect(gbp(null)).toBe('–');
    expect(gbp2(5)).toBe('£0.05');
  });
  it('freshness goes amber after the limit and says so in words', () => {
    const now = Date.parse('2026-11-30T15:00:00Z');
    expect(updatedLabel('2026-11-30T14:05:00Z', 24, now)).toEqual({ text: 'Updated 14:05', stale: false });
    expect(updatedLabel('2026-11-28T14:05:00Z', 24, now).stale).toBe(true);
    expect(updatedLabel('2026-11-28T14:05:00Z', 24, now).text).toContain('may be out of date');
    expect(updatedLabel(null, 24, now).stale).toBe(true);
  });
  it('London time: 00:30 BST on 1 July is 23:30 UTC the day before', () => {
    expect(updatedLabel('2026-06-30T23:30:00Z', 24, Date.parse('2026-07-01T00:00:00Z')).text).toBe('Updated 00:30');
    expect(shortDay('2026-12-01')).toBe('1 Dec');
  });
  it('QuickBooks links differ for sandbox and live', () => {
    expect(qboLink('Invoice', '12', 'sandbox')).toBe('https://app.sandbox.qbo.intuit.com/app/invoice?txnId=12');
    expect(qboLink('Customer', '58', 'production')).toBe('https://app.qbo.intuit.com/app/customerdetail?nameId=58');
  });
  it('trend has an arrow and a word, not just a colour', () => {
    expect(trend(12.5)).toEqual({ arrow: '▲', text: '12.5%', word: 'up' });
    expect(trend(-3)).toEqual({ arrow: '▼', text: '3%', word: 'down' });
    expect(trend(0)).toMatchObject({ word: 'flat' });
    expect(trend(null).word).toBe('none');
  });
});

describe('CSV export', () => {
  it('quotes every cell and doubles quotes', () => {
    expect(csvCell('Smith, "Bob"')).toBe('"Smith, ""Bob"""');
    expect(toCsv(['a', 'b'], [[1, 'x']])).toBe('"a","b"\r\n"1","x"\r\n');
  });
  it('defuses formulas, but leaves real negative numbers alone', () => {
    expect(csvCell('=HYPERLINK("http://x")')).toBe(`"'=HYPERLINK(""http://x"")"`);
    expect(csvCell('+44 7700 900123')).toBe(`"'+44 7700 900123"`);
    expect(csvCell('@SUM(A1)')).toBe(`"'@SUM(A1)"`);
    expect(csvCell(-12.5)).toBe('"-12.5"');
    expect(csvCell(null)).toBe('""');
  });
  it('pence as plain decimals', () => {
    expect(penceCell(123456)).toBe('1234.56');
    expect(penceCell(-5)).toBe('-0.05');
    expect(penceCell(null)).toBe('');
  });
});
