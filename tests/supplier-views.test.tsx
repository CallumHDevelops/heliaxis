import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { overviewRow, overviewTotals, supplierReport } from '@/lib/suppliers/report';
import type { AccountPage, Overview } from '@/lib/suppliers/server';
import { DEFAULT_ACCOUNT, type BankRequest, type Party, type TermsRow } from '@/lib/suppliers/types';
import type { Doc } from '@/lib/vfd/metrics';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: () => undefined, push: () => undefined }), usePathname: () => '/admin/projects/orders/suppliers' }));

const TODAY = '2026-12-02';
const KEY = 'supplier-11111111-1111-1111-1111-111111111111';
const ME = '00000000-0000-0000-0000-00000000000a';
const OTHER = '00000000-0000-0000-0000-00000000000b';

const bill = (id: string, txn: string, due: string, total: number, balance: number): Doc => ({ qbo_id: id, doc_number: `INV-${id}`, txn_date: txn, due_date: due, total_pence: total, balance_pence: balance, party_id: 'v1', party_name: 'Pentland Solar', active: true, doc: { Line: [{ Amount: total / 120, DetailType: 'AccountBasedExpenseLineDetail', AccountBasedExpenseLineDetail: { CustomerRef: { value: 'c1' }, ClassRef: { value: 'k1' } } }] } });
const BILLS = [bill('b1', '2026-11-25', '2026-12-04', 120000, 120000), bill('b2', '2026-10-01', '2026-11-15', 50000, 50000), bill('b4', '2026-11-28', '2026-12-10', 80000, 80000)];
const T30: TermsRow = { id: '33333333-3333-3333-3333-333333333333', name: '30 days', kind: 'days_from_invoice', days: 30, basis: null, eom_rule: 'days_after_month_end', active: true, position: 1, qbo_term_id: null };

const report = (limit: number | null = 300000, bills: Doc[] = BILLS) =>
  supplierReport({
    today: TODAY,
    fyStartMonth: 9,
    terms: T30,
    credit_limit_pence: limit,
    discount: { pct: 2.5, days: 10 },
    bills,
    vendorCredits: [],
    billPayments: [],
    pos: [{ id: 'po1', po_number: 'PO-0001', project_id: 'p1', project_ref: 'HX-0198PV', status: 'sent', gross_pence: 60000, supplier_invoice_ref: null, created_at: '2026-11-01T00:00:00Z' }],
    unposted: [],
    projectByQboCustomer: { c1: { id: 'p1', ref: 'HX-0198PV' } },
    techByQboClass: { k1: 'PV' },
    statement: null,
  });

const party = (over: Partial<Party> = {}): Party => ({
  ...DEFAULT_ACCOUNT,
  key: KEY,
  kind: 'supplier',
  party_id: '11111111-1111-1111-1111-111111111111',
  account_id: '44444444-4444-4444-4444-444444444444',
  name: 'Pentland Solar',
  ref: null,
  email: 'orders@pentland.example',
  phone: '029 2000 0000',
  address: null,
  supplier_account_number: 'HEL001',
  archived: false,
  vat_number: null,
  cis: null,
  qbo_vendor_id: 'v1',
  qbo_synced_at: '2026-12-01T10:00:00Z',
  terms_id: T30.id,
  credit_limit_pence: 300000,
  early_payment_discount_pct: 2.5,
  early_payment_days: 10,
  ...over,
});

const request = (over: Partial<BankRequest> = {}): BankRequest => ({
  id: '55555555-5555-5555-5555-555555555555',
  account_name: 'Pentland Solar Ltd',
  sort_code: '112233',
  account_number: '12345678',
  source: 'admin_entry',
  reason: 'New account form',
  requested_by: ME,
  requested_by_name: 'Ann Admin',
  requested_at: '2026-12-01T09:00:00Z',
  phone_checked_by: null,
  phone_checked_by_name: null,
  phone_checked_at: null,
  phone_number_called: null,
  phone_spoke_to: null,
  status: 'pending',
  decided_by_name: null,
  decided_at: null,
  decision_note: null,
  ...over,
});

const page = (over: Partial<AccountPage> = {}): AccountPage => ({
  today: TODAY,
  party: party(),
  terms: [T30],
  contacts: [{ id: 'c1', name: 'Jo Accounts', email: 'accounts@pentland.example', phone: null, roles: ['accounts'], notes: null }],
  bank: { masked: false, held: { account_name: 'Pentland Solar Ltd', sort_code: '998877', account_number: '87654321', effective_at: '2026-06-01T00:00:00Z', approved_by_name: 'Bob Admin', requested_by_name: 'Ann Admin', phone_checked_at: '2026-06-01T00:00:00Z', phone_number_called: '029 2000 0000' }, requests: [] },
  events: [{ at: '2026-12-01T09:00:00Z', action: 'qbo_synced', by: 'Ann Admin', detail: {} }],
  report: report(),
  freshness: { syncedAt: '2026-12-02T08:05:00Z', connected: true },
  me: { id: ME, admin: true },
  ...over,
});

describe('the supplier account page', () => {
  it('shows the live report: balance, ageing, due this week and next with discounts, credit, committed and spend', async () => {
    const { SupplierAccount } = await import('@/app/admin/projects/orders/suppliers/[party]/SupplierAccount');
    const html = renderToStaticMarkup(<SupplierAccount initial={page()} qboEnv="sandbox" />);
    expect(html).toContain('Pentland Solar');
    expect(html).toContain('£2,500'); // balance
    expect(html).toContain('Overdue 1–30 days');
    expect(html).toContain('£30.00 if paid by 5 Dec'); // early-payment discount on b1
    expect(html).toContain('Due next week');
    expect(html).toContain('HX-0198PV'); // committed by project
    expect(html).toContain('Over limit (103.3%)'); // 2500 + 600 open PO of 3000
    expect(html).toContain('Over the credit limit');
    expect(html).toContain('Check a new order');
    expect(html).toContain('By technology, year to date: PV');
    expect(html).toContain('No statement received');
    expect(html).toContain('vendordetail?nameId=v1');
    expect(html).toContain('Sync to QuickBooks');
    expect(html).toContain('export?party=supplier-');
    expect(html).not.toMatch(/[\u{1F300}-\u{1FAFF}]/u); // no emoji
  });

  it('the account form: terms, limit, status, discount, statement day and the statement requests switch (off by default)', async () => {
    const { SupplierAccount } = await import('@/app/admin/projects/orders/suppliers/[party]/SupplierAccount');
    const html = renderToStaticMarkup(<SupplierAccount initial={page()} qboEnv="sandbox" />);
    expect(html).toContain('Payment terms');
    expect(html).toContain('value="3000.00"');
    expect(html).toContain('On stop');
    expect(html).toContain('Statement day');
    expect(html).toMatch(/<input type="checkbox"\/?> Ask them for statements/);
    expect(html).toContain('type="button" class="crm-btn crm-btn--solar"');
    expect(html).toContain('Save account');
  });

  it('admins see the bank details in full; finance staff see them masked and no Sync or change buttons', async () => {
    const { SupplierAccount } = await import('@/app/admin/projects/orders/suppliers/[party]/SupplierAccount');
    const admin = renderToStaticMarkup(<SupplierAccount initial={page()} qboEnv="sandbox" />);
    expect(admin).toContain('99-88-77');
    expect(admin).toContain('87654321');
    expect(admin).toContain('Request a change');
    expect(admin).toContain('Never change bank details because of an email');
    const staff = renderToStaticMarkup(
      <SupplierAccount initial={page({ me: { id: OTHER, admin: false }, bank: { ...page().bank, masked: true, held: { ...page().bank.held!, sort_code: '**-**-77', account_number: '****4321' } } })} qboEnv="sandbox" />,
    );
    expect(staff).toContain('****4321');
    expect(staff).not.toContain('87654321');
    expect(staff).not.toContain('Sync to QuickBooks');
    expect(staff).not.toContain('Request a change');
    expect(staff).toContain('Only admins see the full numbers');
  });

  it('a pending change: the requester cannot approve; without a phone check nobody can', async () => {
    const { SupplierAccount } = await import('@/app/admin/projects/orders/suppliers/[party]/SupplierAccount');
    const mine = renderToStaticMarkup(<SupplierAccount initial={page({ bank: { ...page().bank, requests: [request()] } })} qboEnv="sandbox" />);
    expect(mine).toContain('Waiting for approval');
    expect(mine).toContain('Record the phone check');
    expect(mine).toMatch(/<button type="button" class="crm-btn crm-btn--solar" disabled="" title="A second admin must approve: you made this request.">Approve<\/button>/);
    expect(mine).toContain('Cancel request');
    const other = renderToStaticMarkup(<SupplierAccount initial={page({ me: { id: OTHER, admin: true }, bank: { ...page().bank, requests: [request()] } })} qboEnv="sandbox" />);
    expect(other).toContain('title="Record the phone check first."');
    const ready = renderToStaticMarkup(<SupplierAccount initial={page({ me: { id: OTHER, admin: true }, bank: { ...page().bank, requests: [request({ phone_checked_by: ME, phone_checked_by_name: 'Ann Admin', phone_checked_at: '2026-12-01T10:00:00Z', phone_number_called: '029 2000 0000' })] } })} qboEnv="sandbox" />);
    expect(ready).toMatch(/<button type="button" class="crm-btn crm-btn--solar">Approve<\/button>/);
    expect(ready).toContain('called 029 2000 0000');
    expect(ready).toContain('Reject');
  });

  it('not linked to QuickBooks: says so, no balances pretending to be real', async () => {
    const { SupplierAccount } = await import('@/app/admin/projects/orders/suppliers/[party]/SupplierAccount');
    const html = renderToStaticMarkup(<SupplierAccount initial={page({ party: party({ qbo_vendor_id: null, credit_limit_pence: null }), report: report(null, []), contacts: [] })} qboEnv="sandbox" />);
    expect(html).toContain('Not linked to QuickBooks');
    expect(html).toContain('Balances appear once this supplier is linked to QuickBooks');
    expect(html).toContain('No limit');
    expect(html).toContain('No contacts yet');
  });
});

describe('the supplier accounts overview', () => {
  const r = report();
  const rows = [
    overviewRow({ key: KEY, kind: 'supplier', name: 'Pentland Solar', linked: true, status: 'open', statement_requests_on: false }, r),
    overviewRow({ key: 'subcontractor-22222222-2222-2222-2222-222222222222', kind: 'subcontractor', name: 'Roofs Ltd', linked: false, status: 'on_stop', statement_requests_on: true }, report(null)),
  ];
  const data: Overview = { today: TODAY, rows, totals: overviewTotals(rows, BILLS, TODAY), freshness: { syncedAt: '2026-12-02T08:05:00Z', connected: true }, unlinkedWithBills: 2 };

  it('totals at the top, a sortable table with links to each account, and the export', async () => {
    const { SuppliersOverview } = await import('@/app/admin/projects/orders/suppliers/SuppliersOverview');
    const html = renderToStaticMarkup(<SuppliersOverview ready data={data} terms={[T30]} isAdmin />);
    expect(html).toContain('Supplier accounts');
    expect(html).toContain('Total owed (inc VAT)');
    expect(html).toContain('£5,000'); // both rows
    expect(html).toContain(`href="/admin/projects/orders/suppliers/${KEY}"`);
    expect(html).toContain('Over limit');
    expect(html).toContain('On stop');
    expect(html).toContain('Not linked to QuickBooks');
    expect(html).toContain('aria-pressed="true">Balance</button>');
    expect(html).toContain('/api/admin/suppliers/export');
    expect(html).toContain('2 suppliers in QuickBooks with open bills are not linked');
    expect(html).toContain('Requests on');
  });

  it('before the SQL has run, and when loading failed', async () => {
    const { SuppliersOverview } = await import('@/app/admin/projects/orders/suppliers/SuppliersOverview');
    expect(renderToStaticMarkup(<SuppliersOverview ready={false} data={null} terms={[]} isAdmin={false} />)).toContain('supplier-accounts.sql');
    expect(renderToStaticMarkup(<SuppliersOverview ready data={null} terms={[]} isAdmin={false} />)).toContain('Couldn’t load the supplier accounts');
    expect(renderToStaticMarkup(<SuppliersOverview ready data={{ ...data, rows: [] }} terms={[]} isAdmin={false} />)).toContain('No suppliers yet');
  });

  it('the terms list: admins can add and edit; others only read', async () => {
    const { TermsManager } = await import('@/app/admin/projects/orders/suppliers/TermsManager');
    const eom: TermsRow = { ...T30, id: 'x', name: '30 days end of month', kind: 'days_end_of_month' };
    const a = renderToStaticMarkup(<TermsManager initial={[T30, eom]} canEdit />);
    expect(a).toContain('Add terms');
    expect(a).toContain('30 days end of month: n days after the end of the invoice month');
    const b = renderToStaticMarkup(<TermsManager initial={[T30]} canEdit={false} />);
    expect(b).not.toContain('Add terms');
    expect(b).toContain('Only an admin can change this list.');
  });
});

describe('the Finance Suppliers tab links to the HAP supplier page when one is linked', () => {
  it('uses the HAP page for a mapped vendor and QuickBooks otherwise', async () => {
    const { fixtureModel } = await import('./fixtures/finance-model');
    const { DEFAULT_FILTERS } = await import('@/lib/finance/filters');
    const { Suppliers } = await import('@/app/admin/finance/views');
    const m = fixtureModel();
    const id = m.suppliers.parties[0].party_id;
    const html = renderToStaticMarkup(<Suppliers m={m} f={DEFAULT_FILTERS} range={{ from: '2026-11-01', to: '2026-11-30' }} cmp={null} q="" hapLinks={{ [id]: `/admin/projects/orders/suppliers/${KEY}` }} />);
    expect(html).toContain(`href="/admin/projects/orders/suppliers/${KEY}"`);
    const plain = renderToStaticMarkup(<Suppliers m={m} f={DEFAULT_FILTERS} range={{ from: '2026-11-01', to: '2026-11-30' }} cmp={null} q="" />);
    expect(plain).toContain('vendordetail?nameId=');
  });
});
