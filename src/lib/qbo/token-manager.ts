import { OAuthError, type TokenSet } from './oauth';

/**
 * Keeps the access token fresh. The rules (from the brief):
 *  - refresh BEFORE it expires, not after a 401;
 *  - Intuit rotates the refresh token, so the new one is saved every time;
 *  - only one function refreshes at a time (a lease on the connection row), and the token is re-read once the
 *    lease is held, so two serverless functions never use the same old refresh token;
 *  - on invalid_grant the connection is marked disconnected, admins are told, and nothing retries.
 * Everything outside this file (the database, Intuit, the clock) is passed in, so the rules are tested without them.
 */

export type StoredTokens = {
  status: 'connected' | 'disconnected' | 'error';
  accessToken: string | null;
  refreshToken: string | null;
  accessExpiresAt: Date | null;
  refreshExpiresAt: Date | null;
};

export type TokenStore = {
  read(): Promise<StoredTokens>;
  /** Atomically take the refresh lease. True if this caller now holds it. */
  claim(leaseSeconds: number): Promise<boolean>;
  release(): Promise<void>;
  save(t: { accessToken: string; refreshToken: string; accessExpiresAt: Date; refreshExpiresAt: Date }): Promise<void>;
  markDisconnected(reason: string): Promise<void>;
  recordError(message: string): Promise<void>;
  /** Tell the admins the connection dropped (the bell + push). */
  notifyDisconnected(reason: string): Promise<void>;
  log(entry: { status: 'ok' | 'error'; intuitTid: string | null; httpStatus?: number; error?: string }): Promise<void>;
};

export class NotConnectedError extends Error {
  constructor(message = 'QuickBooks is not connected') {
    super(message);
  }
}

export type Deps = {
  store: TokenStore;
  refresh: (refreshToken: string) => Promise<TokenSet>;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
};

/** Refresh when this little time is left. */
export const REFRESH_BEFORE_MS = 5 * 60_000;
const LEASE_SECONDS = 30;
const WAIT_STEP_MS = 250;
const WAIT_MAX_MS = 15_000;

const needsRefresh = (t: StoredTokens, now: number) => !t.accessToken || !t.accessExpiresAt || t.accessExpiresAt.getTime() - now < REFRESH_BEFORE_MS;

export function createTokenManager(deps: Deps) {
  const now = deps.now ?? Date.now;
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const { store } = deps;

  /** A valid access token, refreshing first if it is close to expiring. `force` refreshes even if it looks fine. */
  async function getAccessToken(opts: { force?: boolean } = {}): Promise<string> {
    const waitUntil = now() + WAIT_MAX_MS;
    for (;;) {
      let t = await store.read();
      if (t.status !== 'connected' || !t.refreshToken) throw new NotConnectedError();
      if (!opts.force && !needsRefresh(t, now())) return t.accessToken!;

      if (await store.claim(LEASE_SECONDS)) {
        try {
          // Re-read inside the lease: another function may have refreshed while we waited for it.
          t = await store.read();
          if (t.status !== 'connected' || !t.refreshToken) throw new NotConnectedError();
          if (!opts.force && !needsRefresh(t, now())) return t.accessToken!;

          let fresh: TokenSet;
          try {
            fresh = await deps.refresh(t.refreshToken);
          } catch (e) {
            if (e instanceof OAuthError) {
              await store.log({ status: 'error', intuitTid: e.intuitTid, httpStatus: e.status, error: e.code });
              if (e.isInvalidGrant) {
                await store.markDisconnected('QuickBooks refused the saved connection (invalid_grant). Reconnect QuickBooks.');
                await store.notifyDisconnected('QuickBooks has disconnected. Reconnect it in Finance › QuickBooks.');
                throw new NotConnectedError('QuickBooks has disconnected. Reconnect it in Finance › QuickBooks.');
              }
              await store.recordError(`Token refresh failed (${e.code})`);
              throw e;
            }
            await store.recordError('Token refresh failed (network)');
            throw e;
          }
          const at = now();
          await store.save({
            accessToken: fresh.accessToken,
            refreshToken: fresh.refreshToken, // the NEW refresh token, every time
            accessExpiresAt: new Date(at + fresh.expiresIn * 1000),
            refreshExpiresAt: new Date(at + fresh.refreshExpiresIn * 1000),
          });
          await store.log({ status: 'ok', intuitTid: fresh.intuitTid });
          return fresh.accessToken;
        } finally {
          await store.release();
        }
      }

      // Someone else is refreshing: wait for their result instead of refreshing too.
      if (now() >= waitUntil) throw new Error('Timed out waiting for another QuickBooks token refresh');
      await sleep(WAIT_STEP_MS);
      if (opts.force) opts = {}; // they just refreshed, so any token they saved is new enough
    }
  }

  return { getAccessToken };
}
