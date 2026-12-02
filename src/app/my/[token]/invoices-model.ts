/**
 * The customer portal's "Invoices" section (brief: "Customer invoices in the portal"): what the customer sees for one
 * project, worked out from HAP's own synced tables (crm_invoices, crm_documents, qbo_docs), never from QuickBooks live.
 * PURE: no database, no clock (today is passed in). Safe for the browser. Money is integer pence.
 *
 *  - Only invoices that are in QuickBooks are listed (never a draft). A voided one leaves the list and stays in the history
 *    with a note. A credit note is its own row.
 *  - Amount is QuickBooks' total read back at the push; paid is QuickBooks' (total − balance, from the payments sync).
 *  - The summary uses the same figures as the rows, so the two never disagree. QuickBooks' balance also falls when a credit
 *    note is applied, so the credit applied (the credit note's total less the credit QuickBooks still holds on it) is taken
 *    off paid: "Paid to date" is money received, and the credit is counted once, as a credit. A credit note whose remaining
 *    credit is not known is treated as applied, so paid is never overstated.
 *  - A receipt is shown only while the invoice is Paid.
 *  - Badge: Paid, Part paid, Overdue (due date passed with money still owed), else Due. A credit note shows "Credit note".
 *  - The PDF is the invoice's current official document (crm_invoices.document_id), only while it is visible and not
 *    archived. An earlier version that was replaced is in the history, not the list.
 */

export const INVOICE_KEY = 'INVOICE-';
export const RECEIPT_KEY = 'RECEIPT-';

export type PortalInvoiceRow = {
  id: string;
  kind: 'deposit' | 'stage' | 'final' | 'credit_note';
  status: 'draft' | 'pushed' | 'sent' | 'part_paid' | 'paid' | 'void';
  qbo_doc_number: string | null;
  qbo_invoice_id: string | null;
  credit_for: string | null;
  issue_date: string | null;
  due_date: string | null;
  gross_pence: number;
  qbo_total_pence: number | null;
  paid_pence: number;
  paid_at: string | null;
  voided_at: string | null;
  document_id: string | null;
  version: number;
};

export type PortalDocLite = { id: string; generated_key: string | null; visible: boolean; archived_at: string | null; version: number | null; created_at: string };
/** Credit QuickBooks still holds on each credit note (its Balance), by HAP credit note id. Missing: not known. */
export type CreditRemaining = Record<string, number>;

export type Badge = 'Due' | 'Overdue' | 'Part paid' | 'Paid' | 'Credit note';

export type PortalInvoice = {
  id: string;
  label: string;
  number: string;
  credit: boolean;
  /** For a credit note: the number of the invoice it corrects. */
  creditFor: string | null;
  date: string | null;
  due: string | null;
  amount_pence: number;
  paid_pence: number;
  balance_pence: number;
  badge: Badge;
  paidAt: string | null;
  /** The official PDF (crm_documents id), or null while it is not in the portal. */
  docId: string | null;
  /** The receipt (crm_documents id), once the invoice is paid and its receipt published. */
  receiptId: string | null;
  version: number;
};

export type HistoryItem = { key: string; label: string; at: string | null; note: string };

export type PortalInvoicesView = {
  invoices: PortalInvoice[];
  history: HistoryItem[];
  summary: {
    /** The agreed price (crm_projects.value, in pence). Null: not recorded. */
    contract_pence: number | null;
    /** Invoices less credit notes, in QuickBooks. */
    invoiced_pence: number;
    /** Money received against these invoices: QuickBooks' paid on each (as on the rows), less credit notes applied to them. */
    paid_pence: number;
    /** Contract value less credit notes less paid; with no contract value, invoiced less paid. Never below zero. */
    balance_pence: number;
  };
};

const amountOf = (r: PortalInvoiceRow) => (r.qbo_total_pence ?? r.gross_pence) || 0;
const labelOf = (r: PortalInvoiceRow, number: string) => `${r.kind === 'credit_note' ? 'Credit note' : 'Invoice'} ${number}`;

/** The status badge for one invoice on a given UK day (YYYY-MM-DD). */
export function badgeFor(r: Pick<PortalInvoiceRow, 'kind' | 'status' | 'due_date' | 'paid_pence'> & { amount_pence: number }, today: string): Badge {
  if (r.kind === 'credit_note') return 'Credit note';
  if (r.status === 'paid' || (r.amount_pence > 0 && r.paid_pence >= r.amount_pence)) return 'Paid';
  if (r.status === 'part_paid' || r.paid_pence > 0) return 'Part paid';
  if (r.due_date && r.due_date.slice(0, 10) < today) return 'Overdue';
  return 'Due';
}

export function portalInvoiceView(input: { rows: PortalInvoiceRow[]; docs: PortalDocLite[]; creditRemaining?: CreditRemaining; contract_pence: number | null; today: string }): PortalInvoicesView {
  const inQbo = input.rows.filter((r) => r.status !== 'draft' && !!r.qbo_invoice_id);
  const live = inQbo.filter((r) => r.status !== 'void');
  const numberOf = new Map(inQbo.map((r) => [r.id, r.qbo_doc_number ?? '']));
  const shown = (d: PortalDocLite | undefined) => !!d && d.visible && !d.archived_at;
  const byId = new Map(input.docs.map((d) => [d.id, d]));
  const currentByKey = (key: string) =>
    input.docs.filter((d) => d.generated_key === key && shown(d)).sort((a, b) => (b.version ?? 1) - (a.version ?? 1))[0];

  const invoices: PortalInvoice[] = live
    .map((r) => {
      const number = r.qbo_doc_number ?? '';
      const amount = amountOf(r);
      const credit = r.kind === 'credit_note';
      const paid = credit ? 0 : Math.max(0, r.paid_pence);
      const own = r.document_id ? byId.get(r.document_id) : undefined;
      const doc = shown(own) ? own : currentByKey(`${INVOICE_KEY}${r.id}`);
      const badge = badgeFor({ ...r, amount_pence: amount, paid_pence: paid }, input.today);
      // A receipt says "paid in full": shown only while the invoice is paid.
      const receipt = badge === 'Paid' ? currentByKey(`${RECEIPT_KEY}${r.id}`) : undefined;
      return {
        id: r.id,
        label: labelOf(r, number),
        number,
        credit,
        creditFor: credit && r.credit_for ? (numberOf.get(r.credit_for) ?? null) || null : null,
        date: r.issue_date,
        due: credit ? null : r.due_date,
        amount_pence: amount,
        paid_pence: paid,
        balance_pence: credit ? 0 : Math.max(0, amount - paid),
        badge,
        paidAt: credit ? null : r.paid_at,
        docId: doc?.id ?? null,
        receiptId: receipt?.id ?? null,
        version: r.version,
      };
    })
    // Newest first: by issue date, then number.
    .sort((a, b) => (b.date ?? '').localeCompare(a.date ?? '') || b.number.localeCompare(a.number, 'en', { numeric: true }));

  const history: HistoryItem[] = [];
  for (const r of inQbo.filter((x) => x.status === 'void')) {
    const label = labelOf(r, r.qbo_doc_number ?? '');
    history.push({ key: `void-${r.id}`, label, at: r.voided_at, note: 'Cancelled. Nothing is owed on it; it is kept here for your records.' });
  }
  for (const r of inQbo) {
    const label = labelOf(r, r.qbo_doc_number ?? '');
    const old = input.docs
      .filter((d) => d.generated_key === `${INVOICE_KEY}${r.id}` && !!d.archived_at)
      .sort((a, b) => (a.version ?? 1) - (b.version ?? 1));
    for (const d of old) history.push({ key: `doc-${d.id}`, label: `${label}, version ${d.version ?? 1}`, at: d.created_at, note: 'Replaced by a newer version, shown above.' });
  }
  history.sort((a, b) => (b.at ?? '').localeCompare(a.at ?? ''));

  const invoiceRows = invoices.filter((i) => !i.credit);
  const charged = invoiceRows.reduce((a, i) => a + i.amount_pence, 0);
  const credits = invoices.filter((i) => i.credit);
  const credited = credits.reduce((a, i) => a + i.amount_pence, 0);
  // The same paid figures as the rows (each capped at its invoice's amount).
  const paidOnRows = invoiceRows.reduce((a, i) => a + Math.min(i.paid_pence, i.amount_pence), 0);
  const remaining = input.creditRemaining ?? {};
  const applied = credits.reduce((a, c) => a + Math.max(0, c.amount_pence - Math.min(c.amount_pence, Math.max(0, remaining[c.id] ?? 0))), 0);
  const paid = Math.max(0, paidOnRows - applied);
  const invoiced = charged - credited;
  const contract = input.contract_pence && input.contract_pence > 0 ? input.contract_pence : null;
  const balance = Math.max(0, contract != null ? contract - credited - paid : invoiced - paid);

  return { invoices, history, summary: { contract_pence: contract, invoiced_pence: invoiced, paid_pence: paid, balance_pence: balance } };
}
