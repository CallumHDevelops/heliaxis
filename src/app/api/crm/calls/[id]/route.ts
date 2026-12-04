import { after } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { crmSession, isUuid, json, logActivity } from '@/lib/crm/server';
import { processCall, retryCall } from '@/lib/calls/pipeline';
import { audit, callDetail } from '@/lib/calls/views';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

/** One call in full: transcript segments, the latest analysis, tasks made from it. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await crmSession();
  if (!session) return json({ error: 'Not allowed' }, 403);
  const { id } = await params;
  if (!isUuid(id)) return json({ error: 'Bad id' }, 400);
  const call = await callDetail(id);
  if (!call) return json({ error: 'Not found' }, 404);
  await audit(id, session.user.id, 'view_transcript');
  return json({ call, isAdmin: session.profile.role === 'admin' });
}

type Body =
  | { action: 'retry' }
  | { action: 'rerun' }
  | { action: 'link'; enquiryId: string; projectId?: string | null }
  | { action: 'unlink' }
  | { action: 'approve'; index: number };

const now = () => new Date().toISOString();
const later = (id: string) => after(() => processCall(id, Date.now() + 280_000).then(() => undefined).catch(() => undefined));

/**
 * Actions on a call:
 * - retry (admins): from the step it failed at; rerun (admins): analyse again and re-link;
 * - link / unlink: put the call on a customer (and job) by hand, or take it off. A hand-made link is
 *   never changed by the matcher or the analysis again;
 * - approve: apply one of the analysis's suggested data updates to the customer.
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await crmSession();
  if (!session) return json({ error: 'Not allowed' }, 403);
  const { id } = await params;
  if (!isUuid(id)) return json({ error: 'Bad id' }, 400);
  const body = (await req.json().catch(() => null)) as Body | null;
  if (!body?.action) return json({ error: 'No action' }, 400);
  const db = createAdminClient();
  const { data: call } = await db.from('calls').select('id, status, enquiry_id, project_id').eq('id', id).maybeSingle();
  if (!call) return json({ error: 'Not found' }, 404);
  const isAdmin = session.profile.role === 'admin';
  const me = session.user.id;
  const relinkStatus = ['analysed', 'linked'].includes(call.status as string) ? { status: 'analysed', next_attempt_at: now(), locked_until: null } : {};

  if (body.action === 'retry' || body.action === 'rerun') {
    if (!isAdmin) return json({ error: 'Only admins can retry calls' }, 403);
    if (body.action === 'rerun' && !['transcribed', 'analysed', 'linked', 'failed'].includes(call.status as string)) return json({ error: 'This call has no transcript to analyse yet' }, 400);
    await retryCall(id, body.action === 'rerun' ? 'transcribed' : undefined);
    await audit(id, me, body.action);
    later(id);
    return json({ ok: true });
  }

  if (body.action === 'link') {
    if (!isUuid(body.enquiryId ?? '')) return json({ error: 'Choose a customer' }, 400);
    const { data: enq } = await db.from('enquiries').select('id').eq('id', body.enquiryId).maybeSingle();
    if (!enq) return json({ error: 'Customer not found' }, 404);
    let projectId: string | null = null;
    if (body.projectId) {
      const { data: p } = await db.from('crm_projects').select('id, enquiry_id').eq('id', body.projectId).maybeSingle();
      if (!p || p.enquiry_id !== body.enquiryId) return json({ error: 'That job is not on this customer' }, 400);
      projectId = p.id as string;
    }
    await db
      .from('calls')
      .update({ enquiry_id: body.enquiryId, project_id: projectId, supplier: null, match_method: 'manual', match_note: null, match_locked: true, needs_review: false, updated_at: now(), ...relinkStatus })
      .eq('id', id);
    await audit(id, me, 'link', { from: call.enquiry_id, to: body.enquiryId, project: projectId });
    later(id);
    return json({ ok: true });
  }

  if (body.action === 'unlink') {
    await db.from('calls').update({ enquiry_id: null, project_id: null, contact_id: null, match_method: 'manual', match_locked: true, needs_review: true, updated_at: now(), ...relinkStatus }).eq('id', id);
    await audit(id, me, 'unlink', { from: call.enquiry_id });
    later(id);
    return json({ ok: true });
  }

  if (body.action === 'approve') {
    const { data: an } = await db.from('call_analyses').select('id, result, approved_updates').eq('call_id', id).order('created_at', { ascending: false }).limit(1).maybeSingle();
    const updates = ((an?.result as { data_updates?: { field: string; value: string }[] } | null)?.data_updates ?? []) as { field: string; value: string }[];
    const u = Number.isInteger(body.index) ? updates[body.index] : undefined;
    if (!an || !u) return json({ error: 'Suggestion not found' }, 404);
    if (!call.enquiry_id) return json({ error: 'Link the call to a customer first' }, 400);
    const approved = ((an.approved_updates as { index: number }[] | null) ?? []);
    if (approved.some((a) => a.index === body.index)) return json({ ok: true, already: true });
    const value = u.value.trim().slice(0, 300);
    const enquiryField: Record<string, string> = { email: 'email', name: 'name', phone: 'phone', postcode: 'postcode' };
    let applied = 'note';
    if (enquiryField[u.field]) {
      const { error } = await db.from('enquiries').update({ [enquiryField[u.field]!]: value }).eq('id', call.enquiry_id);
      if (error) return json({ error: error.message }, 500);
      applied = `enquiries.${enquiryField[u.field]}`;
      if (u.field === 'postcode' && call.project_id) await db.from('crm_projects').update({ postcode: value }).eq('id', call.project_id);
    } else if (u.field === 'address' && call.project_id) {
      const { error } = await db.from('crm_projects').update({ address: value }).eq('id', call.project_id);
      if (error) return json({ error: error.message }, 500);
      applied = 'crm_projects.address';
    }
    const label = u.field.replace(/_/g, ' ');
    await logActivity({
      enquiryId: call.enquiry_id as string,
      projectId: (call.project_id as string | null) ?? null,
      kind: 'system',
      body: applied === 'note' ? `From a call: ${label}: ${value}` : `Updated ${label} from a call: ${value}`,
      meta: { source: 'rinkel', call_id: id, data_update: u.field },
      byId: me,
    });
    await db.from('call_analyses').update({ approved_updates: [...approved, { index: body.index, field: u.field, by: me, at: now(), applied }] }).eq('id', an.id);
    await audit(id, me, 'approve_update', { field: u.field, applied });
    return json({ ok: true, applied });
  }

  return json({ error: 'Unknown action' }, 400);
}
