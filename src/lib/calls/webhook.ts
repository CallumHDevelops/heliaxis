import { timingSafeEqual } from 'node:crypto';

/**
 * Guarding the Rinkel webhook. Rinkel documents no signature, so: the source address must be one of
 * Rinkel's two, the URL carries a long random secret, and the payload is never trusted (the worker
 * fetches the call detail record from the API by its call id before using anything).
 */

export const RINKEL_IPS = ['82.199.77.220', '188.122.73.177'];

/** The caller's address on Vercel: x-vercel-forwarded-for and x-real-ip are set by Vercel itself. */
export function sourceIp(h: Headers): string | null {
  const v = h.get('x-vercel-forwarded-for') || h.get('x-real-ip') || h.get('x-forwarded-for') || '';
  return v.split(',')[0]?.trim() || null;
}

export function allowedIps(): string[] {
  const extra = (process.env.RINKEL_WEBHOOK_IPS || '').split(',').map((s) => s.trim()).filter(Boolean);
  return extra.length ? extra : RINKEL_IPS;
}

/** Constant-time compare; a missing or short configured secret never matches. */
export function secretMatches(given: string | null | undefined, expected: string | null | undefined): boolean {
  if (!given || !expected || expected.length < 24) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export type GuardResult = { ok: true; ip: string | null } | { ok: false; status: 401 | 403 | 503; reason: string };

export function guardWebhook(secret: string, headers: Headers, env: { secret?: string; ipCheck?: string } = {}): GuardResult {
  const expected = env.secret ?? process.env.RINKEL_WEBHOOK_SECRET;
  if (!expected) return { ok: false, status: 503, reason: 'not configured' };
  if (!secretMatches(secret, expected)) return { ok: false, status: 401, reason: 'bad secret' };
  const ip = sourceIp(headers);
  const check = (env.ipCheck ?? process.env.RINKEL_WEBHOOK_IP_CHECK ?? 'on') !== 'off';
  if (check && (!ip || !allowedIps().includes(ip))) return { ok: false, status: 403, reason: 'source address' };
  return { ok: true, ip };
}

export type RinkelEvent = {
  event: 'incomingCall' | 'outgoingCall' | 'callStart' | 'callEnd' | 'callInsights' | 'unknown';
  id: string | null;
  body: Record<string, unknown>;
};

/**
 * The payload as JSON or form-encoded (users[]=…). Which event it is comes from the URL's ?event=
 * (we subscribe each event with its own), falling back to the fields it carries.
 */
export function parseRinkelEvent(raw: string, contentType: string | null, eventHint: string | null): RinkelEvent {
  let body: Record<string, unknown> = {};
  if ((contentType || '').includes('application/x-www-form-urlencoded')) {
    const p = new URLSearchParams(raw);
    for (const [k, v] of p) {
      if (k.endsWith('[]')) {
        const key = k.slice(0, -2);
        body[key] = [...((body[key] as string[]) ?? []), v];
      } else body[k] = v;
    }
  } else {
    try {
      const j = JSON.parse(raw);
      if (j && typeof j === 'object' && !Array.isArray(j)) body = j;
    } catch {
      body = {};
    }
  }
  const known = ['incomingCall', 'outgoingCall', 'callStart', 'callEnd', 'callInsights'] as const;
  let event: RinkelEvent['event'] = (known as readonly string[]).includes(eventHint || '') ? (eventHint as RinkelEvent['event']) : 'unknown';
  if (event === 'unknown') {
    if ('cause' in body) event = 'callEnd';
    else if ('sentiment' in body || 'summary' in body) event = 'callInsights';
    else if ('answeredBy' in body) event = 'callStart';
  }
  const id = typeof body.id === 'string' && body.id.length <= 200 ? body.id : null;
  return { event, id, body };
}
