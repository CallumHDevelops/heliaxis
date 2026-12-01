import 'server-only';
import { createAdminClient } from '@/lib/supabase/admin';
import { notify } from '@/lib/notify';
import { decryptSecret, encryptSecret } from './crypto';
import type { StoredTokens, TokenStore } from './token-manager';

/** The database side of the token manager: one row in qbo_connection (supabase/qbo.sql), tokens encrypted. */

const db = () => createAdminClient();

export type SyncLogEntry = {
  direction: 'auth' | 'pull' | 'push';
  entity?: string | null;
  localId?: string | null;
  qboId?: string | null;
  requestId?: string | null;
  intuitTid?: string | null;
  callClass: 'Core' | 'CorePlus' | 'Auth';
  status: 'ok' | 'error';
  httpStatus?: number | null;
  error?: string | null;
  payloadHash?: string | null;
  actor?: string | null;
};

/** Never throws: a failed log write must not stop the work. The error text is trimmed: no payloads, no tokens. */
export async function logSync(e: SyncLogEntry) {
  try {
    await db().from('qbo_sync_log').insert({
      direction: e.direction,
      entity: e.entity ?? null,
      local_id: e.localId ?? null,
      qbo_id: e.qboId ?? null,
      request_id: e.requestId ?? null,
      intuit_tid: e.intuitTid ?? null,
      call_class: e.callClass,
      status: e.status,
      http_status: e.httpStatus ?? null,
      error: e.error ? e.error.slice(0, 300) : null,
      payload_hash: e.payloadHash ?? null,
      actor: e.actor ?? null,
    });
  } catch {
    // best effort
  }
}

export type Connection = {
  realmId: string | null;
  companyName: string | null;
  environment: string | null;
  status: 'connected' | 'disconnected' | 'error';
  accessExpiresAt: string | null;
  refreshExpiresAt: string | null;
  connectedAt: string | null;
  connectedBy: string | null;
  lastSyncAt: string | null;
  lastError: string | null;
  companyCheck: CompanyCheck | null;
  companyCheckAt: string | null;
};

/** What the company check reads from QuickBooks (client.ts → companyCheck). */
export type CompanyCheck = {
  companyName: string | null;
  country: string | null;
  /** 1 = January … 12 = December, as QuickBooks holds it (CompanyInfo.FiscalYearStartMonth is a month name). */
  fiscalYearStartMonth: string | null;
  /** True/false as QuickBooks says; null if it did not say. */
  classTrackingOn: boolean | null;
  classTrackingPerLine: boolean | null;
  /** UK VAT: QuickBooks' own flag that the company charges tax (TaxPrefs.UsingSalesTax / PartnerTaxEnabled). */
  usingSalesTax: boolean | null;
  vatRegistered: boolean | null;
  taxCodeCount: number | null;
  currency: string | null;
  multiCurrency: boolean | null;
  checkedAt: string;
};

/** What the settings page may show: no tokens, ever. */
export async function getConnection(): Promise<Connection> {
  const { data } = await db()
    .from('qbo_connection')
    .select('realm_id, company_name, environment, status, access_expires_at, refresh_expires_at, connected_at, connected_by, last_sync_at, last_error, company_check, company_check_at')
    .eq('id', 1)
    .maybeSingle();
  const r = (data ?? {}) as Record<string, unknown>;
  return {
    realmId: (r.realm_id as string) ?? null,
    companyName: (r.company_name as string) ?? null,
    environment: (r.environment as string) ?? null,
    status: ((r.status as Connection['status']) ?? 'disconnected'),
    accessExpiresAt: (r.access_expires_at as string) ?? null,
    refreshExpiresAt: (r.refresh_expires_at as string) ?? null,
    connectedAt: (r.connected_at as string) ?? null,
    connectedBy: (r.connected_by as string) ?? null,
    lastSyncAt: (r.last_sync_at as string) ?? null,
    lastError: (r.last_error as string) ?? null,
    companyCheck: (r.company_check as CompanyCheck) ?? null,
    companyCheckAt: (r.company_check_at as string) ?? null,
  };
}

export async function getRealmId(): Promise<string | null> {
  const { data } = await db().from('qbo_connection').select('realm_id').eq('id', 1).maybeSingle();
  return ((data as { realm_id?: string } | null)?.realm_id as string) ?? null;
}

/** Called once, by the OAuth callback, after a successful code exchange. Replaces any earlier connection. */
export async function saveNewConnection(c: {
  realmId: string;
  environment: string;
  accessToken: string;
  refreshToken: string;
  accessExpiresAt: Date;
  refreshExpiresAt: Date;
  connectedBy: string;
}) {
  const { error } = await db()
    .from('qbo_connection')
    .update({
      realm_id: c.realmId,
      environment: c.environment,
      access_token_enc: encryptSecret(c.accessToken),
      refresh_token_enc: encryptSecret(c.refreshToken),
      access_expires_at: c.accessExpiresAt.toISOString(),
      refresh_expires_at: c.refreshExpiresAt.toISOString(),
      status: 'connected',
      connected_by: c.connectedBy,
      connected_at: new Date().toISOString(),
      last_error: null,
      refresh_lease_until: null,
      expiry_warned_at: null,
      updated_at: new Date().toISOString(),
    })
    .eq('id', 1);
  if (error) throw new Error('Could not save the QuickBooks connection');
}

export async function saveCompanyCheck(check: CompanyCheck) {
  await db()
    .from('qbo_connection')
    .update({ company_name: check.companyName, company_check: check, company_check_at: check.checkedAt, updated_at: new Date().toISOString() })
    .eq('id', 1);
}

export async function touchLastSync() {
  await db().from('qbo_connection').update({ last_sync_at: new Date().toISOString() }).eq('id', 1);
}

/** Disconnect: tokens wiped, status set. Used by the Disconnect button and by invalid_grant. */
export async function clearConnection(reason: string | null) {
  await db()
    .from('qbo_connection')
    .update({
      access_token_enc: null,
      refresh_token_enc: null,
      access_expires_at: null,
      refresh_expires_at: null,
      status: 'disconnected',
      last_error: reason,
      refresh_lease_until: null,
      updated_at: new Date().toISOString(),
    })
    .eq('id', 1);
}

/** The refresh token, decrypted, for the revoke call only. */
export async function readRefreshToken(): Promise<string | null> {
  const { data } = await db().from('qbo_connection').select('refresh_token_enc').eq('id', 1).maybeSingle();
  const enc = (data as { refresh_token_enc?: string } | null)?.refresh_token_enc;
  try {
    return enc ? decryptSecret(enc) : null;
  } catch {
    return null;
  }
}

export async function notifyAdmins(title: string, body: string, kind = 'qbo') {
  try {
    const { data } = await db().from('profiles').select('id').eq('role', 'admin').eq('status', 'approved');
    for (const p of (data ?? []) as { id: string }[]) {
      await notify({ userId: p.id, kind, title, body, href: '/admin/finance/quickbooks', tag: 'qbo-connection' }).catch(() => null);
    }
  } catch {
    // best effort
  }
}

/** The token manager's store, on the real database. */
export const dbTokenStore: TokenStore = {
  async read(): Promise<StoredTokens> {
    const { data } = await db()
      .from('qbo_connection')
      .select('status, access_token_enc, refresh_token_enc, access_expires_at, refresh_expires_at')
      .eq('id', 1)
      .maybeSingle();
    const r = (data ?? {}) as Record<string, string | null>;
    const dec = (s: string | null | undefined) => {
      try {
        return s ? decryptSecret(s) : null;
      } catch {
        return null; // a key that no longer fits: treated as no token, so the admin reconnects
      }
    };
    return {
      status: (r.status as StoredTokens['status']) ?? 'disconnected',
      accessToken: dec(r.access_token_enc),
      refreshToken: dec(r.refresh_token_enc),
      accessExpiresAt: r.access_expires_at ? new Date(r.access_expires_at) : null,
      refreshExpiresAt: r.refresh_expires_at ? new Date(r.refresh_expires_at) : null,
    };
  },
  async claim(leaseSeconds) {
    const { data, error } = await db().rpc('qbo_claim_refresh', { p_lease_seconds: leaseSeconds });
    return !error && data === true;
  },
  async release() {
    await db().rpc('qbo_release_refresh');
  },
  async save(t) {
    await db()
      .from('qbo_connection')
      .update({
        access_token_enc: encryptSecret(t.accessToken),
        refresh_token_enc: encryptSecret(t.refreshToken),
        access_expires_at: t.accessExpiresAt.toISOString(),
        refresh_expires_at: t.refreshExpiresAt.toISOString(),
        last_error: null,
        updated_at: new Date().toISOString(),
      })
      .eq('id', 1);
  },
  async markDisconnected(reason) {
    await clearConnection(reason);
  },
  async recordError(message) {
    await db().from('qbo_connection').update({ last_error: message }).eq('id', 1);
  },
  async notifyDisconnected(reason) {
    await notifyAdmins('QuickBooks has disconnected', reason);
  },
  async log(e) {
    await logSync({ direction: 'auth', callClass: 'Auth', status: e.status, intuitTid: e.intuitTid, httpStatus: e.httpStatus, error: e.error });
  },
};
