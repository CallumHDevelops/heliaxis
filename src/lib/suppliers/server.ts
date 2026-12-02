import 'server-only';
import { addDays, londonDay } from '@/lib/finance/filters';
import { loadSettings } from '@/lib/finance/settings';
import { getConnection } from '@/lib/qbo/store';
import { createAdminClient } from '@/lib/supabase/admin';
import type { Doc } from '@/lib/vfd/metrics';
import { overviewRow, overviewTotals, supplierReport, type OverviewRow, type PoRow, type ReportInput, type StatementCheck, type SupplierReport } from './report';
import {
  DEFAULT_ACCOUNT,
  accountHref,
  maskAccountNumber,
  maskSortCode,
  parsePartyKey,
  partyKey,
  type AccountFields,
  type AccountPatch,
  type BankRequest,
  type BankView,
  type Contact,
  type Party,
  type TermsRow,
} from './types';

/**
 * Supplier accounts: the database side (service role). Callers check access first: requireFinance to look and to edit the
 * account, requireAdmin for bank details and anything that writes to QuickBooks. Nothing here calls QuickBooks.
 */

type Db = ReturnType<typeof createAdminClient>;
const db = (): Db => createAdminClient();

export class SupplierError extends Error {
  constructor(message: string, public status = 400) {
    super(message);
  }
}

/** Every row (PostgREST returns 1,000 at a time). */
async function all<T>(build: (from: number, to: number) => PromiseLike<{ data: unknown; error: unknown }>): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await build(from, from + 999);
    if (error) return out;
    const rows = (data ?? []) as T[];
    out.push(...rows);
    if (rows.length < 1000) return out;
  }
}
const chunks = <T>(a: T[], n = 200) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));

/** Whether supplier-accounts.sql has been run. */
export async function accountsReady(): Promise<boolean> {
  const { error } = await db().from('supplier_accounts').select('id').limit(1);
  return !error;
}

/* ── Terms ───────────────────────────────────────────────────────────────────────────────────────────────────────── */

const TERMS_COLS = 'id, name, kind, days, basis, eom_rule, active, position, qbo_term_id';
export async function listTerms(): Promise<TermsRow[]> {
  const { data } = await db().from('supplier_terms').select(TERMS_COLS).order('position').order('name');
  return (data ?? []) as TermsRow[];
}

/* ── Parties ─────────────────────────────────────────────────────────────────────────────────────────────────────── */

type SupplierRec = { id: string; name: string; email: string | null; phone: string | null; address: string | null; account_number: string | null; archived_at: string | null };
type SubRec = { id: string; ref: string; company_name: string; email: string; phone: string | null; status: string; details: Record<string, string> | null; cis_rate?: string | null; cis_verified_on?: string | null; cis_verification_ref?: string | null };
type AccountRec = AccountFields & { id: string; party_key: string };
type MapRec = { local_id: string; qbo_id: string; last_pushed_at: string | null };

const ACCOUNT_COLS = 'id, party_key, terms_id, credit_limit_pence, account_status, our_account_number, early_payment_discount_pct, early_payment_days, statement_day, statement_requests_on, notes';

function toParty(kind: 'supplier' | 'subcontractor', base: Omit<Party, keyof AccountFields | 'account_id' | 'qbo_vendor_id' | 'qbo_synced_at' | 'key' | 'kind'>, acc: AccountRec | undefined, map: MapRec | undefined): Party {
  const key = partyKey(kind, base.party_id);
  const fields: AccountFields = acc
    ? {
        terms_id: acc.terms_id,
        credit_limit_pence: acc.credit_limit_pence === null ? null : Number(acc.credit_limit_pence),
        account_status: acc.account_status,
        our_account_number: acc.our_account_number,
        early_payment_discount_pct: acc.early_payment_discount_pct === null ? null : Number(acc.early_payment_discount_pct),
        early_payment_days: acc.early_payment_days,
        statement_day: acc.statement_day,
        statement_requests_on: acc.statement_requests_on,
        notes: acc.notes,
      }
    : DEFAULT_ACCOUNT;
  return { ...base, ...fields, key, kind, account_id: acc?.id ?? null, qbo_vendor_id: map?.qbo_id ?? null, qbo_synced_at: map?.last_pushed_at ?? null };
}

const supplierBase = (s: SupplierRec) => ({ party_id: s.id, name: s.name, ref: null, email: s.email, phone: s.phone, address: s.address, supplier_account_number: s.account_number, archived: !!s.archived_at, vat_number: null, cis: null });
const subBase = (s: SubRec) => {
  const d = s.details ?? {};
  return {
    party_id: s.id,
    name: s.company_name,
    ref: s.ref,
    email: d.accountsEmail || s.email,
    phone: d.phone || s.phone,
    address: d.registeredAddress || d.baseAddress || null,
    supplier_account_number: null,
    archived: s.status === 'terminated',
    vat_number: d.vatNumber || null,
    cis: { rate: (s.cis_rate as 'gross' | 'net' | 'higher' | null) ?? null, verified_on: s.cis_verified_on ?? null, verification_ref: s.cis_verification_ref ?? null, declared: d.cisStatus || null },
  };
};

async function subs(filter?: string[]): Promise<SubRec[]> {
  const cols = 'id, ref, company_name, email, phone, status, details, cis_rate, cis_verified_on, cis_verification_ref';
  let q = db().from('subcontractors').select(cols);
  if (filter) q = q.in('id', filter);
  const { data, error } = await q;
  if (!error) return (data ?? []) as SubRec[];
  // Before portal-v3.sql (CIS verification columns).
  let q2 = db().from('subcontractors').select('id, ref, company_name, email, phone, status, details');
  if (filter) q2 = q2.in('id', filter);
  return ((await q2).data ?? []) as SubRec[];
}

/** Every supplier and subcontractor with its account (or the defaults) and its QuickBooks vendor link. */
export async function loadParties(only?: { kind: 'supplier' | 'subcontractor'; id: string }): Promise<Party[]> {
  const sq = db().from('suppliers').select('id, name, email, phone, address, account_number, archived_at');
  const [sup, sub, accs, maps] = await Promise.all([
    only?.kind === 'subcontractor' ? Promise.resolve({ data: [] }) : only ? sq.eq('id', only.id) : sq,
    only?.kind === 'supplier' ? Promise.resolve([] as SubRec[]) : subs(only ? [only.id] : undefined),
    only ? db().from('supplier_accounts').select(ACCOUNT_COLS).eq('party_key', partyKey(only.kind, only.id)) : db().from('supplier_accounts').select(ACCOUNT_COLS),
    only ? db().from('qbo_entity_map').select('local_id, qbo_id, last_pushed_at').eq('local_type', 'vendor').eq('local_id', partyKey(only.kind, only.id)) : db().from('qbo_entity_map').select('local_id, qbo_id, last_pushed_at').eq('local_type', 'vendor'),
  ]);
  const accBy = new Map(((accs.data ?? []) as AccountRec[]).map((a) => [a.party_key, a]));
  const mapBy = new Map(((maps.data ?? []) as MapRec[]).map((m) => [m.local_id, m]));
  const out: Party[] = [];
  for (const s of (sup.data ?? []) as SupplierRec[]) out.push(toParty('supplier', supplierBase(s), accBy.get(partyKey('supplier', s.id)), mapBy.get(partyKey('supplier', s.id))));
  for (const s of sub) out.push(toParty('subcontractor', subBase(s), accBy.get(partyKey('subcontractor', s.id)), mapBy.get(partyKey('subcontractor', s.id))));
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

export async function loadParty(key: string): Promise<Party | null> {
  const p = parsePartyKey(key);
  if (!p) return null;
  return (await loadParties(p))[0] ?? null;
}

/** The account row for a party, made on first save. */
export async function ensureAccount(key: string, by: string): Promise<string> {
  const p = parsePartyKey(key);
  if (!p) throw new SupplierError('Not a supplier.', 404);
  const existing = await db().from('supplier_accounts').select('id').eq('party_key', key).maybeSingle();
  if (existing.data) return (existing.data as { id: string }).id;
  const row = { party_kind: p.kind, [p.kind === 'supplier' ? 'supplier_id' : 'subcontractor_id']: p.id, updated_by: by };
  const { data, error } = await db().from('supplier_accounts').insert(row).select('id').single();
  if (error) {
    const again = await db().from('supplier_accounts').select('id').eq('party_key', key).maybeSingle(); // a double click
    if (again.data) return (again.data as { id: string }).id;
    throw new SupplierError(error.code === '23503' ? 'That supplier no longer exists.' : 'Could not save the account.', error.code === '23503' ? 404 : 500);
  }
  return (data as { id: string }).id;
}

export async function logEvent(accountId: string, by: string | null, action: string, detail: Record<string, unknown> = {}) {
  await db().from('supplier_account_events').insert({ account_id: accountId, by_user: by, action, detail });
}

export async function saveAccount(key: string, patch: AccountPatch, by: string): Promise<void> {
  const before = await loadParty(key);
  if (!before) throw new SupplierError('Not found.', 404);
  const id = await ensureAccount(key, by);
  if (!Object.keys(patch).length) return;
  const { error } = await db().from('supplier_accounts').update({ ...patch, updated_by: by, updated_at: new Date().toISOString() }).eq('id', id);
  if (error) throw new SupplierError(error.code === '23503' ? 'Those terms no longer exist.' : 'Could not save the account.', error.code === '23503' ? 409 : 500);
  const changes: Record<string, { from: unknown; to: unknown }> = {};
  for (const [k, v] of Object.entries(patch)) if ((before as Record<string, unknown>)[k] !== v) changes[k] = { from: (before as Record<string, unknown>)[k] ?? null, to: v };
  if (Object.keys(changes).length) await logEvent(id, by, 'account_updated', changes);
}

/* ── Contacts ─────────────────────────────────────────────────────────────────────────────────────────────────────── */

export async function listContacts(accountId: string | null): Promise<Contact[]> {
  if (!accountId) return [];
  const { data } = await db().from('supplier_contacts').select('id, name, email, phone, roles, notes').eq('account_id', accountId).order('created_at');
  return (data ?? []) as Contact[];
}

export async function addContact(key: string, c: Omit<Contact, 'id'>, by: string): Promise<Contact> {
  const accountId = await ensureAccount(key, by);
  const { data, error } = await db().from('supplier_contacts').insert({ ...c, account_id: accountId, created_by: by }).select('id, name, email, phone, roles, notes').single();
  if (error) throw new SupplierError('Could not add the contact.', 500);
  await logEvent(accountId, by, 'contact_added', { name: c.name, roles: c.roles });
  return data as Contact;
}

async function contactAccount(key: string, contactId: string): Promise<string> {
  const p = await loadParty(key);
  if (!p?.account_id) throw new SupplierError('Not found.', 404);
  const { data } = await db().from('supplier_contacts').select('id').eq('id', contactId).eq('account_id', p.account_id).maybeSingle();
  if (!data) throw new SupplierError('That contact is not on this account.', 404);
  return p.account_id;
}

export async function updateContact(key: string, contactId: string, c: Omit<Contact, 'id'>, by: string): Promise<void> {
  const accountId = await contactAccount(key, contactId);
  const { error } = await db().from('supplier_contacts').update({ ...c, updated_at: new Date().toISOString() }).eq('id', contactId);
  if (error) throw new SupplierError('Could not save the contact.', 500);
  await logEvent(accountId, by, 'contact_updated', { name: c.name, roles: c.roles });
}

export async function deleteContact(key: string, contactId: string, by: string): Promise<void> {
  const accountId = await contactAccount(key, contactId);
  const { error } = await db().from('supplier_contacts').delete().eq('id', contactId);
  if (error) throw new SupplierError('Could not remove the contact.', 500);
  await logEvent(accountId, by, 'contact_removed', { id: contactId });
}

/* ── Bank details ─────────────────────────────────────────────────────────────────────────────────────────────────── */

async function names(ids: (string | null | undefined)[]): Promise<Map<string, string>> {
  const want = [...new Set(ids.filter((x): x is string => !!x))];
  if (!want.length) return new Map();
  const { data } = await db().from('profiles').select('id, full_name, email').in('id', want);
  return new Map(((data ?? []) as { id: string; full_name: string | null; email: string | null }[]).map((p) => [p.id, p.full_name || p.email || 'Someone']));
}

/** The held details and the requests. Non-admins (finance staff) see only the last digits. */
export async function loadBank(accountId: string | null, opts: { admin: boolean }): Promise<BankView> {
  if (!accountId) return { held: null, requests: [], masked: !opts.admin };
  const [held, reqs] = await Promise.all([
    db().from('supplier_bank_details').select('account_name, sort_code, account_number, effective_at, approved_by, requested_by, phone_checked_at, phone_number_called').eq('account_id', accountId).maybeSingle(),
    db().from('supplier_bank_change_requests').select('id, account_name, sort_code, account_number, source, reason, requested_by, requested_at, phone_checked_by, phone_checked_at, phone_number_called, phone_spoke_to, status, decided_by, decided_at, decision_note').eq('account_id', accountId).order('requested_at', { ascending: false }).limit(20),
  ]);
  const h = held.data as (Record<string, string | null>) | null;
  const rs = (reqs.data ?? []) as (BankRequest & { decided_by: string | null })[];
  const who = await names([h?.approved_by, h?.requested_by, ...rs.flatMap((r) => [r.requested_by, r.phone_checked_by, r.decided_by])]);
  const sc = (s: string) => (opts.admin ? s : maskSortCode(s));
  const an = (s: string) => (opts.admin ? s : maskAccountNumber(s));
  return {
    masked: !opts.admin,
    held: h
      ? {
          account_name: h.account_name!,
          sort_code: sc(h.sort_code!),
          account_number: an(h.account_number!),
          effective_at: h.effective_at!,
          approved_by_name: h.approved_by ? (who.get(h.approved_by) ?? null) : null,
          requested_by_name: h.requested_by ? (who.get(h.requested_by) ?? null) : null,
          phone_checked_at: h.phone_checked_at,
          phone_number_called: h.phone_number_called,
        }
      : null,
    requests: rs.map(({ decided_by, ...r }) => ({
      ...r,
      sort_code: sc(r.sort_code),
      account_number: an(r.account_number),
      requested_by_name: who.get(r.requested_by) ?? null,
      phone_checked_by_name: r.phone_checked_by ? (who.get(r.phone_checked_by) ?? null) : null,
      decided_by_name: decided_by ? (who.get(decided_by) ?? null) : null,
    })),
  };
}

export async function requestBankChange(key: string, v: { account_name: string; sort_code: string; account_number: string; reason: string | null }, by: string): Promise<string> {
  const accountId = await ensureAccount(key, by);
  const { data, error } = await db().from('supplier_bank_change_requests').insert({ ...v, account_id: accountId, source: 'admin_entry', requested_by: by }).select('id').single();
  if (error) {
    if (error.code === '23505') throw new SupplierError('There is already a bank details change waiting. Approve, reject or cancel it first.', 409);
    throw new SupplierError('Could not save the request.', 500);
  }
  await logEvent(accountId, by, 'bank_change_requested', { account_name: v.account_name, account_number_last4: v.account_number.slice(-4) });
  return (data as { id: string }).id;
}

async function requestFor(key: string, requestId: string) {
  const p = await loadParty(key);
  if (!p?.account_id) throw new SupplierError('Not found.', 404);
  const { data } = await db().from('supplier_bank_change_requests').select('id, account_id, status, requested_by, phone_checked_at').eq('id', requestId).eq('account_id', p.account_id).maybeSingle();
  if (!data) throw new SupplierError('That request is not on this account.', 404);
  return data as { id: string; account_id: string; status: string; requested_by: string; phone_checked_at: string | null };
}

export async function recordPhoneCheck(key: string, requestId: string, v: { phone_number_called: string; phone_spoke_to: string | null; phone_check_note: string | null }, by: string) {
  const r = await requestFor(key, requestId);
  if (r.status !== 'pending') throw new SupplierError('This request has already been decided.', 409);
  const { error } = await db().from('supplier_bank_change_requests').update({ ...v, phone_checked_by: by, phone_checked_at: new Date().toISOString() }).eq('id', requestId).eq('status', 'pending');
  if (error) throw new SupplierError('Could not record the phone check.', 500);
  await logEvent(r.account_id, by, 'bank_phone_check', { number_called: v.phone_number_called, spoke_to: v.phone_spoke_to });
}

/** Approve: the database function checks the approver is a second admin and the phone check is recorded, then copies the details in. */
export async function approveBankChange(key: string, requestId: string, by: string, note: string | null) {
  const r = await requestFor(key, requestId);
  const { error } = await db().rpc('supplier_bank_approve', { p_request: requestId, p_by: by, p_note: note });
  if (error) throw new SupplierError(error.code === 'P0001' || error.code === 'P0002' ? error.message : 'Could not approve the change.', 409);
  await logEvent(r.account_id, by, 'bank_change_approved', { request_id: requestId });
}

export async function closeBankChange(key: string, requestId: string, how: 'rejected' | 'cancelled', by: string, note: string | null) {
  const r = await requestFor(key, requestId);
  if (r.status !== 'pending') throw new SupplierError('This request has already been decided.', 409);
  const { error } = await db().from('supplier_bank_change_requests').update({ status: how, decided_by: by, decided_at: new Date().toISOString(), decision_note: note }).eq('id', requestId).eq('status', 'pending');
  if (error) throw new SupplierError('Could not update the request.', 500);
  await logEvent(r.account_id, by, how === 'rejected' ? 'bank_change_rejected' : 'bank_change_cancelled', { request_id: requestId });
}

export type AccountEvent = { at: string; action: string; by: string | null; detail: Record<string, unknown> };
export async function listEvents(accountId: string | null): Promise<AccountEvent[]> {
  if (!accountId) return [];
  const { data } = await db().from('supplier_account_events').select('at, action, by_user, detail').eq('account_id', accountId).order('at', { ascending: false }).limit(30);
  const rows = (data ?? []) as { at: string; action: string; by_user: string | null; detail: Record<string, unknown> }[];
  const who = await names(rows.map((r) => r.by_user));
  return rows.map((r) => ({ at: r.at, action: r.action, by: r.by_user ? (who.get(r.by_user) ?? null) : null, detail: r.detail }));
}

/* ── The report's data ────────────────────────────────────────────────────────────────────────────────────────────── */

const DOC_COLS = 'entity, qbo_id, doc_number, txn_date, due_date, total_pence, balance_pence, party_id, party_name, active, doc, fetched_at';
type DocRow = Doc & { entity: string; fetched_at: string };

/** Bills, vendor credits and bill payments for these QuickBooks vendors: open ones, and anything in the last 400 days. */
async function vendorDocs(vendorIds: string[], today: string): Promise<DocRow[]> {
  if (!vendorIds.length) return [];
  const since = addDays(today, -400);
  const out: DocRow[] = [];
  for (const ids of chunks(vendorIds)) {
    out.push(
      ...(await all<DocRow>((a, b) =>
        db().from('qbo_docs').select(DOC_COLS).in('entity', ['Bill', 'VendorCredit', 'BillPayment']).in('party_id', ids).or(`balance_pence.gt.0,txn_date.gte.${since}`).range(a, b),
      )),
    );
  }
  return out;
}

/** HAP purchase orders by party key: supply POs by supplier, labour POs by the subcontractor behind the trade on the job. */
async function posByParty(parties: Party[]): Promise<Map<string, PoRow[]>> {
  const out = new Map<string, PoRow[]>();
  const cols = 'id, po_number, project_id, status, gross_pence, supplier_invoice_ref, supplier_invoice_pence, paid_on, created_at, supplier_id, assignment_id';
  const supIds = parties.filter((p) => p.kind === 'supplier').map((p) => p.party_id);
  const subIds = parties.filter((p) => p.kind === 'subcontractor').map((p) => p.party_id);
  type Raw = Omit<PoRow, 'project_ref'> & { supplier_id: string | null; assignment_id: string | null };
  const raw: { key: string; po: Raw }[] = [];
  for (const ids of chunks(supIds)) {
    const rows = await all<Raw>((a, b) => db().from('purchase_orders').select(cols).in('supplier_id', ids).neq('status', 'cancelled').range(a, b));
    for (const r of rows) raw.push({ key: partyKey('supplier', r.supplier_id!), po: r });
  }
  if (subIds.length) {
    const contacts = await all<{ id: string; subcontractor_id: string }>((a, b) => db().from('site_contacts').select('id, subcontractor_id').in('subcontractor_id', subIds).range(a, b));
    const subOfContact = new Map(contacts.map((c) => [c.id, c.subcontractor_id]));
    const assigns: { id: string; contact_id: string }[] = [];
    for (const ids of chunks([...subOfContact.keys()])) assigns.push(...(await all<{ id: string; contact_id: string }>((a, b) => db().from('site_assignments').select('id, contact_id').in('contact_id', ids).range(a, b))));
    const subOfAssign = new Map(assigns.map((x) => [x.id, subOfContact.get(x.contact_id)!]));
    for (const ids of chunks([...subOfAssign.keys()])) {
      const rows = await all<Raw>((a, b) => db().from('purchase_orders').select(cols).in('assignment_id', ids).neq('status', 'cancelled').range(a, b));
      for (const r of rows) raw.push({ key: partyKey('subcontractor', subOfAssign.get(r.assignment_id!)!), po: r });
    }
  }
  const projIds = [...new Set(raw.map((r) => r.po.project_id).filter((x): x is string => !!x))];
  const refs = new Map<string, string | null>();
  for (const ids of chunks(projIds)) {
    const { data } = await db().from('crm_projects').select('id, project_ref').in('id', ids);
    for (const p of (data ?? []) as { id: string; project_ref: string | null }[]) refs.set(p.id, p.project_ref);
  }
  for (const { key, po } of raw) {
    const list = out.get(key) ?? [];
    list.push({ id: po.id, po_number: po.po_number, project_id: po.project_id, project_ref: po.project_id ? (refs.get(po.project_id) ?? null) : null, status: po.status, gross_pence: Number(po.gross_pence ?? 0), supplier_invoice_ref: po.supplier_invoice_ref, supplier_invoice_pence: po.supplier_invoice_pence === null || po.supplier_invoice_pence === undefined ? null : Number(po.supplier_invoice_pence), paid_on: po.paid_on ?? null, created_at: po.created_at });
    out.set(key, list);
  }
  return out;
}

async function projectAndClassMaps(): Promise<{ projects: ReportInput['projectByQboCustomer']; techs: ReportInput['techByQboClass'] }> {
  const [pm, cm] = await Promise.all([
    all<{ local_id: string; qbo_id: string }>((a, b) => db().from('qbo_entity_map').select('local_id, qbo_id').eq('local_type', 'project').range(a, b)),
    db().from('qbo_class_map').select('tech_code, qbo_class_id'),
  ]);
  const refs = new Map<string, string | null>();
  for (const ids of chunks(pm.map((m) => m.local_id))) {
    const { data } = await db().from('crm_projects').select('id, project_ref').in('id', ids);
    for (const p of (data ?? []) as { id: string; project_ref: string | null }[]) refs.set(p.id, p.project_ref);
  }
  const projects: ReportInput['projectByQboCustomer'] = {};
  for (const m of pm) projects[m.qbo_id] = { id: m.local_id, ref: refs.get(m.local_id) ?? null };
  const techs: ReportInput['techByQboClass'] = {};
  for (const c of (cm.data ?? []) as { tech_code: string; qbo_class_id: string }[]) techs[c.qbo_class_id] = c.tech_code;
  return { projects, techs };
}

async function latestStatements(accountIds: string[]): Promise<Map<string, StatementCheck>> {
  const out = new Map<string, StatementCheck & { account_id: string }>();
  for (const ids of chunks(accountIds)) {
    const { data } = await db().from('supplier_statement_checks').select('account_id, statement_date, received_at, status, their_balance_pence, our_balance_pence').in('account_id', ids).order('received_at', { ascending: false });
    for (const s of (data ?? []) as (StatementCheck & { account_id: string })[]) if (!out.has(s.account_id)) out.set(s.account_id, s);
  }
  return out;
}

export type Freshness = { syncedAt: string | null; connected: boolean };

/** Reports for the given parties, from synced data only. */
export async function buildReports(parties: Party[], terms: TermsRow[]): Promise<{ today: string; reports: Map<string, SupplierReport>; bills: Doc[]; freshness: Freshness }> {
  const today = londonDay(Date.now());
  const [settings, conn] = await Promise.all([loadSettings(), getConnection().catch(() => null)]);
  const vendorIds = parties.map((p) => p.qbo_vendor_id).filter((x): x is string => !!x);
  const [docs, pos, maps, statements] = await Promise.all([
    vendorDocs(vendorIds, today),
    posByParty(parties),
    projectAndClassMaps(),
    latestStatements(parties.map((p) => p.account_id).filter((x): x is string => !!x)),
  ]);
  const byVendor = new Map<string, DocRow[]>();
  for (const d of docs) {
    const l = byVendor.get(d.party_id ?? '') ?? [];
    l.push(d);
    byVendor.set(d.party_id ?? '', l);
  }
  const termsBy = new Map(terms.map((t) => [t.id, t]));
  const reports = new Map<string, SupplierReport>();
  for (const p of parties) {
    const mine = p.qbo_vendor_id ? (byVendor.get(p.qbo_vendor_id) ?? []) : [];
    reports.set(
      p.key,
      supplierReport({
        today,
        fyStartMonth: settings.fy_start_month,
        terms: p.terms_id ? (termsBy.get(p.terms_id) ?? null) : null,
        credit_limit_pence: p.credit_limit_pence,
        discount: p.early_payment_discount_pct !== null && p.early_payment_days !== null ? { pct: p.early_payment_discount_pct, days: p.early_payment_days } : null,
        bills: mine.filter((d) => d.entity === 'Bill'),
        vendorCredits: mine.filter((d) => d.entity === 'VendorCredit'),
        billPayments: mine.filter((d) => d.entity === 'BillPayment'),
        pos: pos.get(p.key) ?? [],
        // Approved supplier invoices not yet posted come from the finance inbox (a later milestone); none until it exists.
        unposted: [],
        projectByQboCustomer: maps.projects,
        techByQboClass: maps.techs,
        statement: p.account_id ? (statements.get(p.account_id) ?? null) : null,
      }),
    );
  }
  const syncedAt = docs.reduce<string | null>((m, d) => (!m || d.fetched_at > m ? d.fetched_at : m), null);
  return { today, reports, bills: docs.filter((d) => d.entity === 'Bill'), freshness: { syncedAt, connected: conn?.status === 'connected' } };
}

export type Overview = { today: string; rows: OverviewRow[]; totals: ReturnType<typeof overviewTotals>; freshness: Freshness; unlinkedWithBills: number };

/** The Suppliers overview: every supplier and subcontractor (archived/terminated ones only if they still have a balance). */
export async function buildOverview(): Promise<Overview> {
  const [parties, terms] = await Promise.all([loadParties(), listTerms()]);
  const { today, reports, bills, freshness } = await buildReports(parties, terms);
  const rows = parties
    .map((p) => overviewRow({ key: p.key, kind: p.kind, name: p.name, linked: !!p.qbo_vendor_id, status: p.account_status, statement_requests_on: p.statement_requests_on }, reports.get(p.key)!))
    .filter((r, i) => !parties[i].archived || r.balance !== 0);
  // Vendors in QuickBooks with open bills that no HAP supplier is linked to.
  const linked = new Set(parties.map((p) => p.qbo_vendor_id).filter(Boolean));
  const { data } = await db().from('qbo_docs').select('party_id').eq('entity', 'Bill').eq('active', true).gt('balance_pence', 0).limit(5000);
  const unlinked = new Set(((data ?? []) as { party_id: string | null }[]).map((d) => d.party_id).filter((x): x is string => !!x && !linked.has(x)));
  return { today, rows, totals: overviewTotals(rows, bills, today), freshness, unlinkedWithBills: unlinked.size };
}

export type AccountPage = {
  today: string;
  party: Party;
  terms: TermsRow[];
  contacts: Contact[];
  bank: BankView;
  events: AccountEvent[];
  report: SupplierReport;
  freshness: Freshness;
  me: { id: string; admin: boolean };
};

/** Everything the supplier's page shows. Bank numbers are masked unless the viewer is an admin. */
export async function loadAccountPage(key: string, me: { id: string; admin: boolean }): Promise<AccountPage | null> {
  const party = await loadParty(key);
  if (!party) return null;
  const terms = await listTerms();
  const [contacts, bank, events, built] = await Promise.all([listContacts(party.account_id), loadBank(party.account_id, { admin: me.admin }), listEvents(party.account_id), buildReports([party], terms)]);
  return { today: built.today, party, terms, contacts, bank, events, report: built.reports.get(party.key)!, freshness: built.freshness, me };
}

/** QuickBooks vendor id → the HAP supplier page, for the Finance Suppliers tab. */
export async function vendorLinks(): Promise<Record<string, string>> {
  const { data, error } = await db().from('qbo_entity_map').select('local_id, qbo_id').eq('local_type', 'vendor');
  if (error) return {};
  const out: Record<string, string> = {};
  for (const m of (data ?? []) as { local_id: string; qbo_id: string }[]) if (parsePartyKey(m.local_id)) out[m.qbo_id] = accountHref(m.local_id);
  return out;
}
