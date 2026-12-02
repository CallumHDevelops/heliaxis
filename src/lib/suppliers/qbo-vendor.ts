import 'server-only';
import { createHash } from 'node:crypto';
import { createAdminClient } from '@/lib/supabase/admin';
import { QboApiError, qboFetch, qboQuery } from '@/lib/qbo/client';
import { qboTermPayload, termsLabel } from './terms';
import type { CisInfo, PartyKind, TermsRow } from './types';

/**
 * A supplier or subcontractor as a QuickBooks Vendor, and their terms as a QuickBooks Term (TermRef on the vendor).
 * Runs only on an admin's "Sync to QuickBooks" click. Every call goes through qboFetch / qboQuery (minorversion, logging,
 * requestid on creates). Nothing in QuickBooks is deleted or renamed: once linked, the vendor's DisplayName is left alone.
 *
 *  - The link is qbo_entity_map (local_type 'vendor', local_id = the party key 'supplier-<uuid>' / 'subcontractor-<uuid>').
 *  - No link yet: a vendor with exactly our DisplayName is adopted (unless it is linked to another HAP party); none: created.
 *  - Subcontractors are vendors too. Their CIS details go in PrivateNote as text: there is no CIS field used in the API here.
 *  - Terms QuickBooks can hold exactly (proforma, on delivery, N days from invoice) become a STANDARD Term; end-of-month terms
 *    can't be held exactly, so the vendor gets no TermRef and HAP puts its own due date on each bill.
 */

export type VendorMap = { local_type: 'vendor'; local_id: string; qbo_type: 'Vendor'; qbo_id: string; sync_token: string | null };

export type VendorStore = {
  getMap(localId: string): Promise<VendorMap | null>;
  findByQbo(qboIds: string[]): Promise<VendorMap[]>;
  saveMap(row: VendorMap): Promise<void>;
  saveTermLink(termId: string, qboTermId: string): Promise<void>;
};

export function dbVendorStore(): VendorStore {
  const db = createAdminClient();
  return {
    async getMap(localId) {
      const { data } = await db.from('qbo_entity_map').select('local_type, local_id, qbo_type, qbo_id, sync_token').eq('local_type', 'vendor').eq('local_id', localId).maybeSingle();
      return (data as VendorMap | null) ?? null;
    },
    async findByQbo(qboIds) {
      if (!qboIds.length) return [];
      const { data } = await db.from('qbo_entity_map').select('local_type, local_id, qbo_type, qbo_id, sync_token').eq('qbo_type', 'Vendor').in('qbo_id', qboIds);
      return (data ?? []) as VendorMap[];
    },
    async saveMap(row) {
      const { error } = await db.from('qbo_entity_map').upsert({ ...row, last_pushed_at: new Date().toISOString() }, { onConflict: 'local_type,local_id' });
      if (error) throw new Error('Could not save the QuickBooks link for this supplier.');
    },
    async saveTermLink(termId, qboTermId) {
      await db.from('supplier_terms').update({ qbo_term_id: qboTermId, qbo_synced_at: new Date().toISOString() }).eq('id', termId);
    },
  };
}

export type VendorInput = {
  localId: string;
  kind: PartyKind;
  name: string;
  ref: string | null;
  ourAccountNumber: string | null;
  email: string | null;
  phone: string | null;
  address: string | null;
  vatNumber: string | null;
  terms: TermsRow | null;
  cis: CisInfo | null;
};

export class VendorSyncError extends Error {}

/** QuickBooks names can't hold a colon, tabs or new lines; 100 characters at most. */
export const vendorName = (n: string) => n.replace(/[:\t\r\n]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 100);
export const qstr = (v: string) => `'${v.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;

const CIS_WORDS: Record<string, string> = { gross: 'gross (0% deduction)', net: 'net (20% deduction)', higher: 'higher rate (30% deduction)' };

/** The CIS note for a subcontractor, from what HAP holds (HMRC verification on the subcontractor record). */
export function cisNote(c: CisInfo | null): string {
  if (!c) return 'CIS: no details held in HAP.';
  if (c.rate && c.verified_on) return `CIS: verified with HMRC on ${c.verified_on}, ${CIS_WORDS[c.rate]}${c.verification_ref ? `, verification ${c.verification_ref}` : ''}.`;
  return `CIS: not verified with HMRC in HAP yet${c.declared ? ` (declared ${c.declared})` : ''}.`;
}

function addr(address: string | null) {
  const lines = (address ?? '').split(/\r?\n|,/).map((l) => l.trim()).filter(Boolean);
  if (!lines.length) return undefined;
  const pc = /^[A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2}$/i;
  const last = lines[lines.length - 1];
  const postcode = pc.test(last) ? lines.pop()!.toUpperCase() : null;
  const kept = lines.length > 5 ? [...lines.slice(0, 4), lines.slice(4).join(', ')] : lines;
  const out: Record<string, string> = {};
  kept.forEach((l, i) => (out[`Line${i + 1}`] = l.slice(0, 500)));
  if (postcode) out.PostalCode = postcode;
  return out;
}

/** The vendor fields HAP keeps up to date (everything but the name). Pure. */
export function vendorFields(v: VendorInput, termRef: string | null): Record<string, unknown> {
  const note = [
    `From HAP (${v.kind === 'subcontractor' ? 'subcontractor' : 'supplier'}${v.ref ? ` ${v.ref}` : ''}).`,
    v.terms ? `Terms: ${termsLabel(v.terms)}.` : null,
    v.vatNumber ? `VAT number ${v.vatNumber}.` : null,
    v.kind === 'subcontractor' ? cisNote(v.cis) : null,
  ].filter(Boolean).join(' ');
  const out: Record<string, unknown> = { PrivateNote: note.slice(0, 4000) };
  if (v.ourAccountNumber) out.AcctNum = v.ourAccountNumber.slice(0, 100);
  if (v.email) out.PrimaryEmailAddr = { Address: v.email };
  if (v.phone) out.PrimaryPhone = { FreeFormNumber: v.phone.slice(0, 30) };
  const a = addr(v.address);
  if (a) out.BillAddr = a;
  if (termRef) out.TermRef = { value: termRef };
  return out;
}

/** The QuickBooks Vendor to create. Pure. */
export function vendorPayload(v: VendorInput, termRef: string | null): Record<string, unknown> {
  const name = vendorName(v.name);
  return { DisplayName: name, CompanyName: name, ...vendorFields(v, termRef) };
}

const sha = (s: string) => createHash('sha256').update(s).digest('hex');
/**
 * A requestid for a create, stable for the same record and data (a retry never makes a second one) and within QuickBooks' 50
 * characters: terms use their uuid, vendors a hash of the party key (which alone is longer than that).
 */
export const requestIdFor = (prefix: 't' | 'v', id: string, payload: unknown) => `hap-${prefix}-${prefix === 'v' ? sha(id).slice(0, 32) : id}-${sha(JSON.stringify(payload)).slice(0, 6)}`;
const rid = requestIdFor;

type QboTerm = { Id?: string; Name?: string; Type?: string; DueDays?: number; Active?: boolean };
type QboVendor = { Id?: string; DisplayName?: string; Active?: boolean; SyncToken?: string; TermRef?: { value?: string } | null };

export type TermSync = { status: 'none' } | { status: 'linked' | 'adopted' | 'created'; qboId: string } | { status: 'not_supported'; message: string };

/** The QuickBooks Term for a HAP terms row: the stored link, else a term with the same name and days, else a new one. */
export async function syncTerm(t: TermsRow | null, o: { store: VendorStore; actor?: string | null }): Promise<TermSync> {
  if (!t) return { status: 'none' };
  const payload = qboTermPayload(t.name, t);
  if (!payload) return { status: 'not_supported', message: `QuickBooks can't hold "${termsLabel(t)}" exactly, so no term is set on the vendor in QuickBooks. HAP works out the due date and puts it on each bill.` };
  if (t.qbo_term_id) return { status: 'linked', qboId: t.qbo_term_id };
  const found = ((await qboQuery<{ Term?: QboTerm[] }>(`select * from Term where Name = ${qstr(payload.Name)}`, { entity: 'Term', actor: o.actor })).QueryResponse.Term ?? []).filter((x) => x.Id && x.Name === payload.Name);
  if (found.length) {
    const f = found[0];
    if (f.Type !== 'STANDARD' || Number(f.DueDays ?? -1) !== payload.DueDays) {
      throw new VendorSyncError(`QuickBooks already has a term called "${payload.Name}" with different days. Rename one of them, then sync again.`);
    }
    await o.store.saveTermLink(t.id, String(f.Id));
    return { status: 'adopted', qboId: String(f.Id) };
  }
  const r = await qboFetch<{ Term?: QboTerm }>({ method: 'POST', path: 'term', body: payload, entity: 'Term', localId: t.id, requestId: rid('t', t.id, payload), actor: o.actor });
  const id = r.Term?.Id;
  if (!id) throw new Error('QuickBooks did not return the new term.');
  await o.store.saveTermLink(t.id, String(id));
  return { status: 'created', qboId: String(id) };
}

export type VendorSync = { qboId: string; action: 'created' | 'adopted' | 'updated'; term: TermSync };

const friendly = (e: unknown): never => {
  if (e instanceof QboApiError && e.qboCode === '6240') {
    throw new VendorSyncError('That name is already used in QuickBooks by a customer, employee or inactive supplier (QuickBooks names must be unique across all of them). Change it in one place, then sync again.');
  }
  throw e;
};

/**
 * Sync a supplier or subcontractor to a QuickBooks Vendor. Linked already: a sparse update of the fields HAP keeps (account
 * number, email, phone, address, TermRef, note), never the name. Not linked: adopt a vendor with our exact name, or create one.
 */
export async function syncVendor(v: VendorInput, o: { store?: VendorStore; actor?: string | null } = {}): Promise<VendorSync> {
  const store = o.store ?? dbVendorStore();
  const name = vendorName(v.name);
  if (!name) throw new VendorSyncError('The supplier needs a name before it can go to QuickBooks.');
  const term = await syncTerm(v.terms, { store, actor: o.actor });
  const termRef = term.status === 'linked' || term.status === 'adopted' || term.status === 'created' ? term.qboId : null;

  const update = async (qboId: string, action: 'adopted' | 'updated'): Promise<VendorSync> => {
    const cur = await qboFetch<{ Vendor?: QboVendor }>({ path: `vendor/${encodeURIComponent(qboId)}`, entity: 'Vendor', localId: v.localId, actor: o.actor });
    if (!cur.Vendor?.Id) throw new VendorSyncError('The linked supplier was not found in QuickBooks. Check it there.');
    const body: Record<string, unknown> = { Id: qboId, SyncToken: cur.Vendor.SyncToken ?? '0', sparse: true, ...vendorFields(v, termRef) };
    // A sparse update keeps any field left out, so terms QuickBooks can't hold (or none) must clear the old TermRef explicitly.
    if (!termRef && cur.Vendor.TermRef?.value) body.TermRef = null;
    const r = await qboFetch<{ Vendor?: QboVendor }>({ method: 'POST', path: 'vendor', body, entity: 'Vendor', localId: v.localId, actor: o.actor }).catch(friendly);
    await store.saveMap({ local_type: 'vendor', local_id: v.localId, qbo_type: 'Vendor', qbo_id: qboId, sync_token: r.Vendor?.SyncToken ?? null });
    return { qboId, action, term };
  };

  const mapped = await store.getMap(v.localId);
  if (mapped) return update(mapped.qbo_id, 'updated');

  const same = ((await qboQuery<{ Vendor?: QboVendor[] }>(`select * from Vendor where Active in (true, false) and DisplayName = ${qstr(name)} maxresults 5`, { entity: 'Vendor', actor: o.actor })).QueryResponse.Vendor ?? []).filter((x) => x.Id && x.DisplayName === name);
  if (same.length) {
    const f = same[0];
    if (f.Active === false) throw new VendorSyncError(`"${name}" is an inactive supplier in QuickBooks. Make it active there, then sync again.`);
    const links = await store.findByQbo([String(f.Id)]);
    if (links.some((l) => l.local_id !== v.localId)) throw new VendorSyncError(`"${name}" in QuickBooks is already linked to another HAP supplier.`);
    await store.saveMap({ local_type: 'vendor', local_id: v.localId, qbo_type: 'Vendor', qbo_id: String(f.Id), sync_token: f.SyncToken ?? null });
    return update(String(f.Id), 'adopted');
  }

  const payload = vendorPayload(v, termRef);
  const r = await qboFetch<{ Vendor?: QboVendor }>({ method: 'POST', path: 'vendor', body: payload, entity: 'Vendor', localId: v.localId, requestId: rid('v', v.localId, payload), actor: o.actor }).catch(friendly);
  const id = r.Vendor?.Id;
  if (!id) throw new Error('QuickBooks did not return the new supplier.');
  await store.saveMap({ local_type: 'vendor', local_id: v.localId, qbo_type: 'Vendor', qbo_id: String(id), sync_token: r.Vendor?.SyncToken ?? null });
  return { qboId: String(id), action: 'created', term };
}
