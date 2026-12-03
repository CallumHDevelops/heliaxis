import { after, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { ingestCall, processCall } from '@/lib/calls/pipeline';
import { guardWebhook, parseRinkelEvent } from '@/lib/calls/webhook';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

/**
 * Rinkel → us: POST /api/webhooks/rinkel/<RINKEL_WEBHOOK_SECRET>?event=callEnd (one subscription per
 * event, see scripts/rinkel-webhooks.ts). Checks the secret and Rinkel's source address, stores the raw
 * event, queues the call and answers 200 straight away: Rinkel wants a reply within 2 seconds. The
 * work (and the API fetch that replaces trusting this payload) happens after the reply.
 */
export async function POST(req: Request, { params }: { params: Promise<{ secret: string }> }) {
  const { secret } = await params;
  const guard = guardWebhook(secret, req.headers);
  if (!guard.ok) return NextResponse.json({ error: 'Not allowed' }, { status: guard.status });

  const raw = (await req.text()).slice(0, 20_000);
  const evt = parseRinkelEvent(raw, req.headers.get('content-type'), new URL(req.url).searchParams.get('event'));
  const db = createAdminClient();
  const { data: stored } = await db
    .from('rinkel_webhook_events')
    .insert({ event: evt.event, rinkel_call_id: evt.id, payload: evt.body, ip: guard.ip })
    .select('id')
    .maybeSingle();

  if (!evt.id) return NextResponse.json({ ok: true });

  if (evt.event === 'callInsights') {
    // Rinkel's own AI summary: kept beside ours (the call may not be here yet: the worker's fetch reads it too).
    const insights = { sentiment: evt.body.sentiment ?? null, topics: Array.isArray(evt.body.topics) ? evt.body.topics.slice(0, 4) : [], summary: typeof evt.body.summary === 'string' ? evt.body.summary.slice(0, 4000) : null };
    await db.from('calls').update({ rinkel_insights: insights, updated_at: new Date().toISOString() }).eq('rinkel_call_id', evt.id);
    if (stored) await db.from('rinkel_webhook_events').update({ processed_at: new Date().toISOString() }).eq('id', stored.id);
    return NextResponse.json({ ok: true });
  }

  // Only the end of a call starts the work; the other events just make sure the call is known.
  const users = Array.isArray(evt.body.users) ? (evt.body.users as unknown[]).filter((u): u is string => typeof u === 'string').slice(0, 10) : [];
  const { id } = await ingestCall(evt.id, {
    cause: evt.event === 'callEnd' && typeof evt.body.cause === 'string' ? evt.body.cause.slice(0, 40) : null,
    at: typeof evt.body.datetime === 'string' ? evt.body.datetime : null,
    users,
  });
  if (stored) await db.from('rinkel_webhook_events').update({ processed_at: new Date().toISOString() }).eq('id', stored.id);
  if (evt.event === 'callEnd') after(() => processCall(id, Date.now() + 280_000).then(() => undefined).catch(() => undefined));
  return NextResponse.json({ ok: true });
}
