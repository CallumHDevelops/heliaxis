import 'server-only';
import { createAdminClient } from '@/lib/supabase/admin';
import { ukBankHolidays } from '@/lib/bank-holidays';
import { notify } from '@/lib/notify';
import { basePlace } from '@/lib/booking/book';
import { entryFromInput, loadDiary, surveyorProfileId } from '@/lib/booking/diary';
import { londonSlot, ukDate, ukTime } from '@/lib/booking/engine';
import { getBookingSettings } from '@/lib/booking/settings-server';
import { freeStarts, type Busy } from '@/lib/email/slots';
import { defaultOwnerId } from '@/lib/crm/default-owner';
import { logActivity } from '@/lib/crm/server';

/**
 * Opportunities must not lapse: a lead we messaged on WhatsApp who has not answered, after two days, gets a call task ("Call Allen
 * Cash: WhatsApp sent 2 days ago, no reply") on their job and a quarter-hour block in the owner's diary that morning, so it reminds
 * (and shows in Outlook) like any other appointment. A second nudge follows four days later; after two, it stops and says so (it is
 * for you to decide whether to let it go). At most six a day, weekday mornings only, once a day. Never messages the customer.
 */
const MIN = 60_000;
const DAY = 86_400_000;
const FIRST_AFTER_DAYS = 2;
const SECOND_AFTER_DAYS = 4;
const MAX_ROUNDS = 2;
const PER_DAY = 6;
const GAP = 'followups-day';

type Db = ReturnType<typeof createAdminClient>;

/** Which round this would be, from the rounds already made for the customer (a task each) and when the last was made. */
export function nextRound(made: { round: number; at: number }[], now: number): 1 | 2 | null {
  if (!made.length) return 1;
  const latest = made.reduce((a, b) => (b.round > a.round ? b : a));
  if (latest.round >= MAX_ROUNDS) return null;
  return now - latest.at >= SECOND_AFTER_DAYS * DAY ? ((latest.round + 1) as 2) : null;
}

export async function runFollowUps(now = new Date()): Promise<number> {
  const uk = new Date(now.toLocaleString('en-US', { timeZone: 'Europe/London' }));
  const dow = uk.getDay();
  const minutes = uk.getHours() * 60 + uk.getMinutes();
  if (dow === 0 || dow === 6 || minutes < 8 * 60 + 30 || minutes > 11 * 60) return 0;
  const db = createAdminClient();
  const today = ukDate(now.getTime());
  const { data: last } = await db.from('cms_kv').select('value').eq('key', GAP).maybeSingle();
  if (last?.value === today) return 0;
  await db.from('cms_kv').upsert({ key: GAP, value: today, updated_at: now.toISOString() });

  // Leads still being worked (not yet surveyed) whose last WhatsApp was ours, 2 to 21 days ago.
  const { data: jobs } = await db.from('crm_projects').select('id, enquiry_id, owner_id, stage, on_hold').in('stage', ['lead', 'contacted']).order('created_at', { ascending: false }).limit(600);
  const open = (jobs ?? []).filter((j) => !j.on_hold);
  if (!open.length) return 0;
  const byEnquiry = new Map(open.map((j) => [j.enquiry_id as string, j]));
  const from = new Date(now.getTime() - 21 * DAY).toISOString();
  const to = new Date(now.getTime() - FIRST_AFTER_DAYS * DAY).toISOString();
  const ids = [...byEnquiry.keys()];
  const quiet: { id: string; name: string; wa_last_message_at: string; wa_last_inbound_at: string | null }[] = [];
  for (let i = 0; i < ids.length; i += 150) {
    const { data } = await db.from('enquiries').select('id, name, wa_last_message_at, wa_last_inbound_at').in('id', ids.slice(i, i + 150)).gte('wa_last_message_at', from).lte('wa_last_message_at', to);
    for (const e of data ?? []) if (!e.wa_last_inbound_at || Date.parse(e.wa_last_inbound_at as string) < Date.parse(e.wa_last_message_at as string)) quiet.push(e as (typeof quiet)[number]);
  }
  if (!quiet.length) return 0;
  quiet.sort((a, b) => Date.parse(a.wa_last_message_at) - Date.parse(b.wa_last_message_at));

  const fallbackOwner = await defaultOwnerId(db);
  const settings = await getBookingSettings().catch(() => null);
  const made: string[] = [];
  const diaryBusy = new Map<string, Busy[]>(); // by diary (Outlook address), so calls in a row don't overlap
  const owners = new Map<string, string[]>();

  for (const e of quiet) {
    if (made.length >= PER_DAY) break;
    const job = byEnquiry.get(e.id);
    if (!job) continue;
    const { data: have } = await db.from('tasks').select('source_key, created_at').like('source_key', `followup:${e.id}:%`);
    const rounds = (have ?? []).map((t) => ({ round: Number(String(t.source_key).split(':')[2]) || 1, at: Date.parse(t.created_at as string) }));
    const round = nextRound(rounds, now.getTime());
    if (!round) continue;
    const owner = ((job.owner_id as string | null) ?? null) || fallbackOwner;
    if (!owner) continue;
    const days = Math.max(FIRST_AFTER_DAYS, Math.round((now.getTime() - Date.parse(e.wa_last_message_at)) / DAY));
    const name = (e.name || 'the customer').trim();

    // A quarter hour in their diary this morning (then the afternoon), if the diary can be read.
    let slot: { start: number; key: string } | null = null;
    if (settings) {
      try {
        const sv = (await Promise.all(settings.surveyors.map(async (x) => ((await surveyorProfileId(x)) === owner ? x : null)))).find(Boolean) ?? settings.surveyors[0];
        if (sv) {
          if (!diaryBusy.has(sv.key)) {
            const base = await basePlace(sv);
            const d = base ? await loadDiary(sv, today, today, { s: settings, base, hols: await ukBankHolidays(), fresh: true }) : null;
            diaryBusy.set(sv.key, d && (d.outlookOk || !d.outlookError) ? d.items.filter((i) => !i.allDayBlock || i.kind === 'outlook').map((i) => ({ start: i.start, end: i.end })) : []);
          }
          const busy = diaryBusy.get(sv.key)!;
          const after = Math.max(now.getTime() + 30 * MIN, londonSlot(today, '09:30'));
          const t = freeStarts(busy, today, ['09:30', '12:00'], after, { count: 1 })[0] ?? freeStarts(busy, today, ['13:00', '16:30'], after, { count: 1 })[0];
          if (t) {
            const raw = { surveyor_key: sv.key, kind: 'other', title: `Call ${name}`, all_day: false, day: today, start: ukTime(t), end: ukTime(t + 15 * MIN), where_kind: 'online', project_id: job.id };
            const made1 = await entryFromInput(raw, null, settings);
            if (!('error' in made1)) {
              const { error } = await db.from('diary_entries').insert({ ...made1.row, created_by: owner });
              if (!error) {
                busy.push({ start: t, end: t + 15 * MIN });
                slot = { start: t, key: sv.key };
              }
            }
          }
        }
      } catch {
        // No diary entry; the task still goes on.
      }
    }

    const title = `Call ${name}: WhatsApp sent ${days} days ago, no reply${round === 2 ? ' (second nudge)' : ''}`;
    const { data: task, error } = await db
      .from('tasks')
      .insert({
        title,
        notes: `We messaged ${name} on WhatsApp ${days} days ago and they have not replied. Call them, and if they don't pick up, leave it a few days and try again, or mark the opportunity Lost if they've gone cold.${slot ? ` A quarter hour is blocked in your diary at ${ukTime(slot.start)}.` : ''}`,
        assignee_id: owner,
        due_date: today,
        due_time: slot ? ukTime(slot.start) : null,
        priority: 'normal',
        status: 'todo',
        crm_project_id: job.id,
        source_key: `followup:${e.id}:${round}`,
      })
      .select('id')
      .single();
    if (error || !task) continue;
    made.push(name);
    const list = owners.get(owner) ?? [];
    list.push(`${name}${slot ? ` ${ukTime(slot.start)}` : ''}`);
    owners.set(owner, list);
    await logActivity({ enquiryId: e.id, projectId: job.id as string, kind: 'system', body: `Follow-up: no reply to our WhatsApp after ${days} days. Call task added${slot ? ` and ${ukTime(slot.start)} blocked in the diary` : ''}.` }).catch(() => null);
  }

  for (const [owner, list] of owners) {
    await notify({ userId: owner, kind: 'follow_up', title: `${list.length} follow-up call${list.length === 1 ? '' : 's'} today`, body: `${list.join(', ')}. No reply to our WhatsApp, so a call is set in your diary.`, href: '/admin/surveys' });
  }
  return made.length;
}
