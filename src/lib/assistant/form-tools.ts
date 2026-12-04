import 'server-only';
import type Anthropic from '@anthropic-ai/sdk';
import { askableFields, checkProposed, type Proposed } from '@/lib/documents/extract-answers';
import { readFromJobDocs } from '@/lib/documents/extract-server';
import { fillSave, fillView } from '@/lib/requests/server';
import { targetsFor } from '@/lib/requests/targets';
import { createAdminClient } from '@/lib/supabase/admin';
import { s } from './design-tools';
import type { AssistantAction } from './tools';

/**
 * Metis completes the questions on a job's forms (the heat pump handover certificate, commissioning checklists, the handover
 * summary) from documents: ones the user has just attached to the chat, or the design and MCS certificate already on the job.
 * She only ever fills blank answers with what a document states, each checked to fit its field; she never signs or sends a form.
 */

const str = { type: 'string' } as const;
const nullable = (description: string) => ({ type: ['string', 'null'], description }) as const;
const isUuid = (v: string) => /^[0-9a-f-]{36}$/i.test(v);

export const FORM_TOOLS: Anthropic.Tool[] = [
  {
    name: 'get_form_fields',
    description:
      'The forms on a job and their questions. With form_code null: the list of forms this job has (code and title). With a form_code: its questions (key, label, kind, unit, options) and what is already answered. Use it before fill_form_fields, to match what a document says to the form’s keys.',
    input_schema: { type: 'object', properties: { project_id: str, form_code: nullable('A form code from the list, or null to list the forms.') }, required: ['project_id', 'form_code'], additionalProperties: false },
  },
  {
    name: 'fill_form_fields',
    description:
      'Put answers into a job’s form, taken from a document you have read (one the user attached to this chat). Give the form_code and, for each answer, the question’s key, the value exactly as the document states it (a number without its unit), and a short evidence note (document name and where). Only blank answers are filled: ones already answered are kept unless replace is true (use replace only if the user says to overwrite). Values that do not fit their field are refused and reported. Never guess or calculate a value the document does not state: leave it out and tell the user it is missing. It never signs or finishes the form.',
    input_schema: {
      type: 'object',
      properties: {
        project_id: str,
        form_code: str,
        answers: {
          type: 'array',
          items: {
            type: 'object',
            properties: { key: str, value: { type: ['string', 'null'] }, evidence: nullable('Where in the document you saw it.') },
            required: ['key', 'value', 'evidence'],
            additionalProperties: false,
          },
        },
        replace: { type: 'boolean', description: 'true only when the user asked to overwrite answers already there.' },
      },
      required: ['project_id', 'form_code', 'answers', 'replace'],
      additionalProperties: false,
    },
  },
  {
    name: 'fill_form_from_job_documents',
    description:
      'Fill a job’s form from the documents already uploaded to that job (the design, the MCS certificate and other certificates): they are read for you and the blank answers they state are filled. Use it when the user says to complete a form from what is on the job. To use a document the user has just attached to the chat instead, read it yourself and call fill_form_fields. Only blank answers are filled. It never signs or finishes the form.',
    input_schema: { type: 'object', properties: { project_id: str, form_code: str }, required: ['project_id', 'form_code'], additionalProperties: false },
  },
];
export const FORM_NAMES = new Set(FORM_TOOLS.map((t) => t.name));

const DOC_CATEGORIES = ['design', 'mcs', 'certificate', 'commissioning', 'warranty', 'handover'];

export async function runFormTool(name: string, input: Record<string, unknown>, me: { id: string; name: string }, actions: AssistantAction[]): Promise<string> {
  const db = createAdminClient();
  const projectId = s(input.project_id);
  if (!isUuid(projectId)) return 'Unknown project_id: use search_customers or find_organisation.';
  const { data: p } = await db.from('crm_projects').select('id, title, products').eq('id', projectId).maybeSingle();
  if (!p) return 'Unknown project_id.';
  const products = ((p.products as string[] | null) ?? []).map(String);

  if (name === 'get_form_fields') {
    const code = s(input.form_code);
    if (!code) return JSON.stringify(targetsFor(products).map((t) => ({ form_code: t.code, title: t.title })));
    const v = await fillView(db, projectId, code);
    if (!v) return 'That form is not on this job: list the forms with form_code null.';
    return JSON.stringify({ form_code: code, title: v.title, status: v.status, questions: askableFields(v.template.sections as never).map((f) => ({ key: f.key, label: f.label, kind: f.kind, unit: f.unit, options: f.options, answered: v.answers[f.key] ?? null })) });
  }

  const code = s(input.form_code);
  const v = await fillView(db, projectId, code);
  if (!v) return 'That form is not on this job: list the forms with get_form_fields (form_code null).';
  if (v.status === 'done') return 'That form is already signed, so it cannot be changed.';
  const fields = askableFields(v.template.sections as never);

  let proposed: Proposed[];
  let used: string[] = [];
  if (name === 'fill_form_fields') {
    proposed = (Array.isArray(input.answers) ? (input.answers as Record<string, unknown>[]) : []).map((a) => ({ key: s(a.key), value: typeof a.value === 'string' ? a.value : null, evidence: typeof a.evidence === 'string' ? a.evidence : null }));
    if (!proposed.length) return 'No answers were given.';
  } else if (name === 'fill_form_from_job_documents') {
    const r = await readFromJobDocs(db, projectId, fields.filter((f) => !s(v.answers[f.key])), DOC_CATEGORIES);
    if (!r.ok) return r.why;
    proposed = r.proposed;
    used = r.used;
  } else return `Unknown tool ${name}`;

  const { fill, kept, rejected } = checkProposed(fields, v.answers, proposed, input.replace === true);
  const missing = fields.filter((f) => !s(v.answers[f.key]) && !fill.some((x) => x.key === f.key)).map((f) => f.label);
  if (fill.length) {
    const saved = await fillSave(db, projectId, code, Object.fromEntries(fill.map((f) => [f.key, f.value])), { id: me.id, name: me.name });
    if (!saved.ok) return `Not saved: ${saved.why}`;
    actions.push({ kind: 'confirm', label: `${v.title}: ${fill.length} answer${fill.length === 1 ? '' : 's'} filled`, href: `/admin/crm/${projectId}`, detail: fill.map((f) => `${f.label}: ${f.value}`) });
  }
  return JSON.stringify({
    saved: fill.length > 0,
    filled: fill.map((f) => ({ question: f.label, value: f.value, source: f.evidence })),
    already_answered_kept: kept.map((k) => k.label),
    refused: rejected,
    still_blank: missing,
    ...(used.length ? { documents_read: used } : {}),
    note: 'Tell the user what was filled and from where, what is still blank, and that the form still needs checking and signing by the person who did the work.',
  });
}
