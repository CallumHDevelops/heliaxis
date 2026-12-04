import 'server-only';

/**
 * Speech to text behind a small interface, so the provider could change later. Only AssemblyAI is
 * implemented: the EU endpoint (audio and transcripts processed and stored in the EU), checked
 * against https://www.assemblyai.com/docs on 3 Dec 2026:
 *
 * - `speech_models: ["assemblyai-stt-3-7"]` (a list; the flagship pre-recorded model, $0.21/hour).
 * - `language_code: "en_uk"` (AssemblyAI's code for British English; there is no "en_gb").
 * - `speaker_labels` + `speakers_expected: 2`, `punctuate`, `format_text`, `disfluencies: false`.
 * - `keyterms_prompt`: up to 1,000 words or phrases (6 words each at most).
 * - Completion by webhook (`webhook_url` + `webhook_auth_header_name/value`); the payload is only
 *   `{ transcript_id, status }`, so the transcript is then fetched. Polling is the fallback.
 * - Audio goes up with POST /v2/upload; DELETE /v2/transcript/{id} removes the transcript and the
 *   uploaded file at once, so nothing is kept there once we have it.
 */

export type ProviderUtterance = { speaker: string; start_ms: number; end_ms: number; text: string; confidence: number | null };

export type ProviderTranscript =
  | { status: 'queued' | 'processing' }
  | { status: 'error'; error: string }
  | { status: 'completed'; text: string; utterances: ProviderUtterance[]; audio_ms: number | null; language: string | null; model: string | null };

export type SubmitOptions = {
  speakers: number | null; // null: no diarisation (voicemail)
  keyterms: string[];
  webhookUrl: string | null;
  webhookHeader: { name: string; value: string } | null;
};

export interface TranscriptionProvider {
  readonly name: string;
  submit(audio: Uint8Array, mime: string, opts: SubmitOptions): Promise<{ id: string }>;
  get(id: string): Promise<ProviderTranscript>;
  remove(id: string): Promise<void>;
}

export const ASSEMBLYAI_BASE = process.env.ASSEMBLYAI_BASE_URL || 'https://api.eu.assemblyai.com';
export const ASSEMBLYAI_MODEL = process.env.ASSEMBLYAI_SPEECH_MODEL || 'assemblyai-stt-3-7';
/** List price per hour of audio (USD), for ai_usage. Pre-recorded is billed to the second. */
export const ASSEMBLYAI_USD_PER_HOUR = Number(process.env.ASSEMBLYAI_USD_PER_HOUR || 0.21);

export const assemblyConfigured = () => !!process.env.ASSEMBLYAI_API_KEY;

export class AssemblyAI implements TranscriptionProvider {
  readonly name = 'assemblyai';
  constructor(
    private key = process.env.ASSEMBLYAI_API_KEY || '',
    private base = ASSEMBLYAI_BASE,
    private f: typeof fetch = fetch
  ) {}

  private async call<T>(path: string, init: RequestInit): Promise<T> {
    if (!this.key) throw new Error('ASSEMBLYAI_API_KEY is not set');
    const res = await this.f(this.base + path, { ...init, headers: { authorization: this.key, ...(init.headers ?? {}) }, cache: 'no-store' });
    if (!res.ok) {
      const t = (await res.text().catch(() => '')).slice(0, 200);
      throw new Error(`AssemblyAI ${res.status} on ${init.method ?? 'GET'} ${path.split('/').slice(0, 3).join('/')}: ${t}`);
    }
    return (res.status === 204 ? null : await res.json()) as T;
  }

  async submit(audio: Uint8Array, mime: string, opts: SubmitOptions) {
    const up = await this.call<{ upload_url: string }>('/v2/upload', {
      method: 'POST',
      headers: { 'content-type': 'application/octet-stream' },
      body: audio as unknown as BodyInit,
    });
    const body: Record<string, unknown> = {
      audio_url: up.upload_url,
      speech_models: [ASSEMBLYAI_MODEL],
      language_code: 'en_uk',
      punctuate: true,
      format_text: true,
      disfluencies: false,
    };
    if (opts.speakers) {
      body.speaker_labels = true;
      body.speakers_expected = opts.speakers;
    }
    const terms = opts.keyterms.filter((t) => t.split(/\s+/).length <= 6).slice(0, 300);
    if (terms.length) body.keyterms_prompt = terms;
    if (opts.webhookUrl) {
      body.webhook_url = opts.webhookUrl;
      if (opts.webhookHeader) {
        body.webhook_auth_header_name = opts.webhookHeader.name;
        body.webhook_auth_header_value = opts.webhookHeader.value;
      }
    }
    void mime;
    const t = await this.call<{ id: string }>('/v2/transcript', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    return { id: t.id };
  }

  async get(id: string): Promise<ProviderTranscript> {
    const t = await this.call<{
      status: string;
      error?: string;
      text?: string;
      audio_duration?: number;
      language_code?: string;
      speech_model_used?: string;
      utterances?: { speaker: string; start: number; end: number; text: string; confidence?: number }[] | null;
      words?: { start: number; end: number; text: string; confidence?: number }[] | null;
    }>(`/v2/transcript/${encodeURIComponent(id)}`, { method: 'GET' });
    if (t.status === 'queued' || t.status === 'processing') return { status: t.status };
    if (t.status === 'error') return { status: 'error', error: (t.error || 'transcription failed').slice(0, 300) };
    // Without diarisation (voicemail) there are no utterances: the whole text is one segment.
    const utterances: ProviderUtterance[] = t.utterances?.length
      ? t.utterances.map((u) => ({ speaker: u.speaker, start_ms: u.start, end_ms: u.end, text: u.text, confidence: u.confidence ?? null }))
      : t.text
        ? [{ speaker: 'A', start_ms: t.words?.[0]?.start ?? 0, end_ms: t.words?.at(-1)?.end ?? Math.round((t.audio_duration ?? 0) * 1000), text: t.text, confidence: null }]
        : [];
    return {
      status: 'completed',
      text: t.text ?? '',
      utterances,
      audio_ms: t.audio_duration != null ? Math.round(t.audio_duration * 1000) : null,
      language: t.language_code ?? null,
      model: t.speech_model_used ?? null,
    };
  }

  async remove(id: string) {
    await this.call(`/v2/transcript/${encodeURIComponent(id)}`, { method: 'DELETE' });
  }
}

export const transcriber = (): TranscriptionProvider => new AssemblyAI();
