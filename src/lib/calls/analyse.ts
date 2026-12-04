import 'server-only';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import Anthropic from '@anthropic-ai/sdk';
import { z } from 'zod';
import { recordAi } from '@/lib/ai-usage';
import { CallAnalysisSchema, parseAnalysis, tidyAnalysis, type CallAnalysis } from './analysis-schema';
import { transcriptForPrompt, type Segment } from './speakers';

/**
 * The call analysis: transcript plus CRM context to Claude, structured output validated against
 * CallAnalysisSchema, one retry on an invalid answer. The prompt lives in
 * src/content/calls/analysis-prompt.md (its front matter carries the version stored with each result).
 */

export const CALL_ANALYSIS_MODEL = process.env.CALL_ANALYSIS_MODEL || 'claude-sonnet-5-5';

let cached: { version: string; text: string } | null = null;
export function analysisPrompt(): { version: string; text: string } {
  if (cached && process.env.NODE_ENV === 'production') return cached;
  const raw = readFileSync(path.join(process.cwd(), 'src/content/calls/analysis-prompt.md'), 'utf8');
  const m = raw.match(/^---\s*\n([\s\S]*?)\n---\s*\n([\s\S]*)$/);
  const version = m?.[1].match(/version:\s*(\S+)/)?.[1] ?? 'unversioned';
  cached = { version, text: (m?.[2] ?? raw).trim() };
  return cached;
}

export type AnalysisContext = {
  callAt: string; // ISO
  direction: 'inbound' | 'outbound' | null;
  voicemail: boolean;
  durationMs: number | null;
  staffName: string | null;
  customerName: string | null;
  speakerConfidence: 'high' | 'low';
  speakerNote: string;
  openJobs: { id: string; title: string; stage: string; products: string[] | null; next_step: string | null }[];
};

const londonWhen = (iso: string) =>
  new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
const londonDate = (iso: string) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso));

export function buildUserMessage(ctx: AnalysisContext, segments: Segment[]): string {
  const jobs = ctx.openJobs.length
    ? ctx.openJobs.map((j) => `- id ${j.id}: ${j.title} (stage: ${j.stage}${j.products?.length ? `; products: ${j.products.join(', ')}` : ''}${j.next_step ? `; next step: ${j.next_step}` : ''})`).join('\n')
    : '- none known';
  return [
    '<call_details>',
    `Call date and time (Europe/London): ${londonWhen(ctx.callAt)} (ISO date ${londonDate(ctx.callAt)})`,
    `Type: ${ctx.voicemail ? 'voicemail left for us' : ctx.direction === 'outbound' ? 'outbound call (we called them)' : 'inbound call (they called us)'}`,
    `Length: ${ctx.durationMs != null ? Math.round(ctx.durationMs / 1000) : '?'} seconds`,
    `Our staff member: ${ctx.staffName || 'unknown'}`,
    `Customer (as the CRM knows them): ${ctx.customerName || 'unknown caller'}`,
    `Speaker mapping: ${ctx.speakerConfidence === 'high' ? 'confident' : 'NOT confident'} (${ctx.speakerNote})`,
    'Open jobs for this customer:',
    jobs,
    '</call_details>',
    '',
    '<transcript>',
    transcriptForPrompt(segments),
    '</transcript>',
  ].join('\n');
}

/**
 * The answer's shape, given as a plain JSON Schema in the prompt (checked after with parseAnalysis). The API's strict
 * "structured output" grammar refuses a schema this large ("compiled grammar is too large"), and the answer is validated here anyway.
 */
const FORMAT_NOTE = `Reply with exactly one JSON object and nothing else: no code fences, no commentary. It must match this JSON Schema, with every property present (use null or an empty list where there is nothing):
${JSON.stringify(z.toJSONSchema(CallAnalysisSchema))}`;

/** The JSON object in a reply, even if it came wrapped in a code fence or a sentence. */
export function jsonOf(text: string): string {
  const t = text.trim();
  const a = t.indexOf('{');
  const b = t.lastIndexOf('}');
  return a >= 0 && b > a ? t.slice(a, b + 1) : t;
}

export type AnalysisOutcome =
  | { ok: true; result: CallAnalysis; model: string; promptVersion: string }
  | { ok: false; error: string; promptVersion: string };

export async function analyseCall(ctx: AnalysisContext, segments: Segment[], ref: string, client = new Anthropic()): Promise<AnalysisOutcome> {
  const prompt = analysisPrompt();
  if (!process.env.ANTHROPIC_API_KEY) return { ok: false, error: 'ANTHROPIC_API_KEY is not set', promptVersion: prompt.version };
  const user = buildUserMessage(ctx, segments);
  let lastError = 'no answer';
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await client.beta.messages.create(
        {
          model: CALL_ANALYSIS_MODEL,
          max_tokens: 16000,
          // The prompt is the same for every call: cached.
          system: [{ type: 'text', text: `${prompt.text}

${FORMAT_NOTE}`, cache_control: { type: 'ephemeral' } }],
          output_config: { effort: 'medium' },
          betas: ['server-side-fallback-2026-07-01'],
          fallbacks: 'default',
          messages: [
            {
              role: 'user',
              content:
                attempt === 0
                  ? user
                  : `${user}\n\nYour previous answer did not match the required JSON schema (${lastError}). Answer again with JSON that matches it exactly.`,
            },
          ],
        },
        { timeout: 180_000 }
      );
      await recordAi('call_analysis', res.model, res.usage, ref);
      if (res.stop_reason === 'refusal') return { ok: false, error: 'the model declined to analyse this call', promptVersion: prompt.version };
      if (res.stop_reason === 'max_tokens') {
        lastError = 'answer was cut off';
        continue;
      }
      const text = res.content.filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === 'text').at(-1)?.text ?? '';
      const parsed = parseAnalysis(jsonOf(text));
      if (!parsed.ok) {
        lastError = parsed.error;
        continue;
      }
      return {
        ok: true,
        result: tidyAnalysis(parsed.value, segments, ctx.durationMs, ctx.openJobs.map((j) => j.id)),
        model: res.model,
        promptVersion: prompt.version,
      };
    } catch (e) {
      if (e instanceof Anthropic.RateLimitError || e instanceof Anthropic.InternalServerError || e instanceof Anthropic.APIConnectionError) throw e; // the worker retries later
      if (e instanceof Anthropic.APIError) return { ok: false, error: `Claude ${e.status}: ${e.message.slice(0, 200)}`, promptVersion: prompt.version };
      throw e;
    }
  }
  return { ok: false, error: `invalid analysis after a retry: ${lastError}`, promptVersion: prompt.version };
}
