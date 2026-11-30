import { beforeEach, describe, expect, it, vi } from 'vitest';
import { randomBytes } from 'node:crypto';

const logged: Record<string, unknown>[] = [];
let tokenCalls: { force?: boolean }[] = [];

vi.mock('@/lib/qbo/store', () => ({
  dbTokenStore: {},
  getRealmId: async () => '9341458786495285',
  logSync: async (e: Record<string, unknown>) => { logged.push(e); },
  touchLastSync: async () => undefined,
}));
vi.mock('@/lib/qbo/token-manager', async (orig) => {
  const real = await orig<typeof import('@/lib/qbo/token-manager')>();
  return { ...real, createTokenManager: () => ({ getAccessToken: async (o: { force?: boolean } = {}) => { tokenCalls.push(o); return 'token-abc'; } }) };
});

process.env.QBO_TOKEN_KEY = randomBytes(32).toString('base64');
process.env.QBO_ENV = 'sandbox';

const json = (status: number, body: unknown, tid = 'tid-1') => new Response(JSON.stringify(body), { status, headers: { intuit_tid: tid, 'Content-Type': 'application/json' } });
const noSleep = async () => undefined;

describe('QuickBooks API client', () => {
  beforeEach(() => { logged.length = 0; tokenCalls = []; });

  it('always sends minorversion=75, the bearer token, and logs the intuit_tid with the right class', async () => {
    const { qboFetch } = await import('@/lib/qbo/client');
    const seen: { url: string; auth: string | null }[] = [];
    const fetchFn = (async (url: string, init: RequestInit) => { seen.push({ url, auth: new Headers(init.headers).get('Authorization') }); return json(200, { ok: true }); }) as unknown as typeof fetch;
    await qboFetch({ path: 'invoice/12', fetchFn });
    expect(seen[0].url).toContain('https://sandbox-quickbooks.api.intuit.com/v3/company/9341458786495285/invoice/12');
    expect(new URL(seen[0].url).searchParams.get('minorversion')).toBe('75');
    expect(seen[0].auth).toBe('Bearer token-abc');
    expect(logged[0]).toMatchObject({ status: 'ok', intuitTid: 'tid-1', callClass: 'CorePlus', direction: 'pull' });

    await qboFetch({ method: 'POST', path: 'invoice', body: { a: 1 }, requestId: 'hap-inv-1-v1', fetchFn });
    expect(new URL(seen[1].url).searchParams.get('requestid')).toBe('hap-inv-1-v1'); // idempotency: a retry never makes a second invoice
    expect(logged[1]).toMatchObject({ callClass: 'Core', direction: 'push', requestId: 'hap-inv-1-v1' });
    expect(typeof logged[1].payloadHash).toBe('string'); // a hash, never the payload
    expect(JSON.stringify(logged)).not.toContain('token-abc');
  });

  it('a query is CorePlus', async () => {
    const { qboQuery } = await import('@/lib/qbo/client');
    const fetchFn = (async () => json(200, { QueryResponse: {} })) as unknown as typeof fetch;
    await qboQuery('select * from Customer', { fetchFn });
    expect(logged[0]).toMatchObject({ callClass: 'CorePlus' });
  });

  it('backs off and retries on 429, then succeeds', async () => {
    const { qboFetch } = await import('@/lib/qbo/client');
    let n = 0;
    const waits: number[] = [];
    const fetchFn = (async () => (++n < 3 ? json(429, { Fault: { Error: [{ Message: 'Too many' }] } }) : json(200, { ok: 1 }))) as unknown as typeof fetch;
    await expect(qboFetch({ path: 'customer/1', fetchFn, sleep: async (ms) => { waits.push(ms); } })).resolves.toEqual({ ok: 1 });
    expect(n).toBe(3);
    expect(waits).toEqual([1000, 2000]);
  });

  it('a 401 refreshes once and retries once, never more', async () => {
    const { qboFetch, QboApiError } = await import('@/lib/qbo/client');
    let n = 0;
    const fetchFn = (async () => { n++; return json(401, { Fault: { Error: [{ Message: 'AuthenticationFailed' }] } }); }) as unknown as typeof fetch;
    await expect(qboFetch({ path: 'customer/1', fetchFn, sleep: noSleep })).rejects.toBeInstanceOf(QboApiError);
    expect(n).toBe(2);
    expect(tokenCalls.some((c) => c.force)).toBe(true);
  });

  it('a validation error is reported with QuickBooks’ own message and code, not retried', async () => {
    const { qboFetch } = await import('@/lib/qbo/client');
    let n = 0;
    const fetchFn = (async () => { n++; return json(400, { Fault: { Error: [{ Message: 'Business Validation Error', Detail: 'TaxCode is required', code: '6000' }] } }, 'tid-9'); }) as unknown as typeof fetch;
    await expect(qboFetch({ method: 'POST', path: 'invoice', body: {}, fetchFn, sleep: noSleep })).rejects.toMatchObject({ status: 400, intuitTid: 'tid-9', qboCode: '6000', message: 'Business Validation Error: TaxCode is required' });
    expect(n).toBe(1);
    expect(logged.at(-1)).toMatchObject({ status: 'error', httpStatus: 400 });
  });
});
