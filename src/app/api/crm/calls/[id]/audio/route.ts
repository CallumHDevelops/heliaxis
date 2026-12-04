import { createAdminClient } from '@/lib/supabase/admin';
import { crmSession, isUuid, json } from '@/lib/crm/server';
import { BUCKET } from '@/lib/calls/pipeline';
import { displayPhone } from '@/lib/calls/phone';
import { audit, downloadName } from '@/lib/calls/views';

export const dynamic = 'force-dynamic';

/**
 * A short-lived link to a call's recording (private bucket). ?download=1 makes it an attachment
 * with a name people can file. Every play and download is written to call_audit.
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await crmSession();
  if (!session) return json({ error: 'Not allowed' }, 403);
  const { id } = await params;
  if (!isUuid(id)) return json({ error: 'Bad id' }, 400);
  const download = new URL(req.url).searchParams.get('download') === '1';
  const db = createAdminClient();
  const { data: call } = await db.from('calls').select('id, audio_path, started_at, direction, external_e164, enquiry_id').eq('id', id).maybeSingle();
  if (!call) return json({ error: 'Not found' }, 404);
  if (!call.audio_path) return json({ error: 'This call has no recording' }, 404);
  let enquiryName: string | null = null;
  if (download && call.enquiry_id) {
    const { data } = await db.from('enquiries').select('name').eq('id', call.enquiry_id).maybeSingle();
    enquiryName = (data?.name as string | null) ?? null;
  }
  const name = download
    ? downloadName({ started_at: call.started_at as string | null, direction: call.direction as string | null, enquiryName, phone: displayPhone(call.external_e164 as string | null) })
    : undefined;
  const { data, error } = await db.storage.from(BUCKET).createSignedUrl(call.audio_path as string, download ? 120 : 600, name ? { download: name } : undefined);
  if (error || !data?.signedUrl) return json({ error: 'Could not open the recording' }, 500);
  await audit(id, session.user.id, download ? 'download' : 'listen');
  return json({ url: data.signedUrl, name: name ?? null });
}
