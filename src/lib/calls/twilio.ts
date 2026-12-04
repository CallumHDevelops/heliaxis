import { createHmac, timingSafeEqual } from 'node:crypto';
import { toE164 } from './phone';

/**
 * Our own dialler, on Twilio: the browser (or the staff app) calls through Twilio's Voice SDK, so nothing rings your mobile first.
 * No Twilio library needed: the access token is a signed JWT and the webhook check is an HMAC, both done here.
 *
 * Setup (Twilio console), then these environment variables:
 *   TWILIO_ACCOUNT_SID      the account
 *   TWILIO_API_KEY_SID      an API key (SK…) and its secret, for signing tokens
 *   TWILIO_API_KEY_SECRET
 *   TWILIO_AUTH_TOKEN       checks that a webhook really came from Twilio, and downloads recordings
 *   TWILIO_TWIML_APP_SID    a TwiML App (AP…) whose Voice URL is https://<site>/api/calls/dial/voice
 *   TWILIO_CALLER_ID        the number customers see: a Twilio number, or one verified as a caller ID (E.164)
 */

export const twilioConfigured = () =>
  !!(process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_API_KEY_SID && process.env.TWILIO_API_KEY_SECRET && process.env.TWILIO_AUTH_TOKEN && process.env.TWILIO_TWIML_APP_SID && process.env.TWILIO_CALLER_ID);

const b64url = (b: Buffer | string) => Buffer.from(b).toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');

/** A short-lived token that lets one signed-in person place calls (and nothing else: no incoming calls). */
export function accessToken(identity: string, params: Record<string, string>, opts: { ttlS?: number; now?: number } = {}): string {
  const account = process.env.TWILIO_ACCOUNT_SID!;
  const keySid = process.env.TWILIO_API_KEY_SID!;
  const secret = process.env.TWILIO_API_KEY_SECRET!;
  const now = Math.floor((opts.now ?? Date.now()) / 1000);
  const header = { alg: 'HS256', typ: 'JWT', cty: 'twilio-fpa;v=1' };
  const payload = {
    jti: `${keySid}-${now}`,
    iss: keySid,
    sub: account,
    iat: now,
    exp: now + (opts.ttlS ?? 3600),
    grants: { identity, voice: { incoming: { allow: false }, outgoing: { application_sid: process.env.TWILIO_TWIML_APP_SID!, params } } },
  };
  const body = `${b64url(JSON.stringify(header))}.${b64url(JSON.stringify(payload))}`;
  return `${body}.${b64url(createHmac('sha256', secret).update(body).digest())}`;
}

/** Twilio signs every webhook: HMAC-SHA1 of the full URL plus each posted field (sorted) as name+value, with the auth token. */
export function twilioSignature(url: string, params: Record<string, string>, authToken: string): string {
  const data = url + Object.keys(params).sort().map((k) => k + params[k]).join('');
  return createHmac('sha1', authToken).update(data).digest('base64');
}

export function validSignature(url: string, params: Record<string, string>, given: string | null, authToken = process.env.TWILIO_AUTH_TOKEN): boolean {
  if (!given || !authToken) return false;
  const want = Buffer.from(twilioSignature(url, params, authToken));
  const got = Buffer.from(given);
  return want.length === got.length && timingSafeEqual(want, got);
}

/** The number a call may go to, in E.164, or why not. Premium-rate and "personal" numbers are never dialled from here. */
export function dialTarget(raw: string | null | undefined): { ok: true; e164: string } | { ok: false; why: string } {
  const e = toE164(raw);
  if (!e) return { ok: false, why: 'That is not a phone number I can call.' };
  if (/^\+449/.test(e) || /^\+4470/.test(e) || /^\+4487/.test(e)) return { ok: false, why: 'Premium-rate and special numbers are not dialled from here.' };
  return { ok: true, e164: e };
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** What Twilio does when the browser connects: ring the customer, record both sides, and tell us when the recording is ready. */
export function dialTwiml(o: { to: string; callerId: string; recordedUrl: string }): string {
  return `<?xml version="1.0" encoding="UTF-8"?><Response><Dial callerId="${esc(o.callerId)}" answerOnBridge="true" record="record-from-answer-dual" recordingStatusCallback="${esc(o.recordedUrl)}" recordingStatusCallbackEvent="completed"><Number>${esc(o.to)}</Number></Dial></Response>`;
}

export const rejectTwiml = (say: string) => `<?xml version="1.0" encoding="UTF-8"?><Response><Say language="en-GB">${esc(say)}</Say><Hangup/></Response>`;
