import 'server-only';
import { createAdminClient } from '@/lib/supabase/admin';
import { logActivity } from '@/lib/crm/server';
import { notify } from '@/lib/notify';
import { canAccess } from '@/lib/portals';
import { statusAfterPayment, type InvoiceRow, type InvoiceStatus } from '@/lib/invoices/types';
import { toPence } from './money';
import type { DocRow } from './docs';
import { logSync } from './store';

/**
 * Finance in: QuickBooks → HAP. QuickBooks is the source of truth for money, so an invoice's paid amount is QuickBooks'
 * TotalAmt − Balance, never a sum HAP works out. Each QuickBooks Payment applied to a HAP invoice becomes one crm_payments
 * row per invoice (unique on qbo_payment_id + invoice_id). A payment already typed into HAP by hand is linked, not
 * duplicated; if more than one HAP payment could be it, nothing is written and a person is asked to choose.
 *
 * planApplication is pure (tested); applyQboToInvoices loads, plans and writes. Nothing here writes to QuickBooks.
 */

export type HapInvoice = Pick<InvoiceRow, 'id' | 'project_id' | 'kind' | 'status' | 'gross_pence' | 'paid_pence' | 'qbo_invoice_id' | 'qbo_doc_number' | 'paid_at'>;
export type QboDoc = Pick<DocRow, 'qbo_id' | 'total_pence' | 'balance_pence' | 'active' | 'txn_date' | 'doc'>;
export type PaymentMethod = 'card' | 'bank_transfer' | 'other';
export type HapPayment = {
  id: string;
  project_id: string;
  kind: string;
  amount_pence: number;
  paid_on: string;
  method: string;
  reference: string | null;
  invoice_id: string | null;
  qbo_payment_id: string | null;
  source: string;
};
export type HapProject = { id: string; deposit_paid_at: string | null; deposit_ref: string | null };

export type ApplyInput = {
  invoices: HapInvoice[];
  /** QuickBooks invoices (qbo_docs, entity Invoice), by QuickBooks Id. */
  qboInvoices: Record<string, QboDoc>;
  /** QuickBooks payments (qbo_docs, entity Payment), active or not. */
  payments: QboDoc[];
  /** crm_payments rows of the projects concerned. */
  hapPayments: HapPayment[];
  projects: Record<string, HapProject>;
  now: string;
};

export type ReviewItem = {
  code:
    | 'ambiguous_manual_match'
    | 'manual_covers_several'
    | 'credit_applied'
    | 'split_line'
    | 'voided_in_quickbooks'
    | 'payment_deleted_in_quickbooks'
    | 'allocation_removed'
    | 'deposit_settled_by_credit';
  message: string;
  qbo_payment_id?: string;
  invoice_id?: string;
  candidates?: string[];
};

export type InvoiceUpdate = { id: string; status: InvoiceStatus; paid_pence: number; paid_at: string | null; was: { status: InvoiceStatus; paid_pence: number } };
export type PaymentInsert = {
  project_id: string;
  invoice_id: string;
  qbo_payment_id: string;
  kind: 'deposit' | 'stage' | 'final';
  amount_pence: number;
  paid_on: string;
  method: PaymentMethod;
  reference: string | null;
  source: 'quickbooks';
};
export type PaymentLink = { id: string; invoice_id: string; qbo_payment_id: string };
export type PaymentUpdate = { id: string; amount_pence: number; paid_on: string };
export type DepositPaid = { project_id: string; invoice_id: string; deposit_paid_at: string; deposit_ref: string | null; amount_pence: number };

export type Plan = {
  invoiceUpdates: InvoiceUpdate[];
  inserts: PaymentInsert[];
  links: PaymentLink[];
  updates: PaymentUpdate[];
  deposits: DepositPaid[];
  review: ReviewItem[];
  /** Money QuickBooks holds on a payment that is not applied to any invoice (an overpayment or a payment on account). Reported only. */
  unapplied: { qbo_payment_id: string; pence: number }[];
};

type Obj = Record<string, unknown>;
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : typeof v === 'number' ? String(v) : null);
const norm = (v: string | null) => (v ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
/** A date on its own, stored as midday UTC so it is the same day in London whatever the season. */
const dayToTime = (d: string) => `${d}T12:00:00.000Z`;

/** HAP's payment method from QuickBooks' PaymentMethodRef name. No method: a bank transfer (bank-feed matches carry none). */
export function methodFrom(name: string | null): PaymentMethod {
  if (!name) return 'bank_transfer';
  if (/card|visa|master|amex|debit|credit|stripe|square|sumup/i.test(name)) return 'card';
  if (/bank|bacs|transfer|faster|chaps|eft|standing|direct/i.test(name)) return 'bank_transfer';
  return 'other';
}

export type Allocation = { invoiceQboId: string; pence: number };
export type PaymentReading = {
  id: string;
  date: string | null;
  reference: string | null;
  method: PaymentMethod;
  unapplied: number;
  allocations: Allocation[];
  /** Credit-note money applied with this payment (Line[].Amount with LinkedTxn TxnType CreditMemo). */
  credit: number;
  /** Why this payment cannot be turned into HAP payment rows automatically (a credit applied with it, or a line split across invoices). */
  blocked: ReviewItem['code'] | null;
};

/** Reads a QuickBooks Payment: how much went to each invoice (Line[].Amount with LinkedTxn TxnType Invoice). Pure. */
export function readPayment(p: QboDoc): PaymentReading {
  const d = (p.doc ?? {}) as Obj;
  const lines = Array.isArray(d.Line) ? (d.Line as Obj[]) : [];
  const by = new Map<string, number>();
  let blocked: PaymentReading['blocked'] = null;
  let credit = 0;
  for (const line of lines) {
    const linked = Array.isArray(line?.LinkedTxn) ? (line.LinkedTxn as Obj[]) : [];
    const inv = linked.filter((t) => t?.TxnType === 'Invoice' && str(t.TxnId));
    if (linked.some((t) => t?.TxnType === 'CreditMemo')) {
      blocked = 'credit_applied';
      if (!inv.length) credit += Math.abs(toPence(line.Amount));
    }
    if (inv.length > 1) blocked = blocked ?? 'split_line';
    if (inv.length !== 1) continue;
    const id = str(inv[0].TxnId)!;
    by.set(id, (by.get(id) ?? 0) + toPence(line.Amount));
  }
  const ref = d.PaymentMethodRef as { name?: string } | undefined;
  return {
    id: p.qbo_id,
    date: p.txn_date ?? (typeof d.TxnDate === 'string' ? d.TxnDate.slice(0, 10) : null),
    reference: str(d.PaymentRefNum),
    method: methodFrom(str(ref?.name)),
    unapplied: Math.max(0, toPence(d.UnappliedAmt)),
    allocations: [...by].map(([invoiceQboId, pence]) => ({ invoiceQboId, pence })),
    credit,
    blocked,
  };
}

/** Manual HAP payments that could be this QuickBooks payment: same project, not linked yet, same amount and date, and the same reference when both have one. */
export function manualCandidates(rows: HapPayment[], projectId: string, invoiceId: string | null, pence: number, date: string, reference: string | null, used: Set<string>): HapPayment[] {
  return rows.filter(
    (r) =>
      r.project_id === projectId &&
      !r.qbo_payment_id &&
      !used.has(r.id) &&
      (!r.invoice_id || !invoiceId || r.invoice_id === invoiceId) &&
      Number(r.amount_pence) === pence &&
      String(r.paid_on).slice(0, 10) === date &&
      (!r.reference || !reference || norm(r.reference) === norm(reference)),
  );
}

const PAYABLE = new Set(['deposit', 'stage', 'final']);

/** Works out every change, without writing anything. Pure. */
export function planApplication(input: ApplyInput): Plan {
  const plan: Plan = { invoiceUpdates: [], inserts: [], links: [], updates: [], deposits: [], review: [], unapplied: [] };
  const byQboId = new Map<string, HapInvoice>();
  for (const inv of input.invoices) if (inv.qbo_invoice_id && PAYABLE.has(inv.kind)) byQboId.set(inv.qbo_invoice_id, inv);
  const live = (inv: HapInvoice) => inv.status !== 'draft' && inv.status !== 'void';

  const readings = input.payments.filter((p) => p.active).map(readPayment);
  const linkedTo = (qboInvoiceId: string) => readings.filter((r) => r.allocations.some((a) => a.invoiceQboId === qboInvoiceId && a.pence > 0));

  // 1. Each invoice: paid = QuickBooks total − balance; its status follows.
  for (const inv of byQboId.values()) {
    if (!live(inv)) continue;
    const q = input.qboInvoices[inv.qbo_invoice_id!];
    if (!q) continue; // not synced yet
    if (!q.active) {
      plan.review.push({ code: 'voided_in_quickbooks', message: `Invoice ${inv.qbo_doc_number ?? inv.qbo_invoice_id} is voided or deleted in QuickBooks but not in HAP.`, invoice_id: inv.id });
      continue;
    }
    const total = q.total_pence ?? inv.gross_pence;
    const balance = q.balance_pence ?? total;
    const paid = Math.min(Math.max(total - balance, 0), Math.max(total, 0));
    const status = statusAfterPayment(total, paid, inv.status);
    const dates = linkedTo(inv.qbo_invoice_id!).map((r) => r.date).filter((d): d is string => !!d).sort();
    const paidAt = status === 'paid' ? (inv.status === 'paid' && inv.paid_at ? inv.paid_at : dates.length ? dayToTime(dates[dates.length - 1]) : input.now) : null;
    if (status !== inv.status || paid !== Number(inv.paid_pence) || paidAt !== inv.paid_at) {
      plan.invoiceUpdates.push({ id: inv.id, status, paid_pence: paid, paid_at: paidAt, was: { status: inv.status, paid_pence: Number(inv.paid_pence) } });
    }
    const project = input.projects[inv.project_id];
    if (inv.kind === 'deposit' && status === 'paid' && project && !project.deposit_paid_at) {
      // QuickBooks' balance also falls when a credit note is applied, so a deposit cleared with a credit is not
      // necessarily money received: it is never marked paid automatically (no deposit date, no "Deposit paid" notice).
      const credited = linkedTo(inv.qbo_invoice_id!).filter((r) => r.blocked === 'credit_applied');
      if (credited.length) {
        plan.review.push({
          code: 'deposit_settled_by_credit',
          message: `Deposit invoice ${inv.qbo_doc_number ?? inv.qbo_invoice_id} is cleared in QuickBooks with a credit note applied: check whether the deposit was paid and mark it by hand.`,
          invoice_id: inv.id,
          qbo_payment_id: credited[0].id,
        });
        continue;
      }
      const last = linkedTo(inv.qbo_invoice_id!).filter((r) => r.date).sort((a, b) => (a.date! < b.date! ? -1 : 1)).pop();
      plan.deposits.push({
        project_id: inv.project_id,
        invoice_id: inv.id,
        deposit_paid_at: paidAt!,
        deposit_ref: project.deposit_ref ? null : (last?.reference ?? (last ? `QuickBooks payment ${last.id}` : `QuickBooks invoice ${inv.qbo_doc_number ?? inv.qbo_invoice_id}`)),
        amount_pence: paid,
      });
    }
  }

  // 2. Each QuickBooks payment applied to a live HAP invoice: one crm_payments row per invoice, linked or inserted.
  const used = new Set<string>();
  for (const r of readings) {
    // A HAP row made from (or linked to) this payment for an invoice the payment no longer pays (moved to another
    // invoice, or left unapplied in QuickBooks): kept, so nothing is lost, but reported so it is not counted twice.
    const now = new Set(r.allocations.filter((a) => a.pence > 0).map((a) => a.invoiceQboId));
    for (const h of input.hapPayments) {
      if (h.qbo_payment_id !== r.id) continue;
      const inv = h.invoice_id ? input.invoices.find((i) => i.id === h.invoice_id) : undefined;
      if (inv?.qbo_invoice_id && now.has(inv.qbo_invoice_id)) continue;
      if (!inv && h.invoice_id) continue; // its invoice was not loaded: nothing to compare with
      plan.review.push({
        code: 'allocation_removed',
        message: `QuickBooks payment ${r.id} no longer pays invoice ${inv?.qbo_doc_number ?? inv?.qbo_invoice_id ?? '(none)'}; the HAP payment of £${(Number(h.amount_pence) / 100).toFixed(2)} recorded against it is kept: correct or remove it by hand.`,
        qbo_payment_id: r.id,
        invoice_id: h.invoice_id ?? undefined,
        candidates: [h.id],
      });
    }

    const targets = r.allocations
      .map((a) => ({ inv: byQboId.get(a.invoiceQboId), pence: a.pence }))
      .filter((t): t is { inv: HapInvoice; pence: number } => !!t.inv && live(t.inv) && t.pence > 0);
    if (!targets.length) continue;
    if (r.unapplied > 0) plan.unapplied.push({ qbo_payment_id: r.id, pence: r.unapplied });
    if (r.blocked) {
      plan.review.push({
        code: r.blocked,
        message: r.blocked === 'credit_applied' ? `QuickBooks payment ${r.id} also applies a credit note: record it by hand.` : `QuickBooks payment ${r.id} has a line split across invoices: record it by hand.`,
        qbo_payment_id: r.id,
      });
      continue;
    }
    if (!r.date) continue;

    const existing = (invId: string) => input.hapPayments.find((h) => h.qbo_payment_id === r.id && h.invoice_id === invId);
    // One payment across several invoices, already typed into HAP as one payment of the whole amount: a person decides.
    if (targets.length > 1 && targets.every((t) => !existing(t.inv.id))) {
      const whole = targets.reduce((s, t) => s + t.pence, 0);
      const projectsHit = [...new Set(targets.map((t) => t.inv.project_id))];
      const matches = projectsHit.flatMap((pid) => manualCandidates(input.hapPayments, pid, null, whole, r.date!, r.reference, used));
      if (matches.length) {
        plan.review.push({ code: 'manual_covers_several', message: `QuickBooks payment ${r.id} covers ${targets.length} invoices and matches a payment already recorded in HAP as one amount.`, qbo_payment_id: r.id, candidates: matches.map((m) => m.id) });
        continue;
      }
    }

    for (const t of targets) {
      const have = existing(t.inv.id);
      if (have) {
        if (Number(have.amount_pence) !== t.pence || String(have.paid_on).slice(0, 10) !== r.date) plan.updates.push({ id: have.id, amount_pence: t.pence, paid_on: r.date });
        continue;
      }
      const c = manualCandidates(input.hapPayments, t.inv.project_id, t.inv.id, t.pence, r.date, r.reference, used);
      if (c.length === 1) {
        used.add(c[0].id);
        plan.links.push({ id: c[0].id, invoice_id: t.inv.id, qbo_payment_id: r.id });
      } else if (c.length > 1) {
        plan.review.push({ code: 'ambiguous_manual_match', message: `QuickBooks payment ${r.id} could be any of ${c.length} payments already recorded in HAP: choose one.`, qbo_payment_id: r.id, invoice_id: t.inv.id, candidates: c.map((x) => x.id) });
      } else {
        plan.inserts.push({
          project_id: t.inv.project_id,
          invoice_id: t.inv.id,
          qbo_payment_id: r.id,
          kind: t.inv.kind as PaymentInsert['kind'],
          amount_pence: t.pence,
          paid_on: r.date,
          method: r.method,
          reference: r.reference,
          source: 'quickbooks',
        });
      }
    }
  }

  // 3. A HAP payment linked to a QuickBooks payment that has since been deleted: kept, and reported.
  const gone = new Set(input.payments.filter((p) => !p.active).map((p) => p.qbo_id));
  for (const h of input.hapPayments) {
    if (h.qbo_payment_id && gone.has(h.qbo_payment_id)) {
      plan.review.push({ code: 'payment_deleted_in_quickbooks', message: `QuickBooks payment ${h.qbo_payment_id} was deleted; the HAP payment linked to it is kept.`, qbo_payment_id: h.qbo_payment_id, invoice_id: h.invoice_id ?? undefined });
    }
  }
  return plan;
}

export type ApplySummary = {
  invoicesChecked: number;
  invoicesUpdated: number;
  nowPaid: number;
  nowPartPaid: number;
  paymentsInserted: number;
  paymentsLinked: number;
  paymentsUpdated: number;
  depositsMarked: number;
  /** Database writes that failed (each is left as it was, and the next run tries again). */
  writesFailed: number;
  unapplied: Plan['unapplied'];
  review: ReviewItem[];
};

/** What was actually written: the summary counts these, never the plan. */
export type WriteResult = {
  /** Ids of the crm_invoices rows actually updated. */
  invoicesUpdated: string[];
  inserted: number;
  linked: number;
  updated: number;
  depositsMarked: DepositPaid[];
  failed: number;
};

/** Which QuickBooks invoices a set of changed records touches (the invoices themselves, and those a payment is applied to). Pure. */
export function invoiceScope(docs: DocRow[]): string[] {
  const ids = new Set<string>();
  for (const d of docs) {
    if (d.entity === 'Invoice') ids.add(d.qbo_id);
    if (d.entity === 'Payment') for (const a of readPayment(d).allocations) ids.add(a.invoiceQboId);
  }
  return [...ids];
}

/** The QuickBooks payments among a set of changed records. Pure. */
export const paymentScope = (docs: DocRow[]) => [...new Set(docs.filter((d) => d.entity === 'Payment').map((d) => d.qbo_id))];

export type ApplyDeps = {
  /**
   * With a scope: the HAP invoices with those QuickBooks ids, plus the HAP invoices that already have a row linked to
   * one of `qboPaymentIds` (so a payment moved off an invoice is still seen). Without: every pushed invoice.
   */
  load: (qboInvoiceIds: string[] | null, qboPaymentIds: string[]) => Promise<Omit<ApplyInput, 'now'>>;
  write: (plan: Plan) => Promise<WriteResult>;
  afterDepositPaid: (d: DepositPaid) => Promise<void>;
  /** An invoice just became paid: its receipt is made and published to the customer's portal (src/lib/invoices/receipt.ts). */
  afterInvoicePaid?: (invoiceId: string) => Promise<unknown>;
  /** An invoice is no longer paid (a payment deleted or moved): its receipt leaves the customer's portal. */
  afterInvoiceUnpaid?: (invoiceId: string) => Promise<unknown>;
  log: (summary: ApplySummary) => Promise<void>;
  now: () => Date;
};

/**
 * Applies QuickBooks invoices and payments to HAP's invoices. With `docs` (records just read from QuickBooks), only the
 * invoices they touch are looked at, and those records are used as the freshest copy; without, every pushed invoice is.
 */
export async function applyQboToInvoices(docs?: DocRow[], deps: ApplyDeps = dbDeps): Promise<ApplySummary> {
  const scope = docs ? invoiceScope(docs) : null;
  const paymentIds = docs ? paymentScope(docs) : [];
  const empty: ApplySummary = { invoicesChecked: 0, invoicesUpdated: 0, nowPaid: 0, nowPartPaid: 0, paymentsInserted: 0, paymentsLinked: 0, paymentsUpdated: 0, depositsMarked: 0, writesFailed: 0, unapplied: [], review: [] };
  if (scope && !scope.length && !paymentIds.length) return empty;
  const loaded = await deps.load(scope, paymentIds);
  // Records just read from QuickBooks win over what was stored.
  const qboInvoices = { ...loaded.qboInvoices };
  const payments = new Map(loaded.payments.map((p) => [p.qbo_id, p]));
  for (const d of docs ?? []) {
    if (d.entity === 'Invoice') qboInvoices[d.qbo_id] = d;
    if (d.entity === 'Payment') payments.set(d.qbo_id, d);
  }
  const plan = planApplication({ ...loaded, qboInvoices, payments: [...payments.values()], now: deps.now().toISOString() });
  const written = await deps.write(plan);
  for (const d of written.depositsMarked) await deps.afterDepositPaid(d).catch(() => null);
  const done = new Set(written.invoicesUpdated);
  const updated = plan.invoiceUpdates.filter((u) => done.has(u.id));
  for (const u of updated) if (u.status === 'paid' && u.was.status !== 'paid') await deps.afterInvoicePaid?.(u.id).catch(() => null);
  for (const u of updated) if (u.was.status === 'paid' && u.status !== 'paid') await deps.afterInvoiceUnpaid?.(u.id).catch(() => null);
  const summary: ApplySummary = {
    invoicesChecked: loaded.invoices.length,
    invoicesUpdated: updated.length,
    nowPaid: updated.filter((u) => u.status === 'paid' && u.was.status !== 'paid').length,
    nowPartPaid: updated.filter((u) => u.status === 'part_paid' && u.was.status !== 'part_paid').length,
    paymentsInserted: written.inserted,
    paymentsLinked: written.linked,
    paymentsUpdated: written.updated,
    depositsMarked: written.depositsMarked.length,
    writesFailed: written.failed,
    unapplied: plan.unapplied,
    review: plan.review,
  };
  await deps.log(summary).catch(() => null);
  return summary;
}

// ---- the database side ----

const db = () => createAdminClient();
const PAGE = 1000;

async function all<T>(q: (from: number, to: number) => PromiseLike<{ data: unknown; error: unknown }>): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await q(from, from + PAGE - 1);
    if (error) throw new Error('Reading payments data failed');
    const rows = (data ?? []) as T[];
    out.push(...rows);
    if (rows.length < PAGE) return out;
  }
}

const chunks = <T,>(xs: T[], n = 200) => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n));

const DOC_COLS = 'qbo_id, total_pence, balance_pence, active, txn_date, doc';

type LoadedInvoice = HapInvoice & { issue_date: string | null; pushed_at: string | null };
const INVOICE_COLS = 'id, project_id, kind, status, gross_pence, paid_pence, qbo_invoice_id, qbo_doc_number, paid_at, issue_date, pushed_at';

const dbDeps: ApplyDeps = {
  async load(scope, qboPaymentIds) {
    let invoices: LoadedInvoice[] = [];
    const read = async (q: PromiseLike<{ data: unknown; error: unknown }>) => {
      const { data, error } = await q;
      if (error) throw new Error('Reading payments data failed');
      return (data ?? []) as LoadedInvoice[];
    };
    if (scope) {
      for (const c of chunks(scope)) invoices.push(...(await read(db().from('crm_invoices').select(INVOICE_COLS).in('qbo_invoice_id', c))));
      // Invoices a changed payment used to pay (it may since have moved to another invoice, or been left unapplied).
      const linkedInvoiceIds = new Set<string>();
      for (const c of chunks(qboPaymentIds)) {
        const { data, error } = await db().from('crm_payments').select('invoice_id').in('qbo_payment_id', c);
        if (error) throw new Error('Reading HAP payments failed');
        for (const r of (data ?? []) as { invoice_id: string | null }[]) if (r.invoice_id) linkedInvoiceIds.add(r.invoice_id);
      }
      const have = new Set(invoices.map((i) => i.id));
      const missing = [...linkedInvoiceIds].filter((id) => !have.has(id));
      for (const c of chunks(missing)) invoices.push(...(await read(db().from('crm_invoices').select(INVOICE_COLS).in('id', c).not('qbo_invoice_id', 'is', null))));
    } else {
      invoices = await all((a, b) => db().from('crm_invoices').select(INVOICE_COLS).not('qbo_invoice_id', 'is', null).order('id').range(a, b));
    }
    invoices = invoices.filter((i) => i.kind !== 'credit_note');
    if (!invoices.length) return { invoices: [], qboInvoices: {}, payments: [], hapPayments: [], projects: {} };

    const qboIds = invoices.map((i) => i.qbo_invoice_id!);
    const qboInvoices: Record<string, QboDoc> = {};
    for (const c of chunks(qboIds)) {
      const { data, error } = await db().from('qbo_docs').select(DOC_COLS).eq('entity', 'Invoice').in('qbo_id', c);
      if (error) throw new Error('Reading QuickBooks invoices failed');
      for (const d of (data ?? []) as QboDoc[]) qboInvoices[d.qbo_id] = d;
    }

    const projectIds = [...new Set(invoices.map((i) => i.project_id))];
    const hapPayments: HapPayment[] = [];
    const projects: Record<string, HapProject> = {};
    for (const c of chunks(projectIds)) {
      const { data: pays, error } = await db().from('crm_payments').select('id, project_id, kind, amount_pence, paid_on, method, reference, invoice_id, qbo_payment_id, source').in('project_id', c);
      if (error) throw new Error('Reading HAP payments failed');
      hapPayments.push(...((pays ?? []) as HapPayment[]));
      const { data: ps, error: pe } = await db().from('crm_projects').select('id, deposit_paid_at, deposit_ref').in('id', c);
      if (pe) throw new Error('Reading projects failed');
      for (const p of (ps ?? []) as HapProject[]) projects[p.id] = p;
    }

    // Payments can only be dated after the invoice: look back from the earliest invoice, with a margin for back-dated entries.
    const earliest = invoices.map((i) => (i.issue_date ?? i.pushed_at ?? '').slice(0, 10)).filter(Boolean).sort()[0];
    const since = earliest ? new Date(Date.parse(earliest) - 90 * 86_400_000).toISOString().slice(0, 10) : '2000-01-01';
    const wanted = new Set(qboIds);
    // Also every payment a HAP row is linked to, so one moved off a HAP invoice is still compared with its rows.
    const linked = new Set(hapPayments.map((h) => h.qbo_payment_id).filter((x): x is string => !!x));
    const payments = (await all<QboDoc>((a, b) => db().from('qbo_docs').select(DOC_COLS).eq('entity', 'Payment').gte('txn_date', since).order('qbo_id').range(a, b))).filter(
      (p) => !p.active || linked.has(p.qbo_id) || readPayment(p).allocations.some((x) => wanted.has(x.invoiceQboId)),
    );
    return { invoices, qboInvoices, payments, hapPayments, projects };
  },

  async write(plan) {
    const now = new Date().toISOString();
    const out: WriteResult = { invoicesUpdated: [], inserted: 0, linked: 0, updated: 0, depositsMarked: [], failed: 0 };
    // supabase-js returns errors rather than throwing: each write is checked, and only rows actually changed are counted.
    for (const u of plan.invoiceUpdates) {
      // Guarded on the status it was planned from, so a draft or a void (or a concurrent change) is never overwritten.
      const { data, error } = await db().from('crm_invoices').update({ status: u.status, paid_pence: u.paid_pence, paid_at: u.paid_at, updated_at: now }).eq('id', u.id).eq('status', u.was.status).not('status', 'in', '(draft,void)').select('id');
      if (error) out.failed++;
      else if (data?.length) out.invoicesUpdated.push(u.id);
    }
    for (const ins of plan.inserts) {
      const { error } = await db().from('crm_payments').insert(ins);
      if (!error) out.inserted++;
      else if ((error as { code?: string }).code !== '23505') out.failed++; // 23505: already recorded (a concurrent run)
    }
    for (const l of plan.links) {
      const { data, error } = await db().from('crm_payments').update({ invoice_id: l.invoice_id, qbo_payment_id: l.qbo_payment_id, source: 'quickbooks' }).eq('id', l.id).is('qbo_payment_id', null).select('id');
      if (error) out.failed++;
      else if (data?.length) out.linked++;
    }
    for (const u of plan.updates) {
      const { data, error } = await db().from('crm_payments').update({ amount_pence: u.amount_pence, paid_on: u.paid_on }).eq('id', u.id).select('id');
      if (error) out.failed++;
      else if (data?.length) out.updated++;
    }
    for (const d of plan.deposits) {
      // Only if still empty: a deposit already marked paid (by card, or by hand) is never changed.
      const { data, error } = await db().from('crm_projects').update({ deposit_paid_at: d.deposit_paid_at }).eq('id', d.project_id).is('deposit_paid_at', null).select('id');
      if (error) {
        out.failed++;
        continue;
      }
      if (!data?.length) continue;
      if (d.deposit_ref) {
        const { error: re } = await db().from('crm_projects').update({ deposit_ref: d.deposit_ref }).eq('id', d.project_id).is('deposit_ref', null);
        if (re) out.failed++;
      }
      out.depositsMarked.push(d);
    }
    return out;
  },

  /**
   * What HAP already does when a deposit is paid (the Stripe webhook): a note on the job and a notification to the CRM team.
   * The Stripe route also messages the customer (autoAskPin); that is not done here, because nothing goes to a customer
   * without a Send click (see open question in the hand-over).
   */
  async afterDepositPaid(d) {
    const { data: p } = await db().from('crm_projects').select('id, enquiry_id, title').eq('id', d.project_id).maybeSingle();
    if (!p) return;
    const pounds = (d.amount_pence / 100).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    await logActivity({ enquiryId: String(p.enquiry_id), projectId: d.project_id, kind: 'system', body: `Deposit of £${pounds} paid (recorded in QuickBooks)` }).catch(() => null);
    const { data: people } = await db().from('profiles').select('*').eq('status', 'approved');
    await Promise.all(
      (people ?? [])
        .filter((x) => canAccess(x, 'crm'))
        .map((x) => notify({ userId: x.id, kind: 'crm_deposit', title: `Deposit paid: ${p.title}`, body: `£${pounds}, from QuickBooks`, href: `/admin/crm/${p.id}` }).catch(() => null)),
    );
  },

  async log(s) {
    const busy = s.invoicesUpdated + s.paymentsInserted + s.paymentsLinked + s.paymentsUpdated + s.depositsMarked + s.review.length + s.writesFailed;
    if (!busy) return;
    const text = `invoices ${s.invoicesUpdated}, paid ${s.nowPaid}, part ${s.nowPartPaid}, payments +${s.paymentsInserted} linked ${s.paymentsLinked} changed ${s.paymentsUpdated}, deposits ${s.depositsMarked}, to review ${s.review.length}, writes failed ${s.writesFailed}`;
    await logSync({ direction: 'pull', entity: 'payments-apply', callClass: 'Auth', status: s.review.length || s.writesFailed ? 'error' : 'ok', error: text });
  },

  afterInvoicePaid: (id) => import('@/lib/invoices/receipt').then((m) => m.receiptAfterPaid(id)),
  afterInvoiceUnpaid: (id) => import('@/lib/invoices/receipt').then((m) => m.withdrawReceipt(id)),

  now: () => new Date(),
};
