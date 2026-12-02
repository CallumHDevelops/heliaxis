import { beforeEach, describe, expect, it, vi } from 'vitest';

type Sess = { user: { id: string }; profile: { role: string } } | null;
let admin: Sess = null;
let finance: Sess = null;

class SupplierError extends Error {
  constructor(message: string, public status = 400) {
    super(message);
  }
}
class VendorSyncError extends Error {}
class QboApiError extends Error {
  constructor(message: string, public status: number, public intuitTid: string | null) {
    super(message);
  }
}

const server = {
  SupplierError,
  accountsReady: vi.fn(async () => true),
  buildOverview: vi.fn(),
  loadAccountPage: vi.fn(),
  saveAccount: vi.fn(),
  addContact: vi.fn(),
  updateContact: vi.fn(),
  deleteContact: vi.fn(),
  requestBankChange: vi.fn(),
  recordPhoneCheck: vi.fn(),
  approveBankChange: vi.fn(),
  closeBankChange: vi.fn(),
  loadParty: vi.fn(),
  listTerms: vi.fn(async () => []),
  listContacts: vi.fn(async () => []),
  ensureAccount: vi.fn(async () => 'acc'),
  logEvent: vi.fn(),
  buildReports: vi.fn(),
};
const syncVendor = vi.fn();

vi.mock('@/lib/qbo/admin-guard', () => ({ requireAdmin: async () => admin }));
vi.mock('@/lib/finance/access', () => ({ requireFinance: async () => finance }));
vi.mock('@/lib/suppliers/server', () => server);
vi.mock('@/lib/suppliers/qbo-vendor', () => ({ VendorSyncError, syncVendor: (...a: unknown[]) => syncVendor(...a) }));
vi.mock('@/lib/qbo/client', () => ({ QboApiError }));
vi.mock('@/lib/qbo/token-manager', () => ({ NotConnectedError: class extends Error {} }));
let adminDb: unknown = {};
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => adminDb }));

const bank = await import('@/app/api/admin/suppliers/[party]/bank/route');
const qbo = await import('@/app/api/admin/suppliers/[party]/qbo/route');
const account = await import('@/app/api/admin/suppliers/[party]/route');
const contacts = await import('@/app/api/admin/suppliers/[party]/contacts/route');
const terms = await import('@/app/api/admin/suppliers/terms/route');
const credit = await import('@/app/api/admin/suppliers/[party]/credit-check/route');

const KEY = 'supplier-11111111-1111-1111-1111-111111111111';
const RID = '55555555-5555-5555-5555-555555555555';
const ctx = (party = KEY) => ({ params: Promise.resolve({ party }) });
const post = (body?: unknown, method = 'POST') => new Request('http://x/api', { method, body: body === undefined ? undefined : JSON.stringify(body) });
const A: Sess = { user: { id: 'admin-1' }, profile: { role: 'admin' } };
const F: Sess = { user: { id: 'fin-1' }, profile: { role: 'staff' } };

beforeEach(() => {
  admin = null;
  finance = null;
  for (const f of Object.values(server)) if (typeof f === 'function' && 'mockReset' in f) (f as ReturnType<typeof vi.fn>).mockReset();
  server.accountsReady.mockImplementation(async () => true);
  server.listTerms.mockImplementation(async () => []);
  server.listContacts.mockImplementation(async () => []);
  server.ensureAccount.mockImplementation(async () => 'acc');
  syncVendor.mockReset();
});

describe('bank details route', () => {
  it('admins only: finance staff get 403 and nothing runs', async () => {
    finance = F;
    const r = await bank.POST(post({ action: 'request', account_name: 'X', sort_code: '123456', account_number: '12345678' }), ctx());
    expect(r.status).toBe(403);
    expect(server.requestBankChange).not.toHaveBeenCalled();
  });

  it('a request is validated, saved as a request (never applied), and the response carries no numbers', async () => {
    admin = A;
    expect((await bank.POST(post({ action: 'request', account_name: 'X', sort_code: '12', account_number: '12345678' }), ctx())).status).toBe(400);
    const r = await bank.POST(post({ action: 'request', account_name: 'CEF Ltd', sort_code: '12-34-56', account_number: '12345678' }), ctx());
    expect(r.status).toBe(200);
    expect(server.requestBankChange).toHaveBeenCalledWith(KEY, { account_name: 'CEF Ltd', sort_code: '123456', account_number: '12345678', reason: null }, 'admin-1');
    const text = JSON.stringify(await r.json());
    expect(text).not.toContain('12345678');
    expect(text).toContain('second admin');
    expect(server.approveBankChange).not.toHaveBeenCalled();
  });

  it('the database refusal (same admin, no phone check) reaches the user as a 409', async () => {
    admin = A;
    server.approveBankChange.mockRejectedValue(new SupplierError('A second admin must approve: you made this request.', 409));
    const r = await bank.POST(post({ action: 'approve', request_id: RID }), ctx());
    expect(r.status).toBe(409);
    expect((await r.json()).error).toContain('second admin');
  });

  it('phone check needs the number; reject and cancel close the request', async () => {
    admin = A;
    expect((await bank.POST(post({ action: 'phone_check', request_id: RID }), ctx())).status).toBe(400);
    expect((await bank.POST(post({ action: 'phone_check', request_id: RID, phone_number_called: '029 2000 0000' }), ctx())).status).toBe(200);
    expect(server.recordPhoneCheck).toHaveBeenCalled();
    await bank.POST(post({ action: 'reject', request_id: RID }), ctx());
    expect(server.closeBankChange).toHaveBeenCalledWith(KEY, RID, 'rejected', 'admin-1', null);
    expect((await bank.POST(post({ action: 'approve', request_id: 'nope' }), ctx())).status).toBe(404);
    expect((await bank.POST(post({ action: 'request' }), ctx('customer-1'))).status).toBe(404);
  });
});

describe('Sync to QuickBooks route', () => {
  const party = { key: KEY, kind: 'supplier', name: 'CEF', ref: null, account_id: 'acc', terms_id: null, our_account_number: null, supplier_account_number: 'HEL1', email: 'o@x.example', phone: null, address: null, vat_number: null, cis: null, archived: false };

  it('admins only', async () => {
    finance = F;
    expect((await qbo.POST(post(), ctx())).status).toBe(403);
    expect(syncVendor).not.toHaveBeenCalled();
  });

  it('syncs with our account number and logs it; the accounts contact email is preferred', async () => {
    admin = A;
    server.loadParty.mockResolvedValue(party);
    server.listContacts.mockResolvedValue([{ id: 'c', name: 'Jo', email: 'accounts@x.example', phone: '01', roles: ['accounts'], notes: null }] as never);
    syncVendor.mockResolvedValue({ qboId: '101', action: 'created', term: { status: 'none' } });
    const r = await qbo.POST(post(), ctx());
    expect(r.status).toBe(200);
    expect(syncVendor.mock.calls[0][0]).toMatchObject({ localId: KEY, ourAccountNumber: 'HEL1', email: 'accounts@x.example' });
    expect(server.logEvent).toHaveBeenCalledWith('acc', 'admin-1', 'qbo_synced', expect.objectContaining({ vendor: '101' }));
  });

  it('plain errors: a conflict is 409; a QuickBooks error gives its short message and intuit_tid, never a payload', async () => {
    admin = A;
    server.loadParty.mockResolvedValue(party);
    syncVendor.mockRejectedValueOnce(new VendorSyncError('already linked to another HAP supplier'));
    expect((await qbo.POST(post(), ctx())).status).toBe(409);
    syncVendor.mockRejectedValueOnce(new QboApiError('Business Validation Error', 400, 'tid-1'));
    const r = await qbo.POST(post(), ctx());
    expect(r.status).toBe(502);
    expect(await r.json()).toEqual({ error: 'QuickBooks said: Business Validation Error', intuit_tid: 'tid-1' });
  });

  it('an archived supplier is not synced', async () => {
    admin = A;
    server.loadParty.mockResolvedValue({ ...party, archived: true });
    expect((await qbo.POST(post(), ctx())).status).toBe(409);
  });
});

describe('account, contacts, terms and credit-check routes', () => {
  it('need Finance (or admin)', async () => {
    expect((await account.GET(post(undefined, 'GET'), ctx())).status).toBe(403);
    expect((await account.PATCH(post({}, 'PATCH'), ctx())).status).toBe(403);
    expect((await contacts.POST(post({ name: 'Jo' }), ctx())).status).toBe(403);
    expect((await terms.GET()).status).toBe(403);
    expect((await credit.GET(new Request('http://x/api?gross_pence=1'), ctx())).status).toBe(403);
  });

  it('PATCH validates then saves as the user', async () => {
    finance = F;
    expect((await account.PATCH(post({ account_status: 'frozen' }, 'PATCH'), ctx())).status).toBe(400);
    expect((await account.PATCH(post({ credit_limit: '5000' }, 'PATCH'), ctx())).status).toBe(200);
    expect(server.saveAccount).toHaveBeenCalledWith(KEY, { credit_limit_pence: 500000 }, 'fin-1');
  });

  it('the terms list is changed by admins only', async () => {
    finance = F;
    expect((await terms.POST(post({ name: 'x', kind: 'proforma' }))).status).toBe(403);
  });

  it('hiding or showing terms: a failed write is a 500, not ok', async () => {
    admin = A;
    const TID = '66666666-6666-6666-6666-666666666666';
    let updateError: unknown = { code: '42501' };
    const q: Record<string, unknown> = {};
    q.select = () => q;
    q.eq = () => q;
    q.maybeSingle = async () => ({ data: { id: TID, kind: 'days_from_invoice', days: 30, basis: null, eom_rule: 'days_after_month_end', qbo_term_id: null } });
    q.update = () => ({ eq: async () => ({ error: updateError }) });
    adminDb = { from: () => q };
    const r = await terms.PATCH(post({ id: TID, active: false }, 'PATCH'));
    expect(r.status).toBe(500);
    expect(await r.json()).toEqual({ error: 'Could not save the terms.' });
    updateError = null;
    expect((await terms.PATCH(post({ id: TID, active: true }, 'PATCH'))).status).toBe(200);
    adminDb = {};
  });

  it('credit check: a whole number of pence', async () => {
    finance = F;
    expect((await credit.GET(new Request('http://x/api?gross_pence=1.5'), ctx())).status).toBe(400);
    server.loadParty.mockResolvedValue({ key: KEY, account_status: 'open' });
    server.buildReports.mockResolvedValue({ reports: new Map([[KEY, { credit: { limit: 1000, used: 700, pct: 70, level: 'ok', headroom: 300, balance: 700, open_pos: 0, unposted: 0 } }]]) });
    const r = await credit.GET(new Request('http://x/api?gross_pence=200'), ctx());
    expect((await r.json()).check).toMatchObject({ after: 900, level: 'warn', exceeds: false });
  });
});
