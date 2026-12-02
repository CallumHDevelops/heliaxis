import 'server-only';
import { createHash } from 'node:crypto';
import { MINOR_VERSION, apiBase, qboEnv } from './config';
import { refreshTokens } from './oauth';
import { createTokenManager, NotConnectedError } from './token-manager';
import { dbTokenStore, getRealmId, logSync, touchLastSync, type CompanyCheck } from './store';

/**
 * The one place that talks to the QuickBooks API (everything else goes through qboFetch):
 *  - always sends minorversion=75;
 *  - logs every call to qbo_sync_log with its intuit_tid and its class (Core = creates/updates, free;
 *    CorePlus = reads, queries and reports, metered), with no tokens and no payloads;
 *  - backs off on 429; on a 401 refreshes once and retries once; never loops.
 */

export const tokens = createTokenManager({ store: dbTokenStore, refresh: (rt) => refreshTokens(rt) });

export class QboApiError extends Error {
  constructor(
    message: string,
    public status: number,
    public intuitTid: string | null,
    /** QuickBooks' own error code, e.g. 6000 (business validation) or 610 (object not found), when it gave one. */
    public qboCode: string | null = null,
  ) {
    super(message);
  }
}

export type CallOptions = {
  method?: 'GET' | 'POST';
  /** Path under /v3/company/<realm>, e.g. `invoice` or `query`. */
  path: string;
  query?: Record<string, string>;
  body?: unknown;
  /** Reads (GET, queries, reports) are CorePlus; creates and updates are Core. Default: by method. */
  callClass?: 'Core' | 'CorePlus';
  entity?: string;
  localId?: string;
  /** Idempotency: pass the same value on a retry and QuickBooks will not create a second record. */
  requestId?: string;
  actor?: string | null;
  /** For tests: a different fetch and a delay function. */
  fetchFn?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
};

const callClassFor = (o: CallOptions) => o.callClass ?? ((o.method ?? 'GET') === 'GET' ? 'CorePlus' : 'Core');

/** The URL, with minorversion on it. Exported so the rule is tested. */
export function buildUrl(realm: string, o: Pick<CallOptions, 'path' | 'query' | 'requestId'>): string {
  const u = new URL(`${apiBase()}/v3/company/${realm}/${o.path.replace(/^\//, '')}`);
  for (const [k, v] of Object.entries(o.query ?? {})) u.searchParams.set(k, v);
  u.searchParams.set('minorversion', String(MINOR_VERSION));
  if (o.requestId) u.searchParams.set('requestid', o.requestId);
  return u.toString();
}

/** A short message from a QuickBooks error body (never the body itself). */
export function describeFault(body: unknown): { message: string; code: string | null } {
  const fault = (body as { Fault?: { Error?: { Message?: string; Detail?: string; code?: string }[] } } | null)?.Fault;
  const e = fault?.Error?.[0];
  if (!e) return { message: 'QuickBooks returned an error', code: null };
  return { message: [e.Message, e.Detail].filter(Boolean).join(': ').slice(0, 300), code: e.code ?? null };
}

export async function qboFetch<T = unknown>(o: CallOptions): Promise<T> {
  const fetchFn = o.fetchFn ?? fetch;
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const realm = await getRealmId();
  if (!realm) throw new NotConnectedError();
  const url = buildUrl(realm, o);
  const payload = o.body === undefined ? undefined : JSON.stringify(o.body);
  const hash = payload ? createHash('sha256').update(payload).digest('hex') : null;
  const cls = callClassFor(o);

  let refreshed = false;
  let backoff = 0;
  for (let attempt = 0; attempt < 5; attempt++) {
    const token = await tokens.getAccessToken({ force: refreshed && attempt > 0 && backoff === 0 });
    const r = await fetchFn(url, {
      method: o.method ?? 'GET',
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', ...(payload ? { 'Content-Type': 'application/json' } : {}) },
      body: payload,
      cache: 'no-store',
      signal: AbortSignal.timeout(30000),
    });
    const tid = r.headers.get('intuit_tid');
    const base = { direction: (cls === 'Core' ? 'push' : 'pull') as 'push' | 'pull', entity: o.entity ?? o.path.split('/')[0], localId: o.localId, requestId: o.requestId, intuitTid: tid, callClass: cls, payloadHash: hash, actor: o.actor, httpStatus: r.status };

    if (r.ok) {
      const data = (await r.json().catch(() => ({}))) as T;
      await logSync({ ...base, status: 'ok' });
      void touchLastSync();
      return data;
    }

    const errBody = await r.json().catch(() => null);
    const fault = describeFault(errBody);
    await logSync({ ...base, status: 'error', error: `${r.status} ${fault.message}` });

    if (r.status === 401 && !refreshed) {
      refreshed = true; // the token was rejected: refresh once and try once more
      backoff = 0;
      continue;
    }
    if (r.status === 429 && attempt < 3) {
      backoff = Math.min(8000, 1000 * 2 ** attempt);
      await sleep(backoff);
      continue;
    }
    throw new QboApiError(fault.message, r.status, tid, fault.code);
  }
  throw new QboApiError('QuickBooks is busy (rate limited). Try again in a minute.', 429, null);
}

/** A QuickBooks query (SELECT …). CorePlus. */
export async function qboQuery<T = Record<string, unknown>>(sql: string, opts: Partial<CallOptions> = {}): Promise<{ QueryResponse: T }> {
  return qboFetch({ ...opts, path: 'query', query: { query: sql }, callClass: 'CorePlus' });
}

type Pref = Record<string, unknown>;
const bool = (v: unknown): boolean | null => (typeof v === 'boolean' ? v : null);

/**
 * Reads what Step 0 of the brief needs to know about the company: country, the first month of the financial year,
 * whether it charges VAT, whether class tracking is on (and per line), and whether multicurrency is on.
 * Reads only. Stores the result so the settings page can show it without another call.
 */
export async function companyCheck(actor?: string | null): Promise<CompanyCheck> {
  const realm = (await getRealmId()) ?? '';
  const info = await qboFetch<{ CompanyInfo?: Pref }>({ path: `companyinfo/${realm}`, entity: 'CompanyInfo', actor });
  const prefs = await qboFetch<{ Preferences?: Pref }>({ path: 'preferences', entity: 'Preferences', actor });
  const codes = await qboQuery<{ TaxCode?: unknown[] }>('select Id from TaxCode maxresults 200', { entity: 'TaxCode', actor }).catch(() => null);
  const ci = info.CompanyInfo ?? {};
  const p = prefs.Preferences ?? {};
  const acc = (p.AccountingInfoPrefs ?? {}) as Pref;
  const tax = (p.TaxPrefs ?? {}) as Pref;
  const cur = (p.CurrencyPrefs ?? {}) as Pref;
  const home = (cur.HomeCurrency ?? {}) as { value?: string };
  return {
    companyName: (ci.CompanyName as string) ?? null,
    country: (ci.Country as string) ?? null,
    fiscalYearStartMonth: (ci.FiscalYearStartMonth as string) ?? null,
    // On if QuickBooks tracks classes per transaction OR per line (either is class tracking being switched on).
    classTrackingOn: bool(acc.ClassTrackingPerTxn) === null && bool(acc.ClassTrackingPerTxnLine) === null ? null : bool(acc.ClassTrackingPerTxn) === true || bool(acc.ClassTrackingPerTxnLine) === true,
    classTrackingPerLine: bool(acc.ClassTrackingPerTxnLine),
    usingSalesTax: bool(tax.UsingSalesTax),
    vatRegistered: bool(tax.PartnerTaxEnabled) ?? bool(tax.UsingSalesTax),
    taxCodeCount: codes ? (codes.QueryResponse.TaxCode?.length ?? 0) : null,
    currency: home.value ?? null,
    multiCurrency: bool(cur.MultiCurrencyEnabled),
    checkedAt: new Date().toISOString(),
  };
}

export { qboEnv };
