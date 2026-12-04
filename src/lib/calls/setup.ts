import 'server-only';
import { listWebhooks, subscribeWebhook, updateWebhook, type WebhookEvent } from './rinkel';

/**
 * Our webhooks in Rinkel (Expert plan): call end starts the work; call start and incoming/outgoing
 * only make the call known sooner; call insights keeps Rinkel's own summary. One URL per event (its
 * name in ?event=), all JSON. Reports what it did without echoing the secret.
 */
const EVENTS: WebhookEvent[] = ['callEnd', 'callStart', 'callInsights'];

export async function setUpWebhooks(): Promise<{ event: WebhookEvent; action: 'created' | 'updated' | 'unchanged' }[]> {
  const secret = process.env.RINKEL_WEBHOOK_SECRET;
  if (!secret || secret.length < 24) throw new Error('Set RINKEL_WEBHOOK_SECRET (at least 24 random characters) first');
  const origin = (process.env.CALLS_PUBLIC_URL || process.env.NEXT_PUBLIC_SITE_URL || 'https://heliaxis.co.uk').replace(/\/$/, '');
  const have = await listWebhooks();
  const out: { event: WebhookEvent; action: 'created' | 'updated' | 'unchanged' }[] = [];
  for (const event of EVENTS) {
    const url = `${origin}/api/webhooks/rinkel/${secret}?event=${event}`;
    const cur = have.find((w) => w.event === event);
    if (!cur) {
      await subscribeWebhook(event, url);
      out.push({ event, action: 'created' });
    } else if (cur.url !== url || !cur.active || cur.contentType !== 'application/json') {
      await updateWebhook(event, url);
      out.push({ event, action: 'updated' });
    } else out.push({ event, action: 'unchanged' });
  }
  return out;
}
