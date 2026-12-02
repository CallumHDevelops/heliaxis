/**
 * The shared contract for invoices out (M2–M5): the invoice builder makes these, the QuickBooks push turns them into
 * QuickBooks invoices, and the payments sync updates their status. The table is crm_invoices (supabase/invoices.sql):
 * change a field here and there together. Money is integer pence; VAT is worked out per line, as the quote does it.
 * Pure types and constants only (no imports with side effects), safe for client and server.
 */

export type InvoiceKind = 'deposit' | 'stage' | 'final' | 'credit_note';
export type InvoiceStatus = 'draft' | 'pushed' | 'sent' | 'part_paid' | 'paid' | 'void';

export const INVOICE_KINDS: InvoiceKind[] = ['deposit', 'stage', 'final', 'credit_note'];
export const INVOICE_STATUSES: InvoiceStatus[] = ['draft', 'pushed', 'sent', 'part_paid', 'paid', 'void'];

/**
 * One line of an invoice. `kind: 'item'` is a charge copied from the quote (same description, qty, unit price and VAT rate);
 * `kind: 'deduction'` is a deposit or stage payment already invoiced, shown on the final invoice as a negative line so the
 * balance equals what is actually owed. A deduction carries the VAT rate of what it deducts, so VAT nets off correctly.
 */
export type InvoiceLine = {
  id: string;
  kind: 'item' | 'deduction';
  description: string;
  detail?: string;
  qty: number;
  /** Price each, ex VAT, in pence. Negative for a deduction. */
  unit_pence: number;
  /** 0, 5 or 20, from the quote line. */
  vat_rate: number;
  /** qty × unit, rounded to the penny (ex VAT). */
  net_pence: number;
  /** net × rate ÷ 100, rounded to the penny, per line (the quote's own rule: lineVat in src/lib/quotes/types.ts). */
  vat_pence: number;
  /** Which QuickBooks Item the line posts to (qbo_item_map); 'default' when unknown. */
  category: string;
  /** The technology the line belongs to (PV, BS, EV, AC, HP, IR), for the QuickBooks Class. Null: the project's first technology. */
  tech_code: string | null;
  /** For a deduction: the crm_invoices row it deducts. */
  deducts_invoice_id?: string | null;
  /** The quote line it came from, if any. */
  quote_line_id?: string | null;
};

export type InvoiceTotals = {
  net_pence: number;
  vat_pence: number;
  gross_pence: number;
  /** Net and VAT for each VAT rate, as the quote shows them. */
  by_rate: { rate: number; net_pence: number; vat_pence: number }[];
};

/** A builder warning shown on the review screen. 'block' stops the push until it is fixed. */
export type InvoiceWarning = { level: 'info' | 'warn' | 'block'; code: string; message: string };

/** What the builder returns and what is saved as a draft row in crm_invoices. */
export type InvoiceDraft = {
  project_id: string;
  quote_id: string | null;
  kind: InvoiceKind;
  title: string;
  stage_label: string | null;
  credit_for: string | null;
  lines: InvoiceLine[];
  totals: InvoiceTotals;
  issue_date: string; // YYYY-MM-DD, London
  due_date: string; // YYYY-MM-DD
  warnings: InvoiceWarning[];
};

/** A saved invoice (a crm_invoices row), as the rest of HAP reads it. */
export type InvoiceRow = {
  id: string;
  project_id: string;
  quote_id: string | null;
  kind: InvoiceKind;
  status: InvoiceStatus;
  title: string | null;
  stage_label: string | null;
  credit_for: string | null;
  lines: InvoiceLine[];
  net_pence: number;
  vat_pence: number;
  gross_pence: number;
  paid_pence: number;
  issue_date: string | null;
  due_date: string | null;
  qbo_invoice_id: string | null;
  qbo_doc_number: string | null;
  qbo_sync_token: string | null;
  qbo_total_pence: number | null;
  qbo_tax_pence: number | null;
  totals_mismatch: boolean;
  push_request_id: string | null;
  version: number;
  document_id: string | null;
  pdf_sha256: string | null;
  warnings: InvoiceWarning[];
  created_by: string | null;
  approved_by: string | null;
  pushed_by: string | null;
  pushed_at: string | null;
  sent_at: string | null;
  paid_at: string | null;
  voided_at: string | null;
  created_at: string;
  updated_at: string;
};

/** Status after a payment, from what is still owed. Pure. */
export function statusAfterPayment(gross_pence: number, paid_pence: number, current: InvoiceStatus): InvoiceStatus {
  if (current === 'void' || current === 'draft') return current;
  if (paid_pence >= gross_pence && gross_pence > 0) return 'paid';
  if (paid_pence > 0) return 'part_paid';
  return current === 'part_paid' || current === 'paid' ? 'sent' : current;
}

/** The idempotency key sent to QuickBooks as `requestid`: the same invoice and version always gives the same key. */
export const pushRequestId = (invoiceId: string, version: number) => `hap-inv-${invoiceId}-v${version}`;
