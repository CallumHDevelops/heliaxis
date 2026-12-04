import { crmSession, isUuid, json } from '@/lib/crm/server';
import { CALL_FILTERS, callsByIds, listCalls, type CallFilter } from '@/lib/calls/views';

export const dynamic = 'force-dynamic';

/**
 * Calls for the CRM. ?filter=all|unmatched|open_promises|overdue_promises|negative|failed, and
 * optionally ?enquiry= / ?project= / ?before=<started_at>. ?ids=a,b,c returns the calls a timeline
 * shows, keyed by id.
 */
export async function GET(req: Request) {
  const session = await crmSession();
  if (!session) return json({ error: 'Not allowed' }, 403);
  const url = new URL(req.url);
  try {
    const ids = url.searchParams.get('ids');
    if (ids) return json({ calls: await callsByIds(ids.split(',').filter(isUuid)) });
    const f = url.searchParams.get('filter') as CallFilter | null;
    const filter = f && (CALL_FILTERS as readonly string[]).includes(f) ? f : 'all';
    const enquiryId = url.searchParams.get('enquiry') ?? undefined;
    const projectId = url.searchParams.get('project') ?? undefined;
    if ((enquiryId && !isUuid(enquiryId)) || (projectId && !isUuid(projectId))) return json({ error: 'Bad id' }, 400);
    const before = url.searchParams.get('before') ?? undefined;
    const calls = await listCalls({ filter, enquiryId, projectId, before: before && !Number.isNaN(Date.parse(before)) ? before : undefined, limit: Number(url.searchParams.get('limit')) || 50 });
    return json({ calls, isAdmin: session.profile.role === 'admin' });
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : 'Could not load calls' }, 500);
  }
}
