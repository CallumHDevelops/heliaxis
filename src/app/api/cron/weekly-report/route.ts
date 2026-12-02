import { NextResponse } from 'next/server';
import { runScheduledWeeklyReport } from '@/lib/finance/weekly-delivery';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

function authorized(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return process.env.NODE_ENV !== 'production';
  return req.headers.get('authorization') === `Bearer ${secret}`;
}

/**
 * The weekly payments report, Monday 07:00 London time. vercel.json calls this at 06:00 and 07:00 UTC on Mondays (Vercel
 * crons are UTC); only the call that lands at 07:xx London time acts (06:00 UTC in summer, 07:00 UTC in winter), and the
 * week is claimed first, so it is delivered once per week.
 */
export async function GET(req: Request) {
  if (!authorized(req)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    const r = await runScheduledWeeklyReport();
    return NextResponse.json({ ok: true, ...r });
  } catch {
    return NextResponse.json({ ok: false, error: 'The weekly report did not build.' }, { status: 500 });
  }
}
