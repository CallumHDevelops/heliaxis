import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeDb } from './fake-db';
import cdr from '../fixtures/calls/cdr.json';
import transcriptFixture from '../fixtures/calls/transcript.json';
import analysisFixture from '../fixtures/calls/analysis.json';
import webhookFixture from '../fixtures/calls/webhook-call-end.json';

/**
 * The pipeline end to end on fixtures, without Rinkel, AssemblyAI, Claude or the database: a webhook
 * (twice: still one call), then the worker through fetch → transcribe → analyse → link.
 */

let fake = new FakeDb();
const deferred: (() => unknown)[] = [];
const notified: unknown[] = [];
let cdrOverride: Record<string, unknown> | null = null;

vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => fake }));
vi.mock('next/server', async (orig) => ({ ...(await orig<typeof import('next/server')>()), after: (fn: () => unknown) => deferred.push(fn) }));
vi.mock('@/lib/notify', () => ({ notify: async (n: unknown) => notified.push(n) }));
vi.mock('@/lib/calls/rinkel', async (orig) => ({
  ...(await orig<typeof import('@/lib/calls/rinkel')>()),
  getCdrByCallId: async () => structuredClone(cdrOverride ?? cdr),
  audioUrl: async () => 'https://rinkel.test/audio.mp3',
  listUsers: async () => [{ id: '507f1f77bcf86cd799439011', email: 'cory@heliaxis.test' }],
  addNote: async () => ({ id: 'note-1' }),
  listCdrs: async () => [structuredClone(cdr), { ...structuredClone(cdr), id: 'cdr-2', callId: 'missed-call-2', status: 'MISSED', callRecording: null }],
}));
vi.mock('@/lib/calls/audio', () => ({ processAudio: async () => ({ mp3: Buffer.from('mp3'), peaks: [0.1, 0.5, 1], durationMs: 372_000 }) }));
const aai = { submit: vi.fn(async () => ({ id: 'aai-transcript-1' })), get: vi.fn(async () => ({ status: 'processing' })), remove: vi.fn(async () => undefined) };
vi.mock('@/lib/calls/transcription', async (orig) => ({ ...(await orig<typeof import('@/lib/calls/transcription')>()), transcriber: () => ({ name: 'fake', ...aai }) }));
vi.mock('@/lib/calls/analyse', async () => {
  const { tidyAnalysis, parseAnalysis } = await import('@/lib/calls/analysis-schema');
  return {
    analyseCall: async (ctx: { openJobs: { id: string }[]; durationMs: number | null }, segments: never[]) => {
      const p = parseAnalysis(analysisFixture);
      if (!p.ok) throw new Error(p.error);
      return { ok: true, result: tidyAnalysis(p.value, segments, ctx.durationMs, ctx.openJobs.map((j) => j.id)), model: 'claude-test', promptVersion: 'test-1' };
    },
  };
});

const SECRET = 's'.repeat(40);
const ENQ = '22222222-2222-4222-8222-222222222222';
const JOB = '11111111-1111-4111-8111-111111111111';
const STAFF = '33333333-3333-4333-8333-333333333333';

function seed() {
  fake = new FakeDb();
  fake.tables.profiles = [{ id: STAFF, email: 'cory@heliaxis.test', full_name: 'Cory Test', status: 'approved', role: 'member', phone: null }];
  fake.tables.enquiries = [{ id: ENQ, name: 'Sarah Jones', phone: '07700 900123' }];
  fake.tables.crm_projects = [{ id: JOB, enquiry_id: ENQ, title: 'Solar + battery', stage: 'quote_sent', products: ['solar', 'battery'], next_step: null, updated_at: '2026-12-01T10:00:00Z', organisation_id: null, contact_id: null }];
  fake.tables.crm_contacts = [];
  fake.tables.crm_project_contacts = [];
  fake.tables.crm_aliases = [];
  fake.tables.crm_merges = [];
  for (const t of ['organisations', 'suppliers', 'subcontractors', 'subcontractor_operatives', 'site_contacts', 'operatives', 'cms_kv', 'tasks', 'crm_activities', 'ai_usage']) fake.tables[t] ??= [];
}

async function postWebhook(body: unknown, ip = '82.199.77.220', secret = SECRET) {
  const { POST } = await import('@/app/api/webhooks/rinkel/[secret]/route');
  const req = new Request(`https://x.test/api/webhooks/rinkel/${secret}?event=callEnd`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-real-ip': ip }, body: JSON.stringify(body) });
  return POST(req, { params: Promise.resolve({ secret }) });
}

beforeEach(() => {
  seed();
  deferred.length = 0;
  notified.length = 0;
  cdrOverride = null;
  vi.stubEnv('RINKEL_WEBHOOK_SECRET', SECRET);
  vi.stubEnv('RINKEL_API_KEY', 'test');
  vi.stubEnv('ASSEMBLYAI_WEBHOOK_SECRET', 'a'.repeat(40));
  vi.stubGlobal('fetch', vi.fn(async () => new Response(new Uint8Array([1, 2, 3]), { status: 200 })));
  aai.submit.mockClear();
  aai.get.mockReset();
  aai.get.mockResolvedValue({ status: 'processing' });
});

describe('Rinkel webhook', () => {
  it('stores the event and queues one call, however many times it arrives', async () => {
    expect((await postWebhook(webhookFixture)).status).toBe(200);
    expect((await postWebhook(webhookFixture)).status).toBe(200);
    expect(fake.rows('calls')).toHaveLength(1);
    expect(fake.rows('calls')[0]).toMatchObject({ rinkel_call_id: webhookFixture.id, status: 'received', cause: 'ANSWERED' });
    expect(fake.rows('rinkel_webhook_events')).toHaveLength(2);
    expect(deferred).toHaveLength(2); // the work runs after the reply, never in it
  });

  it('turns away a wrong secret and a wrong address without storing anything', async () => {
    expect((await postWebhook(webhookFixture, '82.199.77.220', 'w'.repeat(40))).status).toBe(401);
    expect((await postWebhook(webhookFixture, '10.0.0.1')).status).toBe(403);
    expect(fake.rows('calls')).toHaveLength(0);
    expect(fake.rows('rinkel_webhook_events')).toHaveLength(0);
  });
});

describe('the pipeline', () => {
  it('fetches, transcribes, analyses and links a recorded call', async () => {
    const { ingestCall, processCall } = await import('@/lib/calls/pipeline');
    const { id } = await ingestCall(webhookFixture.id, { cause: 'ANSWERED' });

    // received → fetched → transcribing (waits for AssemblyAI)
    let call = await processCall(id);
    expect(call).toMatchObject({ status: 'transcribing', enquiry_id: ENQ, project_id: JOB, staff_id: STAFF, direction: 'inbound', kind: 'call', external_e164: '+447700900123', aai_transcript_id: 'aai-transcript-1' });
    expect(call!.audio_path).toMatch(/^2026\/12\/1c8b83a7c690084224ec3984515bc1a2-[0-9a-f]{10}\.mp3$/);
    expect(Object.keys(fake.files)).toHaveLength(1);
    expect(aai.submit).toHaveBeenCalledOnce();
    const submitted = (aai.submit.mock.calls[0] as unknown as [Uint8Array, string, { speakers: number; keyterms: string[]; webhookUrl: string }])[2];
    expect(submitted.speakers).toBe(2);
    expect(submitted.keyterms).toContain('Cory Test');
    expect(submitted.webhookUrl).toContain(`/api/webhooks/assemblyai/${id}`);

    // AssemblyAI finishes → transcribed → analysed → linked
    const { AssemblyAI } = await vi.importActual<typeof import('@/lib/calls/transcription')>('@/lib/calls/transcription');
    const real = new AssemblyAI('k', 'https://aai.test', (async () => new Response(JSON.stringify(transcriptFixture))) as typeof fetch);
    aai.get.mockResolvedValue((await real.get('aai-transcript-1')) as never);
    fake.rows('calls')[0]!.next_attempt_at = new Date(0).toISOString();
    call = await processCall(id);
    expect(call).toMatchObject({ status: 'linked', error: null });
    expect(aai.remove).toHaveBeenCalledWith('aai-transcript-1');

    const [tr] = fake.rows('call_transcripts');
    expect(tr).toMatchObject({ provider: 'assemblyai', speaker_confidence: 'high', speaker_map: { A: 'staff', B: 'customer' } });
    expect((tr!.segments as { label: string }[])[0]!.label).toBe('Cory (Heliaxis)');

    const [an] = fake.rows('call_analyses');
    expect(an).toMatchObject({ model: 'claude-test', prompt_version: 'test-1' });

    const acts = fake.rows('crm_activities');
    expect(acts).toHaveLength(1);
    expect(acts[0]).toMatchObject({ kind: 'call', enquiry_id: ENQ, project_id: JOB, by_id: STAFF, body: analysisFixture.headline, meta: { call_id: id, recording: true } });

    // Two tasks for our side (the customer's one is not ours to do), assigned to Cory, keyed by call id.
    const tasks = fake.rows('tasks');
    expect(tasks.map((t) => t.source_key)).toEqual([`rinkel:${webhookFixture.id}:1`, `rinkel:${webhookFixture.id}:2`]);
    expect(tasks[0]).toMatchObject({ assignee_id: STAFF, due_date: '2026-12-04', priority: 'high', crm_project_id: JOB, call_id: id });

    // Cory hears about the promise.
    expect(notified).toHaveLength(1);
    expect(fake.rows('ai_usage').map((r) => r.feature)).toContain('call_transcription');
  });

  it('re-running the analysis and linking never duplicates the entry or the tasks', async () => {
    const { ingestCall, processCall, retryCall } = await import('@/lib/calls/pipeline');
    const { id } = await ingestCall(webhookFixture.id);
    await processCall(id);
    const { AssemblyAI } = await vi.importActual<typeof import('@/lib/calls/transcription')>('@/lib/calls/transcription');
    aai.get.mockResolvedValue((await new AssemblyAI('k', 'https://aai.test', (async () => new Response(JSON.stringify(transcriptFixture))) as typeof fetch).get('x')) as never);
    fake.rows('calls')[0]!.next_attempt_at = new Date(0).toISOString();
    await processCall(id);
    await retryCall(id, 'transcribed');
    await processCall(id);
    expect(fake.rows('calls')[0]!.status).toBe('linked');
    expect(fake.rows('call_analyses')).toHaveLength(2);
    expect(fake.rows('crm_activities')).toHaveLength(1);
    expect(fake.rows('tasks')).toHaveLength(2);
  });

  it('logs an unrecorded missed call without transcribing it', async () => {
    const { ingestCall, processCall } = await import('@/lib/calls/pipeline');
    cdrOverride = { ...structuredClone(cdr), status: 'MISSED', missedReason: 'NO_ANSWER', callRecording: null, users: [], user: null };
    const { id } = await ingestCall('missed-1');
    const call = await processCall(id);
    expect(call).toMatchObject({ status: 'linked', kind: 'missed' });
    expect(call!.audio_path ?? null).toBeNull();
    expect(aai.submit).not.toHaveBeenCalled();
    expect(fake.rows('crm_activities')[0]).toMatchObject({ body: 'Missed call', by_id: null });
  });

  it('sends a number nobody knows to the unmatched list and tells the admins', async () => {
    fake.tables.enquiries = [];
    fake.rows('profiles').push({ id: '44444444-4444-4444-8444-444444444444', email: 'boss@heliaxis.test', full_name: 'Boss', status: 'approved', role: 'admin', portals: null });
    const { ingestCall, processCall } = await import('@/lib/calls/pipeline');
    cdrOverride = { ...structuredClone(cdr), status: 'MISSED', callRecording: null };
    const { id } = await ingestCall('unknown-1');
    const call = await processCall(id);
    expect(call).toMatchObject({ status: 'linked', enquiry_id: null, needs_review: true });
    expect(fake.rows('crm_activities')).toHaveLength(0);
    expect(notified.length).toBeGreaterThanOrEqual(1);
  });

  it('treats a staff number as an internal call: logged, never analysed', async () => {
    fake.rows('profiles')[0]!.phone = '+44 7700 900123';
    const { ingestCall, processCall } = await import('@/lib/calls/pipeline');
    const { id } = await ingestCall('internal-1');
    const call = await processCall(id);
    expect(call).toMatchObject({ status: 'skipped', internal: true });
    expect(aai.submit).not.toHaveBeenCalled();
  });

  it('reconciliation queues calls no webhook told us about, once', async () => {
    const { reconcile } = await import('@/lib/calls/pipeline');
    const first = await reconcile(1_764_770_000, 1_764_780_000);
    const again = await reconcile(1_764_770_000, 1_764_780_000);
    expect(first).toEqual({ seen: 2, queued: 2 });
    expect(again.queued).toBe(0);
    expect(fake.rows('calls').map((c) => c.status)).toEqual(['received', 'received']);
  });
});
