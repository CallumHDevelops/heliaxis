import { describe, expect, it } from 'vitest';
import { toPence, toPounds } from '@/lib/qbo/money';
import { toDocRow } from '@/lib/qbo/docs';

describe('pence and pounds', () => {
  it('converts to the nearest penny, once', () => {
    expect(toPence(1234.56)).toBe(123456);
    expect(toPence(0.1 + 0.2)).toBe(30); // binary float: 0.30000000000000004
    expect(toPence(1.005)).toBe(101); // nudged, not 100
    expect(toPence(-12.34)).toBe(-1234);
    expect(toPence('99.99')).toBe(9999);
    expect(toPence(0)).toBe(0);
    expect(toPence(null)).toBe(0);
    expect(toPence(undefined)).toBe(0);
    expect(toPence('abc')).toBe(0);
    expect(toPence(1e9 + 0.01)).toBe(100000000001);
  });
  it('round-trips every penny value to 2 decimals', () => {
    for (const p of [0, 1, 5, 99, 100, 101, 12345, 99999999, -250]) expect(toPence(toPounds(p))).toBe(p);
    expect(toPounds(123456)).toBe(1234.56);
  });
});

describe('QuickBooks records into dashboard rows', () => {
  it('an invoice: totals, what is still owed, the customer and the due date', () => {
    const r = toDocRow('Invoice', { Id: '12', SyncToken: '3', DocNumber: '1042', TxnDate: '2026-11-01', DueDate: '2026-11-15', TotalAmt: 7246.8, Balance: 6713.01, TxnTaxDetail: { TotalTax: 0 }, CustomerRef: { value: '58', name: 'HX-0183 · Henry Price' } })!;
    expect(r).toMatchObject({ entity: 'Invoice', qbo_id: '12', doc_number: '1042', txn_date: '2026-11-01', due_date: '2026-11-15', total_pence: 724680, balance_pence: 671301, tax_pence: 0, party_id: '58', party_name: 'HX-0183 · Henry Price', active: true, sync_token: '3' });
  });
  it('a bill belongs to a vendor', () => {
    const r = toDocRow('Bill', { Id: '7', TotalAmt: 480, Balance: 480, DueDate: '2026-12-10', VendorRef: { value: '9', name: 'Pentland Solar' } })!;
    expect(r).toMatchObject({ party_id: '9', party_name: 'Pentland Solar', balance_pence: 48000 });
  });
  it('a payment’s open part is what has not been applied', () => {
    expect(toDocRow('Payment', { Id: '3', TotalAmt: 1000, UnappliedAmt: 250, CustomerRef: { value: '1' } })!.balance_pence).toBe(25000);
  });
  it('a bank account keeps its balance', () => {
    expect(toDocRow('Account', { Id: '35', Name: 'Current', AccountType: 'Bank', CurrentBalance: 54458.25, Active: true })!).toMatchObject({ total_pence: 5445825, party_name: 'Current', active: true });
  });
  it('voided and deleted records are kept but marked not active', () => {
    expect(toDocRow('Invoice', { Id: '1', TotalAmt: 0, PrivateNote: 'Voided', CustomerRef: { value: '1' } })!.active).toBe(false);
    expect(toDocRow('Invoice', { Id: '2', status: 'Deleted' })!.active).toBe(false);
    expect(toDocRow('Customer', { Id: '5', DisplayName: 'X', Active: false })!.active).toBe(false);
  });
  it('a record with no id is ignored', () => {
    expect(toDocRow('Invoice', { TotalAmt: 5 })).toBeNull();
  });
});
