/**
 * Test doubles for the QuickBooks push tests: an in-memory QuickBooks (customers, invoices, credit memos; requestid
 * idempotency as QuickBooks does it), in-memory HAP stores, and fixtures. No network, no database.
 */
import type { InvoiceLine, InvoiceRow } from '@/lib/invoices/types';
import type { QboMappings } from '@/lib/qbo/mapping-types';
import type { CustomerStore, MapRow, ProjectRec } from '@/lib/qbo/customers';
import type { InvoiceStore, PushedPatch } from '@/lib/qbo/push';

export class FakeQboApiError extends Error {
  constructor(message: string, public status: number, public intuitTid: string | null, public qboCode: string | null = null) {
    super(message);
  }
}

type Rec = Record<string, unknown> & { Id: string; SyncToken: string };
export type Call = { method: string; path: string; query?: Record<string, string>; body?: unknown; requestId?: string; actor?: string | null };

/** A QuickBooks that remembers what was created, returns the same record for a repeated requestid, and taxes lines itself. */
export function fakeQbo() {
  const state = {
    customers: [] as Rec[],
    docs: new Map<string, Rec>(), // "Invoice:12"
    byRequest: new Map<string, unknown>(),
    calls: [] as Call[],
    queries: [] as string[],
    nextId: 100,
    /** Extra VAT QuickBooks adds (in pence) to the next invoice, to simulate a rounding difference. */
    taxSkewPence: 0,
    /** Throw this on the next matching call. */
    failNext: null as null | { path: RegExp; error: Error },
    taxRates: { '1': 20, '2': 5, '3': 0 } as Record<string, number>,
  };

  const unq = (s: string) => s.replace(/\\(.)/g, '$1');
  const strings = (sql: string) => [...sql.matchAll(/'((?:\\.|[^'\\])*)'/g)].map((m) => unq(m[1]));

  async function qboQuery(sql: string) {
    state.queries.push(sql);
    const vals = strings(sql);
    let list = state.customers.filter((c) => c.Active !== false);
    if (/PrimaryEmailAddr/.test(sql)) list = list.filter((c) => String((c.PrimaryEmailAddr as { Address?: string } | undefined)?.Address ?? '').toLowerCase() === vals[0].toLowerCase());
    else if (/DisplayName/.test(sql)) list = list.filter((c) => vals.includes(String(c.DisplayName)));
    return { QueryResponse: { Customer: list.map((c) => ({ ...c })) } };
  }

  async function qboFetch(o: { method?: string; path: string; query?: Record<string, string>; body?: unknown; requestId?: string; actor?: string | null; fetchFn?: typeof fetch }) {
    const method = o.method ?? 'GET';
    state.calls.push({ method, path: o.path, query: o.query, body: o.body, requestId: o.requestId, actor: o.actor });
    if (o.fetchFn) await o.fetchFn('https://quickbooks.test/' + o.path, { method }); // lets the push capture the intuit_tid
    if (state.failNext && state.failNext.path.test(o.path)) {
      const e = state.failNext.error;
      state.failNext = null;
      throw e;
    }
    if (method === 'POST' && o.requestId && state.byRequest.has(o.requestId)) return JSON.parse(JSON.stringify(state.byRequest.get(o.requestId)));
    let out: unknown;
    if (method === 'POST' && o.path === 'customer') {
      const c = { ...(o.body as Record<string, unknown>), Id: String(state.nextId++), SyncToken: '0', Active: true } as Rec;
      state.customers.push(c);
      out = { Customer: c };
    } else if (method === 'POST' && (o.path === 'invoice' || o.path === 'creditmemo')) {
      const entity = o.path === 'invoice' ? 'Invoice' : 'CreditMemo';
      const b = o.body as { Line: { Amount: number; SalesItemLineDetail: { TaxCodeRef: { value: string } } }[] };
      let netP = 0;
      let taxP = 0;
      for (const l of b.Line) {
        const p = Math.round(l.Amount * 100);
        netP += p;
        taxP += Math.round((p * (state.taxRates[l.SalesItemLineDetail.TaxCodeRef.value] ?? 0)) / 100);
      }
      taxP += state.taxSkewPence;
      const id = String(state.nextId++);
      const d = { ...(o.body as Record<string, unknown>), Id: id, SyncToken: '0', DocNumber: String(1000 + Number(id)), TotalAmt: (netP + taxP) / 100, TxnTaxDetail: { TotalTax: taxP / 100 } } as Rec;
      state.docs.set(`${entity}:${id}`, d);
      out = { [entity]: d };
    } else if (method === 'POST' && /^(invoice|creditmemo)\/\d+\/send$/.test(o.path)) {
      const [kind, id] = o.path.split('/');
      const entity = kind === 'invoice' ? 'Invoice' : 'CreditMemo';
      const d = state.docs.get(`${entity}:${id}`)!;
      d.EmailStatus = 'EmailSent';
      d.BillEmail = { Address: o.query?.sendTo };
      d.SyncToken = String(Number(d.SyncToken) + 1);
      out = { [entity]: d };
    } else if (method === 'GET' && /^(invoice|creditmemo)\/\d+$/.test(o.path)) {
      const [kind, id] = o.path.split('/');
      const entity = kind === 'invoice' ? 'Invoice' : 'CreditMemo';
      out = { [entity]: state.docs.get(`${entity}:${id}`) };
    } else {
      throw new FakeQboApiError(`unexpected call ${method} ${o.path}`, 400, null);
    }
    if (method === 'POST' && o.requestId) state.byRequest.set(o.requestId, out);
    return JSON.parse(JSON.stringify(out));
  }

  return { state, qboFetch, qboQuery };
}

/** In-memory qbo_entity_map + projects, with the same uniqueness as the table (both sides). */
export function memCustomerStore(projects: ProjectRec[]) {
  const maps: MapRow[] = [];
  const store: CustomerStore = {
    loadProject: async (id) => projects.find((p) => p.id === id) ?? null,
    getMap: async (t, id) => maps.find((m) => m.local_type === t && m.local_id === id) ?? null,
    findByQbo: async (t, ids) => maps.filter((m) => m.qbo_type === t && ids.includes(m.qbo_id)),
    saveMap: async (row) => {
      const other = maps.find((m) => m.qbo_type === row.qbo_type && m.qbo_id === row.qbo_id && !(m.local_type === row.local_type && m.local_id === row.local_id));
      if (other) throw new Error('duplicate qbo mapping');
      const i = maps.findIndex((m) => m.local_type === row.local_type && m.local_id === row.local_id);
      if (i >= 0) maps[i] = row;
      else maps.push(row);
    },
  };
  return { store, maps };
}

export function memInvoiceStore(rows: InvoiceRow[], quotes: Record<string, string> = {}) {
  const pushed: PushedPatch[] = [];
  const store: InvoiceStore = {
    get: async (id) => {
      const r = rows.find((x) => x.id === id);
      return r ? JSON.parse(JSON.stringify(r)) : null;
    },
    quoteNumber: async (id) => quotes[id] ?? null,
    setRequestId: async (id, rid) => {
      const r = rows.find((x) => x.id === id);
      if (r && r.status === 'draft') r.push_request_id = rid;
    },
    clearRequestId: async (id, rid) => {
      const r = rows.find((x) => x.id === id);
      if (r && r.status === 'draft' && !r.qbo_invoice_id && r.push_request_id === rid) r.push_request_id = null;
    },
    markPushed: async (id, patch) => {
      const r = rows.find((x) => x.id === id);
      if (!r || r.status !== 'draft') return false;
      Object.assign(r, patch, { status: 'pushed' });
      pushed.push(patch);
      return true;
    },
    claimSend: async (id, at, staleBefore) => {
      const r = rows.find((x) => x.id === id);
      if (!r || r.status !== 'pushed' || (r.sent_at && r.sent_at >= staleBefore)) return false;
      r.sent_at = at;
      return true;
    },
    releaseSend: async (id) => {
      const r = rows.find((x) => x.id === id);
      if (r && r.status === 'pushed') r.sent_at = null;
    },
    markSent: async (id, patch) => {
      const r = rows.find((x) => x.id === id);
      if (r && r.status === 'pushed') Object.assign(r, { status: 'sent', sent_at: patch.sent_at }, patch.qbo_sync_token ? { qbo_sync_token: patch.qbo_sync_token } : {});
    },
  };
  return { store, pushed };
}

export const ENQ = '11111111-1111-4111-8111-111111111111';
export const PROJ = '22222222-2222-4222-8222-222222222222';
export const INV = '33333333-3333-4333-8333-333333333333';

export function project(over: Partial<ProjectRec> = {}): ProjectRec {
  return {
    id: PROJ,
    kind: 'project',
    project_ref: 'HX-0198PVBS',
    title: 'Solar and battery',
    address: '12 Bute Street, Cardiff',
    postcode: 'CF10 5AA',
    install_at: '2027-01-12T08:00:00Z',
    tech_codes: ['PV', 'BS'],
    enquiry: { id: ENQ, customer_ref: 'HX-0198', name: 'Henry Price', email: 'henry@example.com', phone: '07700 900123', postcode: 'CF10 5AA' },
    contact: null,
    organisation: null,
    ...over,
  };
}

export const line = (over: Partial<InvoiceLine> = {}): InvoiceLine => ({
  id: 'l1',
  kind: 'item',
  description: 'Solar PV system',
  qty: 1,
  unit_pence: 500000,
  vat_rate: 0,
  net_pence: 500000,
  vat_pence: 0,
  category: 'panels',
  tech_code: 'PV',
  ...over,
});

export function invoice(lines: InvoiceLine[] = [line()], over: Partial<InvoiceRow> = {}): InvoiceRow {
  const net = lines.reduce((a, l) => a + l.net_pence, 0);
  const vat = lines.reduce((a, l) => a + l.vat_pence, 0);
  return {
    id: INV,
    project_id: PROJ,
    quote_id: 'q1',
    kind: 'final',
    status: 'draft',
    title: 'Final invoice',
    stage_label: null,
    credit_for: null,
    lines,
    net_pence: net,
    vat_pence: vat,
    gross_pence: net + vat,
    paid_pence: 0,
    issue_date: '2027-01-20',
    due_date: '2027-02-03',
    qbo_invoice_id: null,
    qbo_doc_number: null,
    qbo_sync_token: null,
    qbo_total_pence: null,
    qbo_tax_pence: null,
    totals_mismatch: false,
    push_request_id: null,
    version: 1,
    document_id: null,
    pdf_sha256: null,
    warnings: [],
    created_by: null,
    approved_by: null,
    pushed_by: null,
    pushed_at: null,
    sent_at: null,
    paid_at: null,
    voided_at: null,
    created_at: '2027-01-20T09:00:00Z',
    updated_at: '2027-01-20T09:00:00Z',
    ...over,
  };
}

export const MAPS: QboMappings = {
  tax: { '0': { id: '3', name: 'No VAT' }, '5': { id: '2', name: '5.0% R' }, '20': { id: '1', name: '20.0% S' } },
  item: { default: { id: '50', name: 'Sales' }, panels: { id: '51', name: 'Panels' }, deposit: { id: '59', name: 'Deposit' } },
  cls: { PV: { id: '700', name: 'PV Solar' }, BS: { id: '701', name: 'BS Battery' } },
};
