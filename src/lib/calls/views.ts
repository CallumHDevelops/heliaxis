import 'server-only';
import { createAdminClient } from '@/lib/supabase/admin';
import { displayPhone } from './phone';
import type { CallAnalysis } from './analysis-schema';
import type { Segment } from './speakers';

/**
 * What the CRM screens read about calls: the list (Calls page and a record's timeline) and one call
 * in full. Audio is never in here: the player asks /api/crm/calls/<id>/audio for a short-lived link.
 */

export const CALL_FILTERS = ['all', 'unmatched', 'open_promises', 'overdue_promises', 'negative', 'failed'] as const;
export type CallFilter = (typeof CALL_FILTERS)[number];

export type CallListItem = {
  id: string;
  direction: 'inbound' | 'outbound' | null;
  kind: 'call' | 'voicemail' | 'missed';
  status: string;
  error: string | null;
  error_step: string | null;
  started_at: string | null;
  duration_s: number | null;
  audio_ms: number | null;
  has_audio: boolean;
  audio_deleted: boolean;
  phone: string;
  staff: { id: string; name: string }[];
  transferred: boolean;
  enquiry: { id: string; name: string } | null;
  project: { id: string; title: string } | null;
  supplier: { table: string; id: string; name: string } | null;
  match_method: string | null;
  match_locked: boolean;
  needs_review: boolean;
  headline: string | null;
  sentiment: string | null;
  open_promises: number;
  overdue_promises: number;
  key_moments: CallAnalysis['key_moments'];
  peaks: number[] | null;
};

const SELECT =
  'id, direction, kind, status, error, error_step, started_at, duration_s, audio_ms, audio_path, audio_deleted_at, external_e164, anonymous, staff_ids, staff_id, enquiry_id, project_id, supplier, match_method, match_locked, needs_review, internal, peaks, created_at';

type Raw = Record<string, unknown> & { id: string };

const londonToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London' }).format(new Date());

/** Names and analyses for a set of call rows, shaped for the screens. */
async function shape(rows: Raw[], withPeaks: boolean): Promise<CallListItem[]> {
  if (!rows.length) return [];
  const db = createAdminClient();
  const ids = rows.map((r) => r.id);
  const staffIds = [...new Set(rows.flatMap((r) => (r.staff_ids as string[] | null) ?? []))];
  const enqIds = [...new Set(rows.map((r) => r.enquiry_id).filter(Boolean))] as string[];
  const projIds = [...new Set(rows.map((r) => r.project_id).filter(Boolean))] as string[];
  const [people, enqs, projs, analyses, tasks] = await Promise.all([
    staffIds.length ? db.from('profiles').select('id, full_name, email').in('id', staffIds) : { data: [] },
    enqIds.length ? db.from('enquiries').select('id, name').in('id', enqIds) : { data: [] },
    projIds.length ? db.from('crm_projects').select('id, title').in('id', projIds) : { data: [] },
    db.from('call_analyses').select('call_id, result, created_at').in('call_id', ids).order('created_at', { ascending: false }),
    db.from('tasks').select('call_id, status, due_date').in('call_id', ids),
  ]);
  const name = new Map((people.data ?? []).map((p) => [p.id as string, ((p.full_name as string) || (p.email as string) || 'Someone').trim()]));
  const enq = new Map((enqs.data ?? []).map((e) => [e.id as string, (e.name as string) || 'Customer']));
  const proj = new Map((projs.data ?? []).map((p) => [p.id as string, (p.title as string) || 'Job']));
  const latest = new Map<string, CallAnalysis>();
  for (const a of analyses.data ?? []) if (!latest.has(a.call_id as string)) latest.set(a.call_id as string, a.result as CallAnalysis);
  const today = londonToday();
  const openTasks = new Map<string, { open: number; overdue: number }>();
  for (const t of tasks.data ?? []) {
    const k = t.call_id as string;
    const c = openTasks.get(k) ?? { open: 0, overdue: 0 };
    if (t.status !== 'done') {
      c.open++;
      if (t.due_date && (t.due_date as string) < today) c.overdue++;
    }
    openTasks.set(k, c);
  }
  return rows.map((r) => {
    const a = latest.get(r.id) ?? null;
    const staff = ((r.staff_ids as string[] | null) ?? []).map((id) => ({ id, name: name.get(id) ?? 'Someone' }));
    // A promise is open while the tasks made from the call are open; with no tasks, while its date hasn't passed.
    const t = openTasks.get(r.id);
    const promises = a?.promises_by_us ?? [];
    const open = t ? t.open : promises.filter((p) => !p.due || p.due >= today).length;
    const overdue = t ? t.overdue : 0;
    return {
      id: r.id,
      direction: r.direction as CallListItem['direction'],
      kind: r.kind as CallListItem['kind'],
      status: r.status as string,
      error: (r.error as string | null) ?? null,
      error_step: (r.error_step as string | null) ?? null,
      started_at: (r.started_at as string | null) ?? (r.created_at as string),
      duration_s: (r.duration_s as number | null) ?? null,
      audio_ms: (r.audio_ms as number | null) ?? null,
      has_audio: !!r.audio_path,
      audio_deleted: !!r.audio_deleted_at,
      phone: r.anonymous ? 'Withheld number' : displayPhone(r.external_e164 as string | null),
      staff,
      transferred: staff.length > 1,
      enquiry: r.enquiry_id ? { id: r.enquiry_id as string, name: enq.get(r.enquiry_id as string) ?? 'Customer' } : null,
      project: r.project_id ? { id: r.project_id as string, title: proj.get(r.project_id as string) ?? 'Job' } : null,
      supplier: (r.supplier as CallListItem['supplier']) ?? null,
      match_method: (r.match_method as string | null) ?? null,
      match_locked: !!r.match_locked,
      needs_review: !!r.needs_review,
      headline: a?.headline ?? null,
      sentiment: a?.sentiment?.value ?? null,
      open_promises: open,
      overdue_promises: overdue,
      key_moments: a?.key_moments ?? [],
      peaks: withPeaks ? ((r.peaks as number[] | null) ?? null) : null,
    };
  });
}

/** The Calls page: newest first, filtered. Promise and sentiment filters work on the latest 500. */
export async function listCalls(opts: { filter?: CallFilter; enquiryId?: string; projectId?: string; limit?: number; before?: string } = {}): Promise<CallListItem[]> {
  const db = createAdminClient();
  const filter = opts.filter ?? 'all';
  const limit = Math.min(Math.max(opts.limit ?? 50, 1), 200);
  let q = db.from('calls').select(SELECT).eq('internal', false).order('started_at', { ascending: false, nullsFirst: false });
  if (opts.enquiryId) q = q.eq('enquiry_id', opts.enquiryId);
  if (opts.projectId) q = q.eq('project_id', opts.projectId);
  if (opts.before) q = q.lt('started_at', opts.before);
  if (filter === 'unmatched') q = q.is('enquiry_id', null).is('supplier', null).neq('status', 'skipped');
  if (filter === 'failed') q = q.eq('status', 'failed');
  const post = filter === 'open_promises' || filter === 'overdue_promises' || filter === 'negative';
  const { data, error } = await q.limit(post ? 500 : limit);
  if (error) throw new Error(error.message);
  let items = await shape((data ?? []) as Raw[], !post);
  if (filter === 'open_promises') items = items.filter((c) => c.open_promises > 0);
  if (filter === 'overdue_promises') items = items.filter((c) => c.overdue_promises > 0);
  if (filter === 'negative') items = items.filter((c) => c.sentiment === 'negative');
  return items.slice(0, limit);
}

/** Calls for one timeline, keyed by call id (the timeline entries carry meta.call_id). */
export async function callsByIds(ids: string[]): Promise<Record<string, CallListItem>> {
  if (!ids.length) return {};
  const { data } = await createAdminClient().from('calls').select(SELECT).in('id', ids.slice(0, 200));
  const items = await shape((data ?? []) as Raw[], true);
  return Object.fromEntries(items.map((c) => [c.id, c]));
}

export type CallDetail = CallListItem & {
  transcript: { segments: Segment[]; speaker_confidence: string | null; model: string | null } | null;
  analysis: { id: string; result: CallAnalysis; model: string; prompt_version: string; approved: number[]; created_at: string } | null;
  tasks: { id: string; title: string; status: string; due_date: string | null; source_key: string | null }[];
  match_note: string | null;
};

export async function callDetail(id: string): Promise<CallDetail | null> {
  const db = createAdminClient();
  const { data: row } = await db.from('calls').select(`${SELECT}, match_note`).eq('id', id).maybeSingle();
  if (!row) return null;
  const [item] = await shape([row as Raw], true);
  const [tr, an, tasks] = await Promise.all([
    db.from('call_transcripts').select('segments, speaker_confidence, model, created_at').eq('call_id', id).order('created_at', { ascending: false }).limit(1).maybeSingle(),
    db.from('call_analyses').select('id, result, model, prompt_version, approved_updates, created_at').eq('call_id', id).order('created_at', { ascending: false }).limit(1).maybeSingle(),
    db.from('tasks').select('id, title, status, due_date, source_key').eq('call_id', id).order('created_at'),
  ]);
  const approved = ((an.data?.approved_updates as { index: number }[] | null) ?? []).map((u) => u.index);
  return {
    ...item!,
    match_note: ((row as Raw).match_note as string | null) ?? null,
    transcript: tr.data ? { segments: (tr.data.segments as Segment[]) ?? [], speaker_confidence: (tr.data.speaker_confidence as string | null) ?? null, model: (tr.data.model as string | null) ?? null } : null,
    analysis: an.data
      ? { id: an.data.id as string, result: an.data.result as CallAnalysis, model: an.data.model as string, prompt_version: an.data.prompt_version as string, approved, created_at: an.data.created_at as string }
      : null,
    tasks: (tasks.data ?? []) as CallDetail['tasks'],
  };
}

/** A download name people can file: "Heliaxis call 2026-12-03 1415 Jones inbound.mp3". */
export function downloadName(c: { started_at: string | null; direction: string | null; enquiryName: string | null; phone: string }): string {
  const d = c.started_at ? new Date(c.started_at) : new Date();
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
      .formatToParts(d)
      .map((p) => [p.type, p.value])
  );
  const who = (c.enquiryName?.trim().split(/\s+/).at(-1) || c.phone.replace(/\s+/g, '')).replace(/[^\w-]+/g, '') || 'unknown';
  return `Heliaxis call ${parts.year}-${parts.month}-${parts.day} ${parts.hour}${parts.minute} ${who} ${c.direction ?? 'call'}.mp3`;
}

export async function audit(callId: string | null, userId: string | null, action: string, meta: Record<string, unknown> = {}) {
  await createAdminClient().from('call_audit').insert({ call_id: callId, user_id: userId, action, meta });
}
