import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeQbo, FakeQboApiError, memCustomerStore, project, ENQ, PROJ } from './qbo-push-fixtures';

let qb = fakeQbo();
vi.mock('@/lib/qbo/client', () => ({
  QboApiError: FakeQboApiError,
  qboFetch: (o: Parameters<ReturnType<typeof fakeQbo>['qboFetch']>[0]) => qb.qboFetch(o),
  qboQuery: (sql: string) => qb.qboQuery(sql),
}));

const C = await import('@/lib/qbo/customers');

const qboCustomer = (over: Record<string, unknown>) => ({ Id: String(qb.state.nextId++), SyncToken: '0', Active: true, ...over });

describe('the HAP customer for a project', () => {
  it('domestic: the person on the enquiry, billed at the site address', () => {
    const c = C.hapCustomerFor(project())!;
    expect(c).toMatchObject({ localId: ENQ, ref: 'HX-0198', kind: 'domestic', name: 'Henry Price', email: 'henry@example.com', billing: { lines: ['12 Bute Street', 'Cardiff'], postcode: 'CF10 5AA' } });
  });

  it('business: the organisation (company and VAT numbers), with the job contact as billing contact', () => {
    const c = C.hapCustomerFor(
      project({
        organisation: { id: 'o1', name: 'Bute Estates Ltd', email: 'accounts@bute.example', phone: '029 2000 0000', address: '1 Dock Road\nCardiff\nCF10 1AA', postcode: 'CF10 1AA', company_number: '01234567', vat_number: 'GB 123 4567 89' },
        contact: { id: 'k1', name: 'Jane Rees', email: 'jane@bute.example', mobile: null },
      }),
    )!;
    expect(c).toMatchObject({ kind: 'business', name: 'Bute Estates Ltd', email: 'jane@bute.example', companyNumber: '01234567', vatNumber: 'GB 123 4567 89', billingContact: 'Jane Rees', billing: { lines: ['1 Dock Road', 'Cardiff'], postcode: 'CF10 1AA' } });
    const p = C.customerPayload(c);
    expect(p).toMatchObject({ DisplayName: 'HX-0198 · Bute Estates Ltd', CompanyName: 'Bute Estates Ltd', PrimaryTaxIdentifier: 'GB123456789', GivenName: 'Jane', FamilyName: 'Rees' });
    expect(String(p.PrivateNote)).toContain('Company number 01234567');
    expect(String(p.PrivateNote)).toContain('HX-0198');
  });

  it('no customer without an HX reference', () => {
    expect(C.hapCustomerFor(project({ enquiry: { id: ENQ, customer_ref: null, name: 'X', email: null, phone: null, postcode: null } }))).toBeNull();
  });
});

describe('display names', () => {
  it('"HX-0198 · Customer name"', () => {
    expect(C.displayName('HX-0198', 'Henry Price')).toBe('HX-0198 · Henry Price');
    expect(C.displayName('HX-0198PVBS', 'Henry Price')).toBe('HX-0198PVBS · Henry Price');
  });

  it('a long name is trimmed to the limit; the reference never is', () => {
    const n = C.displayName('HX-0198PVBSEV', 'A'.repeat(300));
    expect(n.length).toBe(C.DISPLAY_NAME_MAX);
    expect(n.startsWith('HX-0198PVBSEV · AAA')).toBe(true);
  });

  it('colons and new lines are taken out (QuickBooks uses ":" between parent and sub-customer)', () => {
    expect(C.displayName('HX-0198', 'Price: Henry\nand Sue')).toBe('HX-0198 · Price Henry and Sue');
  });

  it('query strings are escaped', () => {
    expect(C.qstr("O'Brien")).toBe("'O\\'Brien'");
  });
});

describe('matching a customer', () => {
  beforeEach(() => {
    qb = fakeQbo();
  });

  it('the stored mapping wins, and QuickBooks is not asked', async () => {
    const { store } = memCustomerStore([project()]);
    await store.saveMap({ local_type: 'customer', local_id: ENQ, qbo_type: 'Customer', qbo_id: '77', sync_token: null });
    const r = await C.findOrMatchCustomer(C.hapCustomerFor(project())!, { store });
    expect(r).toEqual({ status: 'matched', qboId: '77', via: 'mapping' });
    expect(qb.state.queries).toHaveLength(0);
  });

  it('then email: one match is used and stored', async () => {
    const { store, maps } = memCustomerStore([project()]);
    const one = qboCustomer({ DisplayName: 'Henry Price', PrimaryEmailAddr: { Address: 'HENRY@example.com' } });
    qb.state.customers.push(one);
    const r = await C.findOrMatchCustomer(C.hapCustomerFor(project())!, { store });
    expect(r).toEqual({ status: 'matched', qboId: one.Id, via: 'email' });
    expect(maps).toEqual([{ local_type: 'customer', local_id: ENQ, qbo_type: 'Customer', qbo_id: one.Id, sync_token: '0' }]);
    expect(qb.state.queries[0]).toContain("PrimaryEmailAddr = 'henry@example.com'");
  });

  it('more than one email match: the candidates are returned and NOTHING is merged or stored', async () => {
    const { store, maps } = memCustomerStore([project()]);
    qb.state.customers.push(qboCustomer({ DisplayName: 'Henry Price', PrimaryEmailAddr: { Address: 'henry@example.com' }, BillAddr: { PostalCode: 'CF10 5AA' }, Balance: 12.5 }));
    qb.state.customers.push(qboCustomer({ DisplayName: 'H Price', PrimaryEmailAddr: { Address: 'henry@example.com' } }));
    const r = await C.findOrMatchCustomer(C.hapCustomerFor(project())!, { store });
    expect(r.status).toBe('choose');
    if (r.status !== 'choose') return;
    expect(r.via).toBe('email');
    expect(r.candidates.map((x) => x.displayName)).toEqual(['Henry Price', 'H Price']);
    expect(r.candidates[0]).toMatchObject({ postcode: 'CF10 5AA', balancePence: 1250, linkedTo: null });
    expect(maps).toHaveLength(0);
    expect(qb.state.calls.filter((c) => c.method === 'POST')).toHaveLength(0);
  });

  it('a single match already linked to another HAP customer is never taken over: an admin chooses', async () => {
    const { store, maps } = memCustomerStore([project()]);
    const one = qboCustomer({ DisplayName: 'Henry Price', PrimaryEmailAddr: { Address: 'henry@example.com' } });
    qb.state.customers.push(one);
    await store.saveMap({ local_type: 'customer', local_id: 'other-enquiry', qbo_type: 'Customer', qbo_id: one.Id, sync_token: null });
    const r = await C.findOrMatchCustomer(C.hapCustomerFor(project())!, { store });
    expect(r).toMatchObject({ status: 'choose', candidates: [{ id: one.Id, linkedTo: 'other-enquiry' }] });
    expect(maps).toHaveLength(1);
  });

  it('sub-customers (projects) are never matched as the customer', async () => {
    const { store } = memCustomerStore([project()]);
    qb.state.customers.push(qboCustomer({ DisplayName: 'HX-0198PV · Henry Price', Job: true, PrimaryEmailAddr: { Address: 'henry@example.com' } }));
    const r = await C.findOrMatchCustomer(C.hapCustomerFor(project())!, { store });
    expect(r).toEqual({ status: 'create' });
  });

  it('then exact display name + postcode (the name alone, or the postcode alone, is not a match)', async () => {
    const { store } = memCustomerStore([project()]);
    const hap = C.hapCustomerFor(project({ enquiry: { id: ENQ, customer_ref: 'HX-0198', name: 'Henry Price', email: null, phone: null, postcode: null } }))!;
    qb.state.customers.push(qboCustomer({ DisplayName: 'Henry Price', BillAddr: { PostalCode: 'CF99 9ZZ' } }));
    qb.state.customers.push(qboCustomer({ DisplayName: 'Henry Pryce', BillAddr: { PostalCode: 'CF10 5AA' } }));
    expect(await C.findOrMatchCustomer(hap, { store })).toEqual({ status: 'create' });
    const right = qboCustomer({ DisplayName: 'Henry Price', ShipAddr: { PostalCode: 'cf105aa' } });
    qb.state.customers.push(right);
    expect(await C.findOrMatchCustomer(hap, { store })).toEqual({ status: 'matched', qboId: right.Id, via: 'name_postcode' });
  });

  it('order: email is tried before name + postcode', async () => {
    const { store } = memCustomerStore([project()]);
    const byName = qboCustomer({ DisplayName: 'Henry Price', BillAddr: { PostalCode: 'CF10 5AA' } });
    const byEmail = qboCustomer({ DisplayName: 'Mr H Price', PrimaryEmailAddr: { Address: 'henry@example.com' } });
    qb.state.customers.push(byName, byEmail);
    const r = await C.findOrMatchCustomer(C.hapCustomerFor(project())!, { store });
    expect(r).toEqual({ status: 'matched', qboId: byEmail.Id, via: 'email' });
  });

  it('no match: create', async () => {
    const { store } = memCustomerStore([project()]);
    expect(await C.findOrMatchCustomer(C.hapCustomerFor(project())!, { store })).toEqual({ status: 'create' });
  });
});

describe('creating the customer and the project sub-customer', () => {
  beforeEach(() => {
    qb = fakeQbo();
  });

  it('creates "HX-0198 · Name" and then "HX-0198PVBS · Name" under it, with the site address and refs in PrivateNote', async () => {
    const { store, maps } = memCustomerStore([project()]);
    const r = await C.ensureProjectSubCustomer(PROJ, { store, actor: 'admin-1' });
    expect(r.status).toBe('ok');
    const [cust, proj] = qb.state.customers;
    expect(cust).toMatchObject({ DisplayName: 'HX-0198 · Henry Price', PrimaryEmailAddr: { Address: 'henry@example.com' }, PrimaryPhone: { FreeFormNumber: '07700 900123' }, BillAddr: { Line1: '12 Bute Street', Line2: 'Cardiff', PostalCode: 'CF10 5AA' } });
    expect(String(cust.PrivateNote)).toContain('HX-0198');
    expect(proj).toMatchObject({ DisplayName: 'HX-0198PVBS · Henry Price', Job: true, ParentRef: { value: cust.Id }, BillWithParent: true, PrivateNote: 'HAP project HX-0198PVBS', ShipAddr: { Line1: '12 Bute Street', PostalCode: 'CF10 5AA' }, BillAddr: { Line1: '12 Bute Street' } });
    expect(r).toEqual({ status: 'ok', customerQboId: cust.Id, projectQboId: proj.Id, created: { customer: true, project: true } });
    expect(maps.map((m) => `${m.local_type}:${m.qbo_id}`)).toEqual([`customer:${cust.Id}`, `project:${proj.Id}`]);
    // Every create carries a requestid.
    for (const c of qb.state.calls.filter((x) => x.method === 'POST')) expect(c.requestId).toMatch(/^hap-[cp]-/);
  });

  it('is idempotent: a second run makes nothing new and asks QuickBooks nothing', async () => {
    const { store } = memCustomerStore([project()]);
    const first = await C.ensureProjectSubCustomer(PROJ, { store });
    const calls = qb.state.calls.length + qb.state.queries.length;
    const again = await C.ensureProjectSubCustomer(PROJ, { store });
    expect(qb.state.customers).toHaveLength(2);
    expect(again).toMatchObject({ status: 'ok', projectQboId: (first as { projectQboId: string }).projectQboId, created: { customer: false, project: false } });
    expect(qb.state.calls.length + qb.state.queries.length).toBe(calls);
  });

  it('a retry after the link was lost adopts our own sub-customer instead of making a duplicate', async () => {
    const first = memCustomerStore([project()]);
    await C.ensureProjectSubCustomer(PROJ, { store: first.store });
    const fresh = memCustomerStore([project()]); // e.g. the map write failed after QuickBooks created the records
    const r = await C.ensureProjectSubCustomer(PROJ, { store: fresh.store });
    expect(qb.state.customers).toHaveLength(2);
    expect(r).toMatchObject({ status: 'ok', created: { customer: false, project: false } });
    expect(fresh.maps).toHaveLength(2);
  });

  it('a repeated create with the same requestid returns the same record (QuickBooks idempotency)', async () => {
    const hap = C.hapCustomerFor(project())!;
    const p = C.customerPayload(hap);
    expect(C.createRequestId('c', ENQ, p)).toBe(C.createRequestId('c', ENQ, C.customerPayload(hap)));
    expect(C.createRequestId('c', ENQ, p).length).toBeLessThanOrEqual(50);
  });

  it('the HX ref in the sub-customer name never changes once made, even if the project ref or name changes in HAP', async () => {
    const proj = project();
    const { store } = memCustomerStore([proj]);
    await C.ensureProjectSubCustomer(PROJ, { store });
    proj.project_ref = 'HX-0198PVBSEV';
    proj.enquiry!.name = 'Henry and Sue Price';
    await C.ensureProjectSubCustomer(PROJ, { store });
    expect(qb.state.customers.map((c) => c.DisplayName)).toEqual(['HX-0198 · Henry Price', 'HX-0198PVBS · Henry Price']);
    expect(qb.state.calls.filter((c) => c.method === 'POST')).toHaveLength(2);
  });

  it('leads are refused and nothing goes to QuickBooks', async () => {
    for (const p of [project({ kind: 'lead', project_ref: null }), project({ kind: 'project', project_ref: null }), project({ kind: 'lead' })]) {
      const { store } = memCustomerStore([p]);
      const r = await C.ensureProjectSubCustomer(PROJ, { store });
      expect(r.status).toBe('refused');
    }
    expect(qb.state.calls).toHaveLength(0);
    expect(qb.state.queries).toHaveLength(0);
  });

  it('when the customer match needs a choice, no customer or project is created', async () => {
    qb.state.customers.push(qboCustomer({ DisplayName: 'A', PrimaryEmailAddr: { Address: 'henry@example.com' } }), qboCustomer({ DisplayName: 'B', PrimaryEmailAddr: { Address: 'henry@example.com' } }));
    const { store, maps } = memCustomerStore([project()]);
    const r = await C.ensureProjectSubCustomer(PROJ, { store });
    expect(r).toMatchObject({ status: 'choose', customer: { ref: 'HX-0198', name: 'Henry Price' } });
    expect(qb.state.calls.filter((c) => c.method === 'POST')).toHaveLength(0);
    expect(maps).toHaveLength(0);
  });

  it('a same-named record that is not our project under our customer is a conflict, not adopted', async () => {
    qb.state.customers.push(qboCustomer({ DisplayName: 'HX-0198PVBS · Henry Price' }));
    const { store } = memCustomerStore([project()]);
    await expect(C.ensureProjectSubCustomer(PROJ, { store })).rejects.toBeInstanceOf(C.CustomerConflictError);
  });
});

describe('the admin’s choice', () => {
  beforeEach(() => {
    qb = fakeQbo();
  });

  it('use: links one of the candidates; anything else is refused', async () => {
    const a = qboCustomer({ DisplayName: 'A', PrimaryEmailAddr: { Address: 'henry@example.com' } });
    const b = qboCustomer({ DisplayName: 'B', PrimaryEmailAddr: { Address: 'henry@example.com' } });
    qb.state.customers.push(a, b);
    const { store, maps } = memCustomerStore([project()]);
    expect(await C.resolveCustomerChoice(PROJ, { action: 'use', qboCustomerId: '999' }, { store })).toMatchObject({ ok: false, status: 409 });
    expect(await C.resolveCustomerChoice(PROJ, { action: 'use', qboCustomerId: b.Id }, { store })).toEqual({ ok: true, qboId: b.Id, created: false });
    expect(maps).toEqual([expect.objectContaining({ local_type: 'customer', local_id: ENQ, qbo_id: b.Id })]);
    // Then the project sub-customer is made under the chosen customer.
    const r = await C.ensureProjectSubCustomer(PROJ, { store });
    expect(r).toMatchObject({ status: 'ok', customerQboId: b.Id });
    expect(qb.state.customers.at(-1)).toMatchObject({ ParentRef: { value: b.Id } });
  });

  it('create: makes a new customer even though candidates exist', async () => {
    qb.state.customers.push(qboCustomer({ DisplayName: 'A', PrimaryEmailAddr: { Address: 'henry@example.com' } }), qboCustomer({ DisplayName: 'B', PrimaryEmailAddr: { Address: 'henry@example.com' } }));
    const { store } = memCustomerStore([project()]);
    const r = await C.resolveCustomerChoice(PROJ, { action: 'create' }, { store });
    expect(r).toMatchObject({ ok: true, created: true });
    expect(qb.state.customers.at(-1)).toMatchObject({ DisplayName: 'HX-0198 · Henry Price' });
  });

  it('a candidate linked to another HAP customer cannot be chosen', async () => {
    const a = qboCustomer({ DisplayName: 'A', PrimaryEmailAddr: { Address: 'henry@example.com' } });
    const b = qboCustomer({ DisplayName: 'B', PrimaryEmailAddr: { Address: 'henry@example.com' } });
    qb.state.customers.push(a, b);
    const { store } = memCustomerStore([project()]);
    await store.saveMap({ local_type: 'customer', local_id: 'someone-else', qbo_type: 'Customer', qbo_id: a.Id, sync_token: null });
    expect(await C.resolveCustomerChoice(PROJ, { action: 'use', qboCustomerId: a.Id }, { store })).toMatchObject({ ok: false, error: expect.stringMatching(/already linked/) });
  });

  it('leads cannot be linked', async () => {
    const { store } = memCustomerStore([project({ kind: 'lead', project_ref: null })]);
    expect(await C.resolveCustomerChoice(PROJ, { action: 'create' }, { store })).toMatchObject({ ok: false, status: 409 });
    expect(qb.state.calls).toHaveLength(0);
  });
});
