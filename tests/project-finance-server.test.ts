import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => { throw new Error('tests pass their own db'); } }));

import { loadCustomerCard, loadProjectFinance } from '@/lib/finance/project-finance-server';
import type { CustomerStore, MapRow, ProjectRec } from '@/lib/qbo/customers';
import { iline, row } from './invoices-fixtures';

type Row = Record<string, unknown>;
/** The few query-builder calls these reads make, over in-memory tables. `a->b->>c` keys read into jsonb. Records every filter. */
function fakeDb(tables: Record<string, Row[]>, failOn: string[] = []) {
  const seen: { table: string; filters: string[] }[] = [];
  const get = (r: Row, k: string): unknown => {
    if (!k.includes('->')) return r[k];
    const [col, ...path] = k.split(/->>?/);
    return path.reduce<unknown>((o, p) => (o && typeof o === 'object' ? (o as Row)[p] : undefined), r[col]);
  };
  const from = (table: string) => {
    const filters: ((r: Row) => boolean)[] = [];
    const log = { table, filters: [] as string[] };
    seen.push(log);
    const run = () => (tables[table] ?? []).filter((r) => filters.every((f) => f(r)));
    const q = {
      select: () => q,
      eq: (k: string, v: unknown) => (log.filters.push(`${k}=${v}`), filters.push((r) => get(r, k) === v), q),
      in: (k: string, v: unknown[]) => (log.filters.push(`${k} in`), filters.push((r) => v.includes(get(r, k))), q),
      gt: (k: string, v: number) => (filters.push((r) => Number(get(r, k)) > v), q),
      order: () => q,
      limit: () => q,
      maybeSingle: async () => (failOn.includes(table) ? { data: null, error: { message: 'boom' } } : { data: run()[0] ?? null, error: null }),
      then: (res: (v: { data: Row[] | null; error: { message: string } | null }) => unknown, rej?: (e: unknown) => unknown) =>
        Promise.resolve(failOn.includes(table) ? { data: null, error: { message: 'boom' } } : { data: run(), error: null }).then(res, rej),
    };
    return q;
  };
  return { db: { from } as never, seen };
}

const PROJECT: ProjectRec = {
  id: 'p1',
  kind: 'project',
  project_ref: 'HX-0198PVBS',
  title: 'Solar and battery',
  address: '1 High St',
  postcode: 'CF10 1AA',
  install_at: null,
  tech_codes: ['PV', 'BS'],
  enquiry: { id: 'e1', customer_ref: 'HX-0198', name: 'Henry Price', email: 'henry@example.com', phone: null, postcode: 'CF10 1AA' },
  contact: null,
  organisation: null,
};

function store(p: ProjectRec | null, maps: MapRow[] = []): CustomerStore {
  return {
    loadProject: async () => p,
    getMap: async (t, id) => maps.find((m) => m.local_type === t && m.local_id === id) ?? null,
    findByQbo: async () => [],
    saveMap: async () => {
      throw new Error('the panel never writes');
    },
  };
}

const now = () => new Date('2026-12-02T10:00:00Z');
const connected = async () => true;

describe('loadProjectFinance', () => {
  it('a lead has no panel; a missing project is null', async () => {
    const { db } = fakeDb({});
    expect(await loadProjectFinance('p1', true, { db, store: store({ ...PROJECT, kind: 'lead', project_ref: null }), now, connected, env: 'sandbox' })).toEqual({ lead: true });
    expect(await loadProjectFinance('p1', true, { db, store: store(null), now, connected, env: 'sandbox' })).toBeNull();
  });

  it('the summary, the invoices newest first with links, the customer and what is already in QuickBooks', async () => {
    const inv1 = row({ id: 'a', project_id: 'p1', kind: 'deposit', status: 'part_paid', paid_pence: 20000, qbo_invoice_id: '77', qbo_doc_number: '1042', due_date: '2026-11-22', lines: [iline('x', 100000, 20)] });
    const inv2 = row({ id: 'b', project_id: 'p1', kind: 'final', status: 'draft', due_date: '2026-12-30', lines: [iline('y', 50000, 20)], created_at: '2026-12-01T10:00:00Z' });
    const { db } = fakeDb({
      crm_invoices: [inv1, inv2] as unknown as Row[],
      qbo_docs: [
        { entity: 'Invoice', active: true, party_id: 'QP1', balance_pence: '100000' },
        { entity: 'Invoice', active: true, party_id: 'QP1', balance_pence: '0' },
        { entity: 'Invoice', active: true, party_id: 'OTHER', balance_pence: '5000' },
      ],
    });
    const r = await loadProjectFinance('p1', false, { db, store: store(PROJECT, [{ local_type: 'project', local_id: 'p1', qbo_type: 'Customer', qbo_id: 'QP1', sync_token: null }]), now, connected, env: 'sandbox' });
    if (!r || 'lead' in r) throw new Error('expected data');
    expect(r.today).toBe('2026-12-02');
    expect(r.summary).toMatchObject({ invoiced_pence: 120000, paid_pence: 20000, outstanding_pence: 100000, overdue_days: 10, drafts: { count: 1, gross_pence: 60000 } });
    expect(r.invoices.map((i) => i.id)).toEqual(['b', 'a']);
    expect(r.invoices[1].qbo_url).toBe('https://app.sandbox.qbo.intuit.com/app/invoice?txnId=77');
    expect(r.customer).toEqual({ ref: 'HX-0198', name: 'Henry Price', email: 'henry@example.com', kind: 'domestic' });
    expect(r.qbo).toEqual({ connected: true, customerLinked: false, projectLinked: true, projectUrl: 'https://app.sandbox.qbo.intuit.com/app/customerdetail?nameId=QP1', openPence: 100000 });
    expect(r.canPush).toBe(false);
  });
});

describe('loadProjectFinance with credit notes', () => {
  it('an applied credit note is not counted as paid, and an unused one is taken off QuickBooks’ open figure', async () => {
    const inv = row({ id: 'a', project_id: 'p1', kind: 'final', status: 'part_paid', paid_pence: 24000, qbo_invoice_id: 'I1', due_date: '2026-12-20', lines: [iline('x', 100000, 20)] });
    const cn = row({ id: 'c', project_id: 'p1', kind: 'credit_note', status: 'pushed', credit_for: 'a', qbo_invoice_id: 'CM1', lines: [iline('k', 20000, 20)] });
    const maps = [{ local_type: 'project' as const, local_id: 'p1', qbo_type: 'Customer', qbo_id: 'QP1', sync_token: null }];
    // Applied: the invoice's balance fell by the credit; the CreditMemo has nothing left.
    const applied = fakeDb({
      crm_invoices: [inv, cn] as unknown as Row[],
      qbo_docs: [
        { entity: 'Invoice', qbo_id: 'I1', active: true, party_id: 'QP1', balance_pence: '96000' },
        { entity: 'CreditMemo', qbo_id: 'CM1', active: true, party_id: 'QP1', balance_pence: '0' },
      ],
    });
    const r = await loadProjectFinance('p1', true, { db: applied.db, store: store(PROJECT, maps), now, connected, env: 'sandbox' });
    if (!r || 'lead' in r) throw new Error('expected data');
    expect(r.summary).toMatchObject({ invoiced_pence: 96000, paid_pence: 0, outstanding_pence: 96000 });
    expect(r.qbo.openPence).toBe(96000);
    // Pushed, not applied: QuickBooks shows the invoice open in full and the credit memo open; the net matches HAP.
    const unused = fakeDb({
      crm_invoices: [{ ...inv, status: 'sent', paid_pence: 0 }, cn] as unknown as Row[],
      qbo_docs: [
        { entity: 'Invoice', qbo_id: 'I1', active: true, party_id: 'QP1', balance_pence: '120000' },
        { entity: 'CreditMemo', qbo_id: 'CM1', active: true, party_id: 'QP1', balance_pence: '24000' },
      ],
    });
    const u = await loadProjectFinance('p1', true, { db: unused.db, store: store(PROJECT, maps), now, connected, env: 'sandbox' });
    if (!u || 'lead' in u) throw new Error('expected data');
    expect(u.summary).toMatchObject({ invoiced_pence: 96000, paid_pence: 0, outstanding_pence: 96000 });
    expect(u.qbo.openPence).toBe(96000);
  });
});

describe('loadCustomerCard', () => {
  const tables = () => ({
    crm_contacts: [{ id: 'c1' }],
    organisations: [{ id: 'o1' }],
    crm_projects: [
      { id: 'p1', enquiry_id: 'e1', contact_id: 'c1', organisation_id: null },
      { id: 'p2', enquiry_id: 'e2', contact_id: null, organisation_id: 'o1' },
    ],
    qbo_entity_map: [
      { local_type: 'customer', local_id: 'e1', qbo_id: 'C1' },
      { local_type: 'project', local_id: 'p1', qbo_id: 'P1' },
    ],
    qbo_docs: [
      { entity: 'Customer', active: true, qbo_id: 'C1', party_id: 'C1', party_name: 'HX-0198 · Henry Price', balance_pence: 0, doc: { BalanceWithJobs: 1500 } },
      { entity: 'Customer', active: true, qbo_id: 'P9', party_id: 'P9', doc: { ParentRef: { value: 'C1' } } },
      { entity: 'Invoice', active: true, qbo_id: 'I1', doc_number: '1042', party_id: 'P1', due_date: '2026-11-30', total_pence: '100000', balance_pence: '100000' },
      { entity: 'Invoice', active: true, qbo_id: 'I2', doc_number: '1050', party_id: 'P9', due_date: '2026-12-20', total_pence: '50000', balance_pence: '50000' },
      { entity: 'Invoice', active: true, qbo_id: 'I3', doc_number: '9999', party_id: 'SOMEONE', due_date: '2026-11-01', total_pence: '1', balance_pence: '1' },
    ],
  });

  it('a contact: its customer, the projects under it (mapped or found by parent), and their open invoices', async () => {
    const { db } = fakeDb(tables());
    const c = await loadCustomerCard('contact', 'c1', { db, now, env: 'sandbox' });
    expect(c?.balance_pence).toBe(150000);
    expect(c?.open.map((i) => i.number)).toEqual(['1042', '1050']);
    expect(c?.open[0]).toMatchObject({ overdue_days: 2, balance_pence: 100000 });
    expect(c?.overdue_pence).toBe(100000);
  });

  it('a failed read is an error, never an empty or partial card', async () => {
    for (const t of ['crm_contacts', 'crm_projects', 'qbo_entity_map', 'qbo_docs']) {
      const { db } = fakeDb(tables(), [t]);
      await expect(loadCustomerCard('contact', 'c1', { db, now, env: 'sandbox' })).rejects.toThrow('Could not read');
    }
  });

  it('an organisation with nothing in QuickBooks; an unknown id is null', async () => {
    const { db } = fakeDb(tables());
    expect(await loadCustomerCard('organisation', 'o1', { db, now, env: 'sandbox' })).toMatchObject({ linked: false, open: [] });
    expect(await loadCustomerCard('contact', 'nope', { db, now, env: 'sandbox' })).toBeNull();
  });
});
