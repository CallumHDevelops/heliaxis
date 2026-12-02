import { describe, expect, it } from 'vitest';
import {
  accountsContacts,
  approveBlocker,
  cleanAccount,
  cleanBankRequest,
  cleanContact,
  cleanPhoneCheck,
  maskAccountNumber,
  maskSortCode,
  ourAccountNumber,
  parsePartyKey,
  partyKey,
  poundsTextToPence,
} from '@/lib/suppliers/types';

const U = '11111111-1111-1111-1111-111111111111';

describe('party keys', () => {
  it('supplier-<uuid> and subcontractor-<uuid>, nothing else', () => {
    expect(partyKey('supplier', U.toUpperCase())).toBe(`supplier-${U}`);
    expect(parsePartyKey(`subcontractor-${U}`)).toEqual({ kind: 'subcontractor', id: U });
    expect(parsePartyKey(`customer-${U}`)).toBeNull();
    expect(parsePartyKey('supplier-123')).toBeNull();
    expect(parsePartyKey(`supplier-${U}/../x`)).toBeNull();
    expect(parsePartyKey(null)).toBeNull();
  });
});

describe('money from text: whole pence, no floating point', () => {
  it('parses pounds', () => {
    expect(poundsTextToPence('2,500.50')).toBe(250050);
    expect(poundsTextToPence('£10')).toBe(1000);
    expect(poundsTextToPence('0.1')).toBe(10);
    expect(poundsTextToPence('19.99')).toBe(1999);
    expect(poundsTextToPence('')).toBeNull();
    expect(poundsTextToPence(null)).toBeNull();
    expect(poundsTextToPence(12345)).toBe(12345); // already pence
    expect(poundsTextToPence('1.234')).toBe('bad');
    expect(poundsTextToPence('-5')).toBe('bad');
    expect(poundsTextToPence('ten')).toBe('bad');
    expect(poundsTextToPence(1.5)).toBe('bad');
  });
});

describe('account fields', () => {
  it('only the fields sent, cleaned', () => {
    expect(cleanAccount({ credit_limit: '5,000', account_status: 'on_stop', statement_requests_on: true, statement_day: '1' })).toEqual({
      ok: true,
      fields: { credit_limit_pence: 500000, account_status: 'on_stop', statement_requests_on: true, statement_day: 1 },
    });
    expect(cleanAccount({ credit_limit: '' })).toEqual({ ok: true, fields: { credit_limit_pence: null } });
    expect(cleanAccount({ terms_id: '' })).toEqual({ ok: true, fields: { terms_id: null } });
  });
  it('the statement requests switch is only on when sent as true', () => {
    expect(cleanAccount({ statement_requests_on: 'yes' })).toEqual({ ok: true, fields: { statement_requests_on: false } });
  });
  it('the discount needs both its percent and its days, or neither', () => {
    expect(cleanAccount({ early_payment_discount_pct: 2.5, early_payment_days: 10 })).toMatchObject({ ok: true, fields: { early_payment_discount_pct: 2.5, early_payment_days: 10 } });
    expect(cleanAccount({ early_payment_discount_pct: '', early_payment_days: '' })).toMatchObject({ ok: true, fields: { early_payment_discount_pct: null, early_payment_days: null } });
    expect(cleanAccount({ early_payment_discount_pct: 2.5 }).ok).toBe(false);
    expect(cleanAccount({ early_payment_discount_pct: 100, early_payment_days: 10 }).ok).toBe(false);
    expect(cleanAccount({ early_payment_discount_pct: 2.555, early_payment_days: 10 }).ok).toBe(false);
  });
  it('a discount with 2 decimal places is accepted even where the float times 100 is not whole', () => {
    for (const pct of [1.1, 1.15, 2.55, 0.57]) {
      expect(cleanAccount({ early_payment_discount_pct: pct, early_payment_days: 10 })).toMatchObject({ ok: true, fields: { early_payment_discount_pct: pct } });
      expect(cleanAccount({ early_payment_discount_pct: String(pct), early_payment_days: '10' }).ok).toBe(true);
    }
    expect(cleanAccount({ early_payment_discount_pct: 1.101, early_payment_days: 10 }).ok).toBe(false);
  });
  it('refuses bad values', () => {
    expect(cleanAccount({ account_status: 'frozen' }).ok).toBe(false);
    expect(cleanAccount({ statement_day: 32 }).ok).toBe(false);
    expect(cleanAccount({ credit_limit: 'lots' }).ok).toBe(false);
    expect(cleanAccount({ terms_id: 'x' }).ok).toBe(false);
  });
  it('our account number falls back to the one on the supplier record', () => {
    expect(ourAccountNumber({ our_account_number: null, supplier_account_number: 'HEL1' })).toBe('HEL1');
    expect(ourAccountNumber({ our_account_number: 'NEW', supplier_account_number: 'HEL1' })).toBe('NEW');
  });
});

describe('contacts', () => {
  it('roles are from the list, email checked; only accounts contacts with an email get statement requests', () => {
    const c = cleanContact({ name: ' Jo ', email: 'JO@X.EXAMPLE', roles: ['accounts', 'ceo', 'accounts', 'orders'] });
    expect(c).toEqual({ ok: true, value: { name: 'Jo', email: 'jo@x.example', phone: null, roles: ['accounts', 'orders'], notes: null } });
    expect(cleanContact({ name: 'Jo', email: 'not an email' }).ok).toBe(false);
    expect(cleanContact({ name: '' }).ok).toBe(false);
    const list = [
      { id: '1', name: 'A', email: 'a@x.example', phone: null, roles: ['accounts' as const], notes: null },
      { id: '2', name: 'B', email: null, phone: '1', roles: ['accounts' as const], notes: null },
      { id: '3', name: 'C', email: 'c@x.example', phone: null, roles: ['sales' as const], notes: null },
    ];
    expect(accountsContacts(list).map((x) => x.id)).toEqual(['1']);
  });
});

describe('bank details', () => {
  it('a request: name, 6-digit sort code, 8-digit account number (spaces and dashes allowed)', () => {
    expect(cleanBankRequest({ account_name: 'CEF Ltd', sort_code: '12-34-56', account_number: '1234 5678' })).toEqual({ ok: true, value: { account_name: 'CEF Ltd', sort_code: '123456', account_number: '12345678', reason: null } });
    expect(cleanBankRequest({ account_name: '', sort_code: '123456', account_number: '12345678' }).ok).toBe(false);
    expect(cleanBankRequest({ account_name: 'x', sort_code: '12345', account_number: '12345678' }).ok).toBe(false);
    expect(cleanBankRequest({ account_name: 'x', sort_code: '123456', account_number: '1234567' }).ok).toBe(false);
  });
  it('a phone check needs the number called', () => {
    expect(cleanPhoneCheck({ phone_number_called: '029 2000 0000', phone_spoke_to: 'Jo' })).toEqual({ ok: true, value: { phone_number_called: '029 2000 0000', phone_spoke_to: 'Jo', phone_check_note: null } });
    expect(cleanPhoneCheck({ phone_number_called: '' }).ok).toBe(false);
    expect(cleanPhoneCheck({ phone_number_called: 'yes' }).ok).toBe(false);
  });
  it('approval: a second admin, after the phone check, while pending', () => {
    const r = { status: 'pending' as const, requested_by: 'a', phone_checked_at: '2026-12-01T10:00:00Z' };
    expect(approveBlocker(r, 'b', true)).toBeNull();
    expect(approveBlocker(r, 'a', true)).toContain('second admin');
    expect(approveBlocker(r, 'b', false)).toContain('Only an admin');
    expect(approveBlocker({ ...r, phone_checked_at: null }, 'b', true)).toContain('phone check');
    expect(approveBlocker({ ...r, status: 'approved' as never }, 'b', true)).toContain('already');
  });
  it('masks for finance staff who are not admins', () => {
    expect(maskSortCode('123456')).toBe('**-**-56');
    expect(maskAccountNumber('12345678')).toBe('****5678');
  });
});
