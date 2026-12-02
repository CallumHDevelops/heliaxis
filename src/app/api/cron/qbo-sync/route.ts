import { NextResponse } from 'next/server';
import { refreshAll } from '@/lib/finance/refresh';
import { getConnection } from '@/lib/qbo/store';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

function authorized(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return process.env.NODE_ENV !== 'production';
  return req.headers.get('authorization') === `Bearer ${secret}`;
}

/** Nightly: the catch-up sync (webhooks are only a hint) and a fresh set of report snapshots. Does nothing if QuickBooks is not connected. */
export async function GET(req: Request) {
  if (!authorized(req)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if ((await getConnection()).status !== 'connected') return NextResponse.json({ ok: true, skipped: 'not connected' });
  try {
    const r = await refreshAll(null);
    return NextResponse.json({ ok: true, mode: r.sync.mode, calls: r.sync.calls, reports: r.reports });
  } catch {
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}
