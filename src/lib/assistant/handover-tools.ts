import 'server-only';
import type Anthropic from '@anthropic-ai/sdk';
import { createAdminClient } from '@/lib/supabase/admin';
import { isUuid } from '@/lib/crm/server';
import { TECH_LABEL, type Tech } from '@/lib/handover/slots';
import type { Actor, AssistantAction } from './tools';
import { s } from './design-tools';

/**
 * The customer handover pack, read only: every item (certificates, the heat pump's commissioning checklist and handover
 * certificate, manufacturer datasheets…), whether it is complete, what each missing one still needs and from whom, what is
 * holding up sending the pack, and the details the office types in on the Handover tab. It reads the same view the
 * Handover tab shows (handoverView). It changes nothing: it never uploads, fills in, builds, sends or tells the customer.
 */

export const HANDOVER_TOOLS: Anthropic.Tool[] = [
  {
    name: 'get_handover_pack',
    description:
      "Read one job's customer handover pack (read only): each item with its state (complete, missing, waiting, not needed, out of date), what a missing item still needs and from whom, what is holding up sending the pack, the details the office types in (system summary, where the switches are, maintenance plan, G98 isolator, things still to put right) and which product datasheets from the library match the job. Use it when asked what is left to do on a handover pack, or about a heat pump (ASHP), solar, battery or EV handover. It does not upload files, fill in details, build or send the pack, or tell the customer anything: for those, point the user to the Handover pack in the job's Docs tab.",
    input_schema: {
      type: 'object',
      properties: {
        project_id: { type: 'string', description: 'The opportunity (job) id from search_customers.' },
        include_not_needed: { type: 'boolean', description: 'true to also list items that do not apply to this job; false for just the ones that do.' },
      },
      required: ['project_id', 'include_not_needed'],
      additionalProperties: false,
    },
  },
];
export const HANDOVER_NAMES = new Set(HANDOVER_TOOLS.map((t) => t.name));

const STATE_WORDS: Record<string, string> = { complete: 'Complete', missing: 'Missing', waiting: 'Waiting', na: 'Not needed', stale: 'Out of date' };
const filled = <T extends { value: string }>(rows: T[]) => rows.map((r) => ({ ...r, value: r.value || '(blank)' }));

/** Where the pack lives in HAP: the job's Docs tab, on the Handover pack. */
export const handoverHref = (projectId: string) => `/admin/crm/${projectId}?tab=docs&view=handover`;

export async function runHandoverTool(name: string, input: Record<string, unknown>, _me: Actor, actions: AssistantAction[]): Promise<string> {
  if (name !== 'get_handover_pack') return `Unknown tool ${name}`;
  const id = s(input.project_id);
  if (!isUuid(id)) return 'Unknown project_id: search for the customer first.';
  // Loaded only when asked: the pack's server code is large (PDF building, messaging), and none of it runs here but the reads.
  const { handoverReady, handoverView } = await import('@/lib/handover/server');
  if (!(await handoverReady())) return 'Handover packs are not switched on in HAP yet.';
  const db = createAdminClient();
  const { data: p } = await db.from('crm_projects').select('id, title').eq('id', id).maybeSingle();
  if (!p) return 'Not found.';
  const v = await handoverView(db, id);
  if (!v) return 'Not found.';

  const all = input.include_not_needed === true;
  const items = v.slots
    .filter((x) => x.code !== 'PACK' && (all || (!x.hidden && x.state !== 'na')))
    .map((x) => ({
      code: x.code,
      title: x.title,
      for: x.tech.length ? x.tech.map((t) => TECH_LABEL[t as Tech]).join(', ') : 'every job',
      state: STATE_WORDS[x.state] ?? x.state,
      needs: x.why,
      due: x.due,
      made_by: x.maker === 'office' ? 'office upload' : x.maker === 'site' ? 'electrician (site app sign-off)' : x.maker === 'eic' ? 'electrical certificate' : x.maker === 'library' ? 'product library' : 'HAP makes it',
      documents: x.docs.map((d) => d.name),
    }));

  const out = {
    job: p.title,
    technologies: v.products.length ? v.products : 'not set on Job details (the pack cannot tell what applies until it is)',
    headline: v.headline.words,
    target: v.target,
    can_send: v.send.ok,
    holding_up_send: v.send.blocking.map((b) => ({ item: b.title, why: b.why, from: b.from === 'site' ? 'site (electrician)' : 'office' })),
    pack: v.pack ? { version: v.pack.version, built: v.pack.built_at, sent: v.pack.sent_at, out_of_date: v.pack.behind } : 'not built yet',
    items,
    office_details: {
      system_summary: filled(v.forms.summary.map(({ key, label, value }) => ({ key, label, value }))),
      switches: filled(v.forms.switches.map(({ key, label, value }) => ({ key, label, value }))),
      maintenance_plan: filled(v.forms.plan.map(({ key, label, value }) => ({ key, label, value }))),
      g98_isolator: filled(v.forms.g98.map(({ key, label, value }) => ({ key, label, value }))),
      still_to_put_right: v.forms.outstanding,
    },
    library_datasheets: v.library.map((l) => ({ name: l.name, kind: l.kind, models: l.models, filed_as: l.slot })),
    models_on_job: v.models,
    library_gaps: v.gaps,
    open_in_hap: handoverHref(id),
    note: 'Read only. Filling in details, uploading documents and sending the pack are done on the Handover pack in HAP.',
  };

  actions.push({
    kind: 'report',
    label: `Handover pack: ${p.title}`,
    href: handoverHref(id),
    detail: [v.headline.words, v.send.ok ? 'Ready to send' : `${v.send.blocking.length} holding up sending`],
    buttons: [{ label: 'Open the handover pack', href: handoverHref(id) }],
  });
  return JSON.stringify(out);
}
