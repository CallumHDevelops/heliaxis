import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createHmac } from 'node:crypto';

// ---- mocks: the database (an in-memory events table), the connection, QuickBooks and the payments applier ----
type EventRow = Record<string, unknown> & { event_id: string };
const table: EventRow[] = [];
const logged: Record<string, unknown>[] = [];
const afterTasks: (() => unknown)[] = [];
let realm: string | null = '9341458786495285';
let failStore = false;
let pendingLoads: { inIds: unknown[] | null }[] = [];

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({
    from: (name: string) => {
      if (name !== 'qbo_webhook_events') throw new Error(`unexpected table ${name}`);
      // Reading pending events: records which ids were asked for, and returns none (so no QuickBooks call follows).
      const load: { inIds: unknown[] | null } = { inIds: null };
      const chain = {
        is: () => chain,
        lt: () => chain,
        in: (_col: string, v: unknown[]) => { load.inIds = v; return chain; },
        order: () => chain,
        limit: async () => { pendingLoads.push(load); return { data: [], error: null }; },
      };
      return {
        select: () => chain,
        upsert: (rows: EventRow[], opts: { onConflict: string; ignoreDuplicates: boolean }) => ({
          select: async () => {
            if (failStore) return { data: null, error: { message: 'down' } };
            expect(opts).toEqual({ onConflict: 'event_id', ignoreDuplicates: true });
            const added = rows.filter((r) => !table.some((t) => t.event_id === r.event_id));
            table.push(...added);
            return { data: added.map((_, i) => ({ id: table.length - added.length + i + 1 })), error: null };
          },
        }),
      };
    },
  }),
}));
vi.mock('@/lib/qbo/store', () => ({
  getRealmId: async () => realm,
  logSync: async (e: Record<string, unknown>) => { logged.push(e); },
  notifyAdmins: async () => undefined,
}));
vi.mock('@/lib/qbo/client', () => {
  class QboApiError extends Error {
    constructor(message: string, public status: number, public intuitTid: string | null, public qboCode: string | null = null) { super(message); }
  }
  return { QboApiError, qboFetch: vi.fn() };
});
vi.mock('@/lib/qbo/payments-apply', async (orig) => ({ ...(await orig<typeof import('@/lib/qbo/payments-apply')>()), applyQboToInvoices: vi.fn(async () => null) }));
vi.mock('next/server', async (orig) => ({ ...(await orig<typeof import('next/server')>()), after: (fn: () => unknown) => { afterTasks.push(fn); } }));

import { contentTypeOk, forRealm, isNotFound, lastUpdated, parseCloudEvents, paymentInvoiceIds, processPendingEvents, readEventType, shouldLogRejection, shouldReplace, verifySignature, MAX_ATTEMPTS, REJECT_LOG_WINDOW_MS, type PendingEvent, type ProcessDeps } from '@/lib/qbo/webhooks';
import { QboApiError } from '@/lib/qbo/client';
import { NotConnectedError } from '@/lib/qbo/token-manager';
import { POST } from '@/app/api/qbo/webhook/route';

const SECRET = 'verifier-token-123';
const sign = (raw: string, secret = SECRET) => createHmac('sha256', secret).update(raw).digest('base64');

const event = (over: Record<string, unknown> = {}) => ({
  specversion: '1.0',
  id: 'evt-1',
  source: 'intuit.abc',
  type: 'qbo.payment.created.v1',
  datacontenttype: 'application/json',
  time: '2026-11-30T10:00:00.000Z',
  intuitentityid: '77',
  intuitaccountid: '9341458786495285',
  data: {},
  ...over,
});

const post = (body: string, headers: Record<string, string>) => POST(new Request('https://hap.test/api/qbo/webhook', { method: 'POST', body, headers }));

describe('webhook signature (pure)', () => {
  const raw = JSON.stringify([event()]);
  it('accepts base64(HMAC-SHA256(raw body, verifier))', () => {
    expect(verifySignature(raw, sign(raw), SECRET)).toBe(true);
    expect(verifySignature(raw, `  ${sign(raw)} `, SECRET)).toBe(true);
  });
  it('rejects a wrong signature, a signature for other bytes, a missing header and a missing secret', () => {
    expect(verifySignature(raw, sign(raw, 'other'), SECRET)).toBe(false);
    expect(verifySignature(raw + ' ', sign(raw), SECRET)).toBe(false); // the raw body, not re-serialised JSON
    expect(verifySignature(raw, null, SECRET)).toBe(false);
    expect(verifySignature(raw, '', SECRET)).toBe(false);
    expect(verifySignature(raw, 'not-base64-and-short', SECRET)).toBe(false);
    expect(verifySignature(raw, sign(raw), undefined)).toBe(false);
  });
  it('content types: CloudEvents and JSON only', () => {
    expect(contentTypeOk('application/cloudevents+json')).toBe(true);
    expect(contentTypeOk('application/cloudevents+json; charset=utf-8')).toBe(true);
    expect(contentTypeOk('application/cloudevents-batch+json')).toBe(true);
    expect(contentTypeOk('application/json')).toBe(true);
    expect(contentTypeOk('text/plain')).toBe(false);
    expect(contentTypeOk('application/x-www-form-urlencoded')).toBe(false);
    expect(contentTypeOk(null)).toBe(false);
  });
});

describe('parsing CloudEvents', () => {
  it('a single event', () => {
    const [e] = parseCloudEvents(JSON.stringify(event()));
    expect(e).toMatchObject({ event_id: 'evt-1', event_type: 'qbo.payment.created.v1', entity: 'Payment', operation: 'created', qbo_id: '77', realm_id: '9341458786495285', occurred_at: '2026-11-30T10:00:00.000Z' });
  });
  it('an array of events, of several entities', () => {
    const list = parseCloudEvents(JSON.stringify([event(), event({ id: 'evt-2', type: 'qbo.invoice.updated.v1', intuitentityid: '130' }), event({ id: 'evt-3', type: 'qbo.creditmemo.deleted.v1', intuitentityid: '5' }), event({ id: 'evt-4', type: 'qbo.billpayment.created.v1' })]));
    expect(list.map((e) => `${e.entity}:${e.operation}:${e.qbo_id}`)).toEqual(['Payment:created:77', 'Invoice:updated:130', 'CreditMemo:deleted:5', 'BillPayment:created:77']);
  });
  it('is tolerant: ids and realm from data, a missing id becomes a stable hash, junk entries are skipped', () => {
    const e = { type: 'qbo.customer.merged.v1', data: { id: 9, realmId: '42' } };
    const [a] = parseCloudEvents(JSON.stringify([e, 'junk', 3]));
    const [b] = parseCloudEvents(JSON.stringify(e));
    expect(a).toMatchObject({ entity: 'Customer', operation: 'merged', qbo_id: '9', realm_id: '42' });
    expect(a.event_id).toMatch(/^sha256:/);
    expect(a.event_id).toBe(b.event_id); // the same event sent twice is still a duplicate
  });
  it('reads the retired eventNotifications shape too', () => {
    const raw = JSON.stringify({ eventNotifications: [{ realmId: '42', dataChangeEvent: { entities: [{ name: 'Invoice', id: '3', operation: 'Update', lastUpdated: '2026-11-30T10:00:00Z' }] } }] });
    expect(parseCloudEvents(raw)[0]).toMatchObject({ entity: 'Invoice', operation: 'update', qbo_id: '3', realm_id: '42' });
  });
  it('event types', () => {
    expect(readEventType('qbo.payment.created.v1')).toEqual({ entity: 'Payment', operation: 'created' });
    expect(readEventType('qbo.estimate.updated.v1')).toEqual({ entity: 'estimate', operation: 'updated' });
    expect(readEventType('com.intuit.qbo.invoice.voided')).toEqual({ entity: 'Invoice', operation: 'voided' });
  });
  it('throws on a body that is not JSON', () => {
    expect(() => parseCloudEvents('not json')).toThrow();
  });
  it('keeps only events for the connected company', () => {
    const list = parseCloudEvents(JSON.stringify([event(), event({ id: 'x', intuitaccountid: '1' }), event({ id: 'y', intuitaccountid: undefined })]));
    const r = forRealm(list, '9341458786495285');
    expect(r.keep.map((e) => e.event_id)).toEqual(['evt-1', 'y']);
    expect(r.ignored).toBe(1);
    expect(forRealm(list, null)).toEqual({ keep: [], ignored: 3 });
  });
});

describe('POST /api/qbo/webhook', () => {
  beforeEach(() => {
    table.length = 0;
    logged.length = 0;
    afterTasks.length = 0;
    realm = '9341458786495285';
    failStore = false;
    pendingLoads = [];
    process.env.QBO_WEBHOOK_VERIFIER = SECRET;
  });

  it('the work after the response processes only the events this delivery stored, not older failed ones', async () => {
    const first = JSON.stringify([event({ id: 'old-1' })]);
    await post(first, { 'content-type': 'application/cloudevents+json', 'intuit-signature': sign(first) });
    const raw = JSON.stringify([event({ id: 'n1' }), event({ id: 'n2' })]);
    await post(raw, { 'content-type': 'application/cloudevents+json', 'intuit-signature': sign(raw) });
    await afterTasks[1]();
    expect(pendingLoads).toEqual([{ inIds: [2, 3] }]);
  });

  it('a flood of unsigned requests writes at most one sync-log row', async () => {
    const raw = JSON.stringify([event()]);
    for (let i = 0; i < 20; i++) {
      const r = await post(raw, { 'content-type': 'application/cloudevents+json', 'intuit-signature': sign(raw, `wrong-${i}`) });
      expect(r.status).toBe(401);
    }
    expect(logged.filter((l) => String(l.error).includes('intuit-signature')).length).toBeLessThanOrEqual(1);
  });

  it('refusal logging: once per reason per window', () => {
    const t = 1_000_000_000_000;
    expect(shouldLogRejection('reason-x', t)).toBe(true);
    expect(shouldLogRejection('reason-x', t + 1000)).toBe(false);
    expect(shouldLogRejection('reason-y', t + 1000)).toBe(true);
    expect(shouldLogRejection('reason-x', t + REJECT_LOG_WINDOW_MS)).toBe(true);
  });

  it('a valid signed delivery is stored and answered 200 at once; the work runs after the response', async () => {
    const raw = JSON.stringify([event(), event({ id: 'evt-2' })]);
    const r = await post(raw, { 'content-type': 'application/cloudevents+json', 'intuit-signature': sign(raw) });
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ ok: true });
    expect(table.map((t) => t.event_id)).toEqual(['evt-1', 'evt-2']);
    expect(table[0]).toMatchObject({ entity: 'Payment', qbo_id: '77', realm_id: '9341458786495285' });
    expect(afterTasks).toHaveLength(1);
  });

  it('a single event (not an array) is accepted', async () => {
    const raw = JSON.stringify(event());
    const r = await post(raw, { 'content-type': 'application/json', 'intuit-signature': sign(raw) });
    expect(r.status).toBe(200);
    expect(table).toHaveLength(1);
  });

  it('a bad signature is 401 and nothing is stored', async () => {
    const raw = JSON.stringify([event()]);
    const r = await post(raw, { 'content-type': 'application/cloudevents+json', 'intuit-signature': sign(raw, 'wrong') });
    expect(r.status).toBe(401);
    expect(table).toHaveLength(0);
    expect(afterTasks).toHaveLength(0);
  });

  it('a missing signature is 401', async () => {
    const r = await post(JSON.stringify([event()]), { 'content-type': 'application/cloudevents+json' });
    expect(r.status).toBe(401);
    expect(table).toHaveLength(0);
  });

  it('the wrong content type is 415', async () => {
    const raw = JSON.stringify([event()]);
    const r = await post(raw, { 'content-type': 'text/plain', 'intuit-signature': sign(raw) });
    expect(r.status).toBe(415);
    expect(table).toHaveLength(0);
  });

  it('with no verifier set, every delivery is refused (503) and logged, never accepted unsigned', async () => {
    delete process.env.QBO_WEBHOOK_VERIFIER;
    const raw = JSON.stringify([event()]);
    const r = await post(raw, { 'content-type': 'application/cloudevents+json', 'intuit-signature': sign(raw) });
    expect(r.status).toBe(503);
    expect(table).toHaveLength(0);
    expect(logged.some((l) => String(l.error).includes('QBO_WEBHOOK_VERIFIER'))).toBe(true);
  });

  it('a duplicate event is ignored, not processed again', async () => {
    const raw = JSON.stringify([event()]);
    const h = { 'content-type': 'application/cloudevents+json', 'intuit-signature': sign(raw) };
    expect((await post(raw, h)).status).toBe(200);
    expect((await post(raw, h)).status).toBe(200);
    expect(table).toHaveLength(1);
    expect(afterTasks).toHaveLength(1); // the second delivery added nothing, so nothing new to process
  });

  it('events for another company are ignored', async () => {
    const raw = JSON.stringify([event({ intuitaccountid: '111' })]);
    const r = await post(raw, { 'content-type': 'application/cloudevents+json', 'intuit-signature': sign(raw) });
    expect(r.status).toBe(200);
    expect(table).toHaveLength(0);
  });

  it('a signed body that is not JSON is 400; a storage failure is 500 so Intuit retries', async () => {
    const bad = 'nope';
    expect((await post(bad, { 'content-type': 'application/json', 'intuit-signature': sign(bad) })).status).toBe(400);
    failStore = true;
    const raw = JSON.stringify([event()]);
    expect((await post(raw, { 'content-type': 'application/json', 'intuit-signature': sign(raw) })).status).toBe(500);
  });

  it('never logs the body or the secret', async () => {
    const raw = JSON.stringify([event({ data: { secretish: 'customer-name' } })]);
    await post(raw, { 'content-type': 'application/json', 'intuit-signature': sign(raw) });
    const text = JSON.stringify(logged);
    expect(text).not.toContain('customer-name');
    expect(text).not.toContain(SECRET);
  });
});

describe('processing stored events', () => {
  const inv = (id: string, updated: string, balance = 0) => ({ Id: id, DocNumber: '1001', TxnDate: '2026-11-01', TotalAmt: 120, Balance: balance, CustomerRef: { value: '1' }, MetaData: { LastUpdatedTime: updated } });

  function fake(pending: PendingEvent[], fetchEntity: ProcessDeps['fetchEntity'], stored: Record<string, Record<string, unknown>> = {}) {
    const marks: { ids: number[]; ok: boolean; error: string | null; attempts: number[] }[] = [];
    const saved: string[] = [];
    const deleted: string[] = [];
    const applied: unknown[][] = [];
    let gaveUp = 0;
    const deps: ProcessDeps = {
      loadPending: async (_limit, ids) => (ids ? pending.filter((p) => ids.includes(p.id)) : pending),
      fetchEntity,
      storedDoc: async (e, id) => stored[`${e}:${id}`] ?? null,
      saveDoc: async (row) => { saved.push(`${row.entity}:${row.qbo_id}:${row.active}`); return 'saved'; },
      markDeleted: async (e, id) => { deleted.push(`${e}:${id}`); },
      markEvents: async (ids, o) => { marks.push({ ids, ok: o.ok, error: o.error, attempts: ids.map(o.attempts) }); },
      apply: async (docs) => { applied.push(docs); return null; },
      onGaveUp: async (n) => { gaveUp += n; },
    };
    return { deps, marks, saved, deleted, applied, gaveUp: () => gaveUp };
  }
  const ev = (id: number, entity: string | null, qbo_id: string | null, attempts = 0): PendingEvent => ({ id, event_id: `e${id}`, entity, qbo_id, attempts });

  it('reads each changed record once, however many events (in any order) mention it, then applies payments', async () => {
    const calls: string[] = [];
    const f = fake([ev(1, 'Invoice', '130'), ev(2, 'Payment', '77'), ev(3, 'Invoice', '130')], async (entity, id) => {
      calls.push(`${entity}/${id}`);
      return entity === 'Invoice' ? inv(id, '2026-11-30T10:00:00Z') : { Id: id, TxnDate: '2026-11-30', TotalAmt: 120, Line: [] };
    });
    const r = await processPendingEvents(50, f.deps);
    expect(calls).toEqual(['Invoice/130', 'Payment/77']);
    expect(f.saved).toEqual(['Invoice:130:true', 'Payment:77:true']);
    expect(f.marks).toEqual([
      { ids: [1, 3], ok: true, error: null, attempts: [1, 1] },
      { ids: [2], ok: true, error: null, attempts: [1] },
    ]);
    expect(f.applied).toHaveLength(1);
    expect(r).toMatchObject({ events: 3, records: 2, saved: 2, failed: 0 });
  });

  const payment = (id: string, invoices: string[]) => ({ Id: id, TxnDate: '2026-11-30', TotalAmt: 120, Line: invoices.map((i) => ({ Amount: 120, LinkedTxn: [{ TxnId: i, TxnType: 'Invoice' }] })), MetaData: { LastUpdatedTime: '2026-11-30T10:00:00Z' } });

  it('a payment change also re-reads the invoices it pays, so their balance is as fresh as the payment', async () => {
    const calls: string[] = [];
    const f = fake([ev(1, 'Payment', '77')], async (entity, id) => {
      calls.push(`${entity}/${id}`);
      return entity === 'Invoice' ? inv(id, '2026-11-30T10:00:01Z') : payment(id, ['130', '131']);
    });
    const r = await processPendingEvents(50, f.deps);
    expect(calls).toEqual(['Payment/77', 'Invoice/130', 'Invoice/131']);
    expect((f.applied[0] as { entity: string; qbo_id: string }[]).map((d) => `${d.entity}:${d.qbo_id}`)).toEqual(['Payment:77', 'Invoice:130', 'Invoice:131']);
    expect(r.records).toBe(3);
  });

  it('a payment moved to another invoice (or deleted) also re-reads the invoice it used to pay', async () => {
    const calls: string[] = [];
    const f = fake([ev(1, 'Payment', '77'), ev(2, 'Payment', '78'), ev(3, 'Invoice', '131')], async (entity, id) => {
      calls.push(`${entity}/${id}`);
      if (entity === 'Invoice') return inv(id, '2026-11-30T10:00:01Z');
      return id === '77' ? payment(id, ['131']) : null;
    }, { 'Payment:77': payment('77', ['130']), 'Payment:78': payment('78', ['140']) });
    await processPendingEvents(50, f.deps);
    // Each record once, even though invoice 131 is both an event and paid by payment 77.
    expect(calls).toEqual(['Payment/77', 'Invoice/130', 'Invoice/131', 'Payment/78', 'Invoice/140']);
  });

  it('a failure reading a paid invoice fails the payment event, so it is tried again', async () => {
    const f = fake([ev(1, 'Payment', '77')], async (entity, id) => {
      if (entity === 'Invoice') throw new QboApiError('Too many requests', 429, 'tid');
      return payment(id, ['130']);
    });
    const r = await processPendingEvents(50, f.deps);
    expect(r.failed).toBe(1);
    expect(f.marks).toEqual([{ ids: [1], ok: false, error: 'QuickBooks 429: Too many requests', attempts: [1] }]);
  });

  it('with ids: only those events are processed; an empty list does nothing', async () => {
    const calls: string[] = [];
    const f = fake([ev(1, 'Invoice', '1', 3), ev(2, 'Invoice', '2')], async (entity, id) => { calls.push(id); return inv(id, '2026-11-30T10:00:00Z'); });
    await processPendingEvents(50, f.deps, [2]);
    expect(calls).toEqual(['2']);
    expect(await processPendingEvents(50, f.deps, [])).toMatchObject({ events: 0 });
    expect(calls).toEqual(['2']);
  });

  it('reads the invoices a payment record pays', () => {
    expect(paymentInvoiceIds(payment('1', ['5', '6']))).toEqual(['5', '6']);
    expect(paymentInvoiceIds(null)).toEqual([]);
  });

  it('a record QuickBooks no longer has is marked inactive', async () => {
    const f = fake([ev(1, 'Payment', '9')], async () => null);
    const r = await processPendingEvents(50, f.deps);
    expect(f.deleted).toEqual(['Payment:9']);
    expect(r.deleted).toBe(1);
    expect(f.applied[0]).toMatchObject([{ entity: 'Payment', qbo_id: '9', active: false }]);
  });

  it('a voided invoice is saved as inactive', async () => {
    const f = fake([ev(1, 'Invoice', '5')], async () => ({ ...inv('5', '2026-11-30T10:00:00Z'), TotalAmt: 0, PrivateNote: 'Voided' }));
    await processPendingEvents(50, f.deps);
    expect(f.saved).toEqual(['Invoice:5:false']);
  });

  it('untracked entities and events without an id are marked done without a QuickBooks call', async () => {
    const fetchEntity = vi.fn(async () => null);
    const f = fake([ev(1, 'Estimate', '1'), ev(2, 'Invoice', null)], fetchEntity);
    const r = await processPendingEvents(50, f.deps);
    expect(fetchEntity).not.toHaveBeenCalled();
    expect(r.ignored).toBe(2);
    expect(f.marks[0]).toMatchObject({ ids: [1, 2], ok: true });
  });

  it('a failure records the attempt and the error; after the last attempt admins are told', async () => {
    const f = fake([ev(1, 'Invoice', '1', 0), ev(2, 'Invoice', '2', MAX_ATTEMPTS - 1)], async () => { throw new QboApiError('Service unavailable', 503, 'tid'); });
    const r = await processPendingEvents(50, f.deps);
    expect(r.failed).toBe(2);
    expect(f.marks[0]).toEqual({ ids: [1], ok: false, error: 'QuickBooks 503: Service unavailable', attempts: [1] });
    expect(f.marks[1].attempts).toEqual([MAX_ATTEMPTS]);
    expect(f.gaveUp()).toBe(1);
    expect(f.applied).toHaveLength(0);
  });

  it('not connected: stops and leaves the events for later without counting an attempt', async () => {
    const f = fake([ev(1, 'Invoice', '1')], async () => { throw new NotConnectedError(); });
    const r = await processPendingEvents(50, f.deps);
    expect(r.notConnected).toBe(true);
    expect(f.marks).toHaveLength(0);
  });

  it('nothing pending: nothing done', async () => {
    const f = fake([], async () => null);
    expect(await processPendingEvents(50, f.deps)).toMatchObject({ events: 0, applied: null });
  });

  it('an older copy never overwrites a newer one (out-of-order reads)', () => {
    const newer = inv('1', '2026-11-30T10:00:00Z');
    const older = inv('1', '2026-11-30T09:00:00Z');
    expect(shouldReplace(older, newer)).toBe(false);
    expect(shouldReplace(newer, older)).toBe(true);
    expect(shouldReplace(newer, newer)).toBe(true);
    expect(shouldReplace(newer, null)).toBe(true);
    expect(shouldReplace({ Id: '1' }, newer)).toBe(true); // no time to compare: QuickBooks' own copy wins
    expect(lastUpdated(newer)).toBe(Date.parse('2026-11-30T10:00:00Z'));
  });

  it('not found is HTTP 404 or QuickBooks code 610', () => {
    expect(isNotFound(new QboApiError('x', 400, null, '610'))).toBe(true);
    expect(isNotFound(new QboApiError('x', 404, null))).toBe(true);
    expect(isNotFound(new QboApiError('x', 400, null, '6000'))).toBe(false);
    expect(isNotFound(new Error('x'))).toBe(false);
  });
});
