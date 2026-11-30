import 'server-only';

/**
 * QuickBooks Online settings, all from environment variables (Vercel). Nothing here is a secret by itself;
 * the secret and the key are read only by the two functions that need them and never logged or returned.
 */

/** Always sent on every API call, in the one place that builds the URL (client.ts). Versions below 75 are ignored. */
export const MINOR_VERSION = 75;

export type QboEnv = 'sandbox' | 'production';

export const qboEnv = (): QboEnv => (process.env.QBO_ENV === 'production' ? 'production' : 'sandbox');

export const apiBase = (env: QboEnv = qboEnv()) => (env === 'production' ? 'https://quickbooks.api.intuit.com' : 'https://sandbox-quickbooks.api.intuit.com');

/** Intuit's published OAuth endpoints. The live ones come from the discovery document (oauth.ts); these are the fallback. */
export const DISCOVERY_URL = {
  sandbox: 'https://developer.intuit.com/.well-known/openid_sandbox_configuration',
  production: 'https://developer.api.intuit.com/.well-known/openid_configuration',
} as const;
export const FALLBACK_ENDPOINTS = {
  authorization_endpoint: 'https://appcenter.intuit.com/connect/oauth2',
  token_endpoint: 'https://oauth.platform.intuit.com/oauth2/v1/tokens/bearer',
  revocation_endpoint: 'https://developer.api.intuit.com/v2/oauth2/tokens/revoke',
} as const;

export const SCOPE = 'com.intuit.quickbooks.accounting';

/** Names of the variables that are missing (never their values), for the settings page. */
export function missingEnv(): string[] {
  return ['QBO_CLIENT_ID', 'QBO_CLIENT_SECRET', 'QBO_REDIRECT_URI', 'QBO_TOKEN_KEY'].filter((k) => !process.env[k]);
}

export const redirectUri = () => process.env.QBO_REDIRECT_URI ?? '';
export const clientId = () => process.env.QBO_CLIENT_ID ?? '';
export const clientSecret = () => process.env.QBO_CLIENT_SECRET ?? '';

/** Whole days from now until an ISO time (negative once past). Kept here so pages don't call the clock themselves. */
export const daysUntil = (iso: string | null): number | null => (iso ? Math.floor((Date.parse(iso) - Date.now()) / 86_400_000) : null);
