import { beforeAll, describe, expect, it } from 'vitest';
import { randomBytes } from 'node:crypto';
import { createTokenManager, NotConnectedError, type StoredTokens, type TokenStore } from '@/lib/qbo/token-manager';
import { OAuthError, type TokenSet } from '@/lib/qbo/oauth';

const T0 = Date.parse('2026-11-30T12:00:00Z');
const min = (n: number) => n * 60_000;

/** An in-memory stand-in for the database row, with the same one-winner lease. */
function fakeStore(initial: Partial<StoredTokens> = {}) {
  const row: StoredTokens & { lease: boolean; lastError: string | null } = {
    status: 'connected', accessToken: 'access-1', refreshToken: 'refresh-1',
    accessExpiresAt: new Date(T0 + min(60)), refreshExpiresAt: new Date(T0 + 365 * 86_400_000),
    lease: false, lastError: null, ...initial,
  };
  const log: { status: string; error?: string }[] = [];
  const notified: string[] = [];
  const store: TokenStore = {
    read: async () => ({ ...row }),
    claim: async () => (row.status === 'connected' && !row.lease ? (row.lease = true) : false),
    release: async () => { row.lease = false; },
    save: async (t) => { Object.assign(row, t); },
    markDisconnected: async (r) => { row.status = 'disconnected'; row.lastError = r; row.accessToken = null; row.refreshToken = null; },
    recordError: async (m) => { row.lastError = m; },
    notifyDisconnected: async (r) => { notified.push(r); },
    log: async (e) => { log.push(e); },
  };
  return { row, store, log, notified };
}

const tokenSet = (n: number): TokenSet => ({ accessToken: `access-${n}`, refreshToken: `refresh-${n}`, expiresIn: 3600, refreshExpiresIn: 8_640_000, intuitTid: `tid-${n}` });

describe('QuickBooks token manager', () => {
  it('uses the saved token while it has more than 5 minutes left', async () => {
    const { store } = fakeStore();
    let calls = 0;
    const m = createTokenManager({ store, refresh: async () => { calls++; return tokenSet(2); }, now: () => T0 });
    expect(await m.getAccessToken()).toBe('access-1');
    expect(calls).toBe(0);
  });

  it('refreshes before it expires (not after a 401) and saves the ROTATED refresh token', async () => {
    const { store, row } = fakeStore({ accessExpiresAt: new Date(T0 + min(3)) });
    const seen: string[] = [];
    const m = createTokenManager({ store, refresh: async (rt) => { seen.push(rt); return tokenSet(2); }, now: () => T0 });
    expect(await m.getAccessToken()).toBe('access-2');
    expect(seen).toEqual(['refresh-1']);
    expect(row.refreshToken).toBe('refresh-2');
    expect(row.accessExpiresAt!.getTime()).toBe(T0 + 3600_000);
    expect(row.lease).toBe(false);
  });

  it('five functions asking at once cause exactly one refresh, and all get the new token', async () => {
    const { store, row } = fakeStore({ accessExpiresAt: new Date(T0 - 1000) });
    let calls = 0;
    const used: string[] = [];
    const m = createTokenManager({
      store,
      refresh: async (rt) => { calls++; used.push(rt); await new Promise((r) => setTimeout(r, 20)); return tokenSet(2); },
      now: () => T0,
      sleep: (ms) => new Promise((r) => setTimeout(r, Math.min(ms, 5))),
    });
    const got = await Promise.all([1, 2, 3, 4, 5].map(() => m.getAccessToken()));
    expect(got).toEqual(Array(5).fill('access-2'));
    expect(calls).toBe(1);
    expect(used).toEqual(['refresh-1']); // the old refresh token is never used twice
    expect(row.refreshToken).toBe('refresh-2');
  });

  it('invalid_grant disconnects cleanly, tells the admins once, and never retries', async () => {
    const { store, row, notified, log } = fakeStore({ accessExpiresAt: new Date(T0 - 1000) });
    let calls = 0;
    const m = createTokenManager({ store, refresh: async () => { calls++; throw new OAuthError('invalid_grant', 400, 'tid-x', 'refused'); }, now: () => T0 });
    await expect(m.getAccessToken()).rejects.toBeInstanceOf(NotConnectedError);
    expect(calls).toBe(1);
    expect(row.status).toBe('disconnected');
    expect(row.accessToken).toBeNull();
    expect(row.refreshToken).toBeNull();
    expect(notified).toHaveLength(1);
    expect(log[0]).toMatchObject({ status: 'error', error: 'invalid_grant' });
    // A later call does not try again: it just says it is disconnected.
    await expect(m.getAccessToken()).rejects.toBeInstanceOf(NotConnectedError);
    expect(calls).toBe(1);
    expect(notified).toHaveLength(1);
  });

  it('another kind of refresh failure keeps the connection, records the error, and does not loop', async () => {
    const { store, row } = fakeStore({ accessExpiresAt: new Date(T0 - 1000) });
    let calls = 0;
    const m = createTokenManager({ store, refresh: async () => { calls++; throw new OAuthError('http_500', 500, null, 'down'); }, now: () => T0 });
    await expect(m.getAccessToken()).rejects.toBeInstanceOf(OAuthError);
    expect(calls).toBe(1);
    expect(row.status).toBe('connected');
    expect(row.lastError).toContain('http_500');
    expect(row.lease).toBe(false);
  });

  it('refuses when not connected', async () => {
    const { store } = fakeStore({ status: 'disconnected', refreshToken: null, accessToken: null });
    const m = createTokenManager({ store, refresh: async () => tokenSet(2), now: () => T0 });
    await expect(m.getAccessToken()).rejects.toBeInstanceOf(NotConnectedError);
  });

  it('force refreshes a token that still looks fine', async () => {
    const { store } = fakeStore();
    let calls = 0;
    const m = createTokenManager({ store, refresh: async () => { calls++; return tokenSet(2); }, now: () => T0 });
    expect(await m.getAccessToken({ force: true })).toBe('access-2');
    expect(calls).toBe(1);
  });
});

describe('token encryption and the OAuth state', () => {
  let c: typeof import('@/lib/qbo/crypto');
  beforeAll(async () => {
    process.env.QBO_TOKEN_KEY = randomBytes(32).toString('base64');
    c = await import('@/lib/qbo/crypto');
  });

  it('round-trips, and never stores the plain text', () => {
    const enc = c.encryptSecret('refresh-token-value');
    expect(enc.startsWith('v1.')).toBe(true);
    expect(enc).not.toContain('refresh-token-value');
    expect(c.decryptSecret(enc)).toBe('refresh-token-value');
    expect(c.encryptSecret('refresh-token-value')).not.toBe(enc); // fresh IV each time
  });

  it('rejects a tampered value', () => {
    const parts = c.encryptSecret('abc').split('.');
    parts[3] = Buffer.from('tampered').toString('base64url');
    expect(() => c.decryptSecret(parts.join('.'))).toThrow();
  });

  it('accepts the state we issued, for the same user, once, within 10 minutes', () => {
    const { state, cookie } = c.makeState('user-1', T0);
    expect(c.checkState(state, cookie, 'user-1', T0 + min(5))).toBe(true);
    expect(c.checkState(state, cookie, 'user-2', T0 + min(5))).toBe(false); // another user's session
    expect(c.checkState(state, cookie, 'user-1', T0 + min(11))).toBe(false); // too old
    expect(c.checkState('other', cookie, 'user-1', T0 + min(1))).toBe(false); // Intuit sent something else (CSRF)
    expect(c.checkState(state, undefined, 'user-1', T0)).toBe(false);
    expect(c.checkState(null, cookie, 'user-1', T0)).toBe(false);
    expect(c.checkState(state, cookie.replace(/.$/, 'x'), 'user-1', T0)).toBe(false); // forged signature
  });
});
