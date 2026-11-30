import 'server-only';
import { DISCOVERY_URL, FALLBACK_ENDPOINTS, SCOPE, clientId, clientSecret, qboEnv, redirectUri } from './config';

/**
 * Intuit's OAuth 2.0 calls. Endpoints come from Intuit's discovery document (cached for a day) so they follow
 * any change; the published addresses in config.ts are the fallback if it can't be read.
 */

type Endpoints = { authorization_endpoint: string; token_endpoint: string; revocation_endpoint: string };
let cache: { at: number; ep: Endpoints } | null = null;

export async function endpoints(fetchFn: typeof fetch = fetch): Promise<Endpoints> {
  if (cache && Date.now() - cache.at < 24 * 3_600_000) return cache.ep;
  try {
    const r = await fetchFn(DISCOVERY_URL[qboEnv()], { cache: 'no-store', signal: AbortSignal.timeout(5000) });
    if (r.ok) {
      const d = (await r.json()) as Partial<Endpoints>;
      if (d.authorization_endpoint && d.token_endpoint && d.revocation_endpoint) {
        cache = { at: Date.now(), ep: { authorization_endpoint: d.authorization_endpoint, token_endpoint: d.token_endpoint, revocation_endpoint: d.revocation_endpoint } };
        return cache.ep;
      }
    }
  } catch {
    // fall through to the published addresses
  }
  return { ...FALLBACK_ENDPOINTS };
}

export async function authorizeUrl(state: string): Promise<string> {
  const ep = await endpoints();
  const u = new URL(ep.authorization_endpoint);
  u.searchParams.set('client_id', clientId());
  u.searchParams.set('scope', SCOPE);
  u.searchParams.set('redirect_uri', redirectUri());
  u.searchParams.set('response_type', 'code');
  u.searchParams.set('state', state);
  return u.toString();
}

export type TokenSet = {
  accessToken: string;
  refreshToken: string;
  /** Seconds until the access token stops working (about 3600). */
  expiresIn: number;
  /** Seconds until the refresh token stops working (hard limit, five years). */
  refreshExpiresIn: number;
  intuitTid: string | null;
};

/** Why a token call failed. `invalid_grant` means the connection is over and the admin must reconnect. */
export class OAuthError extends Error {
  constructor(
    public code: string,
    public status: number,
    public intuitTid: string | null,
    message: string,
  ) {
    super(message);
  }
  get isInvalidGrant() {
    return this.code === 'invalid_grant';
  }
}

const basic = () => `Basic ${Buffer.from(`${clientId()}:${clientSecret()}`).toString('base64')}`;

async function tokenCall(body: URLSearchParams, fetchFn: typeof fetch): Promise<TokenSet> {
  const ep = await endpoints(fetchFn);
  const r = await fetchFn(ep.token_endpoint, {
    method: 'POST',
    headers: { Authorization: basic(), Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
    cache: 'no-store',
    signal: AbortSignal.timeout(15000),
  });
  const tid = r.headers.get('intuit_tid');
  const d = (await r.json().catch(() => ({}))) as Record<string, unknown>;
  if (!r.ok || typeof d.access_token !== 'string' || typeof d.refresh_token !== 'string') {
    // The message is Intuit's error code only: never the request, the tokens or the secret.
    const code = typeof d.error === 'string' ? d.error : `http_${r.status}`;
    throw new OAuthError(code, r.status, tid, `QuickBooks refused the request (${code})`);
  }
  return {
    accessToken: d.access_token,
    refreshToken: d.refresh_token,
    expiresIn: Number(d.expires_in) || 3600,
    refreshExpiresIn: Number(d.x_refresh_token_expires_in) || 100 * 24 * 3600,
    intuitTid: tid,
  };
}

export const exchangeCode = (code: string, fetchFn: typeof fetch = fetch) =>
  tokenCall(new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: redirectUri() }), fetchFn);

export const refreshTokens = (refreshToken: string, fetchFn: typeof fetch = fetch) =>
  tokenCall(new URLSearchParams({ grant_type: 'refresh_token', refresh_token: refreshToken }), fetchFn);

/** Tell Intuit to forget the connection. Best effort: our side is cleared whatever happens. */
export async function revokeToken(token: string, fetchFn: typeof fetch = fetch): Promise<boolean> {
  try {
    const ep = await endpoints(fetchFn);
    const r = await fetchFn(ep.revocation_endpoint, {
      method: 'POST',
      headers: { Authorization: basic(), Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({ token }),
      cache: 'no-store',
      signal: AbortSignal.timeout(10000),
    });
    return r.ok;
  } catch {
    return false;
  }
}
