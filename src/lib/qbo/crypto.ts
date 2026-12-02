import 'server-only';
import { createCipheriv, createDecipheriv, randomBytes, createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Tokens are encrypted before they reach the database (AES-256-GCM). The key is QBO_TOKEN_KEY in Vercel:
 * 32 random bytes, base64. Without it a copy of the database holds nothing usable. Format: v1.<iv>.<tag>.<data>.
 */
function key(): Buffer {
  const raw = process.env.QBO_TOKEN_KEY;
  if (!raw) throw new Error('QBO_TOKEN_KEY is not set');
  const k = Buffer.from(raw, 'base64');
  if (k.length !== 32) throw new Error('QBO_TOKEN_KEY must be 32 random bytes, base64 encoded');
  return k;
}

const b64u = (b: Buffer) => b.toString('base64url');
const unb64u = (s: string) => Buffer.from(s, 'base64url');

export function encryptSecret(plain: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key(), iv);
  const data = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return ['v1', b64u(iv), b64u(c.getAuthTag()), b64u(data)].join('.');
}

export function decryptSecret(enc: string): string {
  const [v, iv, tag, data] = enc.split('.');
  if (v !== 'v1' || !iv || !tag || !data) throw new Error('Unrecognised encrypted value');
  const d = createDecipheriv('aes-256-gcm', key(), unb64u(iv));
  d.setAuthTag(unb64u(tag));
  return Buffer.concat([d.update(unb64u(data)), d.final()]).toString('utf8');
}

/** The OAuth `state`: random, tied to the signed-in user and the time, signed so it can't be forged (CSRF check). */
export function makeState(userId: string, now = Date.now()): { state: string; cookie: string } {
  const nonce = randomBytes(16).toString('base64url');
  const body = `${nonce}.${userId}.${now}`;
  const sig = createHmac('sha256', key()).update(body).digest('base64url');
  return { state: nonce, cookie: `${body}.${sig}` };
}

/** True only if the cookie is ours, belongs to this user, is under 10 minutes old and matches the `state` Intuit sent back. */
export function checkState(state: string | null, cookie: string | undefined, userId: string, now = Date.now()): boolean {
  if (!state || !cookie) return false;
  const parts = cookie.split('.');
  if (parts.length !== 4) return false;
  const [nonce, uid, at, sig] = parts;
  const want = createHmac('sha256', key()).update(`${nonce}.${uid}.${at}`).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(want);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return false;
  if (uid !== userId || nonce !== state) return false;
  const age = now - Number(at);
  return Number.isFinite(age) && age >= 0 && age <= 10 * 60_000;
}
