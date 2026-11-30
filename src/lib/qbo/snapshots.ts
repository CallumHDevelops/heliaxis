import 'server-only';
import { createAdminClient } from '@/lib/supabase/admin';
import { qboFetch } from './client';

/**
 * Report snapshots: QuickBooks' P&L, balance sheet and aged reports, stored with the time they were read so the dashboard
 * never calls QuickBooks to draw a page. Each costs one CorePlus call; if one fails, the last good snapshot stays and the error is kept.
 */

export type SnapshotKind = 'pnl_monthly' | 'pnl_by_class' | 'balance_sheet' | 'aged_receivables' | 'aged_payables';

const db = () => createAdminClient();

export async function saveSnapshot(kind: SnapshotKind, periodKey: string, payload: unknown, error: string | null = null) {
  await db().from('qbo_financial_snapshots').insert({ kind, period_key: periodKey, payload: payload ?? {}, ok: !error, error, calls: 1 });
}

/** The latest GOOD snapshot of a kind (and the latest failure, so admins can see why it is stale). */
export async function latestSnapshot<T = unknown>(kind: SnapshotKind, periodKey?: string): Promise<{ payload: T | null; fetchedAt: string | null; lastError: string | null }> {
  let q = db().from('qbo_financial_snapshots').select('payload, fetched_at, ok, error').eq('kind', kind).order('fetched_at', { ascending: false }).limit(10);
  if (periodKey !== undefined) q = q.eq('period_key', periodKey);
  const { data } = await q;
  const rows = (data ?? []) as { payload: T; fetched_at: string; ok: boolean; error: string | null }[];
  const good = rows.find((r) => r.ok);
  const failedAfter = rows.find((r) => !r.ok && (!good || r.fetched_at > good.fetched_at));
  return { payload: good?.payload ?? null, fetchedAt: good?.fetched_at ?? null, lastError: failedAfter?.error ?? null };
}

/** Reads the five reports for the financial year to date and saves each. Never throws: a failed report is recorded. */
export async function refreshReports(opts: { today: string; fyStart: string; actor?: string | null }) {
  const range = { start_date: opts.fyStart, end_date: opts.today };
  const jobs: { kind: SnapshotKind; key: string; path: string; query: Record<string, string> }[] = [
    { kind: 'pnl_monthly', key: `${opts.fyStart}_${opts.today}`, path: 'reports/ProfitAndLoss', query: { ...range, summarize_column_by: 'Month' } },
    { kind: 'pnl_by_class', key: `${opts.fyStart}_${opts.today}`, path: 'reports/ProfitAndLoss', query: { ...range, summarize_column_by: 'Classes' } },
    { kind: 'balance_sheet', key: opts.today, path: 'reports/BalanceSheet', query: { date_macro: 'Today' } },
    { kind: 'aged_receivables', key: opts.today, path: 'reports/AgedReceivables', query: { report_date: opts.today } },
    { kind: 'aged_payables', key: opts.today, path: 'reports/AgedPayables', query: { report_date: opts.today } },
  ];
  const results: { kind: SnapshotKind; ok: boolean }[] = [];
  for (const j of jobs) {
    try {
      const payload = await qboFetch({ path: j.path, query: j.query, entity: j.kind, actor: opts.actor });
      await saveSnapshot(j.kind, j.key, payload);
      results.push({ kind: j.kind, ok: true });
    } catch (e) {
      await saveSnapshot(j.kind, j.key, {}, e instanceof Error ? e.message.slice(0, 300) : 'Report failed');
      results.push({ kind: j.kind, ok: false });
    }
  }
  return results;
}
