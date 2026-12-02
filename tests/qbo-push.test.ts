import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { QboMappings } from '@/lib/qbo/mapping-types';
import type { InvoiceRow } from '@/lib/invoices/types';
import { fakeQbo, FakeQboApiError, invoice, line, MAPS, memCustomerStore, memInvoiceStore, project, INV } from './qbo-push-fixtures';

let qb = fakeQbo();
let maps: QboMappings = MAPS;
const logged: Record<string, unknown>[] = [];

vi.mock('@/lib/qbo/client', () => ({
  QboApiError: FakeQboApiError,
  qboFetch: (o: Parameters<ReturnType<typeof fakeQbo>['qboFetch']>[0]) => qb.qboFetch(o),
  qboQuery: (sql: string) => qb.qboQuery(sql),
}));
vi.mock('@/lib/qbo/store', () => ({ logSync: async (e: Record<string, unknown>) => { logged.push(e); } }));
vi.mock('@/lib/qbo/mappings', () => ({ loadMappings: async () => maps }));

const P = await import('@/lib/qbo/push');
const { pushRequestId } = await import('@/lib/invoices/types');

/** Answers every call with an intuit_tid, so the push's own log line can be checked. */
const fetchFn = (async () => new Response('{}', { headers: { intuit_tid: 'tid-42' } })) as unknown as typeof fetch;
const ADMIN = 'admin-1';

function setup(rows: InvoiceRow[] = [invoice([line(), line({ id: 'b', description: 'Battery', unit_pence: 400000, net_pence: 400000, vat_rate: 20, vat_pence: 80000, category: 'battery', tech_code: 'BS' })])], proj = project()) {
  const inv = memInvoiceStore(rows, { q1: 'Q-0007' });
  const cust = memCustomerStore([proj]);
  const deps = { invoices: inv.store, customers: cust.store, fetchFn, now: () => new Date('2027-01-21T10:00:00Z') };
  return { rows, inv, cust, deps };
}

beforeEach(() => {
  qb = fakeQbo();
  maps = MAPS;
  logged.length = 0;
});

describe('pushInvoice', () => {
  it('pushes a draft against the project sub-customer and records what QuickBooks gave back', async () => {
    const { rows, cust, deps } = setup();
    const r = await P.pushInvoice(INV, ADMIN, deps);
    expect(r.status).toBe('pushed');
    const proj = qb.state.customers.find((c) => c.Job === true)!;
    const post = qb.state.calls.find((c) => c.path === 'invoice')!;
    expect((post.body as { CustomerRef: { value: string } }).CustomerRef.value).toBe(proj.Id);
    expect(post.requestId).toBe(pushRequestId(INV, 1));
    expect(post.actor).toBe(ADMIN);
    const row = rows[0];
    expect(row).toMatchObject({ status: 'pushed', pushed_by: ADMIN, pushed_at: '2027-01-21T10:00:00.000Z', push_request_id: `hap-inv-${INV}-v1`, totals_mismatch: false, qbo_total_pence: 980000, qbo_tax_pence: 80000 });
    expect(row.qbo_invoice_id).toBeTruthy();
    expect(row.qbo_doc_number).toMatch(/^\d+$/);
    expect(row.qbo_sync_token).toBe('0');
    expect(cust.maps.find((m) => m.local_type === 'invoice')).toMatchObject({ local_id: INV, qbo_type: 'Invoice', qbo_id: row.qbo_invoice_id });
    expect(logged.at(-1)).toMatchObject({ direction: 'push', entity: 'Invoice', localId: INV, qboId: row.qbo_invoice_id, requestId: `hap-inv-${INV}-v1`, intuitTid: 'tid-42', callClass: 'Core', status: 'ok', actor: ADMIN });
  });

  it('refuses anything that is not a draft, and touches nothing in QuickBooks', async () => {
    for (const status of ['pushed', 'sent', 'part_paid', 'paid', 'void'] as const) {
      const { deps } = setup([invoice(undefined, { status })]);
      const r = await P.pushInvoice(INV, ADMIN, deps);
      expect(r).toMatchObject({ status: 'refused', http: 409, code: 'not_draft' });
    }
    expect(qb.state.calls).toHaveLength(0);
    expect(qb.state.queries).toHaveLength(0);
  });

  it('refuses a draft that the builder blocked', async () => {
    const { deps } = setup([invoice(undefined, { warnings: [{ level: 'block', code: 'final_exists', message: 'A final invoice has already been raised.' }] })]);
    expect(await P.pushInvoice(INV, ADMIN, deps)).toMatchObject({ status: 'refused', code: 'builder_block', message: 'A final invoice has already been raised.' });
    expect(qb.state.calls).toHaveLength(0);
  });

  it('an unmapped VAT rate blocks the push, names the rate, and nothing at all is created in QuickBooks', async () => {
    maps = { ...MAPS, tax: { '0': MAPS.tax['0'] } };
    const { rows, deps } = setup();
    const r = await P.pushInvoice(INV, ADMIN, deps);
    expect(r.status).toBe('blocked');
    expect((r as { reasons: string[] }).reasons.join(' ')).toContain('VAT rate 20%');
    expect(qb.state.calls).toHaveLength(0);
    expect(qb.state.queries).toHaveLength(0);
    expect(rows[0].status).toBe('draft');
  });

  it('a retry uses the same requestid, so QuickBooks never makes a second invoice', async () => {
    const { rows, inv, deps } = setup();
    const save = inv.store.markPushed;
    let first = true;
    inv.store.markPushed = async (id, patch) => {
      if (first) {
        first = false;
        throw new Error('database unavailable'); // QuickBooks made the invoice; HAP could not record it
      }
      return save(id, patch);
    };
    await expect(P.pushInvoice(INV, ADMIN, deps)).rejects.toThrow();
    expect(rows[0].status).toBe('draft');
    const r = await P.pushInvoice(INV, ADMIN, deps);
    expect(r.status).toBe('pushed');
    const posts = qb.state.calls.filter((c) => c.path === 'invoice');
    expect(posts).toHaveLength(2);
    expect(posts[0].requestId).toBe(posts[1].requestId);
    expect([...qb.state.docs.keys()].filter((k) => k.startsWith('Invoice:'))).toHaveLength(1);
    expect(qb.state.customers).toHaveLength(2); // and no second customer or project either
  });

  it('the requestid follows the version: a new version is a new request', () => {
    expect(pushRequestId(INV, 1)).toBe(pushRequestId(INV, 1));
    expect(pushRequestId(INV, 2)).not.toBe(pushRequestId(INV, 1));
  });

  it('flags a totals mismatch when QuickBooks differs from HAP by even 1p', async () => {
    qb.state.taxSkewPence = 1;
    const { rows, deps } = setup();
    const r = await P.pushInvoice(INV, ADMIN, deps);
    expect(r).toMatchObject({ status: 'pushed', invoice: { totals_mismatch: true, qbo_tax_pence: 80001, vat_pence: 80000, qbo_total_pence: 980001, gross_pence: 980000 } });
    expect(rows[0].totals_mismatch).toBe(true);
    expect(rows[0].warnings.find((w) => w.code === 'totals_mismatch')?.message).toMatch(/^Totals mismatch — check before sending\. HAP: total £9800\.00, VAT £800\.00\. QuickBooks: total £9800\.01, VAT £800\.01\.$/);
  });

  it('totalsMismatch is exact to the penny on both total and VAT', () => {
    expect(P.totalsMismatch({ gross_pence: 100, vat_pence: 20 }, { total_pence: 100, tax_pence: 20 })).toBe(false);
    expect(P.totalsMismatch({ gross_pence: 100, vat_pence: 20 }, { total_pence: 101, tax_pence: 20 })).toBe(true);
    expect(P.totalsMismatch({ gross_pence: 100, vat_pence: 20 }, { total_pence: 100, tax_pence: 19 })).toBe(true);
  });

  it('sends deduction lines as negative amounts', async () => {
    const { deps } = setup([invoice([line({ unit_pence: 1000000, net_pence: 1000000 }), line({ id: 'd', kind: 'deduction', description: 'Less deposit', unit_pence: -250000, net_pence: -250000, category: 'deposit', tech_code: null })])]);
    await P.pushInvoice(INV, ADMIN, deps);
    const body = qb.state.calls.find((c) => c.path === 'invoice')!.body as { Line: { Amount: number }[] };
    expect(body.Line.map((l) => l.Amount)).toEqual([10000, -2500]);
  });

  it('stops when the customer match needs a choice: no invoice is created', async () => {
    qb.state.customers.push({ Id: '5', SyncToken: '0', DisplayName: 'A', PrimaryEmailAddr: { Address: 'henry@example.com' } }, { Id: '6', SyncToken: '0', DisplayName: 'B', PrimaryEmailAddr: { Address: 'henry@example.com' } });
    const { rows, deps } = setup();
    const r = await P.pushInvoice(INV, ADMIN, deps);
    expect(r).toMatchObject({ status: 'choose', candidates: [{ id: '5' }, { id: '6' }] });
    expect(qb.state.calls.filter((c) => c.method === 'POST')).toHaveLength(0);
    expect(rows[0].status).toBe('draft');
  });

  it('refuses a lead', async () => {
    const { deps } = setup(undefined, project({ kind: 'lead', project_ref: null }));
    expect(await P.pushInvoice(INV, ADMIN, deps)).toMatchObject({ status: 'refused', code: 'lead' });
    expect(qb.state.calls).toHaveLength(0);
  });

  it('a QuickBooks error leaves the draft as it was, with the intuit_tid for support', async () => {
    qb.state.failNext = { path: /^invoice$/, error: new FakeQboApiError('Business Validation Error', 400, 'tid-err', '6000') };
    const { rows, deps } = setup();
    const r = await P.pushInvoice(INV, ADMIN, deps);
    expect(r).toMatchObject({ status: 'error', http: 502, intuitTid: 'tid-err' });
    expect((r as { message: string }).message).toContain('Business Validation Error');
    expect(rows[0]).toMatchObject({ status: 'draft', push_request_id: null, qbo_invoice_id: null });
  });

  it('only a definite refusal frees the draft: after a timeout or a 5xx the requestid is kept for the retry', async () => {
    for (const error of [new Error('The operation was aborted due to timeout'), new FakeQboApiError('Service Unavailable', 503, 'tid-5'), new FakeQboApiError('Too Many Requests', 429, null)]) {
      qb = fakeQbo();
      qb.state.failNext = { path: /^invoice$/, error };
      const { rows, deps } = setup();
      expect((await P.pushInvoice(INV, ADMIN, deps)).status).toBe('error');
      expect(rows[0]).toMatchObject({ status: 'draft', push_request_id: pushRequestId(INV, 1) });
    }
  });

  it('definitelyRejected: 4xx except 408 and 429; never a timeout or a 5xx', () => {
    expect(P.definitelyRejected(new FakeQboApiError('x', 400, null))).toBe(true);
    expect(P.definitelyRejected(new FakeQboApiError('x', 401, null))).toBe(true);
    expect(P.definitelyRejected(new FakeQboApiError('x', 408, null))).toBe(false);
    expect(P.definitelyRejected(new FakeQboApiError('x', 429, null))).toBe(false);
    expect(P.definitelyRejected(new FakeQboApiError('x', 500, null))).toBe(false);
    expect(P.definitelyRejected(new Error('timeout'))).toBe(false);
  });

  it('a credit note goes as a CreditMemo, once the invoice it corrects is in QuickBooks', async () => {
    const orig = invoice(undefined, { id: 'orig', status: 'sent', qbo_invoice_id: '900', qbo_doc_number: '1042' });
    const cn = invoice([line({ unit_pence: 10000, net_pence: 10000, vat_rate: 20, vat_pence: 2000 })], { kind: 'credit_note', credit_for: 'orig' });
    const { rows, cust, deps } = setup([cn, orig]);
    const r = await P.pushInvoice(INV, ADMIN, deps);
    expect(r.status).toBe('pushed');
    const post = qb.state.calls.find((c) => c.path === 'creditmemo')!;
    expect(post.requestId).toBe(pushRequestId(INV, 1));
    expect((post.body as { CustomerMemo: { value: string } }).CustomerMemo.value).toContain('Credit for invoice 1042');
    expect(rows[0]).toMatchObject({ status: 'pushed', qbo_total_pence: 12000, totals_mismatch: false });
    expect(cust.maps.find((m) => m.local_type === 'invoice')?.qbo_type).toBe('CreditMemo');

    const early = setup([invoice([line()], { kind: 'credit_note', credit_for: 'orig' }), invoice(undefined, { id: 'orig', status: 'draft' })]);
    expect(await P.pushInvoice(INV, ADMIN, early.deps)).toMatchObject({ status: 'refused', code: 'credit_for_not_pushed' });
  });
});

describe('sendInvoice', () => {
  async function pushed(rows?: InvoiceRow[]) {
    const s = setup(rows);
    await P.pushInvoice(INV, ADMIN, s.deps);
    qb.state.calls.length = 0;
    return s;
  }

  it('sends a pushed invoice through QuickBooks to the customer’s stored email, and marks it sent', async () => {
    const { rows, deps } = await pushed();
    const r = await P.sendInvoice(INV, ADMIN, {}, deps);
    expect(r).toEqual({ status: 'sent', to: 'henry@example.com', sent_at: '2027-01-21T10:00:00.000Z' });
    const send = qb.state.calls.find((c) => c.method === 'POST')!;
    expect(send.path).toBe(`invoice/${rows[0].qbo_invoice_id}/send`);
    expect(send.query).toEqual({ sendTo: 'henry@example.com' });
    expect(rows[0]).toMatchObject({ status: 'sent', sent_at: '2027-01-21T10:00:00.000Z', qbo_sync_token: '1' });
    expect(logged.at(-1)).toMatchObject({ entity: 'Invoice.send', intuitTid: 'tid-42', actor: ADMIN });
  });

  it('only a pushed invoice can be sent; a second click sends nothing', async () => {
    const draft = setup();
    expect(await P.sendInvoice(INV, ADMIN, {}, draft.deps)).toMatchObject({ status: 'refused', code: 'not_pushed' });
    expect(qb.state.calls).toHaveLength(0);

    const { deps } = await pushed();
    await P.sendInvoice(INV, ADMIN, {}, deps);
    expect(await P.sendInvoice(INV, ADMIN, {}, deps)).toMatchObject({ status: 'refused', code: 'not_pushed' });
    expect(qb.state.calls.filter((c) => c.path.endsWith('/send'))).toHaveLength(1);
  });

  it('a totals mismatch must be confirmed before sending', async () => {
    qb.state.taxSkewPence = 1;
    const { deps } = await pushed();
    expect(await P.sendInvoice(INV, ADMIN, {}, deps)).toMatchObject({ status: 'refused', code: 'totals_mismatch' });
    expect(qb.state.calls).toHaveLength(0);
    expect(await P.sendInvoice(INV, ADMIN, { confirmMismatch: true }, deps)).toMatchObject({ status: 'sent' });
  });

  it('an invoice changed in QuickBooks since the push is returned as a conflict, and nothing is sent or overwritten', async () => {
    const { rows, deps } = await pushed();
    const doc = qb.state.docs.get(`Invoice:${rows[0].qbo_invoice_id}`)!;
    doc.SyncToken = '3';
    const r = await P.sendInvoice(INV, ADMIN, {}, deps);
    expect(r).toMatchObject({ status: 'conflict', qbo: { sync_token: '3' } });
    expect(qb.state.calls.filter((c) => c.method === 'POST')).toHaveLength(0);
    expect(rows[0]).toMatchObject({ status: 'pushed', qbo_sync_token: '0', sent_at: null });
    expect(await P.sendInvoice(INV, ADMIN, { confirmChanged: true }, deps)).toMatchObject({ status: 'sent' });
  });

  it('a stale SyncToken from QuickBooks while sending: re-fetched, returned as a conflict, the claim let go', async () => {
    const { rows, deps } = await pushed();
    qb.state.failNext = { path: /\/send$/, error: new FakeQboApiError('Stale Object Error', 400, 'tid-s', '5010') };
    const r = await P.sendInvoice(INV, ADMIN, {}, deps);
    expect(r).toMatchObject({ status: 'conflict', qbo: { sync_token: '0' } });
    expect(rows[0]).toMatchObject({ status: 'pushed', sent_at: null });
  });

  it('already emailed in QuickBooks: refused unless the admin confirms a second email', async () => {
    const { rows, deps } = await pushed();
    const doc = qb.state.docs.get(`Invoice:${rows[0].qbo_invoice_id}`)!;
    doc.EmailStatus = 'EmailSent';
    doc.BillEmail = { Address: 'henry@example.com' };
    const r = await P.sendInvoice(INV, ADMIN, {}, deps);
    expect(r).toMatchObject({ status: 'refused', http: 409, code: 'already_emailed' });
    expect((r as { message: string }).message).toContain('henry@example.com');
    expect(qb.state.calls.filter((c) => c.method === 'POST')).toHaveLength(0);
    expect(rows[0]).toMatchObject({ status: 'pushed', sent_at: null });
    expect(await P.sendInvoice(INV, ADMIN, { confirmResend: true }, deps)).toMatchObject({ status: 'sent' });
  });

  it('a send that times out keeps the claim; the next Send finds it emailed and sends nothing', async () => {
    const { rows, deps } = await pushed();
    const doc = qb.state.docs.get(`Invoice:${rows[0].qbo_invoice_id}`)!;
    // QuickBooks emailed it, but the answer never arrived.
    qb.state.failNext = { path: /\/send$/, error: new Error('The operation was aborted due to timeout') };
    const r1 = await P.sendInvoice(INV, ADMIN, {}, deps);
    doc.EmailStatus = 'EmailSent';
    expect(r1).toMatchObject({ status: 'error', http: 502 });
    expect((r1 as { message: string }).message).toMatch(/may already have emailed it/);
    expect(rows[0]).toMatchObject({ status: 'pushed', sent_at: '2027-01-21T10:00:00.000Z' });
    expect(logged.at(-1)).toMatchObject({ entity: 'Invoice.send', status: 'error' });

    // A click straight away: still held.
    expect(await P.sendInvoice(INV, ADMIN, {}, deps)).toMatchObject({ status: 'refused', code: 'sending' });
    // Once the claim is stale: QuickBooks is read first, and it says emailed, so nothing is sent.
    const later = { ...deps, now: () => new Date('2027-01-21T10:06:00Z') };
    expect(await P.sendInvoice(INV, ADMIN, {}, later)).toMatchObject({ status: 'refused', code: 'already_emailed' });
    expect(qb.state.calls.filter((c) => c.path.endsWith('/send'))).toHaveLength(1);
  });

  it('a send QuickBooks refused outright lets the claim go', async () => {
    const { rows, deps } = await pushed();
    qb.state.failNext = { path: /\/send$/, error: new FakeQboApiError('Invalid email', 400, 'tid-b', '6000') };
    expect(await P.sendInvoice(INV, ADMIN, {}, deps)).toMatchObject({ status: 'error', http: 502, intuitTid: 'tid-b' });
    expect(rows[0]).toMatchObject({ status: 'pushed', sent_at: null });
  });

  it('no email in HAP: refused', async () => {
    const p = project({ enquiry: { id: 'e', customer_ref: 'HX-0198', name: 'Henry Price', email: null, phone: null, postcode: null } });
    const s = setup(undefined, p);
    await P.pushInvoice(INV, ADMIN, s.deps);
    expect(await P.sendInvoice(INV, ADMIN, {}, s.deps)).toMatchObject({ status: 'refused', code: 'no_email' });
  });

  it('a send that crashed half-way does not hold the invoice for ever', async () => {
    const { rows, deps } = await pushed();
    rows[0].sent_at = '2027-01-21T09:00:00.000Z'; // an hour ago, never finished
    expect(await P.sendInvoice(INV, ADMIN, {}, deps)).toMatchObject({ status: 'sent' });
    rows[0].status = 'pushed';
    rows[0].sent_at = '2027-01-21T09:58:00.000Z'; // two minutes ago: still in progress
    expect(await P.sendInvoice(INV, ADMIN, {}, deps)).toMatchObject({ status: 'refused', code: 'sending' });
  });
});

describe('logs and responses carry no tokens or payloads', () => {
  it('the push log line has ids, a requestid and an intuit_tid only', async () => {
    const { deps } = setup();
    await P.pushInvoice(INV, ADMIN, deps);
    const last = JSON.stringify(logged.at(-1));
    expect(last).not.toContain('Line');
    expect(last).not.toContain('henry@example.com');
  });
});

