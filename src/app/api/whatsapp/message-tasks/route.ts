import { createAdminClient } from '@/lib/supabase/admin';
import { crmSession, isUuid, json } from '@/lib/crm/server';

export const dynamic = 'force-dynamic';

/**
 * Which messages in a chat already have a task set from them, so the chat can say so (GET ?enquiry={the chat's enquiry}).
 * A task is tied to its message two ways: the call-back task made when a customer taps "Call me today" (source_key
 * callback:{WhatsApp's message id}) and one made from a message's ⋯ menu (msg:{the message's row id}, set by POST below).
 */
export async function GET(req: Request) {
  const s = await crmSession();
  if (!s) return json({ error: 'unauthorized' }, 401);
  const enquiry = new URL(req.url).searchParams.get('enquiry') ?? '';
  if (!isUuid(enquiry)) return json({ error: 'Not found' }, 404);
  const db = createAdminClient();
  const { data: jobs } = await db.from('crm_projects').select('id').eq('enquiry_id', enquiry).limit(50);
  const ids = (jobs ?? []).map((j) => j.id as string);
  if (!ids.length) return json({ tasks: [] });
  const { data, error } = await db
    .from('tasks')
    .select('id, title, due_date, due_time, status, source_key, crm_project_id')
    .in('crm_project_id', ids)
    .or('source_key.like.callback:%,source_key.like.msg:%')
    .limit(200);
  if (error) return json({ tasks: [] }); // before crm-v3.sql (no source_key): nothing to show
  const rows = data ?? [];
  // A call-back task names WhatsApp's id for the message; the chat knows the row's own.
  const waIds = rows.map((r) => String(r.source_key)).filter((k) => k.startsWith('callback:')).map((k) => k.slice(9));
  const byWa = new Map<string, string>();
  if (waIds.length) {
    const { data: m } = await db.from('whatsapp_messages').select('id, wa_message_id').eq('enquiry_id', enquiry).in('wa_message_id', waIds);
    for (const r of m ?? []) byWa.set(r.wa_message_id as string, r.id as string);
  }
  const tasks = rows
    .map((r) => {
      const key = String(r.source_key);
      const messageId = key.startsWith('callback:') ? byWa.get(key.slice(9)) : key.slice(4);
      return messageId ? { messageId, taskId: r.id as string, title: r.title as string, due: r.due_date as string | null, time: r.due_time as string | null, done: r.status === 'done', jobId: r.crm_project_id as string } : null;
    })
    .filter(Boolean);
  return json({ tasks });
}

/** Ties a task just made from a message's ⋯ menu to that message. */
export async function POST(req: Request) {
  const s = await crmSession();
  if (!s) return json({ error: 'unauthorized' }, 401);
  const b = (await req.json().catch(() => ({}))) as { messageId?: string; taskId?: string };
  if (!isUuid(b.messageId ?? '') || !isUuid(b.taskId ?? '')) return json({ error: 'Not found' }, 404);
  const db = createAdminClient();
  const { error } = await db.from('tasks').update({ source_key: `msg:${b.messageId}` }).eq('id', b.taskId).is('source_key', null);
  if (error) return json({ ok: false });
  return json({ ok: true });
}
