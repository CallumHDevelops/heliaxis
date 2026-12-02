import 'server-only';
import { createAdminClient } from '@/lib/supabase/admin';
import { longDate, newDocument } from '@/lib/documents/pdf-kit';
import { saveGenerated } from '@/lib/documents/store';
import { coverDocumentNotices } from '@/lib/crm/portal-notify';
import { HELIAXIS_COMPANY, HELIAXIS_PARTY } from '@/lib/subcontractors/agreement';
import { money } from '@/lib/quotes/types';
import { toInvoiceRow } from '@/lib/qbo/push';
import { logSync } from '@/lib/qbo/store';
import { fixedDate, sha256Hex } from './pdf';
import { loadPublishContext, type PublishContext, type PublishDeps } from './publish';
import type { InvoiceRow } from './types';

/**
 * The receipt for a paid invoice (brief: "When an invoice is paid … add a receipt to the portal"). Called by the payments
 * sync (src/lib/qbo/payments-apply.ts) when an invoice becomes paid. The total is QuickBooks' (read back at the push).
 * The money received is the payments recorded against the invoice (crm_payments linked to it, each from a QuickBooks
 * payment or typed in by hand and linked), never QuickBooks' "total − balance": that balance also falls when a credit note
 * is applied, which is not money received. So a receipt is made only when those payments cover the total; otherwise (a
 * credit note applied, a payment split across invoices or waiting for a person to match it) it is held and the sync log
 * says why, for a person to check.
 * When the invoice stops being paid (a QuickBooks payment deleted or moved), its receipt is withdrawn from the portal
 * (withdrawReceipt): archived, kept in HAP. Stored as crm_documents category 'receipt' on the project, visible in the
 * customer's portal; the portal notice follows the customer's notices setting. Nothing is emailed.
 * Deterministic and safe to run again: the same payment gives the same bytes, and the stored receipt is reused.
 */

export const receiptDocKey = (invoiceId: string) => `RECEIPT-${invoiceId}`;

export type ReceiptPayment = { paid_on: string; amount_pence: number; method: string | null; reference: string | null };

export type ReceiptFacts = {
  docNumber: string;
  projectRef: string;
  customerRef: string | null;
  quoteNumber: string | null;
  receivedFrom: string;
  site: string | null;
  /** YYYY-MM-DD: the day the invoice was paid in full. */
  paidOn: string;
  totalPence: number;
  /** The payments listed, added up: what was received. */
  paidPence: number;
  payments: ReceiptPayment[];
};

const METHOD: Record<string, string> = { card: 'Card', bank_transfer: 'Bank transfer', other: 'Other' };

/** YYYY-MM-DD in London for a stored time. */
export const londonDay = (iso: string) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso));

/** The receipt's facts from a paid invoice. Pure. */
export function receiptFacts(inv: InvoiceRow, ctx: PublishContext, payments: ReceiptPayment[]): { facts: ReceiptFacts } | { refused: string } {
  if (inv.kind === 'credit_note') return { refused: 'A credit note has no receipt.' };
  if (inv.status !== 'paid' || !inv.paid_at) return { refused: 'The invoice is not paid.' };
  if (!inv.qbo_doc_number || inv.qbo_total_pence == null) return { refused: 'The invoice has no number or total from QuickBooks.' };
  if (!ctx.projectRef) return { refused: 'The project has no reference.' };
  const received = payments.reduce((a, p) => a + (Number(p.amount_pence) || 0), 0);
  if (received < inv.qbo_total_pence) {
    return {
      refused: `Receipt held: the payments recorded against invoice ${inv.qbo_doc_number} come to ${money(received)} of ${money(inv.qbo_total_pence)}. QuickBooks shows it cleared, perhaps with a credit note or a payment not yet matched in HAP: check it before a receipt is issued.`,
    };
  }
  return {
    facts: {
      docNumber: inv.qbo_doc_number,
      projectRef: ctx.projectRef,
      customerRef: ctx.customerRef,
      quoteNumber: ctx.quoteNumber,
      receivedFrom: ctx.billTo.name,
      site: ctx.site,
      paidOn: londonDay(inv.paid_at),
      totalPence: inv.qbo_total_pence,
      paidPence: received,
      payments: [...payments].sort((a, b) => a.paid_on.localeCompare(b.paid_on) || a.amount_pence - b.amount_pence),
    },
  };
}

export const receiptFileName = (f: Pick<ReceiptFacts, 'projectRef' | 'docNumber'>) => `${f.projectRef} Receipt for invoice ${f.docNumber}.pdf`.replace(/[\\/:*?"<>|]+/g, '-');

export async function receiptPdf(f: ReceiptFacts): Promise<Uint8Array> {
  const label = `Receipt ${f.docNumber}`;
  const kit = await newDocument({ code: label, label, title: 'Payment receipt', jobRef: f.projectRef, issued: f.paidOn, accreditations: true });
  kit.doc.setCreationDate(fixedDate(f.paidOn));
  kit.doc.setModificationDate(fixedDate(f.paidOn));
  kit.header({ meta: [['Invoice', f.docNumber], ['Paid', longDate(f.paidOn)]] });
  kit.idGrid([
    ['Received from', f.receivedFrom],
    ['Customer ID', f.customerRef],
    ['Project', f.projectRef],
    ['Site', f.site],
    ['Invoice', f.docNumber],
    ['Quote', f.quoteNumber],
    ['From', `${HELIAXIS_COMPANY.tradingName} · ${HELIAXIS_COMPANY.phone} · ${HELIAXIS_COMPANY.email}`],
    ['VAT number', HELIAXIS_PARTY.vatNumber],
  ]);
  kit.section('Payment received', { keep: 120 });
  kit.rows([
    { label: `Invoice ${f.docNumber} total`, value: money(f.totalPence) },
    { label: 'Paid', value: money(f.paidPence), strong: true },
    { label: 'Left to pay on this invoice', value: money(Math.max(0, f.totalPence - f.paidPence)) },
    { label: 'Paid in full on', value: longDate(f.paidOn) },
  ]);
  kit.note('Thank you. The payments we received for this invoice follow.');

  kit.newPage({ continued: true });
  kit.section('Payments');
  if (f.payments.length) {
    kit.grid({
      columns: ['Date', 'Method', 'Reference', 'Amount'],
      widths: [1.6, 1.6, 3, 1.6],
      rows: f.payments.map((p) => [longDate(p.paid_on.slice(0, 10)), METHOD[p.method ?? ''] ?? 'Payment', p.reference ?? '', money(p.amount_pence)]),
    });
  } else kit.note('The individual payments are recorded in our accounts against this invoice.');
  kit.section('Questions', { keep: 60 });
  kit.paragraph(`Call us on ${HELIAXIS_COMPANY.phone} or email ${HELIAXIS_COMPANY.email}, quoting ${f.projectRef}.`);
  return kit.save();
}

export type ReceiptDeps = Pick<PublishDeps, 'saveDocument' | 'coverNotices'> & {
  load(invoiceId: string): Promise<{ invoice: InvoiceRow; ctx: PublishContext; noticesOn: boolean; payments: ReceiptPayment[] } | null>;
};

export type ReceiptOutcome = { status: 'published'; documentId: string; sha256: string; newVersion: boolean } | { status: 'refused'; message: string };

export async function publishReceipt(invoiceId: string, deps: ReceiptDeps = dbReceiptDeps()): Promise<ReceiptOutcome> {
  const loaded = await deps.load(invoiceId);
  if (!loaded) return { status: 'refused', message: 'Invoice not found.' };
  const made = receiptFacts(loaded.invoice, loaded.ctx, loaded.payments);
  if ('refused' in made) return { status: 'refused', message: made.refused };
  const bytes = await receiptPdf(made.facts);
  const sha = sha256Hex(bytes);
  const saved = await deps.saveDocument(loaded.invoice.project_id, {
    key: receiptDocKey(invoiceId),
    name: receiptFileName(made.facts),
    bytes,
    inputs: { sha256: sha },
    category: 'receipt',
    release: 'now',
    visible: true,
    force: true,
    by: null,
  });
  if (saved.status === 'saved' && !loaded.noticesOn) await deps.coverNotices([saved.doc.id]).catch(() => null);
  return { status: 'published', documentId: saved.doc.id, sha256: sha, newVersion: saved.status === 'saved' };
}

/**
 * For the payments sync, when an invoice has just become paid: publish its receipt, and if it is held or fails, say why in
 * the QuickBooks sync log (the review list staff already read). Never throws.
 */
export async function receiptAfterPaid(invoiceId: string, deps?: ReceiptDeps, log: (e: Parameters<typeof logSync>[0]) => Promise<unknown> = logSync): Promise<ReceiptOutcome | null> {
  const r = await publishReceipt(invoiceId, deps).catch(() => null);
  if (r?.status === 'published') return r;
  await log({ direction: 'pull', entity: 'receipt', localId: invoiceId, callClass: 'Auth', status: 'error', error: r?.message ?? 'The receipt could not be made. Publish the invoice again to retry.' }).catch(() => null);
  return r;
}

/**
 * The invoice is no longer paid (a payment deleted or moved in QuickBooks): its receipt leaves the customer's portal.
 * Archived and hidden, never deleted; if it is paid again, a new receipt is made.
 */
export async function withdrawReceipt(invoiceId: string, db: Pick<ReturnType<typeof createAdminClient>, 'from'> = createAdminClient()): Promise<void> {
  const { error } = await db
    .from('crm_documents')
    .update({ archived_at: new Date().toISOString(), visible: false })
    .eq('generated_key', receiptDocKey(invoiceId))
    .is('archived_at', null);
  if (error) throw new Error('The receipt could not be withdrawn from the portal.');
}

export function dbReceiptDeps(): ReceiptDeps {
  const db = createAdminClient();
  return {
    async load(invoiceId) {
      const { data } = await db.from('crm_invoices').select('*').eq('id', invoiceId).maybeSingle();
      if (!data) return null;
      const invoice = toInvoiceRow(data as Record<string, unknown>);
      const [c, pays] = await Promise.all([
        loadPublishContext(invoice),
        db.from('crm_payments').select('paid_on, amount_pence, method, reference').eq('invoice_id', invoiceId).then((r) => (r.error ? [] : (r.data ?? []))),
      ]);
      if (!c) return null;
      const payments = (pays as Record<string, unknown>[]).map((p) => ({ paid_on: String(p.paid_on), amount_pence: Number(p.amount_pence) || 0, method: (p.method as string | null) ?? null, reference: (p.reference as string | null) ?? null }));
      return { invoice, ...c, payments };
    },
    async saveDocument(projectId, d) {
      const r = await saveGenerated(db, projectId, d);
      return { status: r.status, doc: { id: String(r.doc.id), version: Number(r.doc.version) || 1, name: r.doc.name } };
    },
    coverNotices: (ids) => coverDocumentNotices(db, ids),
  };
}
