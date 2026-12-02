import type { EomRule, Terms, TermsBasis, TermsKind } from './terms';

/**
 * Supplier and subcontractor accounts as the API sends them (supabase/supplier-accounts.sql). Types and small pure helpers
 * only, so they are safe in the browser. A party is a supplier (suppliers table) or a subcontractor (subcontractors table);
 * its key, 'supplier-<uuid>' or 'subcontractor-<uuid>', is the address of its page and its qbo_entity_map local_id (vendor).
 */

export type PartyKind = 'supplier' | 'subcontractor';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const partyKey = (kind: PartyKind, id: string) => `${kind}-${id.toLowerCase()}`;
export function parsePartyKey(k: unknown): { kind: PartyKind; id: string } | null {
  if (typeof k !== 'string') return null;
  const m = /^(supplier|subcontractor)-(.+)$/.exec(k.trim());
  if (!m || !UUID.test(m[2])) return null;
  return { kind: m[1] as PartyKind, id: m[2].toLowerCase() };
}
export const accountHref = (key: string) => `/admin/projects/orders/suppliers/${key}`;
export const OVERVIEW_HREF = '/admin/projects/orders/suppliers';

export type TermsRow = Terms & {
  id: string;
  name: string;
  kind: TermsKind;
  days: number | null;
  basis: TermsBasis | null;
  eom_rule: EomRule;
  active: boolean;
  position: number;
  qbo_term_id: string | null;
};

export const ACCOUNT_STATUSES = ['open', 'on_stop', 'closed'] as const;
export type AccountStatus = (typeof ACCOUNT_STATUSES)[number];
export const STATUS_LABEL: Record<AccountStatus, string> = { open: 'Open', on_stop: 'On stop', closed: 'Closed' };

export type CisInfo = { rate: 'gross' | 'net' | 'higher' | null; verified_on: string | null; verification_ref: string | null; declared: string | null };

/** The account fields (defaults when no account row has been saved yet). */
export type AccountFields = {
  terms_id: string | null;
  credit_limit_pence: number | null;
  account_status: AccountStatus;
  our_account_number: string | null;
  early_payment_discount_pct: number | null;
  early_payment_days: number | null;
  statement_day: number | null;
  statement_requests_on: boolean;
  notes: string | null;
};

export const DEFAULT_ACCOUNT: AccountFields = {
  terms_id: null,
  credit_limit_pence: null,
  account_status: 'open',
  our_account_number: null,
  early_payment_discount_pct: null,
  early_payment_days: null,
  statement_day: null,
  statement_requests_on: false,
  notes: null,
};

export type Party = AccountFields & {
  key: string;
  kind: PartyKind;
  party_id: string;
  /** supplier_accounts.id, or null until something is saved. */
  account_id: string | null;
  name: string;
  /** Subcontractors: HLX-SC-2026-001. */
  ref: string | null;
  email: string | null;
  phone: string | null;
  address: string | null;
  /** suppliers.account_number (our account number with them, from the purchase orders screen). */
  supplier_account_number: string | null;
  archived: boolean;
  vat_number: string | null;
  cis: CisInfo | null;
  /** The QuickBooks Vendor, once synced or matched. */
  qbo_vendor_id: string | null;
  qbo_synced_at: string | null;
};

/** Our account number with them: the account's own, else the one on the supplier record. */
export const ourAccountNumber = (p: Pick<Party, 'our_account_number' | 'supplier_account_number'>) => p.our_account_number ?? p.supplier_account_number ?? null;

export const CONTACT_ROLES = ['accounts', 'sales', 'orders', 'deliveries'] as const;
export type ContactRole = (typeof CONTACT_ROLES)[number];
export const ROLE_LABEL: Record<ContactRole, string> = { accounts: 'Accounts / credit control', sales: 'Sales rep', orders: 'Orders', deliveries: 'Deliveries' };

export type Contact = { id: string; name: string; email: string | null; phone: string | null; roles: ContactRole[]; notes: string | null };

export type BankRequest = {
  id: string;
  account_name: string;
  sort_code: string;
  account_number: string;
  source: 'admin_entry' | 'subcontractor_portal';
  reason: string | null;
  requested_by: string;
  requested_by_name: string | null;
  requested_at: string;
  phone_checked_by: string | null;
  phone_checked_by_name: string | null;
  phone_checked_at: string | null;
  phone_number_called: string | null;
  phone_spoke_to: string | null;
  status: 'pending' | 'approved' | 'rejected' | 'cancelled';
  decided_by_name: string | null;
  decided_at: string | null;
  decision_note: string | null;
};

export type BankHeld = {
  account_name: string;
  sort_code: string;
  account_number: string;
  effective_at: string;
  approved_by_name: string | null;
  requested_by_name: string | null;
  phone_checked_at: string | null;
  phone_number_called: string | null;
};

export type BankView = { held: BankHeld | null; requests: BankRequest[]; masked: boolean };

/* ── Bank details: the rules (also enforced in the database) ─────────────────────────────────────────────────────── */

const digits = (v: unknown) => String(v ?? '').replace(/[\s-]/g, '');

/** "12-34-56" for display. */
export const formatSortCode = (s: string) => (/^\d{6}$/.test(s) ? `${s.slice(0, 2)}-${s.slice(2, 4)}-${s.slice(4)}` : s);
/** Finance staff who are not admins see only the last digits. */
export const maskSortCode = (s: string) => (s.length === 6 ? `**-**-${s.slice(4)}` : '******');
export const maskAccountNumber = (s: string) => (s.length >= 4 ? `****${s.slice(-4)}` : '********');

export function cleanBankRequest(b: Record<string, unknown>): { ok: true; value: { account_name: string; sort_code: string; account_number: string; reason: string | null } } | { ok: false; error: string } {
  const account_name = String(b.account_name ?? '').replace(/\s+/g, ' ').trim().slice(0, 120);
  const sort_code = digits(b.sort_code);
  const account_number = digits(b.account_number);
  if (!account_name) return { ok: false, error: 'Enter the name on the bank account.' };
  if (!/^\d{6}$/.test(sort_code)) return { ok: false, error: 'A sort code is 6 digits, e.g. 12-34-56.' };
  if (!/^\d{8}$/.test(account_number)) return { ok: false, error: 'An account number is 8 digits.' };
  const reason = String(b.reason ?? '').trim().slice(0, 500) || null;
  return { ok: true, value: { account_name, sort_code, account_number, reason } };
}

export function cleanPhoneCheck(b: Record<string, unknown>): { ok: true; value: { phone_number_called: string; phone_spoke_to: string | null; phone_check_note: string | null } } | { ok: false; error: string } {
  const phone_number_called = String(b.phone_number_called ?? '').replace(/\s+/g, ' ').trim().slice(0, 40);
  if (!/\d{6,}/.test(phone_number_called.replace(/\D/g, ''))) return { ok: false, error: 'Enter the phone number you called (the one we already hold for them, never one from the email or invoice).' };
  return {
    ok: true,
    value: {
      phone_number_called,
      phone_spoke_to: String(b.phone_spoke_to ?? '').trim().slice(0, 120) || null,
      phone_check_note: String(b.phone_check_note ?? '').trim().slice(0, 500) || null,
    },
  };
}

/** Why this user can't approve this request (null: they can). Mirrors supplier_bank_approve() in the SQL. */
export function approveBlocker(r: Pick<BankRequest, 'status' | 'requested_by' | 'phone_checked_at'>, userId: string, isAdmin: boolean): string | null {
  if (r.status !== 'pending') return 'This request has already been decided.';
  if (!isAdmin) return 'Only an admin can approve bank details.';
  if (r.requested_by === userId) return 'A second admin must approve: you made this request.';
  if (!r.phone_checked_at) return 'Record the phone check first.';
  return null;
}

/* ── Account fields and contacts from a request ──────────────────────────────────────────────────────────────────── */

const ISO_POUNDS = /^\d{1,9}(\.\d{1,2})?$/;

/** "2,500.00" → 250000 pence. Whole pence only; never floating-point arithmetic. */
export function poundsTextToPence(v: unknown): number | null | 'bad' {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number') return Number.isInteger(v) && v >= 0 ? v : 'bad';
  const s = String(v).replace(/[£,\s]/g, '');
  if (!s) return null;
  if (!ISO_POUNDS.test(s)) return 'bad';
  const [w, f = ''] = s.split('.');
  return Number(w) * 100 + Number((f + '00').slice(0, 2));
}

export type AccountPatch = Partial<AccountFields>;

/**
 * Account fields from a request. Only the keys sent are returned. credit_limit_pence comes as pence (number) or
 * as `credit_limit` in pounds text. The discount needs both its percent and its days, or neither.
 */
export function cleanAccount(b: Record<string, unknown>): { ok: true; fields: AccountPatch } | { ok: false; error: string } {
  const f: AccountPatch = {};
  if ('terms_id' in b) {
    const t = b.terms_id === null || b.terms_id === '' ? null : String(b.terms_id);
    if (t !== null && !/^[0-9a-f-]{36}$/i.test(t)) return { ok: false, error: 'Pick terms from the list.' };
    f.terms_id = t;
  }
  if ('credit_limit' in b || 'credit_limit_pence' in b) {
    const p = poundsTextToPence('credit_limit_pence' in b ? b.credit_limit_pence : b.credit_limit);
    if (p === 'bad') return { ok: false, error: 'The credit limit is an amount in pounds, e.g. 5000 or 2500.50.' };
    f.credit_limit_pence = p;
  }
  if ('account_status' in b) {
    if (!(ACCOUNT_STATUSES as readonly string[]).includes(String(b.account_status))) return { ok: false, error: 'Status is open, on stop or closed.' };
    f.account_status = b.account_status as AccountStatus;
  }
  if ('our_account_number' in b) f.our_account_number = String(b.our_account_number ?? '').replace(/\s+/g, ' ').trim().slice(0, 60) || null;
  if ('early_payment_discount_pct' in b || 'early_payment_days' in b) {
    const pctRaw = b.early_payment_discount_pct;
    const daysRaw = b.early_payment_days;
    const none = (v: unknown) => v === null || v === undefined || v === '';
    if (none(pctRaw) && none(daysRaw)) {
      f.early_payment_discount_pct = null;
      f.early_payment_days = null;
    } else {
      const pct = Number(pctRaw);
      const days = Number(daysRaw);
      if (!Number.isFinite(pct) || pct <= 0 || pct >= 100 || Math.abs(Math.round(pct * 100) - pct * 100) > 1e-6) return { ok: false, error: 'The early-payment discount is a percent above 0 and below 100, at most 2 decimal places.' };
      if (!Number.isInteger(days) || days < 0 || days > 120) return { ok: false, error: 'The early-payment discount needs the number of days it applies for (0 to 120).' };
      f.early_payment_discount_pct = Math.round(pct * 100) / 100;
      f.early_payment_days = days;
    }
  }
  if ('statement_day' in b) {
    const v = b.statement_day;
    if (v === null || v === '' || v === undefined) f.statement_day = null;
    else {
      const d = Number(v);
      if (!Number.isInteger(d) || d < 1 || d > 31) return { ok: false, error: 'The statement day is a day of the month, 1 to 31.' };
      f.statement_day = d;
    }
  }
  if ('statement_requests_on' in b) f.statement_requests_on = b.statement_requests_on === true;
  if ('notes' in b) f.notes = String(b.notes ?? '').trim().slice(0, 1000) || null;
  return { ok: true, fields: f };
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function cleanContact(b: Record<string, unknown>): { ok: true; value: Omit<Contact, 'id'> } | { ok: false; error: string } {
  const name = String(b.name ?? '').replace(/\s+/g, ' ').trim().slice(0, 120);
  if (!name) return { ok: false, error: 'The contact needs a name.' };
  const email = String(b.email ?? '').trim().toLowerCase().slice(0, 200) || null;
  if (email && !EMAIL.test(email)) return { ok: false, error: `“${email}” isn’t an email address.` };
  const phone = String(b.phone ?? '').replace(/\s+/g, ' ').trim().slice(0, 40) || null;
  const roles = (Array.isArray(b.roles) ? b.roles : []).map(String).filter((r): r is ContactRole => (CONTACT_ROLES as readonly string[]).includes(r));
  const notes = String(b.notes ?? '').trim().slice(0, 500) || null;
  return { ok: true, value: { name, email, phone, roles: [...new Set(roles)], notes } };
}

/** The contacts who get statement and balance requests: accounts role, with an email. Only stored contacts are ever emailed. */
export const accountsContacts = (contacts: Contact[]) => contacts.filter((c) => c.roles.includes('accounts') && c.email);
