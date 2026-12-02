import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeQboApiError } from './qbo-push-fixtures';
import type { TermsRow } from '@/lib/suppliers/types';
import type { VendorInput, VendorMap, VendorStore } from '@/lib/suppliers/qbo-vendor';

/** A tiny QuickBooks: vendors and terms, queried by name, created, read and sparse-updated. Records every call. */
type Rec = Record<string, unknown> & { Id: string; SyncToken: string };
type Call = { method: string; path: string; body?: unknown; requestId?: string; query?: string };
function fakeQbo() {
  const state = { vendors: [] as Rec[], terms: [] as Rec[], calls: [] as Call[], nextId: 100, failCreate: null as null | FakeQboApiError };
  async function qboQuery(sql: string) {
    state.calls.push({ method: 'GET', path: 'query', query: sql });
    const name = /Name = '((?:[^'\\]|\\.)*)'/.exec(sql)?.[1]?.replace(/\\'/g, "'");
    if (/from Term/.test(sql)) return { QueryResponse: { Term: state.terms.filter((t) => t.Name === name) } };
    if (/from Vendor/.test(sql)) return { QueryResponse: { Vendor: state.vendors.filter((v) => v.DisplayName === name && (/Active in/.test(sql) || v.Active !== false)) } };
    return { QueryResponse: {} };
  }
  async function qboFetch(o: { method?: string; path: string; body?: Record<string, unknown>; requestId?: string }) {
    const method = o.method ?? 'GET';
    state.calls.push({ method, path: o.path, body: o.body, requestId: o.requestId });
    if (method === 'POST' && o.path === 'term') {
      const t = { ...o.body, Id: String(state.nextId++), SyncToken: '0' } as Rec;
      state.terms.push(t);
      return { Term: t };
    }
    if (method === 'GET' && o.path.startsWith('vendor/')) return { Vendor: state.vendors.find((v) => v.Id === decodeURIComponent(o.path.slice(7))) };
    if (method === 'POST' && o.path === 'vendor') {
      if (o.body?.sparse) {
        const v = state.vendors.find((x) => x.Id === o.body!.Id)!;
        if (v.SyncToken !== o.body.SyncToken) throw new FakeQboApiError('Stale object', 400, null, '5010');
        Object.assign(v, o.body, { SyncToken: String(Number(v.SyncToken) + 1) });
        delete v.sparse;
        return { Vendor: v };
      }
      if (state.failCreate) throw state.failCreate;
      const v = { ...o.body, Id: String(state.nextId++), SyncToken: '0', Active: true } as Rec;
      state.vendors.push(v);
      return { Vendor: v };
    }
    throw new FakeQboApiError(`unexpected ${method} ${o.path}`, 400, null);
  }
  return { state, qboFetch, qboQuery };
}

let qb = fakeQbo();
vi.mock('@/lib/qbo/client', () => ({
  QboApiError: FakeQboApiError,
  qboFetch: (o: Parameters<ReturnType<typeof fakeQbo>['qboFetch']>[0]) => qb.qboFetch(o),
  qboQuery: (sql: string) => qb.qboQuery(sql),
}));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({}) }));

const V = await import('@/lib/suppliers/qbo-vendor');

function memStore() {
  const maps: VendorMap[] = [];
  const termLinks: Record<string, string> = {};
  const store: VendorStore = {
    async getMap(id) { return maps.find((m) => m.local_id === id) ?? null; },
    async findByQbo(ids) { return maps.filter((m) => ids.includes(m.qbo_id)); },
    async saveMap(row) { const i = maps.findIndex((m) => m.local_id === row.local_id); if (i >= 0) maps[i] = row; else maps.push(row); },
    async saveTermLink(t, q) { termLinks[t] = q; },
  };
  return { store, maps, termLinks };
}

const KEY = 'supplier-11111111-1111-1111-1111-111111111111';
const SUB = 'subcontractor-22222222-2222-2222-2222-222222222222';
const T30: TermsRow = { id: '33333333-3333-3333-3333-333333333333', name: '30 days', kind: 'days_from_invoice', days: 30, basis: null, eom_rule: 'days_after_month_end', active: true, position: 1, qbo_term_id: null };
const EOM: TermsRow = { ...T30, id: '44444444-4444-4444-4444-444444444444', name: '30 days end of month', kind: 'days_end_of_month' };
const supplier = (over: Partial<VendorInput> = {}): VendorInput => ({
  localId: KEY, kind: 'supplier', name: 'CEF: Cardiff', ref: null, ourAccountNumber: 'HEL001', email: 'accounts@cef.example', phone: '029 2000 0000', address: '1 Dock Road\nCardiff\nCF10 1AA', vatNumber: 'GB123', terms: T30, cis: null, ...over,
});

beforeEach(() => {
  qb = fakeQbo();
});

describe('the vendor payload', () => {
  it('DisplayName = name (cleaned), our account number, email, phone, address with postcode, TermRef', () => {
    const p = V.vendorPayload(supplier(), '7');
    expect(p).toMatchObject({
      DisplayName: 'CEF Cardiff',
      CompanyName: 'CEF Cardiff',
      AcctNum: 'HEL001',
      PrimaryEmailAddr: { Address: 'accounts@cef.example' },
      PrimaryPhone: { FreeFormNumber: '029 2000 0000' },
      BillAddr: { Line1: '1 Dock Road', Line2: 'Cardiff', PostalCode: 'CF10 1AA' },
      TermRef: { value: '7' },
    });
    expect(String(p.PrivateNote)).toContain('Terms: 30 days.');
  });

  it('a subcontractor carries its CIS details as a note, never an invented field', () => {
    const p = V.vendorPayload(supplier({ kind: 'subcontractor', ref: 'HLX-SC-2026-001', cis: { rate: 'net', verified_on: '2026-03-01', verification_ref: 'V123', declared: 'net' } }), null);
    expect(String(p.PrivateNote)).toContain('subcontractor HLX-SC-2026-001');
    expect(String(p.PrivateNote)).toContain('CIS: verified with HMRC on 2026-03-01, net (20% deduction), verification V123.');
    expect(Object.keys(p).filter((k) => /cis/i.test(k))).toEqual([]);
    expect(p.TermRef).toBeUndefined();
    expect(V.cisNote({ rate: null, verified_on: null, verification_ref: null, declared: 'gross' })).toBe('CIS: not verified with HMRC in HAP yet (declared gross).');
  });

  it('requestids stay within 50 characters and are stable for the same data', () => {
    const a = V.requestIdFor('v', SUB, { x: 1 });
    expect(a.length).toBeLessThanOrEqual(50);
    expect(V.requestIdFor('v', SUB, { x: 1 })).toBe(a);
    expect(V.requestIdFor('v', SUB, { x: 2 })).not.toBe(a);
    expect(V.requestIdFor('t', T30.id, { x: 1 }).length).toBeLessThanOrEqual(50);
  });
});

describe('syncing a supplier', () => {
  it('no link and no vendor of that name: creates the term and the vendor, with requestids, and stores both links', async () => {
    const { store, maps, termLinks } = memStore();
    const r = await V.syncVendor(supplier(), { store });
    expect(r.action).toBe('created');
    expect(r.term).toEqual({ status: 'created', qboId: '100' });
    expect(termLinks[T30.id]).toBe('100');
    const create = qb.state.calls.find((c) => c.method === 'POST' && c.path === 'vendor')!;
    expect(create.requestId).toMatch(/^hap-v-[0-9a-f]{32}-[0-9a-f]{6}$/);
    expect((create.body as Record<string, unknown>).TermRef).toEqual({ value: '100' });
    expect(qb.state.calls.find((c) => c.path === 'term')!.requestId).toMatch(/^hap-t-3333/);
    expect(maps).toEqual([{ local_type: 'vendor', local_id: KEY, qbo_type: 'Vendor', qbo_id: '101', sync_token: '0' }]);
  });

  it('linked: a sparse update with the SyncToken, and the name is never changed', async () => {
    const { store } = memStore();
    await V.syncVendor(supplier(), { store });
    qb.state.vendors[0].DisplayName = 'CEF (renamed in QuickBooks)';
    const before = qb.state.calls.length;
    const r = await V.syncVendor(supplier({ name: 'Something else', phone: '01234 567890', terms: { ...T30, qbo_term_id: '100' } }), { store });
    expect(r.action).toBe('updated');
    expect(r.term).toEqual({ status: 'linked', qboId: '100' });
    const upd = qb.state.calls.filter((c) => c.method === 'POST' && c.path === 'vendor').at(-1)!.body as Record<string, unknown>;
    expect(upd).toMatchObject({ Id: '101', SyncToken: '0', sparse: true, PrimaryPhone: { FreeFormNumber: '01234 567890' } });
    expect(upd.DisplayName).toBeUndefined();
    expect(qb.state.vendors[0].DisplayName).toBe('CEF (renamed in QuickBooks)');
    expect(qb.state.calls.slice(before).filter((c) => c.path === 'term' || /from Term/.test(c.query ?? ''))).toHaveLength(0); // the stored term link is used
  });

  it('a vendor with our exact name is adopted (and updated), not duplicated', async () => {
    qb.state.vendors.push({ Id: '55', SyncToken: '3', DisplayName: 'CEF Cardiff', Active: true });
    const { store, maps } = memStore();
    const r = await V.syncVendor(supplier({ terms: null }), { store });
    expect(r).toMatchObject({ qboId: '55', action: 'adopted', term: { status: 'none' } });
    expect(qb.state.vendors).toHaveLength(1);
    expect(maps[0]).toMatchObject({ qbo_id: '55', sync_token: '4' });
  });

  it('refuses a vendor already linked to another HAP party, and an inactive one', async () => {
    qb.state.vendors.push({ Id: '55', SyncToken: '0', DisplayName: 'CEF Cardiff', Active: true });
    const { store, maps } = memStore();
    maps.push({ local_type: 'vendor', local_id: SUB, qbo_type: 'Vendor', qbo_id: '55', sync_token: null });
    await expect(V.syncVendor(supplier(), { store })).rejects.toThrow('already linked to another HAP supplier');
    qb = fakeQbo();
    qb.state.vendors.push({ Id: '56', SyncToken: '0', DisplayName: 'CEF Cardiff', Active: false });
    await expect(V.syncVendor(supplier(), { store: memStore().store })).rejects.toThrow('inactive supplier in QuickBooks');
  });

  it('a name already used by a customer (QuickBooks 6240) gets a plain message', async () => {
    qb.state.failCreate = new FakeQboApiError('Duplicate Name Exists Error', 400, null, '6240');
    await expect(V.syncVendor(supplier({ terms: null }), { store: memStore().store })).rejects.toThrow('names must be unique');
  });

  it('end-of-month terms: no Term is made and no TermRef is sent, with the reason', async () => {
    const r = await V.syncVendor(supplier({ terms: EOM }), { store: memStore().store });
    expect(r.term.status).toBe('not_supported');
    expect(qb.state.calls.filter((c) => c.path === 'term' || /from Term/.test(c.query ?? ''))).toHaveLength(0);
    expect((qb.state.calls.find((c) => c.method === 'POST' && c.path === 'vendor')!.body as Record<string, unknown>).TermRef).toBeUndefined();
  });

  it('a linked vendor moved to end-of-month terms (or none) has its old TermRef cleared', async () => {
    const { store } = memStore();
    await V.syncVendor(supplier(), { store });
    expect(qb.state.vendors[0].TermRef).toEqual({ value: '100' });
    const r = await V.syncVendor(supplier({ terms: EOM }), { store });
    expect(r.term.status).toBe('not_supported');
    const upd = qb.state.calls.filter((c) => c.method === 'POST' && c.path === 'vendor').at(-1)!.body as Record<string, unknown>;
    expect(upd).toMatchObject({ sparse: true, TermRef: null });
    expect(qb.state.vendors[0].TermRef ?? null).toBeNull();
    // nothing to clear: no TermRef is sent at all
    await V.syncVendor(supplier({ terms: null }), { store });
    expect('TermRef' in (qb.state.calls.filter((c) => c.method === 'POST' && c.path === 'vendor').at(-1)!.body as Record<string, unknown>)).toBe(false);
  });

  it('an existing QuickBooks term with the same name: adopted if the days match, refused if not', async () => {
    qb.state.terms.push({ Id: '9', SyncToken: '0', Name: '30 days', Type: 'STANDARD', DueDays: 30 });
    const { store, termLinks } = memStore();
    expect((await V.syncVendor(supplier(), { store })).term).toEqual({ status: 'adopted', qboId: '9' });
    expect(termLinks[T30.id]).toBe('9');
    qb = fakeQbo();
    qb.state.terms.push({ Id: '9', SyncToken: '0', Name: '30 days', Type: 'STANDARD', DueDays: 14 });
    await expect(V.syncVendor(supplier(), { store: memStore().store })).rejects.toThrow('with different days');
    expect(qb.state.calls.filter((c) => c.method === 'POST')).toHaveLength(0); // nothing written
  });

  it('never deletes anything in QuickBooks', async () => {
    const { store } = memStore();
    await V.syncVendor(supplier(), { store });
    await V.syncVendor(supplier(), { store });
    expect(qb.state.calls.every((c) => !/delete/i.test(c.path) && !(c.body && JSON.stringify(c.body).includes('"Active":false')))).toBe(true);
  });
});
