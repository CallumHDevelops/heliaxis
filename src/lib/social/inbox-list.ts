import 'server-only';
import { createAdminClient } from '@/lib/supabase/admin';
import { schemaReady } from '@/lib/schema-ready';
import { byUrgency } from '@/app/admin/social/labels';

/**
 * What the Social monitoring inbox lists: comments and reviews that need a person, most urgent first, for one filter. Nothing here changes
 * anything on a platform. Used by the list beside each comment (/api/social/inbox).
 */
export type InboxRow = {
  id: string;
  platform: string;
  kind: string;
  text: string;
  severity: string | null;
  comment_type: string | null;
  status: string;
  author_display_name: string | null;
  created_at: string;
  removed_at_source: boolean;
};

export type InboxView = 'open' | 'critical' | 'quotes' | 'done' | 'ignored';
export const INBOX_VIEWS: InboxView[] = ['open', 'critical', 'quotes', 'done', 'ignored'];

export type InboxData = {
  ready: boolean;
  rows: InboxRow[];
  safetyIds: string[];
  counts: { open: number; critical: number; quotes: number };
  conn: { lastIngest: string | null; lastRejected: string | null; statuses: { source: string; status: string; last_error: string | null }[] } | null;
};

export async function loadInbox(view: InboxView, isAdmin: boolean): Promise<InboxData> {
  const ready = await schemaReady();
  if (!ready.social) return { ready: false, rows: [], safetyIds: [], counts: { open: 0, critical: 0, quotes: 0 }, conn: null };
  const db = createAdminClient();
  let conn: InboxData['conn'] = null;
  if (isAdmin) {
    const [ing, rej, st] = await Promise.all([
      db.from('social_ingest_event').select('received_at').eq('source', 'meta-webhook').order('id', { ascending: false }).limit(1).maybeSingle(),
      db.from('social_ingest_event').select('received_at').eq('source', 'meta-webhook-rejected').order('id', { ascending: false }).limit(1).maybeSingle(),
      db.from('social_connector_status').select('source, status, last_error'),
    ]);
    conn = { lastIngest: ing.data?.received_at ?? null, lastRejected: rej.data?.received_at ?? null, statuses: (st.data ?? []) as { source: string; status: string; last_error: string | null }[] };
  }
  const { data } = await db
    .from('social_mention')
    .select('id, platform, kind, text, severity, comment_type, status, author_display_name, created_at, removed_at_source')
    .eq('is_synthetic', false)
    .eq('author_is_own', false)
    .eq('hidden_from_queue', false)
    .order('created_at', { ascending: false })
    .limit(400);
  const all = (data ?? []) as InboxRow[];
  const isOpen = (r: InboxRow) => r.status !== 'posted' && r.status !== 'dismissed' && r.severity !== 'ignore';
  const open = all.filter(isOpen);
  const counts = {
    open: open.length,
    critical: open.filter((r) => r.severity === 'critical' || r.severity === 'high').length,
    quotes: open.filter((r) => r.comment_type === 'quote_request').length,
  };
  let rows =
    view === 'ignored'
      ? all.filter((r) => r.severity === 'ignore').slice(0, 100)
      : view === 'done'
        ? all.filter((r) => !isOpen(r) && r.severity !== 'ignore').slice(0, 100)
        : view === 'critical'
          ? open.filter((r) => r.severity === 'critical' || r.severity === 'high')
          : view === 'quotes'
            ? open.filter((r) => r.comment_type === 'quote_request')
            : open;
  rows = [...rows].sort(view === 'done' || view === 'ignored' ? (a, b) => Date.parse(b.created_at) - Date.parse(a.created_at) : byUrgency);
  let safetyIds: string[] = [];
  if (rows.length) {
    const { data: cls } = await db.from('social_classification').select('mention_id, safety_related').in('mention_id', rows.map((r) => r.id)).eq('safety_related', true);
    safetyIds = (cls ?? []).map((c) => c.mention_id as string);
  }
  return { ready: true, rows, safetyIds, counts, conn };
}
