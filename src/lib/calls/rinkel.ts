import 'server-only';

/**
 * The Rinkel API (beta: https://developers.rinkel.com, changelog https://feedback.rinkel.com/changelog).
 * Checked against the docs on 3 Dec 2026; field names below are theirs.
 *
 * - Auth: `Authorization: Bearer <RINKEL_API_KEY>`. The key has account-admin access: server only.
 * - 60 requests in any 60 seconds per key, across every endpoint. A 429 has no Retry-After and still
 *   counts, so: a client-side limiter (kept under the cap) and exponential backoff with jitter.
 */

export const RINKEL_BASE = 'https://api.rinkel.com/v1';

export type RinkelUser = { id: string; fullName?: string; firstName?: string; lastName?: string; email?: string; phoneNumber?: { e164?: string | null } | null };

export type RinkelCdr = {
  id: string;
  callId: string;
  date: string;
  direction: 'inbound' | 'outbound';
  externalNumber: { anonymous: boolean; localized: string | null; e164: string | null; isOnClientBlacklist?: boolean; isOnGlobalBlacklist?: boolean } | null;
  internalNumber: { id: string | null; label: string | null; number: string; localizedNumber: string } | null;
  duration: number;
  status: 'MISSED' | 'ANSWERED' | 'VOICEMAIL';
  missedReason: 'NO_ANSWER' | 'BLOCKED' | 'OUTSIDE_BUSINESS_HOURS' | null;
  user: RinkelUser | null;
  users: RinkelUser[];
  voicemail: { id: string; duration: number; availableUntil: string; playUrl: string } | null;
  callRecording: { id: string; availableUntil: string; playUrl: string } | null;
  insights?: { status?: string; summary?: string | null; sentiment?: string | null; topics?: string[] | null } | null;
};

export type RinkelList<T> = { data: T[]; meta?: { pagination?: { totalItems: number; totalPages: number; currentPage: number; perPage: number } } };

export class RinkelError extends Error {
  constructor(
    message: string,
    public status: number
  ) {
    super(message);
  }
}

export const rinkelConfigured = () => !!process.env.RINKEL_API_KEY;

/* ── A sliding-window limiter, per server instance (kept at 50 to leave room for other instances) ── */
const WINDOW_MS = 60_000;
const LIMIT = Number(process.env.RINKEL_RATE_LIMIT || 50);
const sent: number[] = [];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function takeSlot() {
  for (;;) {
    const now = Date.now();
    while (sent.length && now - sent[0] > WINDOW_MS) sent.shift();
    if (sent.length < LIMIT) {
      sent.push(now);
      return;
    }
    await sleep(WINDOW_MS - (now - sent[0]) + 50);
  }
}

/** Exponential backoff with full jitter: 2s, 4s, 8s… capped at 30s. Exported for tests. */
export const backoffMs = (attempt: number, rand = Math.random) => Math.round(rand() * Math.min(30_000, 2000 * 2 ** attempt));

type Opts = { method?: string; body?: unknown; query?: Record<string, string | number | boolean | string[] | undefined>; retries?: number; fetchImpl?: typeof fetch };

export async function rinkel<T>(path: string, opts: Opts = {}): Promise<T> {
  const key = process.env.RINKEL_API_KEY;
  if (!key) throw new RinkelError('RINKEL_API_KEY is not set', 0);
  const url = new URL(RINKEL_BASE + path);
  for (const [k, v] of Object.entries(opts.query ?? {})) {
    if (v === undefined) continue;
    if (Array.isArray(v)) v.forEach((x) => url.searchParams.append(k, x));
    else url.searchParams.set(k, String(v));
  }
  const retries = opts.retries ?? 4;
  const f = opts.fetchImpl ?? fetch;
  for (let attempt = 0; ; attempt++) {
    await takeSlot();
    const res = await f(url, {
      method: opts.method ?? 'GET',
      headers: { Authorization: `Bearer ${key}`, Accept: 'application/json', ...(opts.body ? { 'Content-Type': 'application/json' } : {}) },
      body: opts.body ? JSON.stringify(opts.body) : undefined,
      cache: 'no-store',
    });
    if (res.ok) return (res.status === 204 ? null : await res.json()) as T;
    const retryable = res.status === 429 || res.status >= 500;
    if (!retryable || attempt >= retries) {
      // The body can hold personal data (numbers); keep only a short, plain reason.
      const text = (await res.text().catch(() => '')).slice(0, 200).replace(/\+?\d[\d\s]{6,}/g, '[number]');
      throw new RinkelError(`Rinkel ${res.status} on ${opts.method ?? 'GET'} ${path.replace(/\/[^/]{12,}/g, '/…')}: ${text}`, res.status);
    }
    await sleep(backoffMs(attempt + 1));
  }
}

export const getCdrByCallId = (callId: string) => rinkel<{ data: RinkelCdr }>(`/call-detail-records/by-call-id/${encodeURIComponent(callId)}`, { query: { includeDetails: true } }).then((r) => r.data);

/** CDRs between two moments (Unix seconds, inclusive), oldest first, every page. */
export async function listCdrs(startSec: number, endSec: number, maxPages = 20): Promise<RinkelCdr[]> {
  const out: RinkelCdr[] = [];
  for (let page = 1; page <= maxPages; page++) {
    const r = await rinkel<RinkelList<RinkelCdr>>('/call-detail-records', {
      query: { startDate: startSec, endDate: endSec, page, perPage: 50, sort: 'date', sortOrder: 'ASC' },
    });
    out.push(...(r.data ?? []));
    const pages = r.meta?.pagination?.totalPages ?? 1;
    if (page >= pages || !r.data?.length) break;
  }
  return out;
}

/** A temporary (3 hour) URL to the audio: call recordings and voicemails. */
export async function audioUrl(kind: 'call-recording' | 'voicemail', id: string): Promise<string> {
  const path = kind === 'voicemail' ? `/voicemails/${encodeURIComponent(id)}/stream` : `/call-recordings/${encodeURIComponent(id)}/stream`;
  const r = await rinkel<{ data: { url: string } }>(path);
  return r.data.url;
}

export const listUsers = () => rinkel<{ data: RinkelUser[] }>('/users').then((r) => r.data ?? []);
export const listNumbers = () => rinkel<{ data: { id: string; label: string | null; number: string }[] }>('/numbers').then((r) => r.data ?? []);

/** Note on a call: takes the CDR's own id, not the network callId. */
export const addNote = (cdrId: string, content: string) =>
  rinkel<{ data: { id: string } }>(`/call-detail-records/${encodeURIComponent(cdrId)}/note`, { method: 'PUT', body: { content } }).then((r) => r.data);
export const updateNote = (cdrId: string, noteId: string, content: string) =>
  rinkel<unknown>(`/call-detail-records/${encodeURIComponent(cdrId)}/note/${encodeURIComponent(noteId)}`, { method: 'PATCH', body: { content } });

export type WebhookEvent = 'incomingCall' | 'outgoingCall' | 'callStart' | 'callEnd' | 'callInsights';
export const listWebhooks = () => rinkel<{ data: { url: string; event: WebhookEvent; active: boolean; contentType: string }[] }>('/webhooks').then((r) => r.data ?? []);
export const subscribeWebhook = (event: WebhookEvent, url: string) =>
  rinkel<unknown>(`/webhooks/${event}`, { method: 'POST', body: { url, contentType: 'application/json', active: true, description: 'Heliaxis CRM' } });
export const updateWebhook = (event: WebhookEvent, url: string) =>
  rinkel<unknown>(`/webhooks/${event}`, { method: 'PUT', body: { url, contentType: 'application/json', active: true, description: 'Heliaxis CRM' } });
