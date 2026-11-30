import 'server-only';
import { createAdminClient } from '@/lib/supabase/admin';
import { qboFetch, qboQuery } from './client';
import { DOC_ENTITIES, toDocRow, type DocEntity, type DocRow } from './docs';
import { runSync, parseCdc, type SyncDeps } from './sync-core';

/**
 * Pulls QuickBooks into HAP (webhooks tell us something changed; this reads it). A full load pages through each
 * entity with a query; after that, a change-data-capture call fetches only what changed since the last checkpoint.
 * Every call is logged by the client with its class. Page loads never call QuickBooks: they read these tables.
 */

const db = () => createAdminClient();

const deps: SyncDeps = {
  query: (sql) => qboQuery<Record<string, unknown>>(sql, { entity: 'sync' }).then((r) => r.QueryResponse),
  cdc: (entities, since) => qboFetch({ path: 'cdc', query: { entities: entities.join(','), changedSince: since }, entity: 'cdc' }),
  upsert: async (rows: DocRow[]) => {
    if (!rows.length) return;
    const { error } = await db().from('qbo_docs').upsert(
      rows.map((r) => ({ ...r, fetched_at: new Date().toISOString() })),
      { onConflict: 'entity,qbo_id' },
    );
    if (error) throw new Error(`Saving ${rows[0].entity} records failed`);
  },
  readState: async () => {
    const { data } = await db().from('qbo_connection').select('cdc_since, full_sync_at').eq('id', 1).maybeSingle();
    const r = (data ?? {}) as { cdc_since?: string | null; full_sync_at?: string | null };
    return { cdcSince: r.cdc_since ?? null, fullSyncAt: r.full_sync_at ?? null };
  },
  writeState: async (s) => {
    await db().from('qbo_connection').update({ cdc_since: s.cdcSince, ...(s.fullSyncAt ? { full_sync_at: s.fullSyncAt } : {}) }).eq('id', 1);
  },
  now: () => new Date(),
};

export type SyncResult = { mode: 'full' | 'incremental'; counts: Partial<Record<DocEntity, number>>; calls: number };

/** `force: 'full'` reloads everything; otherwise the first run is full and later runs are incremental. */
export const syncQuickBooks = (opts: { force?: 'full' } = {}): Promise<SyncResult> => runSync(deps, opts);

export { DOC_ENTITIES, toDocRow, parseCdc };
