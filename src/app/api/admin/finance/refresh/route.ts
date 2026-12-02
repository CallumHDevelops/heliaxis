import { NextResponse } from 'next/server';
import { FORBIDDEN, requireFinance } from '@/lib/finance/access';
import { manualRefreshWait, refreshAll } from '@/lib/finance/refresh';
import { QboApiError } from '@/lib/qbo/client';
import { NotConnectedError } from '@/lib/qbo/token-manager';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

/** The Refresh button: re-sync QuickBooks and re-read the reports. Once every 5 minutes per person. */
export async function POST() {
  const s = await requireFinance();
  if (!s) return NextResponse.json(FORBIDDEN, { status: 403 });
  const wait = await manualRefreshWait(s.user.id);
  if (wait > 0) return NextResponse.json({ error: `Refreshed a moment ago. Try again in ${wait} seconds.` }, { status: 429, headers: { 'Retry-After': String(wait) } });
  try {
    const r = await refreshAll(s.user.id);
    return NextResponse.json({ ok: true, mode: r.sync.mode, counts: r.sync.counts, reports: r.reports });
  } catch (e) {
    if (e instanceof NotConnectedError) return NextResponse.json({ error: 'QuickBooks is not connected.' }, { status: 409 });
    if (e instanceof QboApiError) return NextResponse.json({ error: e.message, intuit_tid: e.intuitTid }, { status: 502 });
    return NextResponse.json({ error: 'The refresh did not finish. Try again in a few minutes.' }, { status: 500 });
  }
}
