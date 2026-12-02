import { createAdminClient } from '@/lib/supabase/admin';
import { crmSession, isUuid, json } from '@/lib/crm/server';
import { smsConfigured, toMsisdn } from '@/lib/sms';
import { msConfigured } from '@/lib/ms365';

export const dynamic = 'force-dynamic';

/**
 * Other ways to reach the customer of a WhatsApp draft when WhatsApp itself will not take it (the free 24-hour window has closed):
 * an email, if they have an address and the mailbox is connected, or a text, if they have a UK mobile and texting is set up.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await crmSession())) return json({ error: 'unauthorized' }, 401);
  const { id } = await params;
  if (!isUuid(id)) return json({ error: 'Not found' }, 404);
  const db = createAdminClient();
  const { data: d } = await db.from('assistant_drafts').select('enquiry_id, project_id').eq('id', id).maybeSingle();
  if (!d?.enquiry_id) return json({ email: false, text: false });
  const { data: e } = await db.from('enquiries').select('email, phone, wa_id').eq('id', d.enquiry_id).maybeSingle();
  const mobile = toMsisdn(e?.phone) ?? toMsisdn(e?.wa_id ? `+${e.wa_id}` : null);
  return json({
    email: !!d.project_id && !!String(e?.email ?? '').trim() && msConfigured(),
    text: !!mobile && smsConfigured(),
    enquiryId: d.enquiry_id,
    projectId: d.project_id ?? null,
  });
}
