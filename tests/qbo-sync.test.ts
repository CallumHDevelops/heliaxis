import { describe, expect, it } from 'vitest';
import { parseCdc, runSync, PAGE, type SyncDeps } from '@/lib/qbo/sync-core';
import type { DocRow } from '@/lib/qbo/docs';

const inv = (id: number) => ({ Id: String(id), DocNumber: String(1000 + id), TxnDate: '2026-11-01', DueDate: '2026-11-30', TotalAmt: 100, Balance: 100, CustomerRef: { value: '1', name: 'C' } });

function deps(over: Partial<SyncDeps> = {}, state = { cdcSince: null as string | null, fullSyncAt: null as string | null }) {
  const saved: DocRow[] = [];
  const queries: string[] = [];
  const inner = over.query;
  const written: unknown[] = [];
  const d: SyncDeps = {
    cdc: async () => ({}),
    upsert: async (rows) => { saved.push(...rows); },
    readState: async () => state,
    writeState: async (s) => { written.push(s); },
    now: () => new Date('2026-11-30T12:00:00Z'),
    ...over,
    query: async (sql) => { queries.push(sql); return inner ? inner(sql) : {}; },
  };
  return { d, saved, queries, written };
}

describe('QuickBooks sync', () => {
  it('the first run is a full load: pages through every entity until a short page', async () => {
    const { d, saved, queries, written } = deps({
      query: async (sql) => {
        if (/from Invoice startposition 1 /.test(sql)) return { Invoice: Array.from({ length: PAGE }, (_, i) => inv(i + 1)) };
        if (/from Invoice startposition 1001 /.test(sql)) return { Invoice: [inv(5000)] };
        return {};
      },
    });
    const r = await runSync(d);
    expect(r.mode).toBe('full');
    expect(r.counts.Invoice).toBe(PAGE + 1);
    expect(saved.filter((x) => x.entity === 'Invoice')).toHaveLength(PAGE + 1);
    expect(queries.filter((q) => q.includes('from Invoice'))).toHaveLength(2);
    expect(queries.some((q) => q.includes('from Bill'))).toBe(true);
    expect(written[0]).toMatchObject({ cdcSince: '2026-11-30T12:00:00.000Z', fullSyncAt: '2026-11-30T12:00:00.000Z' });
  });

  it('later runs ask only for what changed, and always refresh the bank accounts', async () => {
    let cdcSince = '';
    const { d, saved, written } = deps({
      cdc: async (_e, since) => { cdcSince = since; return { CDCResponse: [{ QueryResponse: [{ Invoice: [inv(9), { Id: '4', status: 'Deleted' }] }, { Bill: [{ Id: '2', TotalAmt: 5, Balance: 5, VendorRef: { value: '3' } }] }] }] }; },
      query: async () => ({ Account: [{ Id: '35', Name: 'Current', AccountType: 'Bank', CurrentBalance: 10.5 }] }),
    }, { cdcSince: '2026-11-29T00:00:00.000Z', fullSyncAt: '2026-11-01T00:00:00.000Z' });
    const r = await runSync(d);
    expect(r.mode).toBe('incremental');
    expect(cdcSince).toBe('2026-11-29T00:00:00.000Z');
    expect(saved.map((x) => `${x.entity}:${x.qbo_id}:${x.active}`)).toEqual(['Invoice:9:true', 'Invoice:4:false', 'Bill:2:true', 'Account:35:true']);
    expect(written[0]).toEqual({ cdcSince: '2026-11-30T12:00:00.000Z' });
  });

  it('a checkpoint older than QuickBooks keeps change history forces a full load', async () => {
    const { d } = deps({}, { cdcSince: '2026-09-01T00:00:00.000Z', fullSyncAt: '2026-09-01T00:00:00.000Z' });
    expect((await runSync(d)).mode).toBe('full');
  });

  it('force: full reloads even when a checkpoint exists', async () => {
    const { d } = deps({}, { cdcSince: '2026-11-29T00:00:00.000Z', fullSyncAt: '2026-11-01T00:00:00.000Z' });
    expect((await runSync(d, { force: 'full' })).mode).toBe('full');
  });

  it('a failed save stops the run and leaves the checkpoint where it was', async () => {
    const { d, written } = deps({ upsert: async () => { throw new Error('db down'); }, query: async () => ({ Invoice: [inv(1)] }) });
    await expect(runSync(d)).rejects.toThrow('db down');
    expect(written).toHaveLength(0);
  });

  it('parseCdc ignores shapes it does not know', () => {
    expect(parseCdc({})).toEqual([]);
    expect(parseCdc({ CDCResponse: [{ QueryResponse: [{ Estimate: [{ Id: '1' }] }] }] })).toEqual([]);
  });
});
