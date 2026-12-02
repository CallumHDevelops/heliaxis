import { after, NextResponse } from 'next/server';
import { getRealmId } from '@/lib/qbo/store';
import { contentTypeOk, forRealm, logDelivery, logRejection, parseCloudEvents, processPendingEvents, storeEvents, verifySignature } from '@/lib/qbo/webhooks';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/**
 * QuickBooks webhooks (CloudEvents). Set this URL as the webhook endpoint in the Intuit developer portal and put the
 * app's verifier token in QBO_WEBHOOK_VERIFIER. The signature is checked on the raw body before anything is parsed;
 * events are stored once each, the answer is 200 straight away, and the work happens after the response. Events are
 * only a hint: every changed record is re-read from QuickBooks. Nothing from the body is echoed back or logged.
 */
export async function POST(req: Request) {
  const secret = process.env.QBO_WEBHOOK_VERIFIER;
  if (!secret) {
    await logRejection('QBO_WEBHOOK_VERIFIER is not set: webhook refused', 503);
    return NextResponse.json({ error: 'Not configured' }, { status: 503 });
  }
  if (!contentTypeOk(req.headers.get('content-type'))) return NextResponse.json({ error: 'Unsupported content type' }, { status: 415 });

  const raw = await req.text();
  if (!verifySignature(raw, req.headers.get('intuit-signature'), secret)) {
    await logRejection('bad or missing intuit-signature', 401);
    return NextResponse.json({ error: 'Bad signature' }, { status: 401 });
  }

  let events;
  try {
    events = parseCloudEvents(raw);
  } catch {
    await logDelivery('error', 'body is not JSON', 400);
    return NextResponse.json({ error: 'Bad body' }, { status: 400 });
  }

  const { keep, ignored } = forRealm(events, await getRealmId());
  let stored: number[] = [];
  try {
    stored = await storeEvents(keep);
  } catch {
    // Not stored: a 500 makes Intuit send it again.
    await logDelivery('error', 'could not store events', 500);
    return NextResponse.json({ error: 'Try again' }, { status: 500 });
  }
  await logDelivery('ok', `received ${events.length}, new ${stored.length}, other company ${ignored}`, 200);

  if (stored.length) {
    after(async () => {
      try {
        // Only the events just stored: older failed ones are retried by the daily cron, not spent by a burst of deliveries.
        await processPendingEvents(50, undefined, stored);
      } catch {
        // Left in the queue: the daily cron retries it.
      }
    });
  }
  return NextResponse.json({ ok: true });
}
