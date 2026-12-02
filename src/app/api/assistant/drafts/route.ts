import { createAdminClient } from '@/lib/supabase/admin';
import { crmSession, json } from '@/lib/crm/server';
import { visibleDrafts } from '@/lib/assistant/finance-drafts';
import { canAccess } from '@/lib/portals';

export const dynamic = 'force-dynamic';

/** Drafts waiting to be checked and sent (everyone's — anyone on the CRM can send them; payment chasers only with Finance access). */
export async function GET() {
  const session = await crmSession();
  if (!session) return json({ error: 'unauthorized' }, 401);
  const db = createAdminClient();
  // '*' so the list works before and after supabase/metis-finance-drafts.sql adds `purpose`.
  const { data: rows, error } = await db.from('assistant_drafts').select('*').eq('status', 'draft').order('created_at', { ascending: false }).limit(50);
  if (error) return json({ drafts: [], setupNeeded: true });
  const data = visibleDrafts((rows ?? []) as Record<string, unknown>[], canAccess(session.profile, 'finance')).map((d) => ({
    id: d.id as string,
    kind: d.kind as string,
    project_id: d.project_id as string | null,
    enquiry_id: d.enquiry_id as string | null,
    subject: d.subject as string | null,
    body: d.body as string,
    created_by: d.created_by as string | null,
    created_at: d.created_at as string,
  }));
  const ids = [...new Set((data ?? []).map((d) => d.enquiry_id).filter(Boolean))];
  const people = [...new Set((data ?? []).map((d) => d.created_by).filter(Boolean))];
  const [{ data: cs }, { data: ps }] = await Promise.all([
    ids.length ? db.from('enquiries').select('id, name, email, phone').in('id', ids) : Promise.resolve({ data: [] }),
    people.length ? db.from('profiles').select('id, full_name, email').in('id', people) : Promise.resolve({ data: [] }),
  ]);
  const c = new Map((cs ?? []).map((x) => [x.id, x]));
  const p = new Map((ps ?? []).map((x) => [x.id, x.full_name || x.email]));
  return json({
    drafts: (data ?? []).map((d) => ({
      ...d,
      customer: c.get(d.enquiry_id)?.name ?? 'Customer',
      to: d.kind === 'email' ? c.get(d.enquiry_id)?.email : c.get(d.enquiry_id)?.phone,
      by: d.created_by ? p.get(d.created_by) ?? null : null,
    })),
  });
}
