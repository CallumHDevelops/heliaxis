import 'server-only';
import type Anthropic from '@anthropic-ai/sdk';
import { recordAi, type AiFeature } from '@/lib/ai-usage';
import { findCustomers } from '@/lib/customer-search';
import { DEFAULT_FILTERS, londonDay } from '@/lib/finance/filters';
import { gbp2, longDay, updatedLabel } from '@/lib/finance/format';
import { loadFinanceModel, type FinanceModel } from '@/lib/finance/read-model';
import { cleanSearch } from '@/lib/global-search';
import { refreshAll, manualRefreshWait } from '@/lib/finance/refresh';
import { createDraftInvoice, getInvoice, invoiceRow, type CreateOpts, type Result } from '@/lib/invoices/server';
import type { InvoiceKind, InvoiceRow } from '@/lib/invoices/types';
import { canAccess, type AccessProfile } from '@/lib/portals';
import { looksLikeRef, refMatches, refPatterns } from '@/lib/projects/refs';
import { toPence } from '@/lib/qbo/money';
import { everyWord, hasText } from '@/lib/search-words';
import { createAdminClient } from '@/lib/supabase/admin';
import { toWaId } from '@/lib/whatsapp/shared';
import { daysOverdue, pnlForPeriod, type Doc } from '@/lib/vfd/metrics';
import { FINANCE_DRAFT, isFinanceDraft, visibleDrafts } from './finance-drafts';
import type { Actor, AssistantAction } from './tools';

/**
 * Metis's finance tools (brief "Metis tools", M7). Every figure is worked out here, in code, from HAP's synced tables
 * (qbo_docs, qbo_financial_snapshots through the finance read model, crm_invoices, crm_payments) with the shared
 * calculations in src/lib/vfd/metrics.ts; Metis only repeats them. finance_lookup reads the synced data first; when it is
 * older than the freshness setting and QuickBooks is connected it runs the same read-only refresh as the Finance page's
 * Refresh button (once per person every 5 minutes), then answers from the refreshed copy. If that refresh cannot run or
 * does not finish, the answer says how old the figures are. Nothing here writes to QuickBooks.
 *
 * Only people with the Finance portal (admins have it) can use them. Metis can make a DRAFT invoice and a DRAFT chaser;
 * pushing to QuickBooks, sending, recording a payment, credit notes and changing a QuickBooks customer are buttons a
 * person clicks, so there are no tools for them here.
 */

const str = { type: 'string' } as const;
const nullable = (description: string, type: 'string' | 'number' = 'string') => ({ type: [type, 'null'], description }) as const;
const obj = (properties: Record<string, unknown>) => ({ type: 'object' as const, properties, required: Object.keys(properties), additionalProperties: false });

const FIGURES_RULE =
  'Every figure is calculated by HAP from the synced QuickBooks data: quote the amounts, dates and "as of" time exactly as returned. Never add, subtract, average, round, estimate or invent a figure yourself; if a figure is not returned, say it is not available.';

export const FINANCE_TOOLS: Anthropic.Tool[] = [
  {
    name: 'finance_lookup',
    description: `Finance answers from HAP's synced QuickBooks data (Finance portal users only): what a customer owes ("what does Henry Price owe?"), which invoices are overdue, how much was received in a month or period ("how much did we take in November?"), or a short summary (bank, owed to us, overdue, owed to suppliers). ${FIGURES_RULE} Always say the "as of" time, and if the result says the data is stale, say how old it is. For margins, trends, forecasts or "how is the business doing" this is not the tool.`,
    input_schema: obj({
      question: { type: 'string', enum: ['customer_balance', 'overdue_invoices', 'received', 'summary'], description: 'customer_balance: what one customer owes. overdue_invoices: every overdue customer invoice. received: money received in a period. summary: the headline position.' },
      customer: nullable('For customer_balance: the customer name or HX reference, or null.'),
      month: nullable('For received: the month as YYYY-MM (e.g. "November" this year is 2026-11), or null to use from/to.'),
      from: nullable('For received: first day YYYY-MM-DD, or null.'),
      to: nullable('For received: last day YYYY-MM-DD, or null (today).'),
    }),
  },
  {
    name: 'prepare_invoice',
    description: `Make a DRAFT customer invoice (deposit, stage or final) for a project with HAP's invoice builder, and show it as a card with the customer, lines, VAT, deductions, total and warnings (Finance portal users only). Find the project by project ref (HX-0170PV), customer ref (HX-0170), an old ref, the customer's name or the job's place ("the Ton Pentre job"); if several match, it lists them: ask which, then call again with the project_id. It never pushes or sends: the user reviews it and an admin clicks Push to QuickBooks in HAP. ${FIGURES_RULE} Report every warning.`,
    input_schema: obj({
      project: { ...str, description: 'Project ref, customer ref, old ref, customer name, place, or a project_id from an earlier answer.' },
      kind: { type: 'string', enum: ['deposit', 'stage', 'final'] },
      stage_label: nullable('For a stage invoice: what the stage is (e.g. "Panels on the roof"), or null.'),
      stage_percent: nullable('For a stage invoice: the percentage of the quote the user gave, or null.', 'number'),
      stage_amount_pounds: nullable('For a stage invoice: the amount inc VAT in pounds the user gave, or null. Never work one out yourself.', 'number'),
      issue_date: nullable('YYYY-MM-DD if the user gave an invoice date, or null for today.'),
    }),
  },
  {
    name: 'draft_payment_chaser',
    description:
      'Write a polite payment reminder for an overdue customer invoice and save it as a DRAFT for the user to check and send (Finance portal users only). The invoice number, amount still owed and due date are filled in from HAP’s data; nothing is sent. Give the invoice number (e.g. 1001).',
    input_schema: obj({
      invoice: { ...str, description: 'The invoice number (QuickBooks number, e.g. 1001).' },
      channel: { type: 'string', enum: ['email', 'whatsapp'] },
      extra: nullable('One optional friendly sentence to add (no amounts, dates or numbers), or null.'),
    }),
  },
];

export const FINANCE_NAMES = new Set(FINANCE_TOOLS.map((t) => t.name));

/** What Metis may never do in finance: these are human clicks. Tested: no tool with these names exists. */
export const NEVER_TOOLS = ['push_invoice', 'send_invoice', 'record_payment', 'create_credit_note', 'issue_credit_note', 'update_qbo_customer', 'create_qbo_customer', 'void_invoice', 'delete_invoice'] as const;

export const NO_FINANCE =
  'This person does not have the Finance portal, so finance figures are not available to them. Tell them plainly that finance questions need Finance access (an admin can give it), and do not answer the question any other way or guess any figure.';

/* ── Pure helpers (tested) ────────────────────────────────────────────────────────────── */

export const mayUseFinance = (profile: AccessProfile | null | undefined) => canAccess(profile, 'finance');

const s = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const YMD = /^\d{4}-\d{2}-\d{2}$/;
const validYmd = (v: string) => YMD.test(v) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;

/** The period asked about: a month (YYYY-MM), or from/to, or this month so far. Null when what was given is not a date. */
export function periodOf(input: { month?: unknown; from?: unknown; to?: unknown }, today: string): { from: string; to: string; label: string } | null {
  const m = s(input.month);
  if (m) {
    const mm = /^(\d{4})-(\d{2})$/.exec(m);
    if (!mm || Number(mm[2]) < 1 || Number(mm[2]) > 12) return null;
    const last = new Date(Date.UTC(Number(mm[1]), Number(mm[2]), 0)).getUTCDate();
    const label = new Date(`${m}-01T12:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
    return { from: `${m}-01`, to: `${m}-${String(last).padStart(2, '0')}`, label };
  }
  const from = s(input.from) || `${today.slice(0, 7)}-01`;
  const to = s(input.to) || today;
  if (!validYmd(from) || !validYmd(to) || from > to) return null;
  return { from, to, label: `${longDay(from)} to ${longDay(to)}` };
}

/** Money received in [from, to]: QuickBooks Payments by their date (gross, including any amount not yet applied to an invoice). */
export function receivedIn(payments: Doc[], from: string, to: string): { total: number; count: number } {
  const inside = payments.filter((p) => p.active && p.txn_date && p.txn_date >= from && p.txn_date <= to);
  return { total: inside.reduce((n, p) => n + (p.total_pence ?? 0), 0), count: inside.length };
}

/** Open customer invoices past their due date on `today`, most overdue first. */
export function overdueInvoices(open: Doc[], today: string) {
  return open
    .filter((d) => d.active && (d.balance_pence ?? 0) > 0 && daysOverdue(d, today) > 0)
    .map((d) => ({ d, days: daysOverdue(d, today) }))
    .sort((a, b) => b.days - a.days || (b.d.balance_pence ?? 0) - (a.d.balance_pence ?? 0));
}

/** Customers in the QuickBooks balances whose name has every word asked about (or whose name holds the HX ref). */
export function matchParties<T extends { party_name: string }>(parties: T[], q: string): T[] {
  const query = q.trim();
  if (!query) return [];
  if (looksLikeRef(query)) {
    const hits = parties.filter((p) => p.party_name.split(/[\s:]+/).some((w) => refMatches(query, w)));
    if (hits.length) return hits;
  }
  return parties.filter((p) => everyWord(query, (w) => hasText(p.party_name, w)));
}

/** How fresh the synced data is, in words Metis repeats. */
export function freshnessOf(model: Pick<FinanceModel, 'freshness' | 'settings'>, now = Date.now()) {
  const at = model.freshness.syncedAt;
  const label = updatedLabel(at, model.settings.freshness_hours, now);
  const hours = at ? Math.floor((now - Date.parse(at)) / 3_600_000) : null;
  const age = hours === null ? null : hours < 1 ? 'less than an hour' : hours < 48 ? `${hours} hour${hours === 1 ? '' : 's'}` : `${Math.floor(hours / 24)} days`;
  return {
    as_of: at,
    as_of_text: at ? `${longDay(at)} ${new Date(at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/London' })}` : 'never synced',
    stale: label.stale,
    ...(label.stale ? { stale_note: at ? `The QuickBooks data is ${age} old (older than the ${model.settings.freshness_hours}-hour freshness setting). Say so; the figures may be out of date. A Finance user can press Refresh on the Finance page.` : 'No QuickBooks data has been synced yet, so there are no figures.' } : {}),
  };
}

export type QboInvoiceState = { active: boolean; balance_pence: number };

/**
 * One HAP invoice as listed in a customer_balance answer. What is still owed comes from QuickBooks (the synced copy), never
 * from HAP's own gross minus paid: drafts were never sent, credit notes are credits, and a pushed invoice whose synced copy is
 * missing or voided has no figure to give.
 */
export function hapInvoiceLine(i: InvoiceRow, qbo: Map<string, QboInvoiceState> | null) {
  const base = { number: i.qbo_doc_number ?? '(draft, not in QuickBooks yet)', kind: i.kind, status: i.status, due: i.due_date ? longDay(i.due_date) : null };
  if (i.kind === 'credit_note') return { ...base, credit: gbp2(i.gross_pence), left_to_pay: null, what: 'A credit note (a credit to the customer, not money owed).' };
  if (i.status === 'draft') return { ...base, total: gbp2(i.gross_pence), left_to_pay: null, what: 'A draft in HAP only: not sent to the customer, so nothing is owed on it.' };
  const state = i.qbo_invoice_id && qbo ? qbo.get(i.qbo_invoice_id) : undefined;
  if (state && !state.active) return { ...base, total: gbp2(i.gross_pence), left_to_pay: null, what: 'Voided or deleted in QuickBooks: nothing is owed on it.' };
  if (state) return { ...base, total: gbp2(i.gross_pence), left_to_pay: gbp2(Math.max(0, state.balance_pence)), what: 'Still owed per the synced QuickBooks copy (after any payments and credits applied there).' };
  return { ...base, total: gbp2(i.gross_pence), left_to_pay: null, what: 'No synced QuickBooks copy of this invoice, so HAP has no figure for what is still owed.' };
}

export type ProjectHit = { id: string; title: string | null; project_ref: string | null; customer_name: string | null; kind: string | null; stage: string | null };

/** One project, or a short list to ask about, or none. Real jobs (kind 'project') win over leads. */
export function pickProject(hits: ProjectHit[]): { one: ProjectHit } | { choices: ProjectHit[] } | { none: true } {
  const unique = [...new Map(hits.map((h) => [h.id, h])).values()];
  if (!unique.length) return { none: true };
  const jobs = unique.filter((h) => h.kind === 'project');
  const pool = jobs.length ? jobs : unique;
  return pool.length === 1 ? { one: pool[0] } : { choices: pool.slice(0, 8) };
}

const KIND_WORD: Record<InvoiceKind, string> = { deposit: 'Deposit', stage: 'Stage', final: 'Final', credit_note: 'Credit note' };

/** Review: the project's Finance panel. Push: the same panel opened on this invoice, where an admin clicks Push to QuickBooks. */
export const reviewHref = (projectId: string) => `/admin/projects/${projectId}#finance`;
export const pushReviewHref = (projectId: string, invoiceId: string) => `/admin/projects/${projectId}?invoice=${invoiceId}#finance`;

/** The card under Metis's reply for a draft invoice. Every figure is the saved draft's. */
export function invoiceCard(row: InvoiceRow, project: ProjectHit): AssistantAction {
  const who = project.customer_name || project.title || 'Customer';
  const items = row.lines.filter((l) => l.kind === 'item');
  const deductions = row.lines.filter((l) => l.kind === 'deduction');
  const lineText = (l: InvoiceRow['lines'][number]) => `${l.description}: ${l.qty} × ${gbp2(l.unit_pence)} = ${gbp2(l.net_pence)} + VAT ${l.vat_rate}% ${gbp2(l.vat_pence)}`;
  return {
    kind: 'invoice',
    label: `${KIND_WORD[row.kind]} invoice (draft): ${gbp2(row.gross_pence)} inc VAT, ${who}`,
    href: reviewHref(row.project_id),
    detail: [
      [who, project.project_ref].filter(Boolean).join(' · '),
      ...items.map(lineText),
      ...deductions.map((l) => `Less ${lineText(l)}`),
      `Net ${gbp2(row.net_pence)} · VAT ${gbp2(row.vat_pence)} · Total ${gbp2(row.gross_pence)}`,
      `Due ${longDay(row.due_date)}`,
      ...row.warnings.map((w) => `${w.level === 'block' ? 'Must fix before pushing' : w.level === 'warn' ? 'Warning' : 'Note'}: ${w.message}`),
    ],
    buttons: [
      { label: 'Review', href: reviewHref(row.project_id) },
      { label: 'Push to QuickBooks', href: pushReviewHref(row.project_id, row.id) },
    ],
  };
}

/** A figure-free sentence from the model is allowed in a chaser; anything with a number or a currency sign is not. */
export const safeExtra = (v: unknown) => {
  const t = s(v).replace(/\s+/g, ' ').slice(0, 300);
  return t && !/[0-9£$€]/.test(t) ? t : '';
};

/** The chaser text. Every figure comes from the data; Metis only chooses the channel and may add one figure-free sentence. */
export function chaserText(a: { firstName: string | null; invoice: string; owed_pence: number; part_paid: boolean; due_date: string | null; signer: string; channel: 'email' | 'whatsapp'; extra?: string }): { subject: string | null; body: string } {
  const hi = `Hi ${a.firstName || 'there'}`;
  const amount = `${gbp2(a.owed_pence)}${a.part_paid ? ' (the balance still outstanding)' : ''}`;
  const due = a.due_date ? ` was due on ${longDay(a.due_date)}` : ' is now due';
  const extra = a.extra ? `${a.extra}\n\n` : '';
  if (a.channel === 'whatsapp')
    return {
      subject: null,
      body: `${hi}, just a friendly reminder that invoice ${a.invoice} for ${amount}${due}. If you've already paid, thank you and please ignore this. If not, could you let us know when we can expect it? ${extra ? `${a.extra} ` : ''}Thanks, ${a.signer}, Heliaxis`,
    };
  return {
    subject: `Invoice ${a.invoice}: payment reminder`,
    body: `${hi},\n\nI hope you're well. This is a friendly reminder that invoice ${a.invoice} for ${amount}${due}, and we don't seem to have received payment yet.\n\nIf you've already paid, thank you, and please ignore this email. If not, could you let us know when we can expect payment? If you need another copy of the invoice, just reply and we'll send it over.\n\n${extra}Many thanks,\n${a.signer}\nHeliaxis`,
  };
}

/* ── Data access (replaced in tests) ─────────────────────────────────────────────────── */

type Contact = { name: string | null; email: string | null; phone: string | null; enquiry_id: string };

export type FinanceDeps = {
  profile(id: string): Promise<AccessProfile | null>;
  model(): Promise<FinanceModel>;
  /** Re-sync QuickBooks (read-only) as the Finance page's Refresh button does. */
  refresh(actorId: string): Promise<'refreshed' | 'skipped' | 'failed'>;
  /** Throw when the read fails: a failed read is never a zero. */
  qboPayments(from: string, to: string): Promise<Doc[]>;
  hapPayments(from: string, to: string): Promise<{ amount_pence: number }[]>;
  hapInvoicesFor(query: string): Promise<{ customer: string; project_ref: string | null; invoices: InvoiceRow[] }[]>;
  findProjects(query: string): Promise<ProjectHit[]>;
  createDraft(projectId: string, kind: InvoiceKind, opts: CreateOpts, actorId: string): Promise<Result<InvoiceRow>>;
  findInvoice(ref: string): Promise<InvoiceRow | null>;
  /** The synced QuickBooks copies of these invoices by qbo_id (missing: no synced copy). Throws when the read fails. */
  qboInvoiceStates(qboInvoiceIds: string[]): Promise<Map<string, QboInvoiceState>>;
  contactOf(projectId: string): Promise<Contact | null>;
  saveDraft(d: { kind: 'email' | 'whatsapp'; project_id: string; enquiry_id: string; subject: string | null; body: string; created_by: string }): Promise<string | null>;
  log(feature: AiFeature, ref: string): Promise<void>;
  now(): number;
};

const db = () => createAdminClient();
const PROJECT_COLS = 'id, title, project_ref, kind, stage, enquiry_id';

async function projectHits(rows: Record<string, unknown>[]): Promise<ProjectHit[]> {
  const ids = [...new Set(rows.map((r) => String(r.enquiry_id ?? '')).filter(Boolean))];
  const { data } = ids.length ? await db().from('enquiries').select('id, name').in('id', ids) : { data: [] };
  const names = new Map(((data ?? []) as { id: string; name: string | null }[]).map((c) => [c.id, c.name]));
  return rows.map((r) => ({ id: String(r.id), title: (r.title as string | null) ?? null, project_ref: (r.project_ref as string | null) ?? null, customer_name: names.get(String(r.enquiry_id)) ?? null, kind: (r.kind as string | null) ?? null, stage: (r.stage as string | null) ?? null }));
}

async function projectsByQuery(query: string): Promise<ProjectHit[]> {
  const q = cleanSearch(query);
  if (!q) return [];
  if (isUuid(q)) {
    const { data } = await db().from('crm_projects').select(PROJECT_COLS).eq('id', q).limit(1);
    return projectHits((data ?? []) as Record<string, unknown>[]);
  }
  // A project ref: that project (or that customer's projects).
  if (looksLikeRef(q)) {
    const pats = refPatterns(q);
    const { data } = pats.length ? await db().from('crm_projects').select(PROJECT_COLS).or(pats.map((p) => `project_ref.ilike.${p}`).join(',')).limit(20) : { data: [] };
    const hits = ((data ?? []) as Record<string, unknown>[]).filter((r) => refMatches(q, r.project_ref as string));
    if (hits.length) return projectHits(hits);
  }
  // A customer (name, customer ref, an old ref of a merged record): their projects.
  const found = await findCustomers(db(), q, 8);
  if (found.customers.length) {
    const { data } = await db().from('crm_projects').select(PROJECT_COLS).in('enquiry_id', found.customers.map((c) => c.id)).order('updated_at', { ascending: false }).limit(20);
    if (data?.length) return projectHits(data as Record<string, unknown>[]);
  }
  // A place or a job title ("the Ton Pentre job").
  const like = `%${q.replace(/\s+/g, '%')}%`;
  const { data } = await db().from('crm_projects').select(PROJECT_COLS).or(`title.ilike.${like},address.ilike.${like},postcode.ilike.${like}`).order('updated_at', { ascending: false }).limit(20);
  return projectHits((data ?? []) as Record<string, unknown>[]);
}

export async function pagedRead<T>(read: (from: number, to: number) => PromiseLike<{ data: unknown; error: unknown }>): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await read(from, from + 999);
    // A failed page is an error, never a short (or empty) list that would read as a real total.
    if (error) throw new Error('finance read failed');
    const rows = (data ?? []) as T[];
    out.push(...rows);
    if (rows.length < 1000) return out;
  }
}

export const defaultDeps: FinanceDeps = {
  async profile(id) {
    if (!isUuid(id)) return null;
    const { data } = await db().from('profiles').select('role, status, portals').eq('id', id).maybeSingle();
    return (data as AccessProfile | null) ?? null;
  },
  model: () => loadFinanceModel(DEFAULT_FILTERS),
  async refresh(actorId) {
    try {
      if ((await manualRefreshWait(actorId)) > 0) return 'skipped';
      // Bounded so a slow QuickBooks cannot hold up the chat; the refresh is the Refresh button's, read-only towards QuickBooks.
      const done = await Promise.race([refreshAll(actorId).then(() => true), new Promise<false>((r) => setTimeout(() => r(false), 90_000))]);
      return done ? 'refreshed' : 'failed';
    } catch {
      return 'failed';
    }
  },
  qboPayments: (from, to) =>
    pagedRead<Doc>((a, b) => db().from('qbo_docs').select('qbo_id, doc_number, txn_date, due_date, total_pence, balance_pence, party_id, party_name, active').eq('entity', 'Payment').eq('active', true).gte('txn_date', from).lte('txn_date', to).range(a, b)).then((rows) =>
      rows.map((r) => ({ ...r, total_pence: Number(r.total_pence ?? 0), balance_pence: Number(r.balance_pence ?? 0) })),
    ),
  hapPayments: (from, to) => pagedRead<{ amount_pence: number }>((a, b) => db().from('crm_payments').select('amount_pence').gte('paid_on', from).lte('paid_on', to).range(a, b)).then((rows) => rows.map((r) => ({ amount_pence: Number(r.amount_pence) || 0 }))),
  async hapInvoicesFor(query) {
    const found = await findCustomers(db(), cleanSearch(query), 5);
    if (!found.customers.length) return [];
    const { data: projects } = await db().from('crm_projects').select('id, enquiry_id, project_ref').in('enquiry_id', found.customers.map((c) => c.id));
    const ps = (projects ?? []) as { id: string; enquiry_id: string; project_ref: string | null }[];
    if (!ps.length) return [];
    const { data, error } = await db().from('crm_invoices').select('*').in('project_id', ps.map((p) => p.id)).neq('status', 'void').order('created_at', { ascending: true });
    if (error) throw new Error('invoice read failed');
    const rows = ((data ?? []) as Record<string, unknown>[]).map(invoiceRow);
    return ps
      .map((p) => ({ customer: found.customers.find((c) => c.id === p.enquiry_id)?.name ?? '', project_ref: p.project_ref, invoices: rows.filter((r) => r.project_id === p.id) }))
      .filter((g) => g.invoices.length);
  },
  findProjects: projectsByQuery,
  createDraft: (projectId, kind, opts, actorId) => createDraftInvoice(projectId, kind, opts, actorId),
  async findInvoice(ref) {
    const r = s(ref).replace(/^(inv(oice)?\s*(no\.?|number)?\s*#?)/i, '').trim();
    if (!r) return null;
    if (isUuid(r)) return getInvoice(r);
    const { data } = await db().from('crm_invoices').select('*').eq('qbo_doc_number', r).neq('status', 'void').order('created_at', { ascending: false }).limit(1);
    return data?.[0] ? invoiceRow(data[0] as Record<string, unknown>) : null;
  },
  async qboInvoiceStates(ids) {
    const out = new Map<string, QboInvoiceState>();
    if (!ids.length) return out;
    const { data, error } = await db().from('qbo_docs').select('qbo_id, balance_pence, active').eq('entity', 'Invoice').in('qbo_id', ids);
    if (error) throw new Error('qbo_docs read failed');
    for (const r of (data ?? []) as { qbo_id: string; balance_pence: number | null; active: boolean }[]) out.set(String(r.qbo_id), { active: !!r.active, balance_pence: Number(r.balance_pence ?? 0) });
    return out;
  },
  async contactOf(projectId) {
    const { data: p } = await db().from('crm_projects').select('enquiry_id').eq('id', projectId).maybeSingle();
    if (!p?.enquiry_id) return null;
    const { data: c } = await db().from('enquiries').select('name, email, phone').eq('id', p.enquiry_id).maybeSingle();
    return c ? { ...(c as { name: string | null; email: string | null; phone: string | null }), enquiry_id: String(p.enquiry_id) } : null;
  },
  async saveDraft(d) {
    // Marked as a finance draft so it is only listed for people with the Finance portal (supabase/metis-finance-drafts.sql).
    const { data, error } = await db().from('assistant_drafts').insert({ ...d, status: 'draft', purpose: FINANCE_DRAFT }).select('id').single();
    return error || !data ? null : String(data.id);
  },
  // The tools make no model call of their own: a zero-token row records that Metis used them (the chat's own cost is under 'assistant').
  log: (feature, ref) => recordAi(feature, 'metis-tool', { input_tokens: 0, output_tokens: 0 }, ref),
  now: () => Date.now(),
};

/**
 * A project's unsent drafts for Metis's get_customer: payment chasers (they carry the amount owed) only for someone with the
 * Finance portal. The profile is only read when there is a chaser to hide.
 */
export async function unsentDraftsFor(rows: Record<string, unknown>[], actorId: string, profile: FinanceDeps['profile'] = defaultDeps.profile) {
  const mayFinance = rows.some(isFinanceDraft) ? mayUseFinance(await profile(actorId)) : true;
  return visibleDrafts(rows, mayFinance).map((d) => ({ kind: d.kind, subject: d.subject ?? null, body: d.body }));
}

/* ── The tools ────────────────────────────────────────────────────────────────────────── */

type Input = Record<string, unknown>;

export async function runFinanceTool(name: string, input: Input, me: Actor, actions: AssistantAction[], deps: FinanceDeps = defaultDeps): Promise<string> {
  if (!FINANCE_NAMES.has(name)) return `Unknown tool ${name}`;
  // Every finance tool, every time: the Finance portal (admins have it) or nothing.
  if (!mayUseFinance(await deps.profile(me.id))) return NO_FINANCE;
  if (name === 'finance_lookup') return lookup(input, me, deps);
  if (name === 'prepare_invoice') return prepare(input, me, actions, deps);
  return chaser(input, me, actions, deps);
}

const NOTE = 'Quote these figures exactly as written, with the as-of time. Do not calculate anything from them.';

const UNAVAILABLE = 'HAP could not read this just now, so there is no figure. Say it is not available; never say £0.00 or guess.';

async function lookup(input: Input, me: Actor, deps: FinanceDeps): Promise<string> {
  const question = s(input.question);
  let model = await deps.model();
  let fresh: ReturnType<typeof freshnessOf> & { refresh_note?: string } = freshnessOf(model, deps.now());
  // Synced data first; only when it is stale (and QuickBooks is connected) refresh from QuickBooks, then answer from the new copy.
  if (fresh.stale && model.freshness.connected) {
    const r = await deps.refresh(me.id);
    if (r === 'refreshed') {
      model = await deps.model();
      fresh = freshnessOf(model, deps.now());
    }
    if (fresh.stale) fresh = { ...fresh, refresh_note: r === 'skipped' ? 'HAP refreshed from QuickBooks in the last few minutes; these are the latest synced figures.' : 'HAP tried to refresh from QuickBooks just now and it did not finish; these are the last synced figures.' };
  }
  const source = 'HAP’s copy of QuickBooks (synced), worked out by HAP';
  await deps.log('finance_lookup', question || 'lookup');
  if (!model.hasData) return JSON.stringify({ ...fresh, answer: 'No QuickBooks data has been synced into HAP yet, so there are no figures to give.', note: 'Say so; do not guess.' });

  switch (question) {
    case 'customer_balance': {
      const q = s(input.customer);
      if (!q) return 'Say which customer (name or HX reference).';
      const hits = matchParties(model.customers.parties, q);
      const hap = await deps.hapInvoicesFor(q).catch(() => null);
      const pushedIds = (hap ?? []).flatMap((g) => g.invoices.map((i) => i.qbo_invoice_id).filter((x): x is string => !!x));
      const states = await deps.qboInvoiceStates(pushedIds).catch(() => null);
      const hapInvoices = hap ? hap.flatMap((g) => g.invoices.map((i) => ({ customer: g.customer, project_ref: g.project_ref, ...hapInvoiceLine(i, states) }))) : null;
      const hapNote = hap ? (hapInvoices!.length ? ' The HAP invoices are listed for information: only a left_to_pay figure is owed; null means none to give.' : '') : ` The HAP invoices could not be read: ${UNAVAILABLE}`;
      if (!hits.length)
        return JSON.stringify({ ...fresh, source, answer: `No customer called "${q}" owes anything in QuickBooks.`, hap_invoices: hapInvoices, note: hapInvoices?.length || !hap ? `${NOTE}${hapNote}` : 'Say nothing is owed by that name, or ask for another spelling.' });
      return JSON.stringify({
        ...fresh,
        source,
        customers: hits.slice(0, 5).map((p) => ({
          name: p.party_name,
          owes: gbp2(p.total),
          of_which_overdue: gbp2(p.overdue),
          unapplied_credits: p.credits ? gbp2(p.credits) : null,
          open_invoices: model.openInvoices
            .filter((d) => d.party_id === p.party_id && (d.balance_pence ?? 0) > 0)
            .map((d) => ({ number: d.doc_number, total: gbp2(d.total_pence), still_owed: gbp2(d.balance_pence), due: longDay(d.due_date), days_overdue: Math.max(0, daysOverdue(d, model.today)) })),
          last_payment: p.last_payment ? longDay(p.last_payment) : null,
        })),
        hap_invoices: hapInvoices,
        note: `${NOTE}${hapNote}${hits.length > 1 ? ' More than one customer matched: list them or ask which.' : ''}`,
      });
    }
    case 'overdue_invoices': {
      const list = overdueInvoices(model.openInvoices, model.today);
      return JSON.stringify({
        ...fresh,
        source,
        today: longDay(model.today),
        overdue_total: gbp2(model.customers.ageing.overdue),
        overdue_count: list.length,
        invoices: list.slice(0, 25).map(({ d, days }) => ({ number: d.doc_number, customer: d.party_name, still_owed: gbp2(d.balance_pence), due: longDay(d.due_date), days_overdue: days })),
        ...(list.length > 25 ? { more: `${list.length - 25} more are on the Finance page (Customers).` } : {}),
        note: NOTE,
      });
    }
    case 'received': {
      const period = periodOf(input, model.today);
      if (!period) return 'Give the month as YYYY-MM, or from/to as YYYY-MM-DD.';
      const [payments, hapPays] = await Promise.all([deps.qboPayments(period.from, period.to).catch(() => null), deps.hapPayments(period.from, period.to).catch(() => null)]);
      const got = payments ? receivedIn(payments, period.from, period.to) : null;
      const pnl = model.pnl.monthly ? pnlForPeriod(model.pnl.monthly, period.from, period.to) : null;
      return JSON.stringify({
        ...fresh,
        source,
        period: period.label,
        received: got ? { amount: gbp2(got.total), payments: got.count, what: 'Customer payments recorded in QuickBooks with a date in the period (inc VAT).' } : null,
        sales_in_pnl: pnl && pnl.months ? { amount: gbp2(pnl.income), months: pnl.months, approximate: pnl.approximate, what: 'Income on the QuickBooks profit and loss report for the period (ex VAT, invoiced, not cash).', as_of: model.pnl.fetchedAt } : null,
        payments_recorded_in_hap: hapPays ? { amount: gbp2(hapPays.reduce((n, p) => n + p.amount_pence, 0)), count: hapPays.length, what: 'Payments recorded on HAP projects in the period. These overlap with the QuickBooks figure: never add the two.' } : null,
        ...(got && hapPays ? {} : { unavailable: `${[!got && 'received', !hapPays && 'payments_recorded_in_hap'].filter(Boolean).join(' and ')}: ${UNAVAILABLE}` }),
        note: `${NOTE} "Taken" means money received unless the user says sales.${got ? '' : ' The money received could not be read: say it is not available.'}`,
      });
    }
    case 'summary':
      return JSON.stringify({
        ...fresh,
        source,
        bank: gbp2(model.bank.total),
        owed_to_us: gbp2(model.customers.ageing.total),
        overdue_from_customers: gbp2(model.customers.ageing.overdue),
        owed_to_suppliers: gbp2(model.suppliers.ageing.total),
        supplier_bills_due_this_week: gbp2(model.suppliers.week.weekTotal),
        supplier_bills_overdue: gbp2(model.suppliers.week.overdueTotal),
        note: NOTE,
      });
  }
  return 'question must be customer_balance, overdue_invoices, received or summary.';
}

async function prepare(input: Input, me: Actor, actions: AssistantAction[], deps: FinanceDeps): Promise<string> {
  const kind = s(input.kind) as InvoiceKind;
  // Credit notes are a person's decision on the review screen, never Metis's.
  if (kind === 'credit_note') return 'Metis cannot issue a credit note. A Finance user makes one on the project’s Finance panel.';
  if (!['deposit', 'stage', 'final'].includes(kind)) return 'kind must be deposit, stage or final.';
  const query = s(input.project);
  if (!query) return 'Say which project (ref, customer or place).';
  const pick = pickProject(await deps.findProjects(query));
  if ('none' in pick) return `No project found for "${query}". Ask for the project ref or the customer’s name.`;
  if ('choices' in pick)
    return JSON.stringify({
      several: pick.choices.map((p) => ({ project_id: p.id, ref: p.project_ref, title: p.title, customer: p.customer_name, stage: p.stage })),
      note: 'Several projects match: ask the user which one, then call again with its project_id.',
    });
  const project = pick.one;

  const opts: CreateOpts = {};
  const issue = s(input.issue_date);
  if (issue) {
    if (!validYmd(issue)) return 'issue_date must be YYYY-MM-DD.';
    opts.issue_date = issue;
  }
  if (kind === 'stage') {
    const label = s(input.stage_label).slice(0, 120);
    const pct = typeof input.stage_percent === 'number' && Number.isFinite(input.stage_percent) ? input.stage_percent : null;
    const pounds = typeof input.stage_amount_pounds === 'number' && Number.isFinite(input.stage_amount_pounds) ? input.stage_amount_pounds : null;
    if (!label || (pct === null) === (pounds === null)) return 'A stage invoice needs the stage (what it is) and EITHER the percentage OR the amount the user gave. Ask the user; never work one out.';
    opts.stage = { label, ...(pct !== null ? { percent: pct } : { amount_pence: toPence(pounds) }) };
  }

  const r = await deps.createDraft(project.id, kind, opts, me.id);
  await deps.log('finance_invoice', r.ok ? r.value.id : project.id);
  if (!r.ok)
    return JSON.stringify({ saved: false, project: project.project_ref ?? project.title, reason: r.error, warnings: (r.warnings ?? []).map((w) => w.message), note: 'Tell the user why no draft was made, in these words. Do not work out an amount yourself.' });
  const row = r.value;
  actions.push(invoiceCard(row, project));
  return JSON.stringify({
    saved: true,
    status: 'draft',
    invoice_id: row.id,
    kind: row.kind,
    customer: project.customer_name,
    project: project.project_ref ?? project.title,
    net: gbp2(row.net_pence),
    vat: gbp2(row.vat_pence),
    total: gbp2(row.gross_pence),
    due: longDay(row.due_date),
    lines: row.lines.map((l) => ({ type: l.kind, description: l.description, net: gbp2(l.net_pence), vat_rate: `${l.vat_rate}%`, vat: gbp2(l.vat_pence) })),
    warnings: row.warnings.map((w) => ({ level: w.level, message: w.message })),
    note: `${NOTE} It is a DRAFT in HAP only: nothing has gone to QuickBooks or the customer. The user reviews it on the card's Review link; an admin clicks Push to QuickBooks there. Report every warning; "block" warnings stop the push until fixed.`,
  });
}

const CHASEABLE = new Set(['pushed', 'sent', 'part_paid']);

async function chaser(input: Input, me: Actor, actions: AssistantAction[], deps: FinanceDeps): Promise<string> {
  const ref = s(input.invoice);
  if (!ref) return 'Give the invoice number.';
  const channel = s(input.channel) === 'whatsapp' ? 'whatsapp' : 'email';
  const inv = await deps.findInvoice(ref);
  if (!inv) return `No invoice ${ref} raised from HAP was found. If it was made in QuickBooks directly, HAP cannot tie it to the customer’s contact details: offer to write a reminder with draft_email instead, with the user giving the figures.`;
  if (inv.kind === 'credit_note') return `${ref} is a credit note, not an invoice: there is nothing to chase.`;
  if (!CHASEABLE.has(inv.status)) return inv.status === 'paid' ? `Invoice ${ref} is paid: there is nothing to chase.` : `Invoice ${ref} is ${inv.status === 'draft' ? 'still a draft (not pushed or sent)' : inv.status}: there is nothing to chase.`;
  const today = londonDay(deps.now());
  if (!inv.due_date || inv.due_date >= today) return `Invoice ${ref} is not overdue (due ${longDay(inv.due_date)}). Ask the user if they still want a reminder; this tool only chases overdue invoices.`;
  // QuickBooks is the source of truth for what is still owed; HAP's own figure only when there is no synced copy at all.
  let qbo: QboInvoiceState | undefined;
  if (inv.qbo_invoice_id) {
    const states = await deps.qboInvoiceStates([inv.qbo_invoice_id]).catch(() => null);
    if (!states) return `HAP could not read the QuickBooks copy of invoice ${ref} just now, so no reminder was written. Try again shortly.`;
    qbo = states.get(inv.qbo_invoice_id);
    if (qbo && !qbo.active) return `Invoice ${ref} has been voided or deleted in QuickBooks: there is nothing to chase.`;
  }
  const owed = qbo ? qbo.balance_pence : Math.max(0, inv.gross_pence - inv.paid_pence);
  if (owed <= 0) return `Invoice ${ref} has nothing left to pay in the synced data.`;
  const contact = await deps.contactOf(inv.project_id);
  if (!contact) return 'The customer for this invoice was not found.';
  if (channel === 'email' && !contact.email) return 'This customer has no email address: offer a WhatsApp instead.';
  if (channel === 'whatsapp' && !toWaId(contact.phone)) return 'This customer has no mobile number: offer an email instead.';
  const number = inv.qbo_doc_number ?? ref;
  const text = chaserText({
    firstName: (contact.name ?? '').trim().split(/\s+/)[0] || null,
    invoice: number,
    owed_pence: owed,
    part_paid: owed < (inv.qbo_total_pence ?? inv.gross_pence),
    due_date: inv.due_date,
    signer: me.name.trim().split(/\s+/)[0] || 'The Heliaxis team',
    channel,
    extra: safeExtra(input.extra),
  });
  const id = await deps.saveDraft({ kind: channel, project_id: inv.project_id, enquiry_id: contact.enquiry_id, subject: text.subject, body: text.body, created_by: me.id });
  await deps.log('finance_chaser', inv.id);
  if (!id) return 'The draft could not be saved.';
  actions.push({ kind: 'draft', label: `${channel === 'email' ? 'Email' : 'WhatsApp'} draft: payment reminder, invoice ${number}, ${contact.name ?? ''}`.trim(), href: `/admin/assistant#draft-${id}` });
  return JSON.stringify({ saved: true, status: 'draft', invoice: number, still_owed: gbp2(owed), due: longDay(inv.due_date), note: 'Draft saved; nothing was sent. The user checks and sends it. Quote the amount exactly as written.' });
}
