import 'server-only';
import { createAdminClient } from '@/lib/supabase/admin';
import { fyStart, londonDay } from './filters';
import { loadSettings } from './settings';
import { refreshReports } from '@/lib/qbo/snapshots';
import { syncQuickBooks } from '@/lib/qbo/sync';
import { logSync } from '@/lib/qbo/store';
import { applyQboToInvoices } from '@/lib/qbo/payments-apply';

/** Sync, then re-read the reports, then apply QuickBooks' invoice balances and payments to HAP's invoices. Used by the nightly cron and the Refresh button. */
export async function refreshAll(actor: string | null, force?: 'full') {
  const settings = await loadSettings();
  const today = londonDay(Date.now());
  const sync = await syncQuickBooks({ force });
  const reports = await refreshReports({ today, fyStart: fyStart(today, settings.fy_start_month), actor });
  // A failure here (e.g. invoices.sql not run yet) must not undo the sync and reports above.
  const payments = await applyQboToInvoices().catch(async (e: unknown) => {
    await logSync({ direction: 'pull', entity: 'payments-apply', callClass: 'Auth', status: 'error', error: e instanceof Error ? e.message : 'failed', actor });
    return null;
  });
  return { sync, reports, payments };
}

/** One manual refresh per person every 5 minutes. Returns the seconds to wait, or 0 if allowed (and records this one). */
export async function manualRefreshWait(userId: string): Promise<number> {
  const since = new Date(Date.now() - 5 * 60_000).toISOString();
  const { data } = await createAdminClient().from('qbo_sync_log').select('at').eq('entity', 'manual-refresh').eq('actor', userId).gte('at', since).order('at', { ascending: false }).limit(1);
  const last = (data as { at: string }[] | null)?.[0]?.at;
  if (last) return Math.max(1, Math.ceil((Date.parse(last) + 5 * 60_000 - Date.now()) / 1000));
  await logSync({ direction: 'pull', callClass: 'Auth', status: 'ok', entity: 'manual-refresh', actor: userId });
  return 0;
}
