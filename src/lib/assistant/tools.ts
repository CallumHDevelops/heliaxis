import 'server-only';
import type Anthropic from '@anthropic-ai/sdk';
import { createAdminClient } from '@/lib/supabase/admin';
import { logActivity } from '@/lib/crm/server';
import { sourceNowOf } from '@/lib/lead-source-server';
import { PRODUCT_KEYS, stageLabel } from '@/lib/crm/stages';
import { notify } from '@/lib/notify';
import { todayISO } from '@/lib/tasks';
import { toWaId } from '@/lib/whatsapp/shared';
import { shownBody } from '@/lib/whatsapp/describe';
import { createContact, listContacts } from '@/lib/organisations/contacts-server';
import { NOT_READY, orgsReady, searchOrgsAndContacts } from '@/lib/organisations/server';
import { cleanContact, matchesPerson, orgTypeLabel, sortContacts, type OrgContact } from '@/lib/organisations/shared';
import { cleanSearch } from '@/lib/global-search';
import { searchHelp } from '@/lib/help/server';
import { LOOKUP_NAMES, LOOKUP_TOOLS, runLookup } from './lookup-tools';
import { DESIGN_NAMES, DESIGN_TOOLS, runDesignTool } from './design-tools';
import { QUOTE_NAMES, QUOTE_TOOLS, runQuoteTool } from './quote-tools';
import { CONTRACT_NAMES, CONTRACT_TOOLS, runContractTool } from './contract-tools';
import { QUOTE_EDIT_NAMES, QUOTE_EDIT_TOOLS, runQuoteEditTool } from './quote-edit-tools';
import { DIARY_NAMES, DIARY_TOOLS, runDiaryTool } from './diary-tools';
import { FORM_NAMES, FORM_TOOLS, runFormTool } from './form-tools';
import { GAP_NAMES, GAP_TOOLS, runGapTool } from './gap-tools';
import { ORG_NAMES, ORG_TOOLS, runOrgTool } from './org-tools';
import { MAIL_NAMES, MAIL_TOOLS, runMailTool } from './mail-tools';
import { SCHEDULE_NAMES, SCHEDULE_TOOLS, runScheduleTool } from './schedule-tools';
import { PREDICT_NAMES, PREDICT_TOOLS, runPredictTool } from './predict-tools';
import { CRM_EDIT_NAMES, CRM_EDIT_TOOLS, runCrmEditTool } from './crm-edit-tools';
import { HANDOVER_NAMES, HANDOVER_TOOLS, runHandoverTool } from './handover-tools';
import { adPerformanceAnswer, aiSpendAnswer, leadSourcesAnswer } from './insights';

/**
 * What the assistant can do. It never contacts a customer: emails and WhatsApps are saved as
 * drafts for a person to check and send. search_help answers "how do I…" from the Help section.
 */

export type Actor = { id: string; name: string };
/** Shown under the reply as chips ("Task for Esther", "Email draft — Jane Smith"). */
/** A button on a card in the desktop app: open a HAP page, open a stored file, or ask Metis something (a `prompt`). */
export type ActionButton = { label: string; href?: string; documentId?: string; prompt?: string };
export type AssistantAction = { kind: 'task' | 'note' | 'next_step' | 'draft' | 'opportunity' | 'contact' | 'report' | 'quote' | 'design' | 'contract' | 'confirm' | 'diary'; label: string; href: string; /** Lines under the label (totals, warnings). */ detail?: string[]; buttons?: ActionButton[]; /** An SVG picture to show on the card (the desktop app). */ preview?: string };

const str = { type: 'string' } as const;
const nullable = (description: string) => ({ type: ['string', 'null'], description }) as const;

const obj = (properties: Record<string, unknown>) => ({
  type: 'object' as const,
  properties,
  required: Object.keys(properties),
  additionalProperties: false,
});

export const TOOLS: Anthropic.Tool[] = [
  ...LOOKUP_TOOLS,
  ...DESIGN_TOOLS,
  ...QUOTE_TOOLS,
  ...CONTRACT_TOOLS,
  ...QUOTE_EDIT_TOOLS,
  ...DIARY_TOOLS,
  ...MAIL_TOOLS,
  ...ORG_TOOLS,
  ...GAP_TOOLS,
  ...FORM_TOOLS,
  ...SCHEDULE_TOOLS,
  ...CRM_EDIT_TOOLS,
  ...PREDICT_TOOLS,
  ...HANDOVER_TOOLS,
  {
    name: 'search_customers',
    description:
      'Find customers/opportunities by name, postcode, phone or email. Returns project ids to use with the other tools. Use it before acting on a customer the user names.',
    input_schema: obj({ query: { ...str, description: 'Name, postcode, phone or email (partial is fine).' } }),
  },
  {
    name: 'get_customer',
    description:
      'Full picture of one opportunity: contact details, stage, value, next step, survey/install dates, recent timeline, WhatsApps, emails and open tasks.',
    input_schema: obj({ project_id: str }),
  },
  {
    name: 'my_day',
    description: "The user's open tasks, CRM follow-ups due, new enquiries and unread WhatsApp chats.",
    input_schema: obj({}),
  },
  {
    name: 'list_team',
    description: 'People who can be given tasks (id and name).',
    input_schema: obj({}),
  },
  {
    name: 'create_task',
    description:
      "Add a task to the shared to-do list. assignee_id null means the user themselves. Link it to an opportunity with project_id when it's about a customer.",
    input_schema: obj({
      title: { ...str, description: 'Short and actionable, e.g. "Send Jane Smith her invoice".' },
      notes: nullable('Extra detail, or null.'),
      assignee_id: nullable('A person id from list_team, or null for the user.'),
      due_date: nullable('YYYY-MM-DD, or null.'),
      priority: { type: 'string', enum: ['low', 'normal', 'high'] },
      project_id: nullable('Opportunity id, or null.'),
    }),
  },
  {
    name: 'add_note',
    description: "Add a note to a customer's timeline (e.g. what was said in a meeting, call or site visit).",
    input_schema: obj({
      project_id: str,
      kind: { type: 'string', enum: ['note', 'call', 'visit'] },
      text: str,
    }),
  },
  {
    name: 'set_next_step',
    description: 'Set the next step on an opportunity; the owner is reminded when it falls due.',
    input_schema: obj({
      project_id: str,
      text: { ...str, description: 'e.g. "Chase quote decision".' },
      due_at: { ...str, description: 'ISO date-time in UK time, e.g. 2026-10-21T10:00:00.' },
    }),
  },
  {
    name: 'draft_email',
    description:
      'Write an email to the customer and save it as a draft for the user to check and send. Sign off as Heliaxis. {portal_link} in the text becomes their portal link, but only once their job has started (stage Won or later).',
    input_schema: obj({ project_id: str, subject: str, body: str }),
  },
  {
    name: 'draft_whatsapp',
    description:
      'Write a WhatsApp message to the customer and save it as a draft for the user to check and send. Short, friendly, no markdown.',
    input_schema: obj({ project_id: str, body: str }),
  },
  {
    name: 'ai_spend',
    description: 'What the AI features have cost (admins only): total and this month in pounds, by feature, and the average cost of a quote with a design proposal. Use it for "how much have we spent on AI".',
    input_schema: obj({ days: { type: ['integer', 'null'], description: 'How many days back (default 30), or null.' } }),
  },
  {
    name: 'lead_sources',
    description: 'Where the leads come from over a period: by source (Meta ads, website, WhatsApp, other) with surveys and sales, and the top postcode areas. Use it for "where do most of our leads come from" and "put them on a map" (a link to the Leads map is added under your reply).',
    input_schema: obj({ days: { type: ['integer', 'null'], description: 'How many days back (default 90), or null.' } }),
  },
  {
    name: 'ad_performance',
    description: 'The Meta ads compared: spend, leads, surveys, sales, cost per lead and cost per sale, with the best ads and the biggest spend with no sales. Use it for "what is our best performing ad".',
    input_schema: obj({ days: { type: ['integer', 'null'], description: 'How many days back (default 90), or null.' } }),
  },
  {
    name: 'search_help',
    description:
      'Search the Help section: how-to articles on using this system (adding customers, the pipeline, WhatsApp chats and templates, smart replies, reports, projects, surveys, settings, who can see what). Returns the best 3 articles, each with its title, link and the passages that match. Use it first for any question about how to do something here, where something is, or what a label or status means.',
    input_schema: obj({ query: { ...str, description: 'What they want to know, in a few words, e.g. "add a WhatsApp template" or "what does On hold mean".' } }),
  },
  {
    name: 'create_opportunity',
    description: 'Add a new customer and opportunity (e.g. someone met at a show or a referral).',
    input_schema: obj({
      name: str,
      phone: nullable('Mobile number, or null.'),
      email: nullable('Email, or null.'),
      postcode: nullable('Postcode, or null.'),
      products: { type: 'array', items: { type: 'string', enum: PRODUCT_KEYS } },
      note: nullable('What they want / where they came from, or null.'),
    }),
  },
  {
    name: 'find_organisation',
    description:
      'Find organisations (commercial customers, landlords and housing associations, schools and the public sector, partners who refer work, suppliers) by name, postcode, phone or email, or by the name of someone there. Returns each one’s id, contacts (the primary one marked) and linked jobs (project ids). Organisation contacts are not customers: search_customers does not find them.',
    input_schema: obj({ query: { ...str, description: 'Organisation or contact name, postcode, phone or email (partial is fine).' } }),
  },
  {
    name: 'find_contact',
    description:
      'Find contacts (the people the business deals with: part of an organisation, or on their own, such as a builder who works alone) by name, role, email, mobile or organisation name. Returns each one’s id, organisation and linked jobs (project ids). Customers who came in as enquiries are not contacts: use search_customers for them.',
    input_schema: obj({ query: { ...str, description: 'Name, role, email, mobile or organisation name (partial is fine).' } }),
  },
  {
    name: 'add_contact',
    description:
      'Add a contact: a person in an organisation (find it with find_organisation first and pass its id) or on their own (organisation_id null). The first contact an organisation has becomes its primary contact.',
    input_schema: obj({
      name: str,
      organisation_id: nullable('An organisation id from find_organisation, or null for someone on their own.'),
      role: nullable('Job title, e.g. "Facilities manager", or null.'),
      mobile: nullable('Mobile or phone number, or null.'),
      email: nullable('Email, or null.'),
      make_primary: { type: 'boolean', description: 'True to make them their organisation’s primary contact (ignored for someone on their own).' },
    }),
  },
];

type Input = Record<string, unknown>;
const s = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
const isUuid = (v: string) => /^[0-9a-f-]{36}$/i.test(v);
const projectHref = (id: string) => `/admin/crm/${id}`;

/** UK wall-clock "2026-10-21T10:00" → a real instant. */
function ukToIso(local: string) {
  if (/[zZ]|[+-]\d\d:?\d\d$/.test(local)) return new Date(local).toISOString();
  const guess = new Date(`${local}Z`);
  if (Number.isNaN(guess.getTime())) return null;
  const inUk = new Date(guess.toLocaleString('en-US', { timeZone: 'Europe/London' }));
  const inUtc = new Date(guess.toLocaleString('en-US', { timeZone: 'UTC' }));
  return new Date(guess.getTime() - (inUk.getTime() - inUtc.getTime())).toISOString();
}

async function project(id: string) {
  if (!isUuid(id)) return null;
  const { data } = await createAdminClient().from('crm_projects').select('id, enquiry_id, title, owner_id').eq('id', id).maybeSingle();
  return data;
}

/** A model sometimes writes the word "null" (or "none") for nothing; it must never be saved as a value (an email of "null"). */
export function noNullWords(input: Input): Input {
  const out: Input = {};
  for (const [k, v] of Object.entries(input ?? {})) out[k] = typeof v === 'string' && /^\s*(null|none|n\/a|undefined)\s*$/i.test(v) ? '' : v;
  return out;
}

export async function runTool(name: string, rawInput: Input, me: Actor, actions: AssistantAction[]): Promise<string> {
  const input = noNullWords(rawInput);
  if (GAP_NAMES.has(name)) return runGapTool(name, input, me);
  if (LOOKUP_NAMES.has(name)) return runLookup(name, input, me);
  if (DESIGN_NAMES.has(name)) return runDesignTool(name, input, me);
  if (QUOTE_NAMES.has(name)) return runQuoteTool(name, input, me, actions);
  if (CONTRACT_NAMES.has(name)) return runContractTool(name, input, me, actions);
  if (QUOTE_EDIT_NAMES.has(name)) return runQuoteEditTool(name, input, me, actions);
  if (DIARY_NAMES.has(name)) return runDiaryTool(name, input, me, actions);
  if (FORM_NAMES.has(name)) return runFormTool(name, input, me, actions);
  if (ORG_NAMES.has(name)) return runOrgTool(name, input, me, actions);
  if (MAIL_NAMES.has(name)) return runMailTool(name, input, me);
  if (SCHEDULE_NAMES.has(name)) return runScheduleTool(name, input, me, actions);
  if (PREDICT_NAMES.has(name)) return runPredictTool(name, input);
  if (CRM_EDIT_NAMES.has(name)) return runCrmEditTool(name, input, me, actions);
  if (HANDOVER_NAMES.has(name)) return runHandoverTool(name, input, me, actions);
  const db = createAdminClient();
  switch (name) {
    case 'search_customers': {
      const q = s(input.query).replace(/[,()%*]/g, ' ').trim();
      if (!q) return 'Give a name, postcode, phone or email.';
      const digits = q.replace(/\D/g, '');
      const ors = [`name.ilike.%${q}%`, `email.ilike.%${q}%`, `postcode.ilike.%${q.replace(/\s+/g, '%')}%`];
      if (digits.length >= 6) ors.push(`phone.ilike.%${digits.slice(-9)}%`);
      const { data: people } = await db
        .from('enquiries')
        .select('id, name, email, phone, postcode')
        .or(ors.join(','))
        .order('created_at', { ascending: false })
        .limit(8);
      if (!people?.length) return 'No customers found.';
      const { data: projects } = await db
        .from('crm_projects')
        .select('id, enquiry_id, title, stage, value, updated_at')
        .in('enquiry_id', people.map((p) => p.id))
        .order('updated_at', { ascending: false });
      return JSON.stringify(
        people.map((p) => ({
          ...p,
          opportunities: (projects ?? [])
            .filter((o) => o.enquiry_id === p.id)
            .map((o) => ({ project_id: o.id, title: o.title, stage: stageLabel(o.stage), value: o.value })),
        }))
      );
    }

    case 'get_customer': {
      const id = s(input.project_id);
      if (!isUuid(id)) return 'Unknown project_id — search first.';
      const { data: p } = await db.from('crm_projects').select('*').eq('id', id).maybeSingle();
      if (!p) return 'Not found.';
      const [c, acts, wa, emails, tasks, drafts] = await Promise.all([
        db.from('enquiries').select('name, email, phone, postcode, interest, property_type, source, created_at').eq('id', p.enquiry_id).maybeSingle(),
        db.from('crm_activities').select('kind, body, at').eq('project_id', id).order('at', { ascending: false }).limit(12),
        db.from('whatsapp_messages').select('direction, body, created_at').eq('enquiry_id', p.enquiry_id).order('created_at', { ascending: false }).limit(10),
        db.from('crm_emails').select('direction, subject, body, at').eq('enquiry_id', p.enquiry_id).order('at', { ascending: false }).limit(4),
        db.from('tasks').select('title, assignee_name, due_date, status').eq('crm_project_id', id).neq('status', 'done'),
        db.from('assistant_drafts').select('kind, subject, body').eq('project_id', id).eq('status', 'draft'),
      ]);
      // Where they came from in words, with a Meta ad's name now ("source" is the name it had then).
      const shown = c.data ? await sourceNowOf({ id: p.enquiry_id, source: c.data.source }) : null;
      return JSON.stringify({
        project_id: id,
        customer: c.data && shown ? { ...c.data, source_label: shown.label, ...(shown.note ? { source_note: shown.note } : {}) } : c.data,
        title: p.title,
        stage: stageLabel(p.stage),
        products: p.products,
        value: p.value,
        address: p.address,
        survey_at: p.survey_at,
        install_at: p.install_at,
        next_step: p.next_step,
        next_step_at: p.next_step_at,
        notes: p.notes,
        timeline: acts.data ?? [],
        whatsapp: (wa.data ?? []).map((m) => ({ ...m, body: shownBody(m.body)?.slice(0, 400) })),
        emails: (emails.data ?? []).map((m) => ({ ...m, body: m.body?.slice(0, 600) })),
        open_tasks: tasks.data ?? [],
        unsent_drafts: drafts.data ?? [],
      });
    }

    case 'my_day': {
      const end = new Date();
      end.setHours(23, 59, 59, 999);
      const [tasks, follow, fresh, unread] = await Promise.all([
        db.from('tasks').select('title, due_date, priority, crm_project_id').eq('assignee_id', me.id).neq('status', 'done').order('due_date', { nullsFirst: false }).limit(20),
        db
          .from('crm_projects')
          .select('id, title, next_step, next_step_at')
          .lte('next_step_at', end.toISOString())
          .not('stage', 'in', '(complete,lost)')
          .or(`owner_id.eq.${me.id},owner_id.is.null`)
          .limit(20),
        db.from('enquiries').select('name, postcode, interest, created_at').eq('status', 'new').order('created_at', { ascending: false }).limit(10),
        db.from('enquiries').select('name, wa_unread').gt('wa_unread', 0).limit(10),
      ]);
      return JSON.stringify({
        today: todayISO(),
        my_tasks: tasks.data ?? [],
        follow_ups_due: (follow.data ?? []).map((f) => ({ project_id: f.id, ...f })),
        new_enquiries: fresh.data ?? [],
        unread_whatsapp: unread.data ?? [],
      });
    }

    case 'list_team': {
      const { data } = await db.from('profiles').select('id, full_name, email').eq('status', 'approved');
      return JSON.stringify((data ?? []).map((p) => ({ id: p.id, name: p.full_name || p.email, is_me: p.id === me.id })));
    }

    case 'create_task': {
      const title = s(input.title).slice(0, 300);
      if (!title) return 'A task needs a title.';
      const assignee = s(input.assignee_id) || me.id;
      const { data: person } = isUuid(assignee)
        ? await db.from('profiles').select('id, full_name, email').eq('id', assignee).eq('status', 'approved').maybeSingle()
        : { data: null };
      if (!person) return 'Unknown assignee_id — use list_team.';
      const pid = s(input.project_id);
      const p = pid ? await project(pid) : null;
      if (pid && !p) return 'Unknown project_id.';
      const due = /^\d{4}-\d{2}-\d{2}$/.test(s(input.due_date)) ? s(input.due_date) : null;
      const priority = ['low', 'normal', 'high'].includes(s(input.priority)) ? s(input.priority) : 'normal';
      const notes = [s(input.notes), `Added by Metis for ${me.name}`].filter(Boolean).join('\n\n');
      const who = person.full_name || person.email || 'Someone';
      const { data: task, error } = await db
        .from('tasks')
        .insert({ title, notes, assignee_id: person.id, assignee_name: who, due_date: due, priority, status: 'todo', created_by: me.id, ...(p ? { crm_project_id: p.id } : {}) })
        .select('id')
        .single();
      if (error || !task) return `Not saved: ${error?.message}`;
      if (p) await logActivity({ enquiryId: p.enquiry_id, projectId: p.id, kind: 'system', body: `Task added: ${title}`, byId: me.id });
      if (person.id !== me.id)
        await notify({ userId: person.id, kind: 'task_assigned', title: `New task from ${me.name}`, body: title, href: p ? projectHref(p.id) : `/admin/tasks?task=${task.id}` });
      actions.push({ kind: 'task', label: `Task${person.id === me.id ? '' : ` for ${who.split(' ')[0]}`}: ${title}`, href: p ? projectHref(p.id) : `/admin/tasks?task=${task.id}` });
      return `Task created for ${who}${due ? `, due ${due}` : ''}.`;
    }

    case 'add_note': {
      const p = await project(s(input.project_id));
      if (!p) return 'Unknown project_id.';
      const text = s(input.text).slice(0, 4000);
      if (!text) return 'Empty note.';
      const kind = (['note', 'call', 'visit'].includes(s(input.kind)) ? s(input.kind) : 'note') as 'note' | 'call' | 'visit';
      await logActivity({ enquiryId: p.enquiry_id, projectId: p.id, kind, body: text, meta: { via: 'claude' }, byId: me.id });
      await db.from('crm_projects').update({ updated_at: new Date().toISOString() }).eq('id', p.id);
      actions.push({ kind: 'note', label: `Note on ${p.title}`, href: projectHref(p.id) });
      return 'Note added.';
    }

    case 'set_next_step': {
      const p = await project(s(input.project_id));
      if (!p) return 'Unknown project_id.';
      const at = ukToIso(s(input.due_at));
      if (!at) return 'due_at must be an ISO date-time.';
      const text = s(input.text).slice(0, 300);
      await db.from('crm_projects').update({ next_step: text, next_step_at: at, next_step_notified_at: null, updated_at: new Date().toISOString() }).eq('id', p.id);
      const when = new Date(at).toLocaleString('en-GB', { timeZone: 'Europe/London', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
      actions.push({ kind: 'next_step', label: `Next step: ${text} · ${when}`, href: projectHref(p.id) });
      return `Next step set for ${when}.`;
    }

    case 'draft_email':
    case 'draft_whatsapp': {
      const p = await project(s(input.project_id));
      if (!p) return 'Unknown project_id.';
      const email = name === 'draft_email';
      const body = s(input.body).slice(0, email ? 8000 : 4096);
      if (!body) return 'Empty draft.';
      const { data: c } = await db.from('enquiries').select('name, email, phone').eq('id', p.enquiry_id).maybeSingle();
      if (email && !c?.email) return 'This customer has no email address — offer a WhatsApp instead.';
      if (!email && !toWaId(c?.phone)) return 'This customer has no mobile number — offer an email instead.';
      const { data: d, error } = await db
        .from('assistant_drafts')
        .insert({ kind: email ? 'email' : 'whatsapp', project_id: p.id, enquiry_id: p.enquiry_id, subject: email ? s(input.subject).slice(0, 200) : null, body, created_by: me.id })
        .select('id')
        .single();
      if (error || !d) return `Not saved: ${error?.message}`;
      actions.push({ kind: 'draft', label: `${email ? 'Email' : 'WhatsApp'} draft — ${c?.name || p.title}`, href: `/admin/assistant#draft-${d.id}` });
      return 'Draft saved. The user will check and send it.';
    }

    case 'ai_spend':
      return aiSpendAnswer(me.id, input.days);

    case 'lead_sources': {
      const out = await leadSourcesAnswer(input.days);
      actions.push({ kind: 'report', label: 'Open the Leads map', href: out.mapHref });
      return out.text;
    }

    case 'ad_performance': {
      actions.push({ kind: 'report', label: 'Open CRM reports', href: '/admin/crm/reports' });
      return adPerformanceAnswer(input.days);
    }

    case 'search_help': {
      const q = s(input.query).slice(0, 200);
      if (!q) return 'Say what to look for.';
      const { results, matched } = searchHelp(q, 3);
      if (!results.length) return JSON.stringify({ results: [], note: 'No Help article matches. Say the Help section does not cover this yet; do not guess the steps.' });
      return JSON.stringify({
        results,
        note:
          matched === 'all'
            ? 'Answer only from these passages and link the article by its url.'
            : 'None of these has every word asked about: use one only if it really answers the question; otherwise say Help does not cover it yet.',
      });
    }

    case 'create_opportunity': {
      const nm = s(input.name).slice(0, 120);
      if (!nm) return 'A name is needed.';
      const phone = s(input.phone) || null;
      const postcode = s(input.postcode).toUpperCase() || null;
      const { data: c, error } = await db
        .from('enquiries')
        .insert({ name: nm, email: s(input.email), phone, postcode, wa_id: toWaId(phone), source: 'crm', status: 'contacted' })
        .select('id')
        .single();
      if (error || !c) return `Not saved: ${error?.message}`;
      const products = (Array.isArray(input.products) ? input.products : []).map(String).filter((k) => PRODUCT_KEYS.includes(k));
      const title = `${nm}${postcode ? ` · ${postcode}` : ''}`;
      const { data: p, error: e2 } = await db
        .from('crm_projects')
        .insert({ enquiry_id: c.id, title, products, postcode, owner_id: me.id, created_by: me.id, stage: 'lead' })
        .select('id')
        .single();
      if (e2 || !p) return `Customer saved but not the opportunity: ${e2?.message}`;
      await logActivity({ enquiryId: c.id, projectId: p.id, kind: 'system', body: 'Opportunity created by Metis', byId: me.id });
      if (s(input.note)) await logActivity({ enquiryId: c.id, projectId: p.id, kind: 'note', body: s(input.note), meta: { via: 'claude' }, byId: me.id });
      actions.push({ kind: 'opportunity', label: `New opportunity: ${title}`, href: projectHref(p.id) });
      return JSON.stringify({ project_id: p.id, title });
    }

    case 'find_organisation': {
      if (!(await orgsReady())) return NOT_READY;
      const q = cleanSearch(s(input.query));
      if (q.length < 2) return 'Give an organisation or contact name, postcode, phone or email.';
      const hits = await searchOrgsAndContacts(db, q, 8);
      const ids = [...new Set(hits.map((h) => (h.kind === 'org' ? h.id : h.organisation?.id)).filter((x): x is string => !!x))];
      if (!ids.length) return 'No organisations found.';
      const [orgs, contacts, jobs] = await Promise.all([
        db.from('organisations').select('id, name, type, phone, email, postcode, notes').in('id', ids),
        db.from('crm_contacts').select('id, organisation_id, name, role, mobile, email, is_primary, created_at').in('organisation_id', ids).limit(400),
        db.from('crm_projects').select('id, organisation_id, contact_id, title, stage').in('organisation_id', ids).order('updated_at', { ascending: false }).limit(200),
      ]);
      return JSON.stringify(
        (orgs.data ?? []).map((o) => ({
          organisation_id: o.id,
          name: o.name,
          type: orgTypeLabel(o.type),
          phone: o.phone,
          email: o.email,
          postcode: o.postcode,
          notes: o.notes?.slice(0, 400) ?? null,
          contacts: sortContacts(((contacts.data ?? []) as OrgContact[]).filter((c) => c.organisation_id === o.id)).map((c) => ({
            contact_id: c.id,
            name: c.name,
            role: c.role,
            mobile: c.mobile,
            email: c.email,
            primary: c.is_primary,
          })),
          jobs: (jobs.data ?? [])
            .filter((j) => j.organisation_id === o.id)
            .map((j) => ({ project_id: j.id, title: j.title, stage: stageLabel(j.stage), contact_id: j.contact_id })),
        }))
      );
    }

    case 'find_contact': {
      if (!(await orgsReady())) return NOT_READY;
      const q = cleanSearch(s(input.query));
      if (q.length < 2) return 'Give a name, role, email, mobile or organisation name.';
      const found = (await listContacts(db)).filter((p) => matchesPerson(p, q)).slice(0, 8);
      if (!found.length) return 'No contacts found.';
      const { data: jobs } = await db.from('crm_projects').select('id, contact_id, title, stage').in('contact_id', found.map((p) => p.id)).order('updated_at', { ascending: false }).limit(100);
      return JSON.stringify(
        found.map((p) => ({
          contact_id: p.id,
          name: p.name,
          role: p.role,
          mobile: p.mobile,
          email: p.email,
          organisation: p.organisation ? { organisation_id: p.organisation.id, name: p.organisation.name } : null,
          jobs: (jobs ?? []).filter((j) => j.contact_id === p.id).map((j) => ({ project_id: j.id, title: j.title, stage: stageLabel(j.stage) })),
        }))
      );
    }

    case 'add_contact': {
      if (!(await orgsReady())) return NOT_READY;
      const orgId = s(input.organisation_id) || null;
      if (orgId && !isUuid(orgId)) return 'Unknown organisation_id: use find_organisation.';
      const nz = (v: unknown) => (/^(null|none|n\/a|undefined|-)$/i.test(s(v)) ? '' : s(v)); // never save the word "null"
      const clean = cleanContact({ name: s(input.name), role: nz(input.role), mobile: nz(input.mobile), email: nz(input.email) }, true);
      if (!clean.ok) return clean.error;
      const r = await createContact(db, clean.fields, orgId, !!orgId && input.make_primary === true, me.id);
      if (!r.ok) return r.status === 404 ? 'Unknown organisation_id: use find_organisation.' : `Not saved: ${r.error}`;
      const { data: org } = orgId ? await db.from('organisations').select('name').eq('id', orgId).maybeSingle() : { data: null };
      actions.push({ kind: 'contact', label: org ? `Contact at ${org.name}: ${r.contact.name}` : `Contact: ${r.contact.name}`, href: `/admin/crm/contacts/${r.contact.id}` });
      return r.warning ?? `${r.contact.name} added${org ? ` to ${org.name}${r.contact.is_primary ? ' as the primary contact' : ''}` : ', on their own'}.`;
    }
  }
  return `Unknown tool ${name}`;
}
