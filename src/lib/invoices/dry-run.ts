/**
 * The M3 dry run: for every accepted quote, build the deposit and final invoices WITHOUT saving or sending anything, and compare
 * HAP's totals with what QuickBooks will work out. PURE: the loading is in server.ts (runDryRun).
 *
 * HAP works VAT out per line (lineVat, the quote's rule) and adds the lines up. With GlobalTaxCalculation = TaxExcluded,
 * QuickBooks UK is ASSUMED to add up the net of all lines with the same tax code and work the VAT out once on that sum, rounded
 * to the penny (halves away from zero). TO BE CONFIRMED AGAINST THE SANDBOX: push a test invoice with lines that round
 * differently (see tests/invoices-dry-run.test.ts) and read back TxnTaxDetail.TaxLine[].Amount. Until then, treat a difference
 * reported here as "QuickBooks may come out 1p different", not as a certainty.
 */
import { buildDeposit, buildFinal, isBlocked, isRaised, type BuilderProject, type BuilderQuote } from './builder';
import type { InvoiceDraft, InvoiceLine, InvoiceRow } from './types';

/** Round to the penny, halves away from zero (the same rule as toPence in src/lib/qbo/money.ts). */
const roundHalfAway = (x: number) => Math.sign(x) * Math.round(Math.abs(x) + 1e-9);

/** VAT as QuickBooks is assumed to calculate it: per tax code (here, per VAT rate) on the summed net, then rounded. */
export function qboStyleVat(lines: Pick<InvoiceLine, 'net_pence' | 'vat_rate'>[]): { vat_pence: number; by_rate: { rate: number; net_pence: number; vat_pence: number }[] } {
  const nets = new Map<number, number>();
  for (const l of lines) nets.set(Number(l.vat_rate) || 0, (nets.get(Number(l.vat_rate) || 0) ?? 0) + l.net_pence);
  const by_rate = [...nets.entries()].sort((a, b) => a[0] - b[0]).map(([rate, net]) => ({ rate, net_pence: net, vat_pence: roundHalfAway((net * rate) / 100) }));
  return { vat_pence: by_rate.reduce((a, r) => a + r.vat_pence, 0), by_rate };
}

export type DryRunComparison = {
  kind: InvoiceDraft['kind'];
  lines: number;
  hap: { net_pence: number; vat_pence: number; gross_pence: number };
  qbo: { net_pence: number; vat_pence: number; gross_pence: number };
  /** QuickBooks minus HAP, in pence. */
  diff_pence: number;
  /** Rates where the two differ. */
  rates: { rate: number; hap_vat_pence: number; qbo_vat_pence: number }[];
  blocked: boolean;
  warnings: InvoiceDraft['warnings'];
};

export function compareDraft(d: InvoiceDraft): DryRunComparison {
  const q = qboStyleVat(d.lines);
  const rates = q.by_rate
    .map((r) => ({ rate: r.rate, hap_vat_pence: d.totals.by_rate.find((h) => h.rate === r.rate)?.vat_pence ?? 0, qbo_vat_pence: r.vat_pence }))
    .filter((r) => r.hap_vat_pence !== r.qbo_vat_pence);
  const qbo = { net_pence: d.totals.net_pence, vat_pence: q.vat_pence, gross_pence: d.totals.net_pence + q.vat_pence };
  return {
    kind: d.kind,
    lines: d.lines.length,
    hap: { net_pence: d.totals.net_pence, vat_pence: d.totals.vat_pence, gross_pence: d.totals.gross_pence },
    qbo,
    diff_pence: qbo.gross_pence - d.totals.gross_pence,
    rates,
    blocked: isBlocked(d.warnings),
    warnings: d.warnings,
  };
}

export type DryRunQuoteResult = {
  quote_id: string;
  quote_number: string;
  project_id: string;
  project_ref: string | null;
  deposit: DryRunComparison | null;
  final: DryRunComparison;
  /** True when the deposit used for the final was simulated (no deposit invoice raised yet). */
  deposit_simulated: boolean;
  differs: boolean;
};

/**
 * One accepted quote. The final invoice deducts the project's raised deposit and stage invoices; if none has been raised, the
 * deposit built here is treated as raised (simulated), so the final shows the balance it will show in practice.
 */
export function dryRunQuote(quote: BuilderQuote, project: BuilderProject, prior: InvoiceRow[], issue_date: string): DryRunQuoteResult {
  const dep = Number(quote.deposit_pence) > 0 ? buildDeposit(quote, project, { issue_date, prior }) : null;
  const anyRaised = prior.some((i) => isRaised(i) && (i.kind === 'deposit' || i.kind === 'stage'));
  const simulate = !anyRaised && !!dep && dep.lines.length > 0;
  const priorForFinal = simulate ? [...prior, simulatedRow(dep!)] : prior;
  const fin = buildFinal(quote, project, priorForFinal, { issue_date });
  const deposit = dep ? compareDraft(dep) : null;
  const final = compareDraft(fin);
  return {
    quote_id: quote.id,
    quote_number: quote.number,
    project_id: project.id,
    project_ref: project.project_ref,
    deposit,
    final,
    deposit_simulated: simulate,
    differs: (deposit ? deposit.diff_pence !== 0 : false) || final.diff_pence !== 0,
  };
}

/** A deposit draft as if it had been pushed: only for the dry run, never saved. */
function simulatedRow(d: InvoiceDraft): InvoiceRow {
  return {
    id: 'dry-run-deposit',
    project_id: d.project_id,
    quote_id: d.quote_id,
    kind: d.kind,
    status: 'pushed',
    title: d.title,
    stage_label: null,
    credit_for: null,
    lines: d.lines,
    net_pence: d.totals.net_pence,
    vat_pence: d.totals.vat_pence,
    gross_pence: d.totals.gross_pence,
    paid_pence: 0,
    issue_date: d.issue_date,
    due_date: d.due_date,
    qbo_invoice_id: null,
    qbo_doc_number: null,
    qbo_sync_token: null,
    qbo_total_pence: null,
    qbo_tax_pence: null,
    totals_mismatch: false,
    push_request_id: null,
    version: 1,
    document_id: null,
    pdf_sha256: null,
    warnings: [],
    created_by: null,
    approved_by: null,
    pushed_by: null,
    pushed_at: null,
    sent_at: null,
    paid_at: null,
    voided_at: null,
    created_at: `${d.issue_date}T00:00:00Z`,
    updated_at: `${d.issue_date}T00:00:00Z`,
  };
}

export type DryRunReport = {
  issue_date: string;
  quotes: number;
  differing: DryRunQuoteResult[];
  all: DryRunQuoteResult[];
  assumption: string;
};

export const QBO_VAT_ASSUMPTION =
  'QuickBooks is assumed to work VAT out per tax code on the summed net of the lines and round once (TaxExcluded). To be confirmed against the sandbox.';

/** Every accepted quote; the report lists those where HAP and QuickBooks differ by 1p or more. */
export function dryRun(inputs: { quote: BuilderQuote; project: BuilderProject; prior: InvoiceRow[] }[], issue_date: string): DryRunReport {
  const all = inputs.map((x) => dryRunQuote(x.quote, x.project, x.prior, issue_date));
  return { issue_date, quotes: all.length, differing: all.filter((r) => r.differs), all, assumption: QBO_VAT_ASSUMPTION };
}
