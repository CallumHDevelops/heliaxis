import type { InvoiceLine, InvoiceRow } from '@/lib/invoices/types';
import type { QboMappings, QboRef } from './mapping-types';
import { toPounds } from './money';

/**
 * HAP invoice → QuickBooks Invoice (or CreditMemo) body. PURE: no database, no network, no clock.
 *
 *  - Amounts are tax-exclusive (GlobalTaxCalculation 'TaxExcluded'); QuickBooks works out the VAT from each line's TaxCode,
 *    and the push compares its totals with HAP's afterwards.
 *  - Every VAT rate must be mapped to a QuickBooks TaxCode. An unmapped rate BLOCKS the push and is named; there is no default.
 *  - Pence become pounds only through toPounds.
 *  - No DocNumber is sent: QuickBooks numbers invoices. Only one system may number them (brief, "Flow" step 5). QuickBooks
 *    is the source of truth for money once an invoice is issued, its numbers are what the bank feed, statements, reminders
 *    and the accountant see, and a number HAP chose could collide with one made in QuickBooks directly (or by its own
 *    sequence). HAP reads the number back after the push and shows that.
 */

export type PayloadRefs = {
  /** The project's sub-customer in QuickBooks: every invoice is raised to the project. */
  projectQboId: string;
  projectRef: string;
  quoteNumber: string | null;
  /** YYYY-MM-DD or an ISO timestamp. */
  installDate: string | null;
  /** An example bank reference to show the customer, e.g. "HX-0198PVBS". Null: none shown beyond the instruction. */
  bankRefHint: string | null;
  /** The project's first technology: the Class for lines with no technology of their own (InvoiceLine.tech_code null). */
  firstTechCode?: string | null;
  /** For a credit note: the QuickBooks number of the invoice it corrects. */
  creditForDocNumber?: string | null;
};

type Ref = { value: string; name?: string };
export type QboSalesLine = {
  DetailType: 'SalesItemLineDetail';
  Amount: number;
  Description: string;
  SalesItemLineDetail: { ItemRef: Ref; Qty: number; UnitPrice: number; TaxCodeRef: Ref; ClassRef?: Ref };
};
export type QboInvoicePayload = {
  CustomerRef: Ref;
  TxnDate: string;
  DueDate: string;
  GlobalTaxCalculation: 'TaxExcluded';
  Line: QboSalesLine[];
  PrivateNote: string;
  CustomerMemo: { value: string };
};
export type QboCreditMemoPayload = Omit<QboInvoicePayload, 'DueDate'>;

export type PayloadResult<P> = { payload: P; warnings: string[] } | { blocked: string[] };

const ref = (r: QboRef): Ref => (r.name ? { value: r.id, name: r.name } : { value: r.id });
const pounds = (p: number) => `£${(p / 100).toFixed(2)}`;
const isYmd = (d: string | null | undefined): d is string => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d);

/** A date as "12 January 2027" (UK time), for the memo. */
export function longDate(d: string): string {
  const at = /^\d{4}-\d{2}-\d{2}$/.test(d) ? new Date(`${d}T12:00:00Z`) : new Date(d);
  if (Number.isNaN(at.getTime())) return d;
  return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/London' }).format(at);
}

/** True when qty × unit price comes to exactly the line's net, to the penny (what QuickBooks checks: Amount = Qty × UnitPrice). */
export function exactLine(qty: number, unit_pence: number, net_pence: number): boolean {
  const product = qty * unit_pence;
  const whole = Math.round(product);
  return Number.isFinite(product) && Math.abs(product - whole) < 1e-6 && whole === net_pence;
}

const qtyText = (q: number) => String(Math.round(q * 10000) / 10000);

/** The lines, shared by invoices and credit notes. */
function buildLines(inv: InvoiceRow, maps: QboMappings, refs: PayloadRefs, credit: boolean): { lines: QboSalesLine[]; blocked: string[]; warnings: string[] } {
  const blocked: string[] = [];
  const warnings: string[] = [];
  const lines: QboSalesLine[] = [];

  // VAT first, so every unmapped rate is named at once.
  const rates = [...new Set(inv.lines.map((l) => String(Number(l.vat_rate))))];
  for (const r of rates) if (!maps.tax[r]) blocked.push(`VAT rate ${r}% has no QuickBooks tax code. Map it in Finance › QuickBooks › mappings before pushing.`);

  const classWarned = new Set<string>();
  inv.lines.forEach((l: InvoiceLine, i) => {
    const label = `Line ${i + 1} ("${(l.description || '').slice(0, 40)}")`;
    if (!Number.isInteger(l.net_pence) || !Number.isInteger(l.unit_pence) || !Number.isFinite(l.qty)) {
      blocked.push(`${label} has an amount that is not whole pence.`);
      return;
    }
    if (l.kind === 'deduction' && credit) {
      blocked.push(`${label} is a deduction: a credit note cannot carry deductions.`);
      return;
    }
    if (l.kind === 'deduction' && l.net_pence >= 0) {
      blocked.push(`${label} is a deduction but is not below zero.`);
      return;
    }
    if (credit && l.net_pence < 0) {
      blocked.push(`${label} is below zero: credit note amounts are positive.`);
      return;
    }

    let item: QboRef | undefined;
    if (l.kind === 'deduction') {
      item = maps.item.deposit;
      if (!item) blocked.push(`${label} is a deduction and there is no QuickBooks item for "deposit". Map it before pushing.`);
    } else {
      item = maps.item[l.category] ?? maps.item.default;
      if (!item) blocked.push(`${label}: no QuickBooks item for "${l.category}" and no default item. Map one before pushing.`);
    }
    const tax = maps.tax[String(Number(l.vat_rate))];
    if (!item || !tax) return;

    const tech = l.tech_code ?? refs.firstTechCode ?? null;
    const cls = tech ? maps.cls[tech] : undefined;
    if (!cls) {
      const key = tech ?? '(none)';
      if (!classWarned.has(key)) {
        classWarned.add(key);
        warnings.push(tech ? `Technology ${tech} has no QuickBooks class: its lines are sent without one.` : 'Some lines have no technology, so they are sent without a QuickBooks class.');
      }
    }

    let qty = l.qty;
    let unit = l.unit_pence;
    let description = [l.description, l.detail].filter((x) => x && x.trim()).join('\n');
    if (!exactLine(l.qty, l.unit_pence, l.net_pence)) {
      // QuickBooks rejects a line where Amount ≠ Qty × UnitPrice. The net (what the customer pays) wins: send it as
      // 1 × the net, and keep the real quantity and price in the description so nothing is hidden.
      qty = 1;
      unit = l.net_pence;
      description = `${description}${description ? ' ' : ''}(${qtyText(l.qty)} × ${pounds(l.unit_pence)})`;
      warnings.push(`${label}: ${qtyText(l.qty)} × ${pounds(l.unit_pence)} does not come to exactly ${pounds(l.net_pence)}, so it is sent as 1 × ${pounds(l.net_pence)} with the quantity in the description.`);
    }

    lines.push({
      DetailType: 'SalesItemLineDetail',
      Amount: toPounds(l.net_pence),
      Description: description.slice(0, 4000),
      SalesItemLineDetail: {
        ItemRef: ref(item),
        Qty: qty,
        UnitPrice: toPounds(unit),
        TaxCodeRef: ref(tax),
        ...(cls ? { ClassRef: ref(cls) } : {}),
      },
    });
  });
  return { lines, blocked, warnings };
}

/** Checks that do not depend on the mappings: the invoice adds up, and has what QuickBooks needs. */
function checkInvoice(inv: InvoiceRow, refs: PayloadRefs): string[] {
  const out: string[] = [];
  if (!inv.lines.length) out.push('The invoice has no lines.');
  const net = inv.lines.reduce((a, l) => a + l.net_pence, 0);
  const vat = inv.lines.reduce((a, l) => a + l.vat_pence, 0);
  if (net !== inv.net_pence || vat !== inv.vat_pence || inv.net_pence + inv.vat_pence !== inv.gross_pence) {
    out.push(`The invoice does not add up (lines: net ${pounds(net)}, VAT ${pounds(vat)}; invoice: net ${pounds(inv.net_pence)}, VAT ${pounds(inv.vat_pence)}, total ${pounds(inv.gross_pence)}). Rebuild the draft.`);
  }
  if (inv.gross_pence < 0) out.push('The invoice total is below zero: raise a credit note instead.');
  if (!isYmd(inv.issue_date)) out.push('The invoice has no issue date.');
  if (!refs.projectQboId) out.push('The project is not in QuickBooks yet.');
  if (!refs.projectRef) out.push('The project has no reference.');
  return out;
}

function notes(inv: InvoiceRow, refs: PayloadRefs, credit: boolean) {
  const facts = [`Project ${refs.projectRef}`, refs.quoteNumber ? `Quote ${refs.quoteNumber}` : null, refs.installDate ? `Installation ${longDate(refs.installDate)}` : null];
  if (credit && refs.creditForDocNumber) facts.push(`Credit for invoice ${refs.creditForDocNumber}`);
  const head = facts.filter(Boolean).join(' · ');
  const pay = credit
    ? ''
    : `\nWhen you pay, please use the invoice number and ${refs.projectRef} as your bank reference${refs.bankRefHint ? ` (for example: ${refs.bankRefHint})` : ''}.`;
  return {
    PrivateNote: `HAP ${refs.projectRef} · HAP invoice ${inv.id} · v${inv.version}${credit && refs.creditForDocNumber ? ` · credits ${refs.creditForDocNumber}` : ''}`.slice(0, 4000),
    CustomerMemo: { value: `${head}${pay}`.slice(0, 1000) },
  };
}

export function toQboInvoice(inv: InvoiceRow, maps: QboMappings, refs: PayloadRefs): PayloadResult<QboInvoicePayload> {
  if (inv.kind === 'credit_note') return { blocked: ['A credit note is sent to QuickBooks as a credit memo, not an invoice.'] };
  const blocked = checkInvoice(inv, refs);
  if (!isYmd(inv.due_date)) blocked.push('The invoice has no due date.');
  const b = buildLines(inv, maps, refs, false);
  blocked.push(...b.blocked);
  if (blocked.length) return { blocked };
  return {
    payload: {
      CustomerRef: { value: refs.projectQboId },
      TxnDate: inv.issue_date!,
      DueDate: inv.due_date!,
      GlobalTaxCalculation: 'TaxExcluded',
      Line: b.lines,
      ...notes(inv, refs, false),
    },
    warnings: b.warnings,
  };
}

export function toQboCreditMemo(inv: InvoiceRow, maps: QboMappings, refs: PayloadRefs): PayloadResult<QboCreditMemoPayload> {
  if (inv.kind !== 'credit_note') return { blocked: ['Only a credit note is sent as a credit memo.'] };
  const blocked = checkInvoice(inv, refs);
  const b = buildLines(inv, maps, refs, true);
  blocked.push(...b.blocked);
  if (blocked.length) return { blocked };
  return {
    payload: {
      CustomerRef: { value: refs.projectQboId },
      TxnDate: inv.issue_date!,
      GlobalTaxCalculation: 'TaxExcluded',
      Line: b.lines,
      ...notes(inv, refs, true),
    },
    warnings: b.warnings,
  };
}

/** The right body for the invoice's kind, and the QuickBooks entity it is posted as. */
export function toQboDocument(inv: InvoiceRow, maps: QboMappings, refs: PayloadRefs): { entity: 'Invoice' | 'CreditMemo'; result: PayloadResult<QboInvoicePayload | QboCreditMemoPayload> } {
  return inv.kind === 'credit_note' ? { entity: 'CreditMemo', result: toQboCreditMemo(inv, maps, refs) } : { entity: 'Invoice', result: toQboInvoice(inv, maps, refs) };
}
