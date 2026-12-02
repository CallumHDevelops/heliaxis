import { DOC_ENTITIES, toDocRow, type DocEntity, type DocRow } from './docs';

/** The sync's logic with the database and QuickBooks passed in, so it is tested without either. */

export type SyncDeps = {
  /** Runs a QuickBooks query and returns its QueryResponse. */
  query: (sql: string) => Promise<Record<string, unknown>>;
  /** Change data capture: everything changed since `since`. */
  cdc: (entities: readonly string[], since: string) => Promise<unknown>;
  upsert: (rows: DocRow[]) => Promise<void>;
  readState: () => Promise<{ cdcSince: string | null; fullSyncAt: string | null }>;
  writeState: (s: { cdcSince: string; fullSyncAt?: string }) => Promise<void>;
  now: () => Date;
};

export const PAGE = 1000;
/** QuickBooks only keeps about 30 days of change history, so an older checkpoint means a full load. */
export const CDC_MAX_AGE_DAYS = 28;

/** The entities a change-data-capture response holds, as rows. Deleted records arrive as { Id, status: 'Deleted' }. */
export function parseCdc(resp: unknown): DocRow[] {
  const out: DocRow[] = [];
  const blocks = ((resp as { CDCResponse?: { QueryResponse?: Record<string, unknown>[] }[] })?.CDCResponse ?? []).flatMap((c) => c.QueryResponse ?? []);
  for (const b of blocks) {
    for (const entity of DOC_ENTITIES) {
      const list = b[entity];
      if (!Array.isArray(list)) continue;
      for (const raw of list) {
        const row = toDocRow(entity, raw as Record<string, unknown>);
        if (row) out.push(row);
      }
    }
  }
  return out;
}

export async function runSync(deps: SyncDeps, opts: { force?: 'full' } = {}) {
  const started = deps.now();
  const state = await deps.readState();
  const ageDays = state.cdcSince ? (started.getTime() - Date.parse(state.cdcSince)) / 86_400_000 : Infinity;
  const full = opts.force === 'full' || !state.cdcSince || !state.fullSyncAt || ageDays > CDC_MAX_AGE_DAYS;
  const counts: Partial<Record<DocEntity, number>> = {};
  let calls = 0;

  if (full) {
    for (const entity of DOC_ENTITIES) {
      for (let start = 1; ; start += PAGE) {
        const resp = await deps.query(`select * from ${entity} startposition ${start} maxresults ${PAGE}`);
        calls++;
        const list = (resp[entity] as Record<string, unknown>[] | undefined) ?? [];
        const rows = list.map((r) => toDocRow(entity, r)).filter((r): r is DocRow => !!r);
        await deps.upsert(rows);
        counts[entity] = (counts[entity] ?? 0) + rows.length;
        if (list.length < PAGE) break;
      }
    }
    await deps.writeState({ cdcSince: started.toISOString(), fullSyncAt: started.toISOString() });
    return { mode: 'full' as const, counts, calls };
  }

  const rows = parseCdc(await deps.cdc(DOC_ENTITIES.filter((e) => e !== 'Account'), state.cdcSince!));
  calls++;
  // CDC does not list accounts reliably for balances: refresh them with a query every time (bank balances are what the dashboard needs).
  const acc = await deps.query(`select * from Account startposition 1 maxresults ${PAGE}`);
  calls++;
  const accounts = ((acc.Account as Record<string, unknown>[] | undefined) ?? []).map((r) => toDocRow('Account', r)).filter((r): r is DocRow => !!r);
  const all = [...rows, ...accounts];
  await deps.upsert(all);
  for (const r of all) counts[r.entity] = (counts[r.entity] ?? 0) + 1;
  await deps.writeState({ cdcSince: started.toISOString() });
  return { mode: 'incremental' as const, counts, calls };
}
