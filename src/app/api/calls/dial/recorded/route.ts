import { after, NextResponse } from 'next/server';
import { isUuid, publicUrl } from '@/lib/calls/dial-url';
import { ingestOwnCall, processCall } from '@/lib/calls/pipeline';
import { dialTarget, validSignature } from '@/lib/calls/twilio';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

/**
 * Twilio → us, when a call's recording is ready. Checked against Twilio's signature; the recording is downloaded (with our
 * account credentials), then the call joins the normal pipeline: transcript, summary, the customer's Activity.
 */
export async function POST(req: Request) {
  const form = await req.formData();
  const params: Record<string, string> = {};
  for (const [k, v] of form.entries()) if (typeof v === 'string') params[k] = v;
  const url = publicUrl(req);
  if (!validSignature(url, params, req.headers.get('x-twilio-signature'))) return NextResponse.json({ error: 'bad signature' }, { status: 403 });
  if (params.RecordingStatus !== 'completed' || !params.RecordingUrl || !params.CallSid) return NextResponse.json({ ok: true });

  // Only Twilio's own recording address, never one we were merely told about.
  let recUrl: URL;
  try {
    recUrl = new URL(params.RecordingUrl);
  } catch {
    return NextResponse.json({ ok: true });
  }
  if (recUrl.hostname !== 'api.twilio.com') return NextResponse.json({ ok: true });

  const q = new URL(req.url).searchParams;
  const target = dialTarget(q.get('to'));
  if (!target.ok) return NextResponse.json({ ok: true });
  const staff = q.get('staff');
  const project = q.get('project');
  const durationS = Math.max(0, Math.round(Number(params.RecordingDuration) || 0));

  after(async () => {
    try {
      const auth = `Basic ${Buffer.from(`${process.env.TWILIO_ACCOUNT_SID}:${process.env.TWILIO_AUTH_TOKEN}`).toString('base64')}`;
      const res = await fetch(`${recUrl.origin}${recUrl.pathname}.mp3`, { headers: { Authorization: auth }, cache: 'no-store' });
      if (!res.ok) throw new Error(`recording download failed (${res.status})`);
      const audio = new Uint8Array(await res.arrayBuffer());
      const { id } = await ingestOwnCall({ callId: params.CallSid, to: target.e164, callerId: q.get('from'), staffId: isUuid(staff) ? staff : null, projectId: isUuid(project) ? project : null, durationS, audio });
      await processCall(id, Date.now() + 280_000);
    } catch (e) {
      console.error('own call ingest failed', e instanceof Error ? e.message : e);
    }
  });
  return NextResponse.json({ ok: true });
}
