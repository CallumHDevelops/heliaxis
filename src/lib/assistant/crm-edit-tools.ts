import 'server-only';
import type Anthropic from '@anthropic-ai/sdk';
import { logActivity } from '@/lib/crm/server';
import { moveStage } from '@/lib/crm/move-stage';
import { isStage, STAGES, stageLabel } from '@/lib/crm/stages';
import { toWaId } from '@/lib/whatsapp/shared';
import { createAdminClient } from '@/lib/supabase/admin';
import type { AssistantAction } from './tools';

/**
 * Metis changes a customer's details and moves a job along the pipeline, through the same code the CRM uses (move-stage.ts
 * logs it, keeps the customer's status in step and tells Meta). Every change goes on the job's timeline with what it was
 * before. Closing a job (Lost, Complete) or moving it backwards needs the user's yes first.
 */
const str = { type: 'string' } as const;
const nullable = (description: string) => ({ type: ['string', 'null'], description }) as const;
const obj = (properties: Record<string, unknown>) => ({ type: 'object' as const, properties, required: Object.keys(properties), additionalProperties: false });
const s = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
const isUuid = (v: string) => /^[0-9a-f-]{36}$/i.test(v);

export const CRM_EDIT_TOOLS: Anthropic.Tool[] = [
  {
    name: 'update_customer',
    description:
      'Change a customer’s contact details: name, email, phone, postcode and the job’s site address. Pass only what the user told you to change and null for everything else (null leaves it as it is). Say what you changed, from and to. If the email or phone already belongs to another customer, say so (it may be a duplicate).',
    input_schema: obj({
      project_id: { ...str, description: 'The customer’s opportunity id.' },
      name: nullable('New full name, or null.'),
      email: nullable('New email, or null.'),
      phone: nullable('New mobile or phone number, or null.'),
      postcode: nullable('New postcode, or null.'),
      address: nullable('New site address for the job, or null.'),
    }),
  },
  {
    name: 'set_stage',
    description: `Move an opportunity to a stage of the pipeline: ${STAGES.map((x) => `${x.key} (${x.label})`).join(', ')}. For Lost or Complete, or any move backwards, first tell the user and get a yes, then call again with confirmed true. It changes nothing the customer sees except what the stage already does in HAP.`,
    input_schema: obj({
      project_id: { ...str, description: 'The opportunity id.' },
      stage: { type: 'string', enum: STAGES.map((x) => x.key) },
      note: nullable('Why, in a few words (shown on the timeline), or null.'),
      confirmed: { type: 'boolean', description: 'true only once the user has said yes to a closing or backwards move.' },
    }),
  },
];

export const CRM_EDIT_NAMES = new Set(CRM_EDIT_TOOLS.map((t) => t.name));

export async function runCrmEditTool(name: string, input: Record<string, unknown>, me: { id: string; name: string }, actions: AssistantAction[]): Promise<string> {
  const db = createAdminClient();
  const pid = s(input.project_id);
  if (!isUuid(pid)) return 'Unknown project_id — find the customer with search_customers first.';
  const { data: p } = await db.from('crm_projects').select('id, enquiry_id, title, stage, address, postcode').eq('id', pid).maybeSingle();
  if (!p) return 'Unknown project_id.';
  const href = `/admin/crm/${p.id}`;

  if (name === 'update_customer') {
    const { data: e } = await db.from('enquiries').select('id, name, email, phone, postcode').eq('id', p.enquiry_id).maybeSingle();
    if (!e) return 'Customer not found.';
    const eUp: Record<string, string> = {};
    const jUp: Record<string, string> = {};
    const changes: string[] = [];
    const note = (label: string, was: unknown, now: string) => changes.push(`${label}: ${String(was ?? '').trim() || '(blank)'} → ${now}`);

    const nm = s(input.name).slice(0, 120);
    if (nm && nm !== e.name) { note('Name', e.name, nm); eUp.name = nm; }
    const em = s(input.email).toLowerCase();
    if (em) {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em)) return `“${em}” doesn't look like an email address, so nothing was changed. Ask the user to check it.`;
      if (em !== String(e.email ?? '').toLowerCase()) { note('Email', e.email, em); eUp.email = em; }
    }
    const ph = s(input.phone).slice(0, 40);
    if (ph && ph !== e.phone) { note('Phone', e.phone, ph); eUp.phone = ph; const wa = toWaId(ph); if (wa) eUp.wa_id = wa; }
    const pc = s(input.postcode).toUpperCase().slice(0, 12);
    if (pc && pc !== String(e.postcode ?? '').toUpperCase()) { note('Postcode', e.postcode, pc); eUp.postcode = pc; jUp.postcode = pc; }
    const ad = s(input.address).slice(0, 300);
    if (ad && ad !== p.address) { note('Address', p.address, ad); jUp.address = ad; }
    if (!changes.length) return 'Nothing to change: those details are already on the record, or none were given.';

    // Anyone else with this email or number: tell the user, change it anyway (they asked).
    const dupes: string[] = [];
    for (const [col, val] of [['email', eUp.email], ['phone', eUp.phone]] as const) {
      if (!val) continue;
      const { data } = await db.from('enquiries').select('name').ilike(col, val).neq('id', e.id).limit(3);
      for (const d of data ?? []) dupes.push(`${d.name} (same ${col})`);
    }
    const now = new Date().toISOString();
    if (Object.keys(eUp).length) {
      const { error } = await db.from('enquiries').update(eUp).eq('id', e.id);
      if (error) return `Not saved: ${error.message}`;
    }
    if (Object.keys(jUp).length) {
      const { error } = await db.from('crm_projects').update({ ...jUp, updated_at: now }).eq('id', p.id);
      if (error) return `Not saved: ${error.message}`;
    }
    await logActivity({ enquiryId: e.id as string, projectId: p.id as string, kind: 'system', body: `Details changed by Metis for ${me.name}: ${changes.join('; ')}`, byId: me.id });
    actions.push({ kind: 'note', label: `Updated ${eUp.name || e.name}: ${changes.length} change${changes.length === 1 ? '' : 's'}`, href });
    return JSON.stringify({ updated: changes, possible_duplicates: dupes, note: 'Saved on the customer and the job, and logged on the timeline.' });
  }

  if (name === 'set_stage') {
    const to = s(input.stage);
    if (!isStage(to)) return 'Unknown stage.';
    const from = String(p.stage);
    if (from === to) return `Already at ${stageLabel(to)}.`;
    const keys = STAGES.map((x) => x.key as string);
    const backwards = keys.indexOf(to) < keys.indexOf(from) && to !== 'lost';
    if ((to === 'lost' || to === 'complete' || backwards) && input.confirmed !== true) {
      return `Not moved yet: ${p.title} is at ${stageLabel(from)} and this would ${to === 'lost' ? 'mark it Lost' : to === 'complete' ? 'mark it Complete' : `move it back to ${stageLabel(to)}`}. Ask the user to confirm, then call again with confirmed true.`;
    }
    const r = await moveStage(p.id as string, to, { byId: me.id, note: s(input.note) || `by Metis for ${me.name}` });
    if (!r.moved) return `Could not move it (it may have changed just now). It is at ${stageLabel(from)}.`;
    actions.push({ kind: 'next_step', label: `${p.title}: ${stageLabel(from)} → ${stageLabel(to)}`, href });
    return JSON.stringify({ moved: true, from: stageLabel(from), to: stageLabel(to) });
  }
  return `Unknown tool ${name}`;
}
