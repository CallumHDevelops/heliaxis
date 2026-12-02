import { NextResponse } from 'next/server';
import { getConnection } from '@/lib/qbo/store';
import { processPendingEvents } from '@/lib/qbo/webhooks';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

function authorized(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return process.env.NODE_ENV !== 'production';
  return req.headers.get('authorization') === `Bearer ${secret}`;
}

/** Daily: retries QuickBooks webhook events that were stored but not processed (each up to 5 times). Does nothing if QuickBooks is not connected. */
export async function GET(req: Request) {
  if (!authorized(req)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if ((await getConnection()).status !== 'connected') return NextResponse.json({ ok: true, skipped: 'not connected' });
  try {
    const r = await processPendingEvents(200);
    return NextResponse.json({
      ok: true,
      events: r.events,
      records: r.records,
      saved: r.saved,
      deleted: r.deleted,
      ignored: r.ignored,
      failed: r.failed,
      notConnected: r.notConnected,
      paymentsInserted: r.applied?.paymentsInserted ?? 0,
      invoicesUpdated: r.applied?.invoicesUpdated ?? 0,
      toReview: r.applied?.review.length ?? 0,
    });
  } catch {
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}
