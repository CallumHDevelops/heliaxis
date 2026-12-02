import 'server-only';
import { createHash } from 'node:crypto';
import { createAdminClient } from '@/lib/supabase/admin';
import { toPence } from './money';
import { qboFetch, qboQuery } from './client';

/**
 * QuickBooks customers and project sub-customers (brief: "Customer matching", "Projects in QuickBooks").
 *
 *  - The HAP customer is the enquiry (HX-0198). Domestic job: the person on the enquiry (or the job's contact). Business job
 *    (the project has an organisation): the organisation, with its company and VAT numbers, and the job's contact as the
 *    billing contact.
 *  - QuickBooks customer = `HX-0198 · Name`; QuickBooks project = a sub-customer (Job = true) `HX-0198PVBS · Name` under it,
 *    with the site address. Leads never go to QuickBooks.
 *  - Matching: the stored mapping, then email, then exact display name + postcode. One match is used and stored; more than one
 *    is shown to an admin to pick from. Nothing is ever merged automatically, and nothing in QuickBooks is deleted or renamed.
 *
 * The database side is a small store passed in (default: Supabase, service role), so the rules are tested without a database.
 * Every QuickBooks call goes through qboFetch / qboQuery (minorversion, logging, 401/429 handling).
 */

// ---------------------------------------------------------------------------------------------------------------------------
// Records and the store
// ---------------------------------------------------------------------------------------------------------------------------

export type EnquiryRec = { id: string; customer_ref: string | null; name: string | null; email: string | null; phone: string | null; postcode: string | null };
export type ContactRec = { id: string; name: string | null; email: string | null; mobile: string | null };
export type OrganisationRec = { id: string; name: string | null; email: string | null; phone: string | null; address: string | null; postcode: string | null; company_number: string | null; vat_number: string | null };
export type ProjectRec = {
  id: string;
  kind: string | null;
  project_ref: string | null;
  title: string | null;
  address: string | null;
  postcode: string | null;
  install_at: string | null;
  tech_codes: string[];
  enquiry: EnquiryRec | null;
  contact: ContactRec | null;
  organisation: OrganisationRec | null;
};

export type MapRow = { local_type: 'customer' | 'project' | 'invoice'; local_id: string; qbo_type: string; qbo_id: string; sync_token: string | null };

export type CustomerStore = {
  loadProject(projectId: string): Promise<ProjectRec | null>;
  getMap(localType: MapRow['local_type'], localId: string): Promise<MapRow | null>;
  /** Which HAP records the given QuickBooks ids are already mapped to. */
  findByQbo(qboType: string, qboIds: string[]): Promise<MapRow[]>;
  saveMap(row: MapRow): Promise<void>;
};

const s = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);

/** The real store: service role. Callers check access (requireAdmin) before anything here runs. */
export function dbCustomerStore(): CustomerStore {
  const db = createAdminClient();
  return {
    async loadProject(projectId) {
      const { data: p } = await db
        .from('crm_projects')
        .select('id, kind, project_ref, title, address, postcode, install_at, tech_codes, enquiry_id, contact_id, organisation_id')
        .eq('id', projectId)
        .maybeSingle();
      if (!p) return null;
      const r = p as Record<string, unknown>;
      const [{ data: e }, { data: c }, { data: o }] = await Promise.all([
        db.from('enquiries').select('id, customer_ref, name, email, phone, postcode').eq('id', String(r.enquiry_id)).maybeSingle(),
        r.contact_id ? db.from('crm_contacts').select('id, name, email, mobile').eq('id', String(r.contact_id)).maybeSingle() : Promise.resolve({ data: null }),
        r.organisation_id
          ? db.from('organisations').select('id, name, email, phone, address, postcode, company_number, vat_number').eq('id', String(r.organisation_id)).maybeSingle()
          : Promise.resolve({ data: null }),
      ]);
      let contact = (c as ContactRec | null) ?? null;
      if (!contact && o) {
        // A business job with no contact of its own: the organisation's primary contact is the billing contact.
        const { data: pc } = await db.from('crm_contacts').select('id, name, email, mobile').eq('organisation_id', String(r.organisation_id)).eq('is_primary', true).limit(1);
        contact = ((pc ?? [])[0] as ContactRec | undefined) ?? null;
      }
      return {
        id: String(r.id),
        kind: s(r.kind),
        project_ref: s(r.project_ref),
        title: s(r.title),
        address: s(r.address),
        postcode: s(r.postcode),
        install_at: s(r.install_at),
        tech_codes: Array.isArray(r.tech_codes) ? (r.tech_codes as string[]) : [],
        enquiry: (e as EnquiryRec | null) ?? null,
        contact,
        organisation: (o as OrganisationRec | null) ?? null,
      };
    },
    async getMap(localType, localId) {
      const { data } = await db.from('qbo_entity_map').select('local_type, local_id, qbo_type, qbo_id, sync_token').eq('local_type', localType).eq('local_id', localId).maybeSingle();
      return (data as MapRow | null) ?? null;
    },
    async findByQbo(qboType, qboIds) {
      if (!qboIds.length) return [];
      const { data } = await db.from('qbo_entity_map').select('local_type, local_id, qbo_type, qbo_id, sync_token').eq('qbo_type', qboType).in('qbo_id', qboIds);
      return (data ?? []) as MapRow[];
    },
    async saveMap(row) {
      const { error } = await db.from('qbo_entity_map').upsert({ ...row, last_pushed_at: new Date().toISOString() }, { onConflict: 'local_type,local_id' });
      if (error) throw new Error('Could not save the QuickBooks link for this record.');
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------------------
// The HAP customer (pure)
// ---------------------------------------------------------------------------------------------------------------------------

export type Address = { lines: string[]; postcode: string | null };

export type HapCustomer = {
  /** qbo_entity_map local_id for local_type 'customer': the enquiry id. */
  localId: string;
  ref: string;
  kind: 'domestic' | 'business';
  name: string;
  email: string | null;
  phone: string | null;
  billing: Address;
  companyName: string | null;
  companyNumber: string | null;
  vatNumber: string | null;
  billingContact: string | null;
};

/** Postcodes compared without spaces or case: "cf10 1aa" = "CF101AA". */
export const normPostcode = (p: string | null | undefined) => (p ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');

/** A free-text address split into lines, with the postcode taken out (it has its own field). */
export function splitAddress(address: string | null, postcode: string | null): Address {
  const pc = normPostcode(postcode);
  const lines = (address ?? '')
    .split(/\r?\n|,/)
    .map((x) => x.trim())
    .filter((x) => x && (!pc || normPostcode(x) !== pc));
  return { lines, postcode: s(postcode) };
}

/** Who the customer is for a project. Null when the project has no enquiry or the enquiry has no customer ref. */
export function hapCustomerFor(p: ProjectRec): HapCustomer | null {
  const e = p.enquiry;
  if (!e || !s(e.customer_ref)) return null;
  const c = p.contact;
  const o = p.organisation;
  if (o && s(o.name)) {
    return {
      localId: e.id,
      ref: s(e.customer_ref)!,
      kind: 'business',
      name: s(o.name)!,
      email: s(c?.email) ?? s(o.email) ?? s(e.email),
      phone: s(o.phone) ?? s(c?.mobile) ?? s(e.phone),
      billing: o.address || o.postcode ? splitAddress(o.address, o.postcode) : splitAddress(p.address, p.postcode ?? e.postcode),
      companyName: s(o.name),
      companyNumber: s(o.company_number),
      vatNumber: s(o.vat_number),
      billingContact: s(c?.name) ?? s(e.name),
    };
  }
  const name = s(e.name) ?? s(c?.name);
  if (!name) return null;
  return {
    localId: e.id,
    ref: s(e.customer_ref)!,
    kind: 'domestic',
    name,
    email: s(e.email) ?? s(c?.email),
    phone: s(e.phone) ?? s(c?.mobile),
    // A householder is billed at home, which is the site: the enquiry itself holds only a postcode.
    billing: splitAddress(p.address, p.postcode ?? e.postcode),
    companyName: null,
    companyNumber: null,
    vatNumber: null,
    billingContact: null,
  };
}

/** Leads never go to QuickBooks: a row is a project only once it is kind 'project' with a project reference. */
export function projectRefusal(p: ProjectRec): string | null {
  if (p.kind === 'lead' || !s(p.project_ref)) return 'This is a lead, not a project: it has no project reference yet, so it does not go to QuickBooks.';
  return null;
}

// ---------------------------------------------------------------------------------------------------------------------------
// Names (pure)
// ---------------------------------------------------------------------------------------------------------------------------

/**
 * QuickBooks' DisplayName limit. Intuit documents a longer limit on recent minor versions, but 100 characters has been the
 * limit for most of the API's life and is accepted everywhere, so names are kept within it.
 */
export const DISPLAY_NAME_MAX = 100;
export const NAME_SEP = ' · ';

/** QuickBooks names cannot hold a colon (it separates parent and sub-customer), tabs or new lines. */
const cleanName = (n: string) => n.replace(/[:\t\r\n]+/g, ' ').replace(/\s+/g, ' ').trim();

/** `HX-0198 · Name` (or `HX-0198PVBS · Name`). If it is too long the NAME is shortened, never the reference. */
export function displayName(ref: string, name: string): string {
  const head = `${cleanName(ref)}${NAME_SEP}`;
  const room = DISPLAY_NAME_MAX - head.length;
  const n = cleanName(name);
  if (room <= 0) return cleanName(ref).slice(0, DISPLAY_NAME_MAX);
  return `${head}${n.length > room ? n.slice(0, room).trimEnd() : n}`;
}

/** A value inside a QuickBooks query string: backslashes and single quotes escaped. */
export const qstr = (v: string) => `'${v.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;

const qboAddr = (a: Address) => {
  if (!a.lines.length && !a.postcode) return undefined;
  const lines = a.lines.length > 5 ? [...a.lines.slice(0, 4), a.lines.slice(4).join(', ')] : a.lines;
  const out: Record<string, string> = {};
  lines.forEach((l, i) => (out[`Line${i + 1}`] = l.slice(0, 500)));
  if (a.postcode) out.PostalCode = a.postcode.slice(0, 30);
  return out;
};

const splitPerson = (name: string | null) => {
  const parts = (name ?? '').trim().split(/\s+/).filter(Boolean);
  if (parts.length < 2) return {};
  const given = parts[0];
  const family = parts.slice(1).join(' ');
  // Only sent when they fit QuickBooks' shortest documented limits; a cut-off name is worse than none.
  return given.length <= 25 && family.length <= 25 ? { GivenName: given, FamilyName: family } : {};
};

/** The QuickBooks Customer to create for a HAP customer. Pure. */
export function customerPayload(c: HapCustomer): Record<string, unknown> {
  const note = [
    `HAP customer ${c.ref}`,
    c.companyNumber ? `Company number ${c.companyNumber}` : null,
    c.vatNumber ? `VAT number ${c.vatNumber}` : null,
    c.billingContact ? `Billing contact: ${c.billingContact}` : null,
  ].filter(Boolean).join('. ');
  const out: Record<string, unknown> = {
    DisplayName: displayName(c.ref, c.name),
    PrivateNote: note.slice(0, 4000),
  };
  if (c.kind === 'business') {
    if (c.companyName) out.CompanyName = cleanName(c.companyName).slice(0, 100);
    if (c.vatNumber) out.PrimaryTaxIdentifier = c.vatNumber.replace(/\s+/g, '').slice(0, 20);
    Object.assign(out, splitPerson(c.billingContact));
  } else {
    Object.assign(out, splitPerson(c.name));
  }
  if (c.email) out.PrimaryEmailAddr = { Address: c.email };
  if (c.phone) out.PrimaryPhone = { FreeFormNumber: c.phone.slice(0, 30) };
  const bill = qboAddr(c.billing);
  if (bill) out.BillAddr = bill;
  return out;
}

/** The QuickBooks sub-customer (the project) under a customer. Pure. */
export function subCustomerPayload(p: ProjectRec, c: HapCustomer, parentQboId: string): Record<string, unknown> {
  const site = splitAddress(p.address, p.postcode);
  const addr = qboAddr(site);
  return {
    DisplayName: displayName(p.project_ref!, c.name),
    Job: true,
    ParentRef: { value: parentQboId },
    BillWithParent: true,
    ...(c.companyName ? { CompanyName: cleanName(c.companyName).slice(0, 100) } : {}),
    ...(addr ? { BillAddr: addr, ShipAddr: addr } : {}),
    PrivateNote: `HAP project ${p.project_ref}`,
  };
}

/** A requestid for a create: stable for the same record and the same data (so a retry never makes a second one). */
export function createRequestId(prefix: 'c' | 'p', localId: string, payload: unknown): string {
  const h = createHash('sha256').update(JSON.stringify(payload)).digest('hex').slice(0, 6);
  return `hap-${prefix}-${localId}-${h}`;
}

// ---------------------------------------------------------------------------------------------------------------------------
// Matching
// ---------------------------------------------------------------------------------------------------------------------------

type QboCustomer = {
  Id?: string;
  DisplayName?: string;
  CompanyName?: string;
  Job?: boolean;
  Active?: boolean;
  ParentRef?: { value?: string };
  PrimaryEmailAddr?: { Address?: string };
  BillAddr?: { PostalCode?: string };
  ShipAddr?: { PostalCode?: string };
  Balance?: number;
  SyncToken?: string;
};

/** What an admin sees to choose between: no full records. */
export type CustomerCandidate = {
  id: string;
  displayName: string;
  companyName: string | null;
  email: string | null;
  postcode: string | null;
  balancePence: number | null;
  /** Already linked to another HAP customer (that enquiry id): it cannot be used for this one. */
  linkedTo: string | null;
};

export type MatchResult =
  | { status: 'matched'; qboId: string; via: 'mapping' | 'email' | 'name_postcode' }
  | { status: 'choose'; via: 'email' | 'name_postcode'; candidates: CustomerCandidate[] }
  | { status: 'create' };

export type Opts = { store?: CustomerStore; actor?: string | null };

const toCandidate = (q: QboCustomer, linkedTo: string | null): CustomerCandidate => ({
  id: String(q.Id),
  displayName: q.DisplayName ?? '',
  companyName: q.CompanyName ?? null,
  email: q.PrimaryEmailAddr?.Address ?? null,
  postcode: q.BillAddr?.PostalCode ?? q.ShipAddr?.PostalCode ?? null,
  balancePence: q.Balance === undefined ? null : toPence(q.Balance),
  linkedTo,
});

async function customers(sql: string, actor: string | null | undefined): Promise<QboCustomer[]> {
  const r = await qboQuery<{ Customer?: QboCustomer[] }>(sql, { entity: 'Customer', actor });
  // Sub-customers (projects) are never a match for a customer.
  return (r.QueryResponse.Customer ?? []).filter((c) => c.Id && c.Job !== true && c.Active !== false);
}

/**
 * Find the QuickBooks customer for a HAP customer. Order: stored mapping → email → exact display name + postcode.
 * Exactly one match that is not linked to another HAP customer is used and stored. More than one, or a match already
 * linked elsewhere, is returned for an admin to choose: never merged automatically. None: create.
 */
export async function findOrMatchCustomer(c: HapCustomer, o: Opts = {}): Promise<MatchResult> {
  const store = o.store ?? dbCustomerStore();
  const mapped = await store.getMap('customer', c.localId);
  if (mapped) return { status: 'matched', qboId: mapped.qbo_id, via: 'mapping' };

  const decide = async (list: QboCustomer[], via: 'email' | 'name_postcode'): Promise<MatchResult | null> => {
    if (!list.length) return null;
    const links = await store.findByQbo('Customer', list.map((x) => String(x.Id)));
    const linked = new Map(links.map((l) => [l.qbo_id, l.local_id]));
    const candidates = list.map((x) => toCandidate(x, linked.get(String(x.Id)) ?? null));
    if (candidates.length === 1 && !candidates[0].linkedTo) {
      const one = list[0];
      await store.saveMap({ local_type: 'customer', local_id: c.localId, qbo_type: 'Customer', qbo_id: String(one.Id), sync_token: one.SyncToken ?? null });
      return { status: 'matched', qboId: String(one.Id), via };
    }
    return { status: 'choose', via, candidates };
  };

  if (c.email) {
    const want = c.email.trim().toLowerCase();
    const list = (await customers(`select * from Customer where PrimaryEmailAddr = ${qstr(c.email.trim())} maxresults 20`, o.actor)).filter(
      (x) => (x.PrimaryEmailAddr?.Address ?? '').trim().toLowerCase() === want,
    );
    const r = await decide(list, 'email');
    if (r) return r;
  }

  const pc = normPostcode(c.billing.postcode);
  if (pc) {
    const names = [...new Set([cleanName(c.name), displayName(c.ref, c.name)])];
    const list = (await customers(`select * from Customer where DisplayName in (${names.map(qstr).join(', ')}) maxresults 20`, o.actor)).filter(
      (x) => names.includes(x.DisplayName ?? '') && (normPostcode(x.BillAddr?.PostalCode) === pc || normPostcode(x.ShipAddr?.PostalCode) === pc),
    );
    const r = await decide(list, 'name_postcode');
    if (r) return r;
  }
  return { status: 'create' };
}

/**
 * Create the QuickBooks customer and store the link. If a customer with our exact `HX-0198 · Name` already exists (made by
 * HAP before, with the link lost), that one is used instead: the HX reference makes it ours.
 */
export async function createCustomer(c: HapCustomer, o: Opts = {}): Promise<{ qboId: string; created: boolean }> {
  const store = o.store ?? dbCustomerStore();
  const payload = customerPayload(c);
  const name = String(payload.DisplayName);
  const existing = (await customers(`select * from Customer where DisplayName = ${qstr(name)} maxresults 5`, o.actor)).filter((x) => x.DisplayName === name);
  if (existing.length === 1) {
    const links = await store.findByQbo('Customer', [String(existing[0].Id)]);
    if (links.some((l) => l.local_id !== c.localId)) throw new CustomerConflictError(`"${name}" in QuickBooks is already linked to another HAP record.`);
    await store.saveMap({ local_type: 'customer', local_id: c.localId, qbo_type: 'Customer', qbo_id: String(existing[0].Id), sync_token: existing[0].SyncToken ?? null });
    return { qboId: String(existing[0].Id), created: false };
  }
  const r = await qboFetch<{ Customer?: QboCustomer }>({
    method: 'POST',
    path: 'customer',
    body: payload,
    entity: 'Customer',
    localId: c.localId,
    requestId: createRequestId('c', c.localId, payload),
    actor: o.actor,
  });
  const id = r.Customer?.Id;
  if (!id) throw new Error('QuickBooks did not return the new customer.');
  await store.saveMap({ local_type: 'customer', local_id: c.localId, qbo_type: 'Customer', qbo_id: String(id), sync_token: r.Customer?.SyncToken ?? null });
  return { qboId: String(id), created: true };
}

export class CustomerConflictError extends Error {}

export type EnsureResult =
  | { status: 'ok'; customerQboId: string; projectQboId: string; created: { customer: boolean; project: boolean } }
  | { status: 'choose'; customer: { ref: string; name: string; email: string | null; postcode: string | null }; via: 'email' | 'name_postcode'; candidates: CustomerCandidate[] }
  | { status: 'refused'; reason: string };

/**
 * The project's sub-customer in QuickBooks, made once: Job = true under the customer, `HX-0198PVBS · Name`, the site address,
 * the project ref in PrivateNote. Idempotent: the stored mapping is used if there is one (and never renamed, so the HX ref in
 * the name never changes); if the mapping was lost, a sub-customer with our exact name under our customer is adopted.
 * Leads are refused. If the customer match needs a choice, nothing is created and the candidates are returned.
 */
export async function ensureProjectSubCustomer(projectId: string, o: Opts = {}): Promise<EnsureResult> {
  const store = o.store ?? dbCustomerStore();
  const p = await store.loadProject(projectId);
  if (!p) return { status: 'refused', reason: 'Project not found.' };
  const refusal = projectRefusal(p);
  if (refusal) return { status: 'refused', reason: refusal };
  const c = hapCustomerFor(p);
  if (!c) return { status: 'refused', reason: 'The project has no customer with an HX reference and a name.' };

  const pm = await store.getMap('project', p.id);
  const cm = await store.getMap('customer', c.localId);
  if (pm) return { status: 'ok', customerQboId: cm?.qbo_id ?? '', projectQboId: pm.qbo_id, created: { customer: false, project: false } };

  let customerQboId: string;
  let createdCustomer = false;
  const m = await findOrMatchCustomer(c, { store, actor: o.actor });
  if (m.status === 'choose') {
    return { status: 'choose', customer: { ref: c.ref, name: c.name, email: c.email, postcode: c.billing.postcode }, via: m.via, candidates: m.candidates };
  }
  if (m.status === 'matched') customerQboId = m.qboId;
  else {
    const made = await createCustomer(c, { store, actor: o.actor });
    customerQboId = made.qboId;
    createdCustomer = made.created;
  }

  const payload = subCustomerPayload(p, c, customerQboId);
  const name = String(payload.DisplayName);
  const same = (await qboQuery<{ Customer?: QboCustomer[] }>(`select * from Customer where DisplayName = ${qstr(name)} maxresults 5`, { entity: 'Customer', actor: o.actor })).QueryResponse.Customer ?? [];
  const found = same.filter((x) => x.Id && x.DisplayName === name);
  if (found.length) {
    const mine = found.find((x) => x.Job === true && x.ParentRef?.value === customerQboId);
    if (!mine) throw new CustomerConflictError(`"${name}" already exists in QuickBooks but not as a project under this customer. Check it in QuickBooks.`);
    await store.saveMap({ local_type: 'project', local_id: p.id, qbo_type: 'Customer', qbo_id: String(mine.Id), sync_token: mine.SyncToken ?? null });
    return { status: 'ok', customerQboId, projectQboId: String(mine.Id), created: { customer: createdCustomer, project: false } };
  }

  const r = await qboFetch<{ Customer?: QboCustomer }>({
    method: 'POST',
    path: 'customer',
    body: payload,
    entity: 'Customer',
    localId: p.id,
    requestId: createRequestId('p', p.id, payload),
    actor: o.actor,
  });
  const id = r.Customer?.Id;
  if (!id) throw new Error('QuickBooks did not return the new project.');
  await store.saveMap({ local_type: 'project', local_id: p.id, qbo_type: 'Customer', qbo_id: String(id), sync_token: r.Customer?.SyncToken ?? null });
  return { status: 'ok', customerQboId, projectQboId: String(id), created: { customer: createdCustomer, project: true } };
}

// ---------------------------------------------------------------------------------------------------------------------------
// The admin's choice
// ---------------------------------------------------------------------------------------------------------------------------

export type ChoiceResult = { ok: true; qboId: string; created: boolean } | { ok: false; status: number; error: string };

/**
 * An admin's answer to a "choose" result: `use` one of the candidates (it must still be a candidate, and not linked to
 * another HAP customer), or `create` a new QuickBooks customer. Stores the link; the push can then be run again.
 */
export async function resolveCustomerChoice(projectId: string, choice: { action: 'use'; qboCustomerId: string } | { action: 'create' }, o: Opts = {}): Promise<ChoiceResult> {
  const store = o.store ?? dbCustomerStore();
  const p = await store.loadProject(projectId);
  if (!p) return { ok: false, status: 404, error: 'Project not found.' };
  const refusal = projectRefusal(p);
  if (refusal) return { ok: false, status: 409, error: refusal };
  const c = hapCustomerFor(p);
  if (!c) return { ok: false, status: 409, error: 'The project has no customer with an HX reference and a name.' };
  const mapped = await store.getMap('customer', c.localId);
  if (mapped) return { ok: false, status: 409, error: 'This customer is already linked to QuickBooks.' };

  if (choice.action === 'create') {
    const made = await createCustomer(c, { store, actor: o.actor });
    return { ok: true, qboId: made.qboId, created: made.created };
  }
  const m = await findOrMatchCustomer(c, { store, actor: o.actor });
  if (m.status === 'matched') {
    return m.qboId === choice.qboCustomerId ? { ok: true, qboId: m.qboId, created: false } : { ok: false, status: 409, error: 'QuickBooks now has a single match, which is not the one chosen. Look again.' };
  }
  if (m.status === 'create') return { ok: false, status: 409, error: 'That customer is no longer a match. Look again.' };
  const pick = m.candidates.find((x) => x.id === choice.qboCustomerId);
  if (!pick) return { ok: false, status: 409, error: 'That QuickBooks customer is not one of the matches. Look again.' };
  if (pick.linkedTo) return { ok: false, status: 409, error: 'That QuickBooks customer is already linked to another HAP customer.' };
  await store.saveMap({ local_type: 'customer', local_id: c.localId, qbo_type: 'Customer', qbo_id: pick.id, sync_token: null });
  return { ok: true, qboId: pick.id, created: false };
}

/** The matches for a project's customer, for the "pick a candidate" screen. Reads only; stores a link only on a single clean match. */
export async function customerMatchFor(projectId: string, o: Opts = {}): Promise<{ ok: true; customer: { ref: string; name: string; email: string | null; postcode: string | null }; match: MatchResult } | { ok: false; status: number; error: string }> {
  const store = o.store ?? dbCustomerStore();
  const p = await store.loadProject(projectId);
  if (!p) return { ok: false, status: 404, error: 'Project not found.' };
  const refusal = projectRefusal(p);
  if (refusal) return { ok: false, status: 409, error: refusal };
  const c = hapCustomerFor(p);
  if (!c) return { ok: false, status: 409, error: 'The project has no customer with an HX reference and a name.' };
  const match = await findOrMatchCustomer(c, { store, actor: o.actor });
  return { ok: true, customer: { ref: c.ref, name: c.name, email: c.email, postcode: c.billing.postcode }, match };
}
