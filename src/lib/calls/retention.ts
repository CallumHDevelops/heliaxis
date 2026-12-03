import 'server-only';
import { createAdminClient } from '@/lib/supabase/admin';
import { getHandoverSettings } from '@/lib/handover/settings';
import { BUCKET } from './pipeline';
import { getCallSettings } from './settings';

/**
 * Recording retention (UK GDPR: kept no longer than needed). The transcript and analysis stay; the
 * audio goes when it is no longer needed:
 *
 * - On a job that is still open (not handed over, not lost): kept.
 * - On a job that was handed over: kept for the workmanship warranty's term (CRM settings › Handover
 *   pack) from the handover date, so a warranty dispute can go back to what was said. Until a term is
 *   set there, `fallbackWarrantyYears` from the call settings.
 * - Anything else (no job, lost jobs, supplier calls, missed calls): after `audioMonthsUnlinked` months.
 *
 * Pure decision below, exported for tests.
 */

export type RetentionInput = {
  startedAt: string;
  project: { stage: string; handover_at: string | null; updated_at: string | null } | null;
};

export function audioKeepUntil(c: RetentionInput, s: { followWarranty: boolean; audioMonthsUnlinked: number; warrantyYears: number }): Date | 'keep' {
  const addMonths = (iso: string, m: number) => {
    const d = new Date(iso);
    d.setUTCMonth(d.getUTCMonth() + m);
    return d;
  };
  const unlinked = addMonths(c.startedAt, s.audioMonthsUnlinked);
  if (!c.project || c.project.stage === 'lost') {
    // A lost job: from the later of the call and the job going lost.
    const from = c.project?.updated_at && c.project.updated_at > c.startedAt ? c.project.updated_at : c.startedAt;
    return addMonths(from, s.audioMonthsUnlinked) > unlinked ? addMonths(from, s.audioMonthsUnlinked) : unlinked;
  }
  if (!s.followWarranty) return unlinked;
  if (!c.project.handover_at) return 'keep';
  const warrantyEnd = addMonths(c.project.handover_at, s.warrantyYears * 12);
  return warrantyEnd > unlinked ? warrantyEnd : unlinked;
}

export async function applyRetention(nowMs = Date.now()): Promise<{ checked: number; deleted: number }> {
  const db = createAdminClient();
  const settings = await getCallSettings();
  const handover = await getHandoverSettings();
  const warrantyYears = handover.warrantyYears ?? settings.fallbackWarrantyYears;
  // Nothing younger than the shortest period can be due.
  const oldest = new Date(nowMs);
  oldest.setUTCMonth(oldest.getUTCMonth() - Math.min(settings.audioMonthsUnlinked, 12));
  const { data } = await db
    .from('calls')
    .select('id, audio_path, started_at, created_at, project_id')
    .not('audio_path', 'is', null)
    .is('audio_deleted_at', null)
    .lt('started_at', oldest.toISOString())
    .limit(500);
  const rows = data ?? [];
  const pids = [...new Set(rows.map((r) => r.project_id).filter(Boolean))] as string[];
  const { data: projects } = pids.length ? await db.from('crm_projects').select('id, stage, handover_at, updated_at').in('id', pids) : { data: [] };
  const byId = new Map((projects ?? []).map((p) => [p.id as string, p]));
  let deleted = 0;
  for (const r of rows) {
    const p = r.project_id ? byId.get(r.project_id as string) : null;
    const until = audioKeepUntil(
      { startedAt: (r.started_at || r.created_at) as string, project: p ? { stage: p.stage as string, handover_at: p.handover_at as string | null, updated_at: p.updated_at as string | null } : null },
      { followWarranty: settings.followWarranty, audioMonthsUnlinked: settings.audioMonthsUnlinked, warrantyYears }
    );
    if (until === 'keep' || until.getTime() > nowMs) continue;
    const { error } = await db.storage.from(BUCKET).remove([r.audio_path as string]);
    if (error) continue;
    await db.from('calls').update({ audio_path: null, audio_deleted_at: new Date(nowMs).toISOString(), updated_at: new Date(nowMs).toISOString() }).eq('id', r.id);
    await db.from('call_audit').insert({ call_id: r.id, action: 'retention_delete_audio' });
    deleted++;
  }
  return { checked: rows.length, deleted };
}

/**
 * An erasure request: every call with this customer (by record or by number), with its audio,
 * transcripts, analyses, timeline entries and Rinkel webhook events. Tasks made from them stay
 * (they are our own work) but lose the link. Returns how many calls went.
 */
export async function eraseCallsFor(target: { enquiryId?: string; e164?: string }, byId: string | null): Promise<number> {
  const db = createAdminClient();
  let q = db.from('calls').select('id, rinkel_call_id, audio_path, activity_id');
  if (target.enquiryId && target.e164) q = q.or(`enquiry_id.eq.${target.enquiryId},external_e164.eq.${target.e164}`);
  else if (target.enquiryId) q = q.eq('enquiry_id', target.enquiryId);
  else if (target.e164) q = q.eq('external_e164', target.e164);
  else return 0;
  const { data } = await q.limit(2000);
  const calls = data ?? [];
  if (!calls.length) return 0;
  const paths = calls.map((c) => c.audio_path).filter(Boolean) as string[];
  for (let i = 0; i < paths.length; i += 100) await db.storage.from(BUCKET).remove(paths.slice(i, i + 100));
  const ids = calls.map((c) => c.id as string);
  const acts = calls.map((c) => c.activity_id).filter(Boolean) as string[];
  if (acts.length) await db.from('crm_activities').delete().in('id', acts);
  await db.from('crm_activities').delete().eq('kind', 'call').in('meta->>call_id', ids);
  await db.from('rinkel_webhook_events').delete().in('rinkel_call_id', calls.map((c) => c.rinkel_call_id as string));
  await db.from('calls').delete().in('id', ids); // transcripts and analyses cascade
  await db.from('call_audit').insert({ call_id: null, user_id: byId, action: 'erasure', meta: { calls: ids.length } });
  return ids.length;
}
