import { after, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { processCall, type CallRow } from '@/lib/calls/pipeline';
import { secretMatches } from '@/lib/calls/webhook';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

/**
 * AssemblyAI → us when a transcript is ready (POST /api/webhooks/assemblyai/<call id>), with the
 * `x-heliaxis-callback` header we set on the request. The body is only { transcript_id, status }:
 * the call moves on and the worker fetches the transcript itself. A wrong header gets a 401 (a 4xx
 * stops AssemblyAI retrying); anything accepted gets a 200 at once.
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!secretMatches(req.headers.get('x-heliaxis-callback'), process.env.ASSEMBLYAI_WEBHOOK_SECRET)) return NextResponse.json({ error: 'Not allowed' }, { status: 401 });
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ ok: true });
  const body = (await req.json().catch(() => ({}))) as { transcript_id?: string };
  const db = createAdminClient();
  const { data } = await db.from('calls').select('id, status, aai_transcript_id').eq('id', id).maybeSingle();
  const call = data as Pick<CallRow, 'id' | 'status' | 'aai_transcript_id'> | null;
  // Only for the transcript we asked for, while we're waiting on it.
  if (!call || call.status !== 'transcribing' || !body.transcript_id || body.transcript_id !== call.aai_transcript_id) return NextResponse.json({ ok: true });
  await db.from('calls').update({ next_attempt_at: new Date().toISOString() }).eq('id', id);
  after(() => processCall(id, Date.now() + 280_000).then(() => undefined).catch(() => undefined));
  return NextResponse.json({ ok: true });
}
