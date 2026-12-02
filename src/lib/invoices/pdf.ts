import 'server-only';
import { createHash } from 'node:crypto';
import { longDate, newDocument } from '@/lib/documents/pdf-kit';
import { HELIAXIS_COMPANY, HELIAXIS_PARTY } from '@/lib/subcontractors/agreement';
import { money } from '@/lib/quotes/types';
import type { InvoiceKind, InvoiceLine, InvoiceRow } from './types';

/**
 * The one official invoice PDF (brief: "One invoice, the same for us and the customer"). Made with HAP's document kit in
 * Heliaxis branding, from the figures QuickBooks gave back after the push: its number (DocNumber), its total (TotalAmt) and
 * its VAT (TxnTaxDetail.TotalTax), stored on crm_invoices as qbo_doc_number, qbo_total_pence and qbo_tax_pence. The lines
 * are the invoice's own lines, as they were pushed.
 *
 * The same facts always give the same bytes: no clock is read, and the PDF's creation and modification dates are set to the
 * issue date, so the sha256 is stable and the copy in HAP, in QuickBooks and in the portal can be checked against each other.
 *
 * Nothing is printed that is not in the invoice or on the company's record: no warranties, terms or timescales of its own.
 */

/** Bank details to print under "How to pay". Only ever from the company's stored settings; none stored: references only. */
export type BankDetails = { accountName: string; sortCode: string; accountNumber: string };

export type InvoicePdfFacts = {
  kind: InvoiceKind;
  /** QuickBooks' DocNumber: the invoice number the customer sees. */
  docNumber: string;
  /** crm_invoices.version: a later version of the same invoice says so. */
  version: number;
  /** YYYY-MM-DD. */
  issued: string;
  /** YYYY-MM-DD. Credit notes have none. */
  due: string | null;
  /** The HX project reference (HX-0198PVBS). */
  projectRef: string;
  /** The HX customer reference (HX-0198). */
  customerRef: string | null;
  quoteNumber: string | null;
  /** YYYY-MM-DD or an ISO time; shown as a date. */
  installDate: string | null;
  /** The invoice's own title ("Deposit: Solar PV and battery (Q-0012)"). */
  title: string | null;
  stageLabel: string | null;
  billTo: { name: string; address: string | null; email: string | null };
  site: string | null;
  lines: InvoiceLine[];
  /** QuickBooks' TotalAmt, in pence. */
  totalPence: number;
  /** QuickBooks' TxnTaxDetail.TotalTax, in pence. */
  taxPence: number;
  /** For a credit note: the number of the invoice it corrects. */
  creditForDocNumber: string | null;
  bank: BankDetails | null;
};

export const sha256Hex = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

const KIND_TITLE: Record<InvoiceKind, string> = { deposit: 'Deposit invoice', stage: 'Stage invoice', final: 'Final invoice', credit_note: 'Credit note' };
export const documentTitle = (kind: InvoiceKind) => KIND_TITLE[kind];

/** "Invoice 1042" / "Credit note 1043": the label the PDF, the file name and the portal use. */
export const documentLabel = (f: Pick<InvoicePdfFacts, 'kind' | 'docNumber'>) => `${f.kind === 'credit_note' ? 'Credit note' : 'Invoice'} ${f.docNumber}`;

/** "1042 HX-0198PVBS": what the customer is asked to quote as their bank reference. */
export const bankReference = (f: Pick<InvoicePdfFacts, 'docNumber' | 'projectRef'>) => `${f.docNumber} ${f.projectRef}`;

/** "HX-0198PVBS Invoice 1042.pdf" (the store adds " v2" for a later version). */
export const invoiceFileName = (f: Pick<InvoicePdfFacts, 'kind' | 'docNumber' | 'projectRef'>) => `${f.projectRef} ${documentLabel(f)}.pdf`.replace(/[\\/:*?"<>|]+/g, '-');

/** The PDF's fixed dates: midday UTC on the issue day, so the bytes never depend on when it was made. */
export const fixedDate = (ymd: string) => new Date(`${ymd.slice(0, 10)}T12:00:00.000Z`);

const day = (s: string | null) => (s ? longDate(s.slice(0, 10)) : null);

/**
 * The facts from a pushed invoice and what goes round it. Pure. Null (with why) when the invoice cannot have its official PDF
 * yet: not in QuickBooks, no number from QuickBooks, or QuickBooks' totals not read back.
 */
export function invoiceFacts(
  inv: InvoiceRow,
  ctx: {
    projectRef: string | null;
    customerRef: string | null;
    quoteNumber: string | null;
    installDate: string | null;
    billTo: InvoicePdfFacts['billTo'];
    site: string | null;
    creditForDocNumber: string | null;
    bank: BankDetails | null;
  },
): { facts: InvoicePdfFacts } | { refused: string } {
  if (!inv.qbo_invoice_id) return { refused: 'The invoice is not in QuickBooks yet.' };
  if (!inv.qbo_doc_number) return { refused: 'QuickBooks has not given this invoice a number.' };
  if (inv.qbo_total_pence == null || inv.qbo_tax_pence == null) return { refused: 'QuickBooks’ totals for this invoice have not been read back.' };
  if (!ctx.projectRef) return { refused: 'The project has no reference.' };
  if (!inv.issue_date) return { refused: 'The invoice has no issue date.' };
  return {
    facts: {
      kind: inv.kind,
      docNumber: inv.qbo_doc_number,
      version: inv.version,
      issued: inv.issue_date.slice(0, 10),
      due: inv.kind === 'credit_note' ? null : (inv.due_date?.slice(0, 10) ?? null),
      projectRef: ctx.projectRef,
      customerRef: ctx.customerRef,
      quoteNumber: ctx.quoteNumber,
      installDate: ctx.installDate,
      title: inv.title,
      stageLabel: inv.stage_label,
      billTo: ctx.billTo,
      site: ctx.site,
      lines: inv.lines,
      totalPence: inv.qbo_total_pence,
      taxPence: inv.qbo_tax_pence,
      creditForDocNumber: ctx.creditForDocNumber,
      bank: ctx.bank,
    },
  };
}

/** The invoice (or credit note) as a PDF. Deterministic: the same facts give the same bytes. */
export async function invoicePdf(f: InvoicePdfFacts): Promise<Uint8Array> {
  const credit = f.kind === 'credit_note';
  const label = documentLabel(f);
  const kit = await newDocument({
    code: label,
    label,
    title: documentTitle(f.kind),
    revision: f.version > 1 ? `Version ${f.version}` : null,
    jobRef: f.projectRef,
    issued: f.issued,
    accreditations: true,
  });
  kit.doc.setCreationDate(fixedDate(f.issued));
  kit.doc.setModificationDate(fixedDate(f.issued));

  kit.header({
    meta: [
      [credit ? 'Credit note' : 'Invoice', f.docNumber],
      ['Date', longDate(f.issued)],
      ...(f.due ? ([['Due', longDate(f.due)]] as [string, string][]) : []),
    ],
  });
  kit.idGrid([
    [credit ? 'Credit to' : 'Bill to', f.billTo.name],
    ['Customer ID', f.customerRef],
    ['Billing address', f.billTo.address],
    ['Project', f.projectRef],
    ['Site', f.site],
    ['Quote', f.quoteNumber],
    ['Installation', day(f.installDate)],
    ...(credit && f.creditForDocNumber ? ([['Corrects invoice', f.creditForDocNumber]] as [string, string][]) : []),
    ['From', `${HELIAXIS_COMPANY.tradingName} · ${HELIAXIS_COMPANY.phone} · ${HELIAXIS_COMPANY.email}`],
    ['VAT number', HELIAXIS_PARTY.vatNumber],
  ]);

  // The cover: what it is for and the figures that matter, as QuickBooks holds them.
  if (f.title) kit.paragraph(f.title, { bold: true });
  if (f.stageLabel && f.stageLabel !== f.title) kit.paragraph(f.stageLabel);
  if (f.version > 1) kit.note(`This is version ${f.version} of ${label}. It replaces the earlier version.`);
  kit.section(credit ? 'Credit note summary' : 'Invoice summary', { keep: 120 });
  kit.rows([
    { label: 'Total before VAT', value: money(f.totalPence - f.taxPence) },
    { label: 'VAT', value: money(f.taxPence) },
    { label: credit ? 'Total credited' : 'Total due', value: money(f.totalPence), strong: true },
    ...(f.due ? [{ label: 'Due by', value: longDate(f.due) }] : []),
  ]);
  kit.note(credit ? 'The items credited follow.' : 'The items follow. How to pay is on the last page.');

  // The content: the lines as they were pushed, then QuickBooks' totals.
  kit.newPage({ continued: true });
  kit.section(credit ? 'Items credited' : 'Items');
  kit.grid({
    columns: ['Item', 'Qty', 'Unit price', 'VAT', 'Total'],
    widths: [5, 0.9, 1.6, 0.9, 1.7],
    rows: f.lines.map((l) => [
      l.detail?.trim() ? `${l.description.replace(/\n/g, ' ')}\n${l.detail.trim()}` : l.description.replace(/\n/g, ' '),
      String(l.qty),
      money(l.unit_pence),
      `${l.vat_rate}%`,
      money(l.net_pence),
    ]),
  });
  kit.rows([
    { label: 'Total before VAT', value: money(f.totalPence - f.taxPence) },
    { label: 'VAT', value: money(f.taxPence) },
    { label: credit ? 'Total credited' : 'Total due', value: money(f.totalPence), strong: true },
  ]);

  // The last page, on its own: how to pay (or, for a credit note, what it corrects), and who to ask.
  kit.newPage({ continued: true });
  if (credit) {
    kit.section('About this credit note');
    kit.paragraph(
      f.creditForDocNumber
        ? `This credit note reduces what is owed on invoice ${f.creditForDocNumber} by ${money(f.totalPence)}. Please quote ${bankReference({ docNumber: f.docNumber, projectRef: f.projectRef })} if you contact us about it.`
        : `Please quote ${bankReference({ docNumber: f.docNumber, projectRef: f.projectRef })} if you contact us about this credit note.`,
    );
  } else {
    kit.section('How to pay', { keep: 160 });
    kit.rows([
      { label: 'Amount', value: money(f.totalPence), strong: true },
      ...(f.due ? [{ label: 'Due by', value: longDate(f.due) }] : []),
      { label: 'Bank reference', value: bankReference(f) },
      ...(f.bank
        ? [
            { label: 'Account name', value: f.bank.accountName },
            { label: 'Sort code', value: f.bank.sortCode },
            { label: 'Account number', value: f.bank.accountNumber },
          ]
        : []),
    ]);
    kit.paragraph(`When you pay, please use the invoice number and your project reference as your bank reference: ${bankReference(f)}. It lets us match your payment to this invoice.`);
  }
  kit.section('Questions', { keep: 60 });
  kit.paragraph(`Call us on ${HELIAXIS_COMPANY.phone} or email ${HELIAXIS_COMPANY.email}, quoting ${f.projectRef}.`);
  return kit.save();
}
