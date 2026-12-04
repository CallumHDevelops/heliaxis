import 'server-only';
import { createHash } from 'node:crypto';
import { recordAiCost } from '@/lib/ai-usage';
import { notify } from '@/lib/notify';
import { canAccess } from '@/lib/portals';
import { createAdminClient } from '@/lib/supabase/admin';
import { analyseCall } from './analyse';
import type { CallAnalysis } from './analysis-schema';
import { processAudio } from './audio';
import { matchNumber, openJobs, type MatchResult } from './match';
import { toE164 } from './phone';
import { addNote, audioUrl, getCdrByCallId, listUsers, RinkelError, type RinkelCdr, type RinkelUser, updateNote } from './rinkel';
import { getCallSettings } from './settings';
import { mapSpeakers, toSegments, type Segment } from './speakers';
import { ASSEMBLYAI_MODEL, ASSEMBLYAI_USD_PER_HOUR, transcriber, type ProviderTranscript } from './transcription';

/**
 * The call pipeline. A `calls` row is the unit of work and its `status` the step it has reached:
 *
 *   received → fetched → transcribing → transcribed → analysed → linked      (or failed / skipped)
 *
 * Every step is idempotent on the Rinkel call id: running one twice gives the same row, the same
 * stored file (keyed by call id), the same timeline entry (one per call) and the same tasks
 * (source_key rinkel:<callId>:<n>). The worker (/api/cron/calls) claims due rows and runs as many
 * steps as fit in its time; a transient failure backs off and retries, a permanent one is `failed`
 * with the step and error kept for the Retry button.
 *
 * Nothing here logs transcripts, audio URLs or phone numbers.
 */

export const BUCKET = 'call-recordings';
export type CallRow = {
  id: string;
  rinkel_call_id: string;
  rinkel_cdr_id: string | null;
  direction: 'inbound' | 'outbound' | null;
  kind: 'call' | 'voicemail' | 'missed';
  cause: string | null;
  external_e164: string | null;
  anonymous: boolean;
  rinkel_user_ids: string[];
  staff_ids: string[];
  staff_id: string | null;
  started_at: string | null;
  duration_s: number | null;
  rinkel_recording_id: string | null;
  rinkel_voicemail_id: string | null;
  rinkel_note_id: string | null;
  audio_path: string | null;
  audio_ms: number | null;
  status: string;
  error: string | null;
  error_step: string | null;
  attempts: number;
  aai_transcript_id: string | null;
  enquiry_id: string | null;
  project_id: string | null;
  contact_id: string | null;
  supplier: { table: string; id: string; name: string } | null;
  internal: boolean;
  match_locked: boolean;
  needs_review: boolean;
  activity_id: string | null;
  created_at: string;
};

const db = () => createAdminClient();
const now = () => new Date().toISOString();
const MIN = 60_000;

export class PermanentError extends Error {}

/** A storage path keyed by the call id (opaque, so made path-safe, with a hash to keep it unique). */
export function audioPathFor(callId: string, startedAt: string | null): string {
  const d = new Date(startedAt || Date.now());
  const safe = callId.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 60) || 'call';
  const h = createHash('sha256').update(callId).digest('hex').slice(0, 10);
  return `${d.getUTCFullYear()}/${String(d.getUTCMonth() + 1).padStart(2, '0')}/${safe}-${h}.mp3`;
}

/* ── 1. Ingest: a webhook event or the reconciliation job says a call exists ─────────────────── */

export async function ingestCall(callId: string, hint: { cause?: string | null; from?: string | null; to?: string | null; at?: string | null; users?: string[] } = {}): Promise<{ id: string; created: boolean }> {
  const client = db();
  const { data: have } = await client.from('calls').select('id, status').eq('rinkel_call_id', callId).maybeSingle();
  if (have) {
    if (hint.cause) await client.from('calls').update({ cause: hint.cause, updated_at: now() }).eq('id', have.id).is('cause', null);
    return { id: have.id as string, created: false };
  }
  const { data, error } = await client
    .from('calls')
    .upsert(
      {
        rinkel_call_id: callId,
        cause: hint.cause ?? null,
        started_at: hint.at ?? null,
        rinkel_user_ids: hint.users ?? [],
        status: 'received',
        next_attempt_at: now(),
      },
      { onConflict: 'rinkel_call_id', ignoreDuplicates: true }
    )
    .select('id')
    .maybeSingle();
  if (error) throw new Error(`could not save the call: ${error.message}`);
  if (data) return { id: data.id as string, created: true };
  const { data: again } = await client.from('calls').select('id').eq('rinkel_call_id', callId).single();
  return { id: again!.id as string, created: false };
}

/**
 * A call placed from our own dialler (Twilio): the recording is already in hand, so the call goes in at "fetched",
 * with the number dialled, who dialled and (when they dialled from a job) which job. It joins the same steps as any call from there.
 */
export async function ingestOwnCall(o: { callId: string; to: string; callerId: string | null; staffId: string | null; projectId: string | null; durationS: number; audio: Uint8Array }): Promise<{ id: string; created: boolean }> {
  const client = db();
  const rinkelCallId = `tw:${o.callId}`;
  const { data: have } = await client.from('calls').select('id').eq('rinkel_call_id', rinkelCallId).maybeSingle();
  if (have) return { id: have.id as string, created: false };
  const { mp3, peaks, durationMs } = await processAudio(o.audio);
  const startedAt = new Date(Date.now() - Math.max(o.durationS, Math.round(durationMs / 1000)) * 1000).toISOString();
  const path = audioPathFor(rinkelCallId, startedAt);
  const up = await client.storage.from(BUCKET).upload(path, mp3, { contentType: 'audio/mpeg', upsert: true });
  if (up.error) throw new Error(`could not store the recording: ${up.error.message}`);
  const match = await matchPatch(o.to);
  const patch: Record<string, unknown> = { ...match };
  if (o.projectId) {
    const { data: p } = await client.from('crm_projects').select('id, enquiry_id').eq('id', o.projectId).maybeSingle();
    if (p) Object.assign(patch, { project_id: p.id, enquiry_id: p.enquiry_id ?? patch.enquiry_id ?? null, match_method: 'dialled', match_note: 'Dialled from this job', needs_review: false });
  }
  const { data, error } = await client
    .from('calls')
    .upsert(
      {
        rinkel_call_id: rinkelCallId,
        direction: 'outbound',
        kind: 'call',
        cause: 'ANSWERED',
        external_e164: o.to,
        external_raw: o.to,
        internal_number: o.callerId,
        staff_ids: o.staffId ? [o.staffId] : [],
        staff_id: o.staffId,
        started_at: startedAt,
        duration_s: o.durationS || Math.round(durationMs / 1000),
        audio_path: path,
        audio_bytes: mp3.length,
        audio_ms: durationMs,
        peaks,
        ...patch,
        status: 'fetched',
        next_attempt_at: now(),
      },
      { onConflict: 'rinkel_call_id', ignoreDuplicates: true }
    )
    .select('id')
    .maybeSingle();
  if (error) throw new Error(`could not save the call: ${error.message}`);
  if (data) return { id: data.id as string, created: true };
  const { data: again } = await client.from('calls').select('id').eq('rinkel_call_id', rinkelCallId).single();
  return { id: again!.id as string, created: false };
}

/* ── 2. Fetch: the call detail record, the audio, the match ─────────────────────────────────────── */

let usersCache: { at: number; users: RinkelUser[] } | null = null;
async function rinkelUsers(): Promise<RinkelUser[]> {
  if (usersCache && Date.now() - usersCache.at < 10 * MIN) return usersCache.users;
  const users = await listUsers().catch(() => usersCache?.users ?? []);
  usersCache = { at: Date.now(), users };
  return users;
}

/** Rinkel users to CRM staff, by email (case-insensitive), in the order they handled the call. */
export async function staffFor(userIds: string[], cdrUsers: RinkelUser[]): Promise<string[]> {
  if (!userIds.length) return [];
  const all = await rinkelUsers();
  const emails = userIds
    .map((id) => (all.find((u) => u.id === id)?.email || cdrUsers.find((u) => u.id === id)?.email || '').toLowerCase())
    .filter(Boolean);
  if (!emails.length) return [];
  const { data } = await db().from('profiles').select('id, email').in('email', [...new Set(emails)]);
  const byEmail = new Map((data ?? []).map((p) => [String(p.email).toLowerCase(), p.id as string]));
  return [...new Set(emails.map((e) => byEmail.get(e)).filter((x): x is string => !!x))];
}

export function kindOf(cdr: Pick<RinkelCdr, 'status'>): CallRow['kind'] {
  return cdr.status === 'VOICEMAIL' ? 'voicemail' : cdr.status === 'MISSED' ? 'missed' : 'call';
}

async function stepFetch(call: CallRow): Promise<Partial<CallRow> & { status: string }> {
  let cdr: RinkelCdr;
  try {
    cdr = await getCdrByCallId(call.rinkel_call_id);
  } catch (e) {
    // Right after hang-up the record can lag; a call forwarded by a voice menu never gets one.
    if (e instanceof RinkelError && e.status === 404) {
      if (Date.now() - Date.parse(call.created_at) > 6 * 60 * MIN) return { status: 'skipped', error: 'Rinkel has no call record for this call id (for example a call forwarded by a voice menu).' } as never;
      throw new Error('call record not ready yet');
    }
    throw e;
  }
  const userIds = (cdr.users?.length ? cdr.users : cdr.user ? [cdr.user] : []).map((u) => u.id);
  const staffIds = await staffFor(userIds, cdr.users ?? []);
  const external = cdr.externalNumber?.anonymous ? null : toE164(cdr.externalNumber?.e164 ?? cdr.externalNumber?.localized ?? null);
  const kind = kindOf(cdr);
  const patch: Partial<CallRow> & Record<string, unknown> = {
    rinkel_cdr_id: cdr.id,
    direction: cdr.direction,
    kind,
    rinkel_status: cdr.status,
    missed_reason: cdr.missedReason,
    external_e164: external,
    external_raw: cdr.externalNumber?.localized ?? null,
    anonymous: !!cdr.externalNumber?.anonymous,
    internal_number: cdr.internalNumber?.number ?? null,
    internal_label: cdr.internalNumber?.label ?? null,
    rinkel_user_ids: userIds,
    staff_ids: staffIds,
    staff_id: staffIds[0] ?? null,
    started_at: cdr.date,
    duration_s: cdr.duration,
    rinkel_recording_id: cdr.callRecording?.id ?? null,
    rinkel_voicemail_id: cdr.voicemail?.id ?? null,
    rinkel_insights: cdr.insights?.summary ? { summary: cdr.insights.summary, sentiment: cdr.insights.sentiment ?? null, topics: cdr.insights.topics ?? [] } : undefined,
  };
  if (patch.rinkel_insights === undefined) delete patch.rinkel_insights;

  // Who it was with (a hand-corrected match is kept).
  if (!call.match_locked) Object.assign(patch, await matchPatch(external));
  if (patch.internal) return { ...patch, status: 'skipped', error: null } as never;

  // The audio: the recording, or the voicemail. Copied to our storage (Rinkel keeps it ~60 days).
  const source = cdr.callRecording ? { kind: 'call-recording' as const, id: cdr.callRecording.id } : cdr.voicemail ? { kind: 'voicemail' as const, id: cdr.voicemail.id } : null;
  if (source && !call.audio_path) {
    const url = await audioUrl(source.kind, source.id);
    const res = await fetch(url, { cache: 'no-store' });
    if (!res.ok) throw new Error(`audio download failed (${res.status})`);
    const bytes = new Uint8Array(await res.arrayBuffer());
    const { mp3, peaks, durationMs } = await processAudio(bytes);
    const path = audioPathFor(call.rinkel_call_id, cdr.date);
    const { error } = await db().storage.from(BUCKET).upload(path, mp3, { contentType: 'audio/mpeg', upsert: true });
    if (error) throw new Error(`could not store the recording: ${error.message}`);
    Object.assign(patch, { audio_path: path, audio_bytes: mp3.length, audio_ms: durationMs, peaks });
  }
  return { ...patch, status: 'fetched', error: null };
}

export async function matchPatch(external: string | null): Promise<Record<string, unknown>> {
  const m: MatchResult = await matchNumber(external);
  const base = { enquiry_id: null, project_id: null, contact_id: null, supplier: null, internal: false, match_method: m.method, match_note: null as string | null, needs_review: false };
  if (m.kind === 'internal') return { ...base, internal: true };
  if (m.kind === 'supplier') return { ...base, supplier: { table: m.table, id: m.id, name: m.name } };
  if (m.kind === 'unmatched') return { ...base, needs_review: true };
  const jobs = await openJobs(m.projectIds);
  // A provisional job (the most recently active open one); the analysis can pick a better one.
  return {
    ...base,
    enquiry_id: m.enquiryId,
    contact_id: m.contactId,
    project_id: jobs[0]?.id ?? m.projectIds[0] ?? null,
    match_note: m.ambiguous ? 'This number is on more than one customer.' : jobs.length > 1 ? `${jobs.length} open jobs: picked the most recently active.` : null,
    needs_review: m.ambiguous,
  };
}

/* ── 3. Transcribe (AssemblyAI, EU) ──────────────────────────────────────────────────────────────── */

const appOrigin = () => (process.env.CALLS_PUBLIC_URL || process.env.NEXT_PUBLIC_SITE_URL || 'https://heliaxis.co.uk').replace(/\/$/, '');

async function stepSubmit(call: CallRow): Promise<Partial<CallRow> & { status: string; next_attempt_at?: string }> {
  if (call.aai_transcript_id) return { status: 'transcribing', next_attempt_at: new Date(Date.now() + 10 * MIN).toISOString() };
  const { data: file, error } = await db().storage.from(BUCKET).download(call.audio_path!);
  if (error || !file) throw new Error(`could not read the stored recording: ${error?.message ?? 'missing'}`);
  const settings = await getCallSettings();
  const { data: staff } = await db().from('profiles').select('full_name').eq('status', 'approved');
  const staffNames = [...new Set((staff ?? []).map((p) => String(p.full_name || '').trim()).filter(Boolean))];
  const secret = process.env.ASSEMBLYAI_WEBHOOK_SECRET;
  const { id } = await transcriber().submit(new Uint8Array(await file.arrayBuffer()), 'audio/mpeg', {
    speakers: call.kind === 'voicemail' ? null : 2,
    keyterms: [...settings.keyterms, ...staffNames],
    webhookUrl: secret ? `${appOrigin()}/api/webhooks/assemblyai/${call.id}` : null,
    webhookHeader: secret ? { name: 'x-heliaxis-callback', value: secret } : null,
  });
  // The webhook normally moves it on; this is the polling fallback.
  return { status: 'transcribing', aai_transcript_id: id, next_attempt_at: new Date(Date.now() + 10 * MIN).toISOString() } as never;
}

async function staffNameOf(id: string | null): Promise<string | null> {
  if (!id) return null;
  const { data } = await db().from('profiles').select('full_name, email').eq('id', id).maybeSingle();
  return (data?.full_name as string) || (data?.email as string) || null;
}

async function customerNameOf(call: Pick<CallRow, 'enquiry_id' | 'contact_id' | 'supplier'>): Promise<string | null> {
  if (call.supplier) return call.supplier.name;
  if (call.contact_id) {
    const { data } = await db().from('crm_contacts').select('name').eq('id', call.contact_id).maybeSingle();
    if (data?.name) return data.name as string;
  }
  if (call.enquiry_id) {
    const { data } = await db().from('enquiries').select('name').eq('id', call.enquiry_id).maybeSingle();
    if (data?.name) return data.name as string;
  }
  return null;
}

const firstName = (n: string | null) => (n || '').trim().split(/\s+/)[0] || '';

/** Store a finished transcript (from the webhook or the poll), then delete it at AssemblyAI. */
export async function storeTranscript(call: CallRow, t: Extract<ProviderTranscript, { status: 'completed' }>) {
  const staffName = await staffNameOf(call.staff_id);
  const customerName = await customerNameOf(call);
  const { data: staffAll } = await db().from('profiles').select('full_name').eq('status', 'approved');
  const staffFirst = call.staff_id ? [firstName(staffName)] : (staffAll ?? []).map((p) => firstName(p.full_name as string));
  const mapping = mapSpeakers(t.utterances, { direction: call.direction, staffFirstNames: staffFirst.filter(Boolean), customerFirstName: firstName(customerName), voicemail: call.kind === 'voicemail' });
  const segments = toSegments(t.utterances, mapping, {
    staff: staffName ? `${firstName(staffName)} (Heliaxis)` : 'Heliaxis',
    customer: customerName ? customerName : 'Customer',
  });
  const client = db();
  // One transcript per run; a re-transcription replaces the earlier one.
  await client.from('call_transcripts').delete().eq('call_id', call.id);
  const { error } = await client.from('call_transcripts').insert({
    call_id: call.id,
    provider: 'assemblyai',
    model: t.model ?? ASSEMBLYAI_MODEL,
    language: t.language,
    segments,
    full_text: t.text,
    speaker_map: mapping.map,
    speaker_confidence: mapping.confidence,
    audio_ms: t.audio_ms,
  });
  if (error) throw new Error(`could not save the transcript: ${error.message}`);
  const seconds = (t.audio_ms ?? call.audio_ms ?? 0) / 1000;
  await recordAiCost('call_transcription', `assemblyai/${t.model ?? ASSEMBLYAI_MODEL}`, (seconds / 3600) * ASSEMBLYAI_USD_PER_HOUR, call.id);
  if (call.aai_transcript_id) await transcriber().remove(call.aai_transcript_id).catch(() => null);
  await client.from('calls').update({ status: 'transcribed', aai_transcript_id: null, error: null, error_step: null, attempts: 0, next_attempt_at: now(), updated_at: now() }).eq('id', call.id);
}

async function stepPoll(call: CallRow): Promise<Partial<CallRow> & { status: string; next_attempt_at?: string } | null> {
  if (!call.aai_transcript_id) return { status: 'fetched', next_attempt_at: now() } as never;
  const t = await transcriber().get(call.aai_transcript_id);
  if (t.status === 'completed') {
    await storeTranscript(call, t);
    return null; // storeTranscript saved the row
  }
  if (t.status === 'error') {
    await transcriber().remove(call.aai_transcript_id).catch(() => null);
    throw new PermanentError(`transcription failed: ${t.error}`);
  }
  if (Date.now() - Date.parse(call.created_at) > 6 * 60 * MIN) throw new PermanentError('transcription did not finish within 6 hours');
  return { status: 'transcribing', next_attempt_at: new Date(Date.now() + 5 * MIN).toISOString() } as never;
}

/* ── 4. Analyse (Claude) ─────────────────────────────────────────────────────────────────────────── */

export async function latestTranscript(callId: string) {
  const { data } = await db().from('call_transcripts').select('id, segments, speaker_confidence, speaker_map').eq('call_id', callId).order('created_at', { ascending: false }).limit(1).maybeSingle();
  return data as { id: string; segments: Segment[]; speaker_confidence: 'high' | 'low'; speaker_map: Record<string, string> } | null;
}

async function stepAnalyse(call: CallRow): Promise<Partial<CallRow> & { status: string }> {
  const tr = await latestTranscript(call.id);
  if (!tr) return { status: 'fetched' } as never;
  if (!tr.segments.length) return { status: 'analysed', error: 'Nothing was said on the recording.' } as never;
  const jobs = call.enquiry_id ? await openJobs(await jobIdsFor(call.enquiry_id)) : [];
  const out = await analyseCall(
    {
      callAt: call.started_at || call.created_at,
      direction: call.direction,
      voicemail: call.kind === 'voicemail',
      durationMs: call.audio_ms ?? (call.duration_s != null ? call.duration_s * 1000 : null),
      staffName: await staffNameOf(call.staff_id),
      customerName: await customerNameOf(call),
      speakerConfidence: tr.speaker_confidence,
      speakerNote: tr.speaker_confidence === 'high' ? 'introductions heard' : 'introductions unclear: check who said what',
      openJobs: jobs,
    },
    tr.segments,
    call.id
  );
  if (!out.ok) throw new PermanentError(out.error);
  const { error } = await db().from('call_analyses').insert({ call_id: call.id, transcript_id: tr.id, model: out.model, prompt_version: out.promptVersion, result: out.result });
  if (error) throw new Error(`could not save the analysis: ${error.message}`);
  // The analysis picks the job when it is clear, unless someone set it by hand.
  const pm = out.result.project_match;
  const patch: Partial<CallRow> & Record<string, unknown> = { status: 'analysed', error: null };
  if (!call.match_locked && pm.project_id && pm.confidence !== 'low') {
    patch.project_id = pm.project_id;
    patch.match_note = `Job picked from the conversation: ${pm.reason}`.slice(0, 300);
  } else if (!call.match_locked && jobs.length > 1) {
    patch.needs_review = true;
  }
  return patch as never;
}

async function jobIdsFor(enquiryId: string): Promise<string[]> {
  const { data } = await db().from('crm_projects').select('id').eq('enquiry_id', enquiryId);
  return (data ?? []).map((p) => p.id as string);
}

export async function latestAnalysis(callId: string) {
  const { data } = await db().from('call_analyses').select('id, result, model, prompt_version, approved_updates, created_at').eq('call_id', callId).order('created_at', { ascending: false }).limit(1).maybeSingle();
  return data as { id: string; result: CallAnalysis; model: string; prompt_version: string; approved_updates: unknown[]; created_at: string } | null;
}

/* ── 5. Link: the timeline entry, tasks, notifications, the Rinkel note ──────────────────────────── */

export function activityBody(call: Pick<CallRow, 'kind' | 'direction' | 'audio_path'>, a: CallAnalysis | null): string {
  if (a?.headline) return a.headline;
  if (call.kind === 'missed') return call.direction === 'outbound' ? 'Called, no answer' : 'Missed call';
  if (call.kind === 'voicemail') return 'Voicemail';
  return call.audio_path ? 'Call recorded' : 'Call (not recorded)';
}

export async function stepLink(call: CallRow): Promise<Partial<CallRow> & { status: string }> {
  const client = db();
  const analysis = await latestAnalysis(call.id);
  const a = analysis?.result ?? null;
  let activityId = call.activity_id;

  if (call.enquiry_id) {
    const meta = {
      source: 'rinkel',
      call_id: call.id,
      rinkel_call_id: call.rinkel_call_id,
      direction: call.direction,
      call_kind: call.kind,
      duration_s: call.duration_s,
      recording: !!call.audio_path,
      analysis_id: analysis?.id ?? null,
      staff_ids: call.staff_ids,
    };
    const row = { enquiry_id: call.enquiry_id, project_id: call.project_id, kind: 'call', body: activityBody(call, a), meta, by_id: call.staff_id, at: call.started_at || call.created_at };
    if (activityId) {
      const { data } = await client.from('crm_activities').update(row).eq('id', activityId).select('id').maybeSingle();
      if (!data) activityId = null;
    }
    if (!activityId) {
      // One entry per call: look for one made by an earlier run before adding.
      const { data: found } = await client.from('crm_activities').select('id').eq('kind', 'call').eq('meta->>call_id', call.id).limit(1).maybeSingle();
      if (found) {
        activityId = found.id as string;
        await client.from('crm_activities').update(row).eq('id', activityId);
      } else {
        const { data, error } = await client.from('crm_activities').insert(row).select('id').single();
        if (error) throw new Error(`could not add the timeline entry: ${error.message}`);
        activityId = data.id as string;
      }
    }
  } else if (activityId) {
    // No longer matched to a customer: the entry goes.
    await client.from('crm_activities').delete().eq('id', activityId);
    activityId = null;
  }

  if (a && !call.internal) await makeTasks(call, a);
  if (a) await notifyAbout(call, a);
  else if (call.needs_review && !call.supplier) await notifyUnmatched(call);
  if (a && call.rinkel_cdr_id) await noteToRinkel(call, a).catch(() => null);

  return { status: 'linked', activity_id: activityId, error: null } as never;
}

export const taskKey = (callId: string, n: number) => `rinkel:${callId}:${n}`;

async function makeTasks(call: CallRow, a: CallAnalysis) {
  const ours = a.follow_up_tasks.filter((t) => t.owner === 'us');
  if (!ours.length || !call.staff_id) return;
  const client = db();
  const { data: have } = await client.from('tasks').select('source_key').like('source_key', `rinkel:${call.rinkel_call_id.replace(/[%_]/g, '\\$&')}:%`);
  const taken = new Set((have ?? []).map((t) => t.source_key as string));
  const staffName = await staffNameOf(call.staff_id);
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London' }).format(new Date());
  const rows = ours
    .map((t, i) => ({ t, key: taskKey(call.rinkel_call_id, i + 1) }))
    .filter(({ key }) => !taken.has(key))
    .map(({ t, key }) => ({
      title: t.title,
      notes: `From a call on ${new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(call.started_at || call.created_at))}. ${a.headline}`,
      assignee_id: call.staff_id,
      assignee_name: staffName,
      due_date: t.due ?? today,
      priority: t.priority,
      status: 'todo',
      crm_project_id: call.project_id,
      source_key: key,
      call_id: call.id,
    }));
  if (rows.length) {
    const { error } = await client.from('tasks').insert(rows);
    // A unique clash means another run made them first: fine.
    if (error && error.code !== '23505') throw new Error(`could not add tasks: ${error.message}`);
  }
}

const callHref = (call: Pick<CallRow, 'id' | 'project_id'>) => (call.project_id ? `/admin/crm/${call.project_id}?tab=activity&call=${call.id}` : `/admin/crm/calls?call=${call.id}`);

async function notifyAbout(call: CallRow, a: CallAnalysis) {
  if (!call.staff_id || (!a.promises_by_us.length && !a.risks.length)) return;
  const who = (await customerNameOf(call)) || 'a caller';
  const bits = [a.promises_by_us.length ? `${a.promises_by_us.length} promise${a.promises_by_us.length === 1 ? '' : 's'} to keep` : '', a.risks.length ? `${a.risks.length} risk${a.risks.length === 1 ? '' : 's'} flagged` : ''].filter(Boolean);
  await notify({ userId: call.staff_id, kind: 'call_analysed', title: `Call with ${who}: ${bits.join(', ')}`, body: a.headline, href: callHref(call), ref: `call:${call.id}` }).catch(() => null);
}

async function notifyUnmatched(call: CallRow) {
  const { data: people } = await db().from('profiles').select('*').eq('status', 'approved').eq('role', 'admin');
  await Promise.all(
    (people ?? [])
      .filter((p) => canAccess(p, 'crm'))
      .map((p) =>
        notify({ userId: p.id as string, kind: 'call_unmatched', title: call.anonymous ? 'A call from a withheld number needs assigning' : 'A call from an unknown number needs assigning', href: `/admin/crm/calls?filter=unmatched&call=${call.id}`, ref: `call:${call.id}` }).catch(() => null)
      )
  );
}

async function noteToRinkel(call: CallRow, a: CallAnalysis) {
  const settings = await getCallSettings();
  if (!settings.rinkelNotes || !call.rinkel_cdr_id) return;
  const content = `Heliaxis CRM: ${a.headline}\n\n${a.summary}`.slice(0, 1500);
  if (call.rinkel_note_id) await updateNote(call.rinkel_cdr_id, call.rinkel_note_id, content);
  else {
    const note = await addNote(call.rinkel_cdr_id, content);
    await db().from('calls').update({ rinkel_note_id: note.id }).eq('id', call.id);
  }
}

/* ── The worker ───────────────────────────────────────────────────────────────────────────────── */

const BACKOFF_MIN = [1, 5, 15, 60, 180, 360];
const MAX_ATTEMPTS = BACKOFF_MIN.length;

/** One step for one call. Returns true if it moved (so the worker can run the next step at once). */
export async function advance(call: CallRow): Promise<boolean> {
  const step = call.status;
  try {
    let patch: (Partial<CallRow> & { status: string; next_attempt_at?: string }) | null;
    if (step === 'received') patch = await stepFetch(call);
    else if (step === 'fetched') {
      if (call.internal) patch = { status: 'skipped' } as never;
      else if (!call.audio_path || call.kind === 'missed') patch = { status: 'analysed' } as never; // nothing to transcribe: straight to linking
      else patch = await stepSubmit(call);
    } else if (step === 'transcribing') patch = await stepPoll(call);
    else if (step === 'transcribed') patch = await stepAnalyse(call);
    else if (step === 'analysed') patch = await stepLink(call);
    else return false;
    if (patch) {
      await db()
        .from('calls')
        .update({ ...patch, attempts: 0, error_step: patch.status === 'skipped' ? null : null, next_attempt_at: patch.next_attempt_at ?? now(), locked_until: null, updated_at: now() })
        .eq('id', call.id);
    }
    return true;
  } catch (e) {
    const msg = (e instanceof Error ? e.message : String(e)).slice(0, 500);
    const attempts = call.attempts + 1;
    const permanent = e instanceof PermanentError || attempts >= MAX_ATTEMPTS;
    await db()
      .from('calls')
      .update({
        status: permanent ? 'failed' : step,
        error: msg,
        error_step: step,
        attempts,
        next_attempt_at: permanent ? null : new Date(Date.now() + BACKOFF_MIN[Math.min(attempts - 1, BACKOFF_MIN.length - 1)]! * MIN).toISOString(),
        locked_until: null,
        updated_at: now(),
      })
      .eq('id', call.id);
    console.error(`[calls] ${call.id} step ${step} failed (attempt ${attempts}${permanent ? ', giving up' : ''}): ${msg.replace(/\+?\d[\d\s]{7,}/g, '[number]')}`);
    return false;
  }
}

/** Claim a call for this run (so two runs never work on it at once). */
async function claim(id: string, ms: number): Promise<CallRow | null> {
  const until = new Date(Date.now() + ms).toISOString();
  const { data } = await db()
    .from('calls')
    .update({ locked_until: until })
    .eq('id', id)
    .or(`locked_until.is.null,locked_until.lt.${now()}`)
    .select('*')
    .maybeSingle();
  return (data as CallRow) ?? null;
}

/** Run every step it can for one call, within the time left. */
export async function processCall(id: string, deadline = Date.now() + 50_000): Promise<CallRow | null> {
  let call = await claim(id, Math.max(30_000, deadline - Date.now() + 10_000));
  if (!call) return null;
  for (let i = 0; i < 6 && Date.now() < deadline - 5_000; i++) {
    const before = call.status;
    const moved = await advance(call);
    const { data } = await db().from('calls').select('*').eq('id', id).single();
    call = data as CallRow;
    if (!moved || call.status === before || ['linked', 'failed', 'skipped', 'transcribing'].includes(call.status)) break;
    // Keep the claim while working through the steps.
    await db().from('calls').update({ locked_until: new Date(deadline + 10_000).toISOString() }).eq('id', id);
  }
  await db().from('calls').update({ locked_until: null }).eq('id', id);
  return call;
}

export async function runDue(budgetMs = 50_000): Promise<{ processed: number; ids: string[] }> {
  const deadline = Date.now() + budgetMs;
  const { data } = await db()
    .from('calls')
    .select('id')
    .not('status', 'in', '(linked,failed,skipped)')
    .lte('next_attempt_at', now())
    .order('next_attempt_at', { ascending: true })
    .limit(10);
  const ids: string[] = [];
  for (const r of data ?? []) {
    if (Date.now() > deadline - 10_000) break;
    const c = await processCall(r.id as string, deadline);
    if (c) ids.push(r.id as string);
  }
  return { processed: ids.length, ids };
}

/** Put a failed call back to the step it failed at (or a chosen step) for the worker to pick up. */
export async function retryCall(id: string, from?: 'received' | 'transcribed' | 'analysed') {
  const { data } = await db().from('calls').select('status, error_step').eq('id', id).single();
  const step = from ?? ((data?.error_step as string) || 'received');
  await db().from('calls').update({ status: step, error: null, attempts: 0, next_attempt_at: now(), locked_until: null, updated_at: now() }).eq('id', id);
}

/* ── Reconciliation and backfill ──────────────────────────────────────────────────────────────── */

/**
 * Call start and end webhooks are sent once, never retried: list the recent call records and queue
 * any we haven't seen. Also the backfill (in day-sized windows, so the 10,000-record cap and the
 * rate limit are respected).
 */
export async function reconcile(fromSec: number, toSec: number): Promise<{ seen: number; queued: number }> {
  const { listCdrs } = await import('./rinkel');
  let seen = 0;
  let queued = 0;
  const DAY = 86_400;
  for (let start = fromSec; start < toSec; start += DAY) {
    const cdrs = await listCdrs(start, Math.min(toSec, start + DAY - 1));
    seen += cdrs.length;
    for (const c of cdrs) {
      if (!c.callId) continue;
      const r = await ingestCall(c.callId, { at: c.date });
      if (r.created) queued++;
    }
  }
  return { seen, queued };
}
