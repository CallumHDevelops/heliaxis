import { NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { reconcile, runDue } from '@/lib/calls/pipeline';
import { applyRetention } from '@/lib/calls/retention';
import { rinkelConfigured } from '@/lib/calls/rinkel';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

function authorized(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return process.env.NODE_ENV !== 'production';
  return req.headers.get('authorization') === `Bearer ${secret}`;
}

/**
 * Calls (src/lib/calls/pipeline.ts), from Supabase pg_cron (supabase/calls.sql):
 * - every minute: work through the queue (fetch, store, transcribe, analyse, link);
 * - ?reconcile=1, every 15 minutes: queue any call from the last 3 hours that no webhook told us about
 *   (Rinkel never retries call webhooks), then the daily retention once a day at the first run after 3am.
 */
export async function GET(req: Request) {
  if (!authorized(req)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!rinkelConfigured()) return NextResponse.json({ ok: true, skipped: 'RINKEL_API_KEY is not set' });
  const url = new URL(req.url);
  const db = createAdminClient();
  const summary: Record<string, unknown> = {};
  let ok = true;
  try {
    if (url.searchParams.get('reconcile')) {
      const to = Math.floor(Date.now() / 1000);
      summary.reconcile = await reconcile(to - 3 * 3600, to);
      const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', hour: 'numeric', hourCycle: 'h23' }).format(new Date()));
      if (hour === 3 && new Date().getMinutes() < 15) summary.retention = await applyRetention();
    }
    summary.work = await runDue(url.searchParams.get('reconcile') ? 150_000 : 240_000);
  } catch (e) {
    ok = false;
    summary.error = (e instanceof Error ? e.message : String(e)).slice(0, 300);
  }
  await db.from('cron_runs').insert({ job: url.searchParams.get('reconcile') ? 'calls-reconcile' : 'calls', ok, summary });
  return NextResponse.json({ ok, ...summary }, { status: ok ? 200 : 500, headers: { 'Cache-Control': 'no-store' } });
}
