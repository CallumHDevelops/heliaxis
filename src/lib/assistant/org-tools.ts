import 'server-only';
import type Anthropic from '@anthropic-ai/sdk';
import { createAdminClient } from '@/lib/supabase/admin';
import { CONTACT_COLS, linkJob, NOT_READY, ORG_COLS, orgsReady } from '@/lib/organisations/server';
import { cleanContact, cleanOrganisation, ORG_TYPES } from '@/lib/organisations/shared';
import { updateContact } from '@/lib/organisations/contacts-server';
import { s } from './design-tools';
import type { AssistantAction } from './tools';

/**
 * Metis creates an organisation (a business we deal with), and its first contact if the user gave one, through the same
 * checks as CRM › Organisations. It looks for the same name first, so asking twice never makes two.
 */

const str = { type: 'string' } as const;
const nullable = (description: string) => ({ type: ['string', 'null'], description }) as const;

/** What a model sometimes writes for "nothing": treated as empty so it is never saved as the word. */
export const nz = (v: unknown) => {
  const t = s(v);
  return /^(null|none|n\/a|undefined|-)$/i.test(t) ? '' : t;
};

export const ORG_TOOLS: Anthropic.Tool[] = [
  {
    name: 'create_organisation',
    description:
      'Create an organisation: a business we deal with (commercial customer, landlord or housing association, school or public sector, partner who refers work, supplier). Give its name and kind; add phone, email, website, address, postcode or notes only if the user said them. Optionally add its first contact (a person there) in the same call: that person becomes the primary contact. If an organisation with that name already exists it is returned instead of making a second one: then use add_contact for new people. To attach more people later use add_contact with the organisation id.',
    input_schema: {
      type: 'object',
      properties: {
        name: str,
        type: { type: 'string', enum: ORG_TYPES.map((t) => t.key), description: 'Kind of organisation. If unclear from what the user said, ask, or use "commercial" for a business we install for.' },
        phone: nullable('Phone, or null.'),
        email: nullable('Email, or null.'),
        website: nullable('Website, or null.'),
        address: nullable('Street address, or null.'),
        postcode: nullable('Postcode, or null.'),
        notes: nullable('Anything worth remembering, or null.'),
        contact_name: nullable('First contact’s name, or null for none.'),
        contact_role: nullable('Their job title, or null.'),
        contact_mobile: nullable('Their mobile, or null.'),
        contact_email: nullable('Their email, or null.'),
      },
      required: ['name', 'type', 'phone', 'email', 'website', 'address', 'postcode', 'notes', 'contact_name', 'contact_role', 'contact_mobile', 'contact_email'],
      additionalProperties: false,
    },
  },
  {
    name: 'link_opportunity_to_organisation',
    description:
      'Link an existing opportunity (job) to an organisation and, if known, to the contact there it is dealt with through. Use it after create_organisation / create_opportunity so a job for a business sits under that business. Pass null for the contact to leave it unset. Ids come from find_organisation, find_contact and the opportunity you just created.',
    input_schema: {
      type: 'object',
      properties: { project_id: str, organisation_id: str, contact_id: nullable('A contact id at that organisation, or null.') },
      required: ['project_id', 'organisation_id', 'contact_id'],
      additionalProperties: false,
    },
  },
  {
    name: 'update_contact',
    description:
      'Change an existing contact’s details: name, role (job title), mobile, email, or make them their organisation’s primary contact. Only what you give is changed: pass null for anything to leave as it is. Find the contact id with find_contact or find_organisation first. Use this instead of adding the person again.',
    input_schema: {
      type: 'object',
      properties: { contact_id: str, name: nullable('New name, or null.'), role: nullable('New job title, or null.'), mobile: nullable('New mobile, or null.'), email: nullable('New email, or null.'), make_primary: { type: 'boolean', description: 'true to make them the primary contact of their organisation.' } },
      required: ['contact_id', 'name', 'role', 'mobile', 'email', 'make_primary'],
      additionalProperties: false,
    },
  },
  {
    name: 'update_organisation',
    description: 'Change an existing organisation’s details: name, kind, phone, email, website, address, postcode or notes. Only what you give is changed: pass null for anything to leave as it is. Find the id with find_organisation first.',
    input_schema: {
      type: 'object',
      properties: {
        organisation_id: str,
        name: nullable('New name, or null.'),
        type: { type: ['string', 'null'], description: `New kind (${ORG_TYPES.map((t) => t.key).join(', ')}), or null.` },
        phone: nullable('Phone, or null.'),
        email: nullable('Email, or null.'),
        website: nullable('Website, or null.'),
        address: nullable('Address, or null.'),
        postcode: nullable('Postcode, or null.'),
        notes: nullable('Notes, or null.'),
      },
      required: ['organisation_id', 'name', 'type', 'phone', 'email', 'website', 'address', 'postcode', 'notes'],
      additionalProperties: false,
    },
  },
];
export const ORG_NAMES = new Set(ORG_TOOLS.map((t) => t.name));

export async function runOrgTool(name: string, input: Record<string, unknown>, me: { id: string; name: string }, actions: AssistantAction[]): Promise<string> {
  if (!ORG_NAMES.has(name)) return `Unknown tool ${name}`;
  if (!(await orgsReady())) return NOT_READY;
  const db = createAdminClient();
  if (name === 'update_contact') {
    const id = s(input.contact_id);
    if (!/^[0-9a-f-]{36}$/i.test(id)) return 'Unknown contact_id: use find_contact.';
    const b: Record<string, unknown> = {};
    for (const k of ['name', 'role', 'mobile', 'email'] as const) if (nz(input[k])) b[k] = nz(input[k]);
    if (!Object.keys(b).length && input.make_primary !== true) return 'Nothing to change: say what to change.';
    const clean = cleanContact(b, false);
    if (!clean.ok) return `Not changed: ${clean.error}`;
    const r = await updateContact(db, id, { ...clean.fields, ...(input.make_primary === true ? { is_primary: true } : {}) }, null, me.id);
    if (!r.ok) return `Not changed: ${r.error}`;
    actions.push({ kind: 'contact', label: `Updated contact: ${r.contact.name}`, href: `/admin/crm/contacts/${r.contact.id}` });
    return JSON.stringify({ updated: true, contact: { id: r.contact.id, name: r.contact.name, role: r.contact.role, mobile: r.contact.mobile, email: r.contact.email, is_primary: r.contact.is_primary } });
  }
  if (name === 'update_organisation') {
    const id = s(input.organisation_id);
    if (!/^[0-9a-f-]{36}$/i.test(id)) return 'Unknown organisation_id: use find_organisation.';
    const b: Record<string, unknown> = {};
    for (const k of ['name', 'type', 'phone', 'email', 'website', 'address', 'postcode', 'notes'] as const) if (nz(input[k])) b[k] = nz(input[k]);
    if (!Object.keys(b).length) return 'Nothing to change: say what to change.';
    const clean = cleanOrganisation(b, false);
    if (!clean.ok) return `Not changed: ${clean.error}`;
    const { data, error } = await db.from('organisations').update({ ...clean.fields, updated_at: new Date().toISOString() }).eq('id', id).select(ORG_COLS).maybeSingle();
    if (error) return `Not changed: ${error.message}`;
    if (!data) return 'Unknown organisation_id: use find_organisation.';
    actions.push({ kind: 'contact', label: `Updated organisation: ${data.name}`, href: `/admin/crm/organisations/${data.id}` });
    return JSON.stringify({ updated: true, organisation: { id: data.id, name: data.name, type: data.type, phone: data.phone, email: data.email, postcode: data.postcode } });
  }
  if (name === 'link_opportunity_to_organisation') {
    const r = await linkJob(db, s(input.project_id), s(input.organisation_id), s(input.contact_id) || null, me.id);
    if (!r.ok) return `Not linked: ${r.error}`;
    actions.push({ kind: 'opportunity', label: `Linked to ${r.organisation?.name ?? 'the organisation'}`, href: `/admin/crm/${s(input.project_id)}` });
    return JSON.stringify({ linked: true, organisation: r.organisation, contact: r.contact });
  }

  const body: Record<string, unknown> = { name: s(input.name), type: s(input.type) || 'commercial' };
  for (const k of ['phone', 'email', 'website', 'address', 'postcode', 'notes'] as const) if (nz(input[k])) body[k] = nz(input[k]);
  const clean = cleanOrganisation(body, true);
  if (!clean.ok) return `Not created: ${clean.error}`;
  const first = nz(input.contact_name) ? cleanContact({ name: nz(input.contact_name), role: nz(input.contact_role), mobile: nz(input.contact_mobile), email: nz(input.contact_email) }, true) : null;
  if (first && !first.ok) return `Not created: ${first.error}`;

  // The same name already there (any case): hand that one back.
  const orgName = String(clean.fields.name);
  const { data: same } = await db.from('organisations').select('id, name, type').ilike('name', orgName.replace(/[%_\\]/g, (c) => `\\${c}`)).limit(3);
  if (same?.length) {
    return JSON.stringify({ created: false, already_exists: same, note: 'An organisation with that name already exists, so nothing new was made. Use its id with add_contact to add people, or create_opportunity.' });
  }

  const { data, error } = await db.from('organisations').insert({ ...clean.fields, created_by: me.id }).select(ORG_COLS).single();
  if (error || !data) return `Not created: ${error?.message ?? 'no row'}`;
  actions.push({ kind: 'contact', label: `Organisation: ${data.name}`, href: `/admin/crm/organisations/${data.id}` });

  let contact: { id: string; name: string } | null = null;
  let warning = '';
  if (first?.ok) {
    const r = await db.from('crm_contacts').insert({ ...first.fields, organisation_id: data.id, is_primary: true, created_by: me.id }).select(CONTACT_COLS).single();
    if (r.data) {
      contact = { id: r.data.id as string, name: r.data.name as string };
      actions.push({ kind: 'contact', label: `Contact at ${data.name}: ${contact.name}`, href: `/admin/crm/contacts/${contact.id}` });
    } else warning = `The organisation is saved, but not its contact (${r.error?.message ?? 'error'}). Try add_contact.`;
  }
  return JSON.stringify({ created: true, organisation: { id: data.id, name: data.name, type: data.type }, primary_contact: contact, ...(warning ? { warning } : {}), note: 'Use the organisation id with add_contact for more people.' });
}
