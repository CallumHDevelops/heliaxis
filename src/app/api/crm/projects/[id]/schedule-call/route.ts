import { after } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { crmSession, isUuid, json, logActivity } from '@/lib/crm/server';
import { entryFromInput } from '@/lib/booking/diary';
import { londonSlot } from '@/lib/booking/engine';
import { getBookingSettings } from '@/lib/booking/settings-server';
import { schemaReady } from '@/lib/schema-ready';
import { syncTaskCalendar } from '@/lib/tasks-timed';

export const dynamic = 'force-dynamic';

const YMD = /^\d{4}-\d{2}-\d{2}$/;
const HM = /^\d{2}:\d{2}$/;
const CALL_MINUTES = 15;

/** Who the call is to, for the question "Schedule a call for this evening with Peter?". */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await crmSession())) return json({ error: 'unauthorized' }, 401);
  const { id } = await params;
  if (!isUuid(id)) return json({ error: 'Not found' }, 404);
  const db = createAdminClient();
  const { data: p } = await db.from('crm_projects').select('enquiry_id').eq('id', id).maybeSingle();
  const { data: e } = p ? await db.from('enquiries').select('name, phone').eq('id', p.enquiry_id).maybeSingle() : { data: null };
  return json({ name: e?.name ?? null, phone: e?.phone ?? null });
}

/**
 * Schedules a call to the customer, from a note that said there is one to make: a quarter hour in the person's own diary (so it
 * blocks the time and shows in Outlook) and a timed task on the job (so it reminds 30 and 15 minutes before). { day, time, note? }.
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const s = await crmSession();
  if (!s) return json({ error: 'unauthorized' }, 401);
  const { id } = await params;
  if (!isUuid(id)) return json({ error: 'Not found' }, 404);
  const b = (await req.json().catch(() => ({}))) as { day?: string; time?: string; note?: string };
  if (!YMD.test(b.day ?? '') || !HM.test(b.time ?? '')) return json({ error: 'Pick a day and a time.' }, 400);
  const day = b.day as string;
  const time = b.time as string;
  const db = createAdminClient();
  const { data: p } = await db.from('crm_projects').select('enquiry_id, title').eq('id', id).maybeSingle();
  if (!p) return json({ error: 'Not found' }, 404);
  const { data: e } = await db.from('enquiries').select('name').eq('id', p.enquiry_id).maybeSingle();
  const name = String(e?.name ?? p.title ?? 'the customer').trim();
  const start = new Date(londonSlot(day, time));
  if (start.getTime() < Date.now() - 5 * 60_000) return json({ error: 'That time has already gone.' }, 400);
  const end = `${String(Math.floor((Number(time.slice(0, 2)) * 60 + Number(time.slice(3)) + CALL_MINUTES) / 60) % 24).padStart(2, '0')}:${String((Number(time.slice(3)) + CALL_MINUTES) % 60).padStart(2, '0')}`;

  // Their own diary, when it can be told which that is: it blocks the time and goes to Outlook.
  let diary = false;
  let clashes: string[] = [];
  if ((await schemaReady()).booking) {
    const settings = await getBookingSettings();
    const mine = settings.surveyors.filter((sv) => sv.profileEmail.toLowerCase() === String(s.profile.email ?? '').toLowerCase());
    if (mine.length === 1) {
      const made = await entryFromInput({ surveyor_key: mine[0].key, kind: 'other', title: `Call ${name}`, all_day: false, day, start: time, end, where_kind: 'online', project_id: id }, null, settings);
      if (!('error' in made)) {
        const { data: over } = await db.from('diary_entries').select('title, kind, starts_at, ends_at').eq('surveyor_key', mine[0].key).is('deleted_at', null).eq('all_day', false).lt('starts_at', made.row.ends_at).gt('ends_at', made.row.starts_at).limit(3);
        clashes = (over ?? []).map((c) => String(c.title || c.kind));
        const { error } = await db.from('diary_entries').insert({ ...made.row, created_by: s.user.id });
        diary = !error;
      }
    }
  }

  const { data: task, error } = await db
    .from('tasks')
    .insert({
      title: `Call ${name}`,
      notes: (b.note ?? '').toString().slice(0, 500) || null,
      assignee_id: s.user.id,
      assignee_name: s.profile.full_name || s.profile.email || null,
      due_date: day,
      due_time: time,
      priority: 'high',
      status: 'todo',
      crm_project_id: id,
      created_by: s.user.id,
    })
    .select('id')
    .single();
  if (error || !task) return json({ error: error?.message || 'Not saved' }, 500);
  after(() => syncTaskCalendar(task.id as string));
  await logActivity({ enquiryId: p.enquiry_id as string, projectId: id, kind: 'system', body: `Call scheduled for ${day} at ${time}${diary ? ' (in your diary)' : ''}`, byId: s.user.id }).catch(() => null);
  return json({ ok: true, name, diary, clashes });
}
