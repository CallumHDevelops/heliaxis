import { NextResponse } from 'next/server';
import { FORBIDDEN, requireFinance } from '@/lib/finance/access';
import { manualRefreshWait } from '@/lib/finance/refresh';
import { runWeeklyReport } from '@/lib/finance/weekly-delivery';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

/**
 * "Run now": refresh from QuickBooks and rebuild this week's report. Finance users; shares the Refresh button's limit
 * (once every 5 minutes per person), because it refreshes QuickBooks too. It does not notify or email anyone.
 */
export async function POST() {
  const s = await requireFinance();
  if (!s) return NextResponse.json(FORBIDDEN, { status: 403 });
  const wait = await manualRefreshWait(s.user.id);
  if (wait > 0) return NextResponse.json({ error: `Refreshed a moment ago. Try again in ${wait} seconds.` }, { status: 429, headers: { 'Retry-After': String(wait) } });
  try {
    const { report } = await runWeeklyReport({ actor: s.user.id });
    return NextResponse.json({ ok: true, week_start: report.week_start, summary: report.summary, stale: report.stale });
  } catch (e) {
    const msg = e instanceof Error && e.message.startsWith('Could not save') ? e.message : 'The report did not build. Try again in a few minutes.';
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
