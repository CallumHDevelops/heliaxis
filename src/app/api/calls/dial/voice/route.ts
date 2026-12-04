import { NextResponse } from 'next/server';
import { isUuid, originOf, publicUrl } from '@/lib/calls/dial-url';
import { dialTarget, dialTwiml, rejectTwiml, validSignature } from '@/lib/calls/twilio';

export const dynamic = 'force-dynamic';

const xml = (body: string) => new NextResponse(body, { headers: { 'Content-Type': 'text/xml; charset=utf-8', 'Cache-Control': 'no-store' } });

/**
 * Twilio → us, when the browser connects: "who do I ring?". The request is checked against Twilio's signature, the number is
 * checked (a real, non-premium number), and we answer with TwiML that rings it from our caller ID and records both sides.
 */
export async function POST(req: Request) {
  const form = await req.formData();
  const params: Record<string, string> = {};
  for (const [k, v] of form.entries()) if (typeof v === 'string') params[k] = v;
  const url = publicUrl(req);
  if (!validSignature(url, params, req.headers.get('x-twilio-signature'))) return NextResponse.json({ error: 'bad signature' }, { status: 403 });

  const target = dialTarget(params.To);
  const callerId = process.env.TWILIO_CALLER_ID;
  if (!target.ok || !callerId) return xml(rejectTwiml(target.ok ? 'Calling is not set up.' : target.why));

  const q = new URLSearchParams({ to: target.e164 });
  if (isUuid(params.staffId)) q.set('staff', params.staffId);
  if (isUuid(params.projectId)) q.set('project', params.projectId);
  q.set('from', callerId);
  return xml(dialTwiml({ to: target.e164, callerId, recordedUrl: `${originOf(url)}/api/calls/dial/recorded?${q}` }));
}
