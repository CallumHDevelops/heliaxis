import type { InvoiceKind, InvoiceLine, InvoiceRow, InvoiceStatus, InvoiceTotals, InvoiceWarning } from '@/lib/invoices/types';
import { toPence } from '@/lib/qbo/money';
import { gbp2 } from './format';

/**
 * The project Finance panel and the contact / organisation QuickBooks card: what they show, worked out from HAP's invoices
 * (crm_invoices) and the synced QuickBooks tables (qbo_docs). PURE: no database, no network, no clock of its own (today is passed
 * in), safe for client and server. Money is integer pence; nothing here converts to pounds.
 */

// ---------------------------------------------------------------------------------------------------------------------------
// Words for statuses and kinds (never colour alone)
// ---------------------------------------------------------------------------------------------------------------------------

export const STATUS_LABEL: Record<InvoiceStatus, string> = {
  draft: 'Draft',
  pushed: 'Pushed',
  sent: 'Sent',
  part_paid: 'Part paid',
  paid: 'Paid',
  void: 'Void',
};

export const KIND_LABEL: Record<InvoiceKind, string> = {
  deposit: 'Deposit',
  stage: 'Stage',
  final: 'Final',
  credit_note: 'Credit note',
};

/** The wording shown when QuickBooks' totals differ from HAP's (the brief's exact words). */
export const MISMATCH_TEXT = 'Totals mismatch — check before sending';

/** Whole days from `from` to `to` (both YYYY-MM-DD). */
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to.slice(0, 10)}T12:00:00Z`) - Date.parse(`${from.slice(0, 10)}T12:00:00Z`)) / 86_400_000);
}

const live = (i: Pick<InvoiceRow, 'status'>) => i.status !== 'draft' && i.status !== 'void';
const isCredit = (i: Pick<InvoiceRow, 'kind'>) => i.kind === 'credit_note';

/** What is still owed on one invoice (never below 0). Drafts, voids and credit notes owe nothing. */
export function owedOn(i: Pick<InvoiceRow, 'status' | 'kind' | 'gross_pence' | 'paid_pence'>): number {
  if (!live(i) || isCredit(i)) return 0;
  return Math.max(0, i.gross_pence - i.paid_pence);
}

/** Days past its due date, for an invoice that still has money owing; 0 when not overdue. */
export function overdueDaysOf(i: Pick<InvoiceRow, 'status' | 'kind' | 'gross_pence' | 'paid_pence' | 'due_date'>, today: string): number {
  if (!owedOn(i) || !i.due_date) return 0;
  return Math.max(0, daysBetween(i.due_date, today));
}

// ---------------------------------------------------------------------------------------------------------------------------
// The project summary
// ---------------------------------------------------------------------------------------------------------------------------

export type ProjectFinanceSummary = {
  /** Invoices issued (pushed or later, not void) less credit notes issued. */
  invoiced_pence: number;
  /** Money received against those invoices (credit notes applied in QuickBooks are not money received). */
  paid_pence: number;
  /** Still owed: invoiced − paid, never below 0. */
  outstanding_pence: number;
  /** Paid more than was invoiced (after credit notes): shown as "in credit", not as a negative balance. */
  in_credit_pence: number;
  /** The oldest overdue invoice's days past due; 0 when nothing is overdue. */
  overdue_days: number;
  /** What is overdue now, in pence. */
  overdue_pence: number;
  /** Drafts not yet in QuickBooks: not counted above. */
  drafts: { count: number; gross_pence: number };
  /** Invoices whose QuickBooks totals differ from HAP's. */
  mismatches: number;
};

type SummaryRow = Pick<InvoiceRow, 'kind' | 'status' | 'gross_pence' | 'paid_pence' | 'due_date' | 'totals_mismatch' | 'qbo_invoice_id'>;

/**
 * How much of a credit note has been applied to invoices in QuickBooks: its gross less the CreditMemo's open balance (synced in
 * qbo_docs), never below 0 or above the gross. Unknown balance (not synced yet) counts as nothing applied.
 */
export function appliedCredit(i: Pick<InvoiceRow, 'gross_pence' | 'qbo_invoice_id'>, creditBalances?: ReadonlyMap<string, number>): number {
  const bal = i.qbo_invoice_id ? creditBalances?.get(i.qbo_invoice_id) : undefined;
  if (bal === undefined || !Number.isFinite(bal)) return 0;
  return Math.min(Math.max(i.gross_pence - bal, 0), Math.max(i.gross_pence, 0));
}

/**
 * The panel's headline figures. Only invoices that are in QuickBooks count (pushed, sent, part paid, paid); drafts are shown apart
 * and voids are left out. Credit notes reduce what was invoiced. Payments are what QuickBooks reported against each invoice
 * (its total − balance), less any credit note applied to it there: applying a CreditMemo lowers the invoice's balance too, so
 * without this the same credit would be taken off once as a credit note and again as money received.
 * `creditBalances` maps a credit note's QuickBooks id to the CreditMemo's open (unapplied) balance in pence.
 */
export function summarise(invoices: SummaryRow[], today: string, creditBalances?: ReadonlyMap<string, number>): ProjectFinanceSummary {
  let charged = 0;
  let credited = 0;
  let applied = 0;
  let paid = 0;
  let overdueDays = 0;
  let overduePence = 0;
  let mismatches = 0;
  const drafts = { count: 0, gross_pence: 0 };
  for (const i of invoices) {
    if (i.status === 'draft') {
      drafts.count++;
      drafts.gross_pence += isCredit(i) ? -i.gross_pence : i.gross_pence;
      continue;
    }
    if (i.status === 'void') continue;
    if (i.totals_mismatch) mismatches++;
    if (isCredit(i)) {
      credited += i.gross_pence;
      applied += appliedCredit(i, creditBalances);
      continue;
    }
    charged += i.gross_pence;
    paid += i.paid_pence;
    const d = overdueDaysOf(i, today);
    if (d > 0) {
      overdueDays = Math.max(overdueDays, d);
      overduePence += owedOn(i);
    }
  }
  const invoiced = charged - credited;
  const received = Math.max(0, paid - applied);
  const balance = invoiced - received;
  return {
    invoiced_pence: invoiced,
    paid_pence: received,
    outstanding_pence: Math.max(0, balance),
    in_credit_pence: Math.max(0, -balance),
    overdue_days: overdueDays,
    overdue_pence: overduePence,
    drafts,
    mismatches,
  };
}

// ---------------------------------------------------------------------------------------------------------------------------
// One invoice, as the panel lists it
// ---------------------------------------------------------------------------------------------------------------------------

export type PanelInvoice = {
  id: string;
  kind: InvoiceKind;
  kind_label: string;
  status: InvoiceStatus;
  status_label: string;
  /** QuickBooks' DocNumber once pushed; null before. */
  number: string | null;
  title: string | null;
  stage_label: string | null;
  credit_for: string | null;
  issue_date: string | null;
  due_date: string | null;
  net_pence: number;
  vat_pence: number;
  gross_pence: number;
  paid_pence: number;
  owed_pence: number;
  overdue_days: number;
  totals_mismatch: boolean;
  /** HAP's and QuickBooks' figures, shown side by side when they differ. */
  qbo_total_pence: number | null;
  qbo_tax_pence: number | null;
  /** Where to open it in QuickBooks; null before the push. */
  qbo_url: string | null;
  lines: InvoiceLine[];
  totals: InvoiceTotals;
  warnings: InvoiceWarning[];
  /** Block-level warnings: Push is disabled and these say why. */
  blocks: string[];
  sent_at: string | null;
  pushed_at: string | null;
  can_edit: boolean;
  can_push: boolean;
  can_send: boolean;
  can_credit: boolean;
};

/** Net and VAT by VAT rate, as the quote shows them. Deductions count against their own rate. */
export function byRate(lines: Pick<InvoiceLine, 'vat_rate' | 'net_pence' | 'vat_pence'>[]): InvoiceTotals['by_rate'] {
  const m = new Map<number, { net_pence: number; vat_pence: number }>();
  for (const l of lines) {
    const r = m.get(l.vat_rate) ?? { net_pence: 0, vat_pence: 0 };
    m.set(l.vat_rate, { net_pence: r.net_pence + l.net_pence, vat_pence: r.vat_pence + l.vat_pence });
  }
  return [...m.entries()].sort((a, b) => b[0] - a[0]).map(([rate, v]) => ({ rate, ...v }));
}

/**
 * Where to open a pushed invoice or credit note in QuickBooks. `invoiceLink` is format.ts's qboLink for an Invoice; a credit
 * note is a CreditMemo, which opens on QuickBooks' creditmemo page with the same txnId.
 */
export function qboDocUrl(kind: InvoiceKind, invoiceUrl: string): string {
  return kind === 'credit_note' ? invoiceUrl.replace('/app/invoice?', '/app/creditmemo?') : invoiceUrl;
}

export function toPanelInvoice(r: InvoiceRow, today: string, link: (qboId: string) => string): PanelInvoice {
  const blocks = r.warnings.filter((w) => w.level === 'block').map((w) => w.message);
  const neverPushed = !r.qbo_invoice_id && !r.push_request_id;
  return {
    id: r.id,
    kind: r.kind,
    kind_label: KIND_LABEL[r.kind] ?? r.kind,
    status: r.status,
    status_label: STATUS_LABEL[r.status] ?? r.status,
    number: r.qbo_doc_number,
    title: r.title,
    stage_label: r.stage_label,
    credit_for: r.credit_for,
    issue_date: r.issue_date,
    due_date: r.due_date,
    net_pence: r.net_pence,
    vat_pence: r.vat_pence,
    gross_pence: r.gross_pence,
    paid_pence: r.paid_pence,
    owed_pence: owedOn(r),
    overdue_days: overdueDaysOf(r, today),
    totals_mismatch: r.totals_mismatch,
    qbo_total_pence: r.qbo_total_pence,
    qbo_tax_pence: r.qbo_tax_pence,
    qbo_url: r.qbo_invoice_id ? qboDocUrl(r.kind, link(r.qbo_invoice_id)) : null,
    lines: r.lines,
    totals: { net_pence: r.net_pence, vat_pence: r.vat_pence, gross_pence: r.gross_pence, by_rate: byRate(r.lines) },
    warnings: r.warnings,
    blocks,
    sent_at: r.sent_at,
    pushed_at: r.pushed_at,
    can_edit: r.status === 'draft' && neverPushed,
    // A push that was started but not confirmed may be retried (same requestid, never a second invoice); only blocks stop it.
    can_push: r.status === 'draft' && !r.qbo_invoice_id && blocks.length === 0,
    can_send: r.status === 'pushed' && !!r.qbo_invoice_id,
    can_credit: r.kind !== 'credit_note' && (r.status === 'sent' || r.status === 'part_paid' || r.status === 'paid'),
  };
}

// ---------------------------------------------------------------------------------------------------------------------------
// What a push will create (shown in the confirmation before anything is written to QuickBooks)
// ---------------------------------------------------------------------------------------------------------------------------

export type PushLink = { customerLinked: boolean; projectLinked: boolean };

/** The plain list the push confirmation shows: the customer and project records if they are new, then the invoice itself. */
export function pushPlan(inv: Pick<PanelInvoice, 'kind' | 'lines' | 'gross_pence'>, customer: { ref: string | null; name: string | null } | null, projectRef: string | null, link: PushLink): string[] {
  const who = customer?.name ? `${customer.ref ? `${customer.ref} · ` : ''}${customer.name}` : 'the customer';
  const out: string[] = [];
  if (!link.customerLinked) out.push(`A QuickBooks customer for ${who}, unless QuickBooks already has them (if there is more than one possible match you will be asked to choose).`);
  if (!link.projectLinked) {
    const name = [projectRef, customer?.name].filter(Boolean).join(' · ') || 'for this project';
    out.push(`A QuickBooks project (a sub-customer) ${name} under that customer, with the site address.`);
  }
  const what = inv.kind === 'credit_note' ? 'credit note' : 'invoice';
  const n = inv.lines.length;
  out.push(`One ${what} against the project with the ${n} line${n === 1 ? '' : 's'} below, total ${gbp2(inv.gross_pence)} including VAT.`);
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------------
// The panel's data (what GET /api/admin/finance/projects/<id>/finance returns)
// ---------------------------------------------------------------------------------------------------------------------------

export type ProjectFinanceData = {
  project: { id: string; ref: string | null; title: string | null };
  customer: { ref: string | null; name: string | null; email: string | null; kind: 'domestic' | 'business' | null } | null;
  today: string;
  summary: ProjectFinanceSummary;
  invoices: PanelInvoice[];
  /** Is the customer / project already in QuickBooks (qbo_entity_map)? */
  /** openPence: QuickBooks' open balance on the project sub-customer, open invoices less unapplied credit notes (may be negative). */
  qbo: PushLink & { connected: boolean; projectUrl: string | null; openPence: number | null };
  /** May this user push and send (admins)? Finance members can view and draft. */
  canPush: boolean;
};

// ---------------------------------------------------------------------------------------------------------------------------
// Form input (stage amounts, line prices): pounds typed → pence, with the one conversion function
// ---------------------------------------------------------------------------------------------------------------------------

/**
 * A typed amount in pounds ("1,250.50", "£300") → pence through `toPence` (the only conversion), or null when it is not a valid
 * amount. Negative amounts are refused unless `allowNegative`.
 */
export function parsePoundsInput(s: string, allowNegative = false): number | null {
  const t = String(s ?? '').replace(/[£,\s]/g, '');
  if (!/^-?\d+(\.\d{1,2})?$/.test(t)) return null;
  const p = toPence(t);
  if (!allowNegative && p < 0) return null;
  return p;
}

// ---------------------------------------------------------------------------------------------------------------------------
// The contact / organisation QuickBooks card
// ---------------------------------------------------------------------------------------------------------------------------

export type CardDoc = {
  qbo_id: string;
  doc_number: string | null;
  txn_date: string | null;
  due_date: string | null;
  total_pence: number | null;
  balance_pence: number | null;
  party_id: string | null;
  party_name: string | null;
  doc?: Record<string, unknown> | null;
};

export type CustomerCardInvoice = {
  qbo_id: string;
  number: string | null;
  party: string | null;
  date: string | null;
  due_date: string | null;
  total_pence: number;
  balance_pence: number;
  overdue_days: number;
  url: string;
};

export type CustomerCard = {
  /** The QuickBooks customers (not projects) this contact or organisation is linked to. */
  customers: { qbo_id: string; name: string | null; balance_pence: number; url: string }[];
  /** QuickBooks' balance, the customers with their projects. */
  balance_pence: number;
  overdue_pence: number;
  open: CustomerCardInvoice[];
  /** Open credit notes, not yet used. */
  credit_pence: number;
  linked: boolean;
};

/** QuickBooks' BalanceWithJobs (customer and its sub-customers) when present, else the customer's own Balance. */
function customerBalance(c: CardDoc): number {
  const bwj = c.doc?.BalanceWithJobs;
  if (typeof bwj === 'number' && Number.isFinite(bwj)) return toPence(bwj);
  return c.balance_pence ?? 0;
}

/**
 * The card for a contact or organisation: the linked QuickBooks customers and their balances, then every open invoice for
 * them or their project sub-customers, oldest due first. `customers` are the qbo_docs Customer rows of the linked customers;
 * `invoices` and `credits` are open Invoice / CreditMemo rows whose party is one of `partyIds` (the customers and their projects).
 */
export function customerCard(
  customers: CardDoc[],
  invoices: CardDoc[],
  credits: CardDoc[],
  partyIds: ReadonlySet<string>,
  today: string,
  link: (entity: 'Invoice' | 'Customer', id: string) => string,
): CustomerCard {
  const open = invoices
    .filter((d) => d.party_id && partyIds.has(d.party_id) && (d.balance_pence ?? 0) > 0)
    .map<CustomerCardInvoice>((d) => ({
      qbo_id: d.qbo_id,
      number: d.doc_number,
      party: d.party_name,
      date: d.txn_date,
      due_date: d.due_date,
      total_pence: d.total_pence ?? 0,
      balance_pence: d.balance_pence ?? 0,
      overdue_days: d.due_date ? Math.max(0, daysBetween(d.due_date, today)) : 0,
      url: link('Invoice', d.qbo_id),
    }))
    .sort((a, b) => (a.due_date ?? '9999').localeCompare(b.due_date ?? '9999') || (a.number ?? '').localeCompare(b.number ?? ''));
  const credit = credits.filter((d) => d.party_id && partyIds.has(d.party_id)).reduce((a, d) => a + Math.max(0, d.balance_pence ?? 0), 0);
  const cs = customers.map((c) => ({ qbo_id: c.qbo_id, name: c.party_name, balance_pence: customerBalance(c), url: link('Customer', c.qbo_id) }));
  return {
    customers: cs,
    // With a customer row from the sync, QuickBooks' own balance; without one (not synced yet), what the open documents add up to.
    balance_pence: cs.length ? cs.reduce((a, c) => a + c.balance_pence, 0) : open.reduce((a, i) => a + i.balance_pence, 0) - credit,
    overdue_pence: open.filter((i) => i.overdue_days > 0).reduce((a, i) => a + i.balance_pence, 0),
    open,
    credit_pence: credit,
    linked: cs.length > 0 || partyIds.size > 0,
  };
}

/** Sub-customer ids (projects) whose ParentRef is one of the given customers, from qbo_docs Customer rows. */
export function childCustomerIds(rows: CardDoc[], parents: ReadonlySet<string>): string[] {
  return rows.filter((r) => {
    const parent = (r.doc?.ParentRef as { value?: string } | undefined)?.value;
    return !!parent && parents.has(String(parent));
  }).map((r) => r.qbo_id);
}
