import { recordAi } from '@/lib/ai-usage';
import 'server-only';
import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import { z } from 'zod';
import { ASSISTANT_MODEL, assistantConfigured } from '@/lib/assistant/run';
import { DOCS_BUCKET } from '@/lib/crm/server';
import type { TemplateField } from '@/lib/templates/types';
import type { Db } from '@/lib/site/server';
import type { Proposed } from './extract-answers';

/**
 * Reading a job's stored documents (the MCS certificate, the design, test certificates) to answer a form's questions.
 * The model only copies what a document says, with where it saw it; extract-answers.ts then checks every value fits its field.
 */

const Rows = z.object({ answers: z.array(z.object({ key: z.string(), value: z.string().nullable(), evidence: z.string().nullable() })) });

const MAX_DOCS = 4;
const MAX_TOTAL_BYTES = 18 * 1024 * 1024;
export const READABLE = /^(application\/pdf|image\/(png|jpe?g|webp))$/;

/** The job's documents that can answer form questions, newest first: designs, MCS and other certificates. */
export async function jobDocs(db: Db, projectId: string, categories: string[]) {
  const { data } = await db
    .from('crm_documents')
    .select('id, name, category, mime, size, storage_path, created_at')
    .eq('project_id', projectId)
    .in('category', categories)
    .is('archived_at', null)
    .order('created_at', { ascending: false })
    .limit(12);
  return (data ?? []).filter((d) => READABLE.test(String(d.mime ?? '')));
}

export async function readFromJobDocs(db: Db, projectId: string, fields: TemplateField[], categories: string[]): Promise<{ ok: true; proposed: Proposed[]; used: string[] } | { ok: false; why: string }> {
  if (!assistantConfigured()) return { ok: false, why: 'Document reading is not switched on (no AI key).' };
  const docs = await jobDocs(db, projectId, categories);
  if (!docs.length) return { ok: false, why: 'No design, MCS certificate or other readable document (PDF or photo) has been uploaded to this job.' };
  const blocks: Anthropic.Beta.BetaContentBlockParam[] = [];
  const used: string[] = [];
  let bytes = 0;
  for (const d of docs) {
    if (used.length >= MAX_DOCS) break;
    if (bytes + Number(d.size ?? 0) > MAX_TOTAL_BYTES) continue;
    const { data: blob } = await db.storage.from(DOCS_BUCKET).download(String(d.storage_path));
    if (!blob) continue;
    const buf = Buffer.from(await blob.arrayBuffer());
    bytes += buf.length;
    const mime = String(d.mime);
    blocks.push({ type: 'text', text: `Document: "${d.name}" (${d.category})` });
    blocks.push(
      mime === 'application/pdf'
        ? { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: buf.toString('base64') } }
        : { type: 'image', source: { type: 'base64', media_type: mime === 'image/png' ? 'image/png' : mime === 'image/webp' ? 'image/webp' : 'image/jpeg', data: buf.toString('base64') } }
    );
    used.push(String(d.name));
  }
  if (!used.length) return { ok: false, why: 'The documents on this job could not be opened.' };

  const list = fields
    .map((f) => `- key "${f.key}": ${f.label}${f.unit ? ` (in ${f.unit})` : ''}${f.kind === 'choice' ? ` (one of: ${(f.options ?? []).join(' | ')})` : f.kind === 'yesno' ? ' (yes, no or na)' : f.kind === 'date' ? ' (a date)' : f.kind === 'number' ? ' (a number)' : ''}${f.hint ? `. ${f.hint}` : ''}`)
    .join('\n');
  const prompt =
    'These are documents for one renewable energy installation in the UK (a design, an MCS certificate, test certificates). ' +
    'Answer the form questions below using ONLY what the documents state. Copy the figure or wording as printed; do not calculate, estimate or infer. ' +
    'If a document gives a value in another unit and the conversion is exact (MWh to kWh, W to kW), convert it and say so in the evidence. ' +
    'If a question is not answered by the documents, give null for it. For each answer give short evidence: the document name and where you saw it.\n\nQuestions:\n' +
    list;
  try {
    const res = await new Anthropic().beta.messages.create(
      {
        model: ASSISTANT_MODEL,
        max_tokens: 4000,
        output_config: { effort: 'low', format: betaZodOutputFormat(Rows) },
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        messages: [{ role: 'user', content: [...blocks, { type: 'text', text: prompt }] }],
      },
      { timeout: 90_000 }
    );
    await recordAi('mcs_read', res.model, res.usage, 'form-fill');
    if (res.stop_reason === 'refusal') return { ok: false, why: 'The documents could not be read.' };
    const last = res.content.filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === 'text').at(-1)?.text;
    const parsed = last ? Rows.safeParse(JSON.parse(last)) : null;
    if (!parsed?.success) return { ok: false, why: 'The documents could not be read.' };
    return { ok: true, proposed: parsed.data.answers.map((a) => ({ key: a.key, value: a.value, evidence: a.evidence })), used };
  } catch {
    return { ok: false, why: 'Reading the documents took too long or failed. Try again.' };
  }
}
