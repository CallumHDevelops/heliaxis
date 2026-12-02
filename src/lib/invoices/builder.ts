/**
 * The invoice builder (M3): deposit, stage, final and credit-note drafts from an accepted quote. PURE and deterministic:
 * no I/O, no clock unless no date is given, no randomness (line ids are derived from what they come from). Money is integer pence.
 *
 * Rounding is the quote's own: a line's net is lineNet (qty × unit, rounded) and its VAT is lineVat (net × rate ÷ 100, rounded,
 * per line), both imported from src/lib/quotes/types.ts, so an invoice copied from a quote totals exactly as the quote does.
 *
 * How amounts are read (checked in the code on 2 Dec 2026, see the summary for where):
 * - crm_quotes.deposit_pence is GROSS, i.e. including VAT. The quote builder's default is a percentage of totals.gross, the quote PDF
 *   prints it under "Total to pay" as "Deposit once you accept", and the send route copies it to crm_projects.deposit_amount (the
 *   sum the portal asks the customer to pay). So the deposit invoice's gross equals deposit_pence; net and VAT are worked back.
 * - Stage amounts (the HX-OG-05 payment schedule, src/lib/contracts/offgrid.ts buildSchedule) are also gross: percentages of
 *   totals.gross, each rounded down to the penny.
 */
import { lineNet, lineVat, totalsOf, type QuoteContent, type QuoteLine } from '@/lib/quotes/types';
import { orderCodes } from '@/lib/projects/tech-codes';
import type { InvoiceDraft, InvoiceKind, InvoiceLine, InvoiceRow, InvoiceTotals, InvoiceWarning } from './types';

/** The VAT rates an invoice may carry. Anything else blocks the push. */
export const ALLOWED_VAT_RATES = [0, 5, 20] as const;
/** Days from issue to due for stage, final and credit notes, unless opts.terms_days says otherwise. */
export const DEFAULT_TERMS_DAYS = 14;
/** Days from issue to due for a deposit, unless opts.terms_days says otherwise: due on issue. */
export const DEPOSIT_TERMS_DAYS = 0;

/** What the builder needs from crm_quotes. */
export type BuilderQuote = {
  id: string;
  number: string;
  title: string;
  status: string;
  content: QuoteContent;
  deposit_pence: number | null;
};

/** What the builder needs from crm_projects. */
export type BuilderProject = {
  id: string;
  project_ref: string | null;
  tech_codes: string[] | null;
  /** crm_projects.install_at (timestamptz), the booked install. */
  install_at?: string | null;
};

export type BuildOpts = {
  /** YYYY-MM-DD; default today in London (from `now`). */
  issue_date?: string;
  /** Days from issue to due. Default DEPOSIT_TERMS_DAYS for a deposit, DEFAULT_TERMS_DAYS otherwise. */
  terms_days?: number;
  /** The clock, only used when issue_date is not given. */
  now?: Date;
};

export type StageInput = { label: string; amount_pence?: number | null; percent?: number | null };

// ---------------------------------------------------------------------------------------------------------------------
// Dates

/** A date as YYYY-MM-DD in London. */
export function londonYmd(d: Date): string {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(d);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

const YMD = /^\d{4}-\d{2}-\d{2}$/;
export const isYmd = (s: unknown): s is string => typeof s === 'string' && YMD.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;

/** Calendar days after a YYYY-MM-DD date (no time zone involved: the calendar date moves, not an instant). */
export function addDays(ymd: string, days: number): string {
  const d = new Date(`${ymd}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + Math.trunc(days));
  return d.toISOString().slice(0, 10);
}

function datesOf(opts: BuildOpts, defaultTerms: number): { issue_date: string; due_date: string } {
  const issue_date = isYmd(opts.issue_date) ? opts.issue_date : londonYmd(opts.now ?? new Date());
  const t = Number.isFinite(opts.terms_days) && (opts.terms_days as number) >= 0 ? Math.min(365, Math.trunc(opts.terms_days as number)) : defaultTerms;
  return { issue_date, due_date: addDays(issue_date, t) };
}

const longDate = (ymd: string) => new Date(`${ymd}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

// ---------------------------------------------------------------------------------------------------------------------
// Lines and totals

/** A line's net and VAT, by the quote's rule (lineNet / lineVat). For item lines. */
export function priceOf(l: { qty: number; unit_pence: number; vat_rate: number }): { net_pence: number; vat_pence: number } {
  const q = { qty: l.qty, unit_pence: l.unit_pence, vat_rate: l.vat_rate } as QuoteLine;
  return { net_pence: lineNet(q), vat_pence: lineVat(q) };
}

/**
 * Totals of invoice lines, by VAT rate (the shape totalsOf gives a quote). Reads each line's stored net and VAT, so a deduction
 * reverses exactly what was charged on the invoice it deducts.
 */
export function totalsOfLines(lines: InvoiceLine[]): InvoiceTotals {
  const byRate = new Map<number, { net: number; vat: number }>();
  for (const l of lines) {
    const r = Number(l.vat_rate) || 0;
    const cur = byRate.get(r) ?? { net: 0, vat: 0 };
    cur.net += l.net_pence;
    cur.vat += l.vat_pence;
    byRate.set(r, cur);
  }
  const by_rate = [...byRate.entries()].sort((a, b) => a[0] - b[0]).map(([rate, v]) => ({ rate, net_pence: v.net, vat_pence: v.vat }));
  const net_pence = by_rate.reduce((a, r) => a + r.net_pence, 0);
  const vat_pence = by_rate.reduce((a, r) => a + r.vat_pence, 0);
  return { net_pence, vat_pence, gross_pence: net_pence + vat_pence, by_rate };
}

/** The charged lines of a quote (no text lines, no internal lines), in order. */
export function quoteItemLines(content: QuoteContent): QuoteLine[] {
  return content.blocks.flatMap((b) => (b.type === 'items' ? b.lines : [])).filter((l) => !l.text && !l.internal);
}

// ---------------------------------------------------------------------------------------------------------------------
// Categories

export type Category = { category: string; tech_code: string | null };

/** The project's first technology, in the fixed order (PV, BS, EV, AC, HP, IR). */
export const firstTech = (codes: readonly string[] | null | undefined) => orderCodes(codes)[0] ?? null;

/**
 * Which QuickBooks Item a line posts to, and its technology, from its description. Checked in this order, first match wins
 * (so "Scaffold for the panels" is scaffolding and "Hybrid inverter" is an inverter, not a battery).
 */
export function categorise(description: string, projectCodes: readonly string[] | null | undefined): Category {
  const d = ` ${String(description ?? '').toLowerCase()} `;
  const first = firstTech(projectCodes);
  if (/scaffold/.test(d)) return { category: 'scaffolding', tech_code: first };
  if (/\bev\b|ev[- ]?charg|car charg|charge ?point|wallbox/.test(d)) return { category: 'ev_charger', tech_code: 'EV' };
  if (/heat ?pump|\bashp\b|air[- ]source/.test(d)) return { category: 'heat_pump', tech_code: 'HP' };
  if (/infra-?red/.test(d)) return { category: 'other', tech_code: 'IR' };
  if (/inverter/.test(d)) return { category: 'inverter', tech_code: 'PV' };
  if (/batter(y|ies)/.test(d)) return { category: 'battery', tech_code: 'BS' };
  if (/\bpanels?\b|\bmodules?\b/.test(d)) return { category: 'panels', tech_code: 'PV' };
  if (/consumer unit|rewir|electrical/.test(d)) return { category: 'electrical', tech_code: 'AC' };
  if (/labou?r|installation|\binstall\b/.test(d)) return { category: 'labour', tech_code: first };
  return { category: 'default', tech_code: null };
}

// ---------------------------------------------------------------------------------------------------------------------
// Splitting a gross amount across VAT rates

/**
 * Share `total` across `weights` in proportion, as whole pence that add up to `total` exactly: each gets its share rounded down,
 * then the pennies left over go to the largest remainders (ties: the earlier weight). Weights must be positive.
 */
export function allocate(total: number, weights: number[]): number[] {
  const W = weights.reduce((a, w) => a + w, 0);
  if (!(W > 0) || weights.some((w) => !(w > 0))) throw new Error('allocate: weights must be positive');
  const T = BigInt(Math.trunc(total));
  const bW = BigInt(W);
  const parts = weights.map((w) => {
    const num = T * BigInt(w);
    let q = num / bW;
    let r = num % bW;
    if (r < BigInt(0)) {
      q -= BigInt(1);
      r += bW;
    }
    return { q: Number(q), r };
  });
  let left = Math.trunc(total) - parts.reduce((a, p) => a + p.q, 0);
  const order = parts.map((p, i) => ({ i, r: p.r })).sort((a, b) => (a.r === b.r ? a.i - b.i : a.r > b.r ? -1 : 1));
  const out = parts.map((p) => p.q);
  for (let k = 0; left > 0; k = (k + 1) % out.length, left--) out[order[k].i] += 1;
  return out;
}

/**
 * The net that, priced as one line at `rate` (lineVat rule), comes closest to `gross`. Exact where possible; some sums cannot be
 * reached exactly (at 20%, one penny value in six: a net of 2p is 2p gross and 3p is 4p), and then the lower of the nearest is used,
 * so the customer is never asked for more than the amount.
 */
export function netForGross(gross: number, rate: number): { net_pence: number; vat_pence: number } {
  if (!rate) return { net_pence: gross, vat_pence: 0 };
  const n0 = Math.round((gross * 100) / (100 + rate));
  let best: { net_pence: number; vat_pence: number } | null = null;
  for (let n = n0 - 2; n <= n0 + 2; n++) {
    const p = priceOf({ qty: 1, unit_pence: n, vat_rate: rate });
    const g = p.net_pence + p.vat_pence;
    if (!best) best = p;
    else {
      const d = Math.abs(g - gross);
      const bg = best.net_pence + best.vat_pence;
      const bd = Math.abs(bg - gross);
      if (d < bd || (d === bd && g < bg)) best = p;
    }
  }
  return best!;
}

export type RatePart = { rate: number; gross_pence: number; net_pence: number; vat_pence: number };

/**
 * A gross amount split across VAT rates in proportion to each rate's share of `basis` (gross by rate), then each part priced as
 * one line. Pennies a rate cannot reach exactly are moved to another part that can take them (a 0% part always can), so the parts
 * add up to `gross` to the penny whenever that is possible. `short_pence` is what is left over when it is not (0 almost always).
 */
export function splitGross(gross: number, basis: { rate: number; gross_pence: number }[]): { parts: RatePart[]; short_pence: number } {
  const use = basis.filter((b) => b.gross_pence > 0).sort((a, b) => a.rate - b.rate);
  if (!use.length || gross <= 0) return { parts: [], short_pence: Math.max(0, gross) };
  const shares = allocate(gross, use.map((b) => b.gross_pence));
  const parts: RatePart[] = use.map((b, i) => ({ rate: b.rate, gross_pence: shares[i], ...netForGross(shares[i], b.rate) }));
  const g = (i: number) => parts[i].net_pence + parts[i].vat_pence;
  const reached = () => parts.reduce((a, _, i) => a + g(i), 0);
  /** Priced at exactly `target`, or null when that gross cannot be reached at the part's rate. */
  const exact = (i: number, target: number) => {
    if (target <= 0) return null;
    const np = netForGross(target, parts[i].rate);
    return np.net_pence + np.vat_pence === target ? { rate: parts[i].rate, gross_pence: target, ...np } : null;
  };
  // Put any penny difference where it can be taken exactly: one part (0% first, then the largest), else shared between two
  // parts, moving at most 3p between them. Deterministic: the first fit in this order wins.
  const order = [...parts.keys()].sort((a, b) => (parts[a].rate === 0 ? -1 : 0) - (parts[b].rate === 0 ? -1 : 0) || parts[b].gross_pence - parts[a].gross_pence || a - b);
  const diff = gross - reached();
  if (diff !== 0) {
    let done = false;
    for (const i of order) {
      const p = exact(i, g(i) + diff);
      if (p) {
        parts[i] = p;
        done = true;
        break;
      }
    }
    for (let a = 0; !done && a < order.length; a++)
      for (let b = 0; !done && b < order.length; b++) {
        if (a === b) continue;
        for (let t = -3; !done && t <= 3; t++) {
          const i = order[a];
          const j = order[b];
          const pi = exact(i, g(i) + t);
          const pj = exact(j, g(j) + diff - t);
          if (pi && pj) {
            parts[i] = pi;
            parts[j] = pj;
            done = true;
          }
        }
      }
  }
  for (const p of parts) p.gross_pence = p.net_pence + p.vat_pence;
  return { parts: parts.filter((p) => p.gross_pence !== 0), short_pence: gross - reached() };
}

// ---------------------------------------------------------------------------------------------------------------------
// Warnings shared by every kind

const warn = (level: InvoiceWarning['level'], code: string, message: string): InvoiceWarning => ({ level, code, message });
const money = (p: number) => `${p < 0 ? '-' : ''}£${(Math.abs(p) / 100).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',')}`;

/** The warnings that come from the lines alone. Used by the builder and again whenever a draft is edited. */
export function lineWarnings(lines: InvoiceLine[], kind: InvoiceKind): InvoiceWarning[] {
  const out: InvoiceWarning[] = [];
  const bad = [...new Set(lines.map((l) => Number(l.vat_rate)).filter((r) => !(ALLOWED_VAT_RATES as readonly number[]).includes(r)))];
  if (bad.length) out.push(warn('block', 'vat_rate', `VAT rate ${bad.map((r) => `${r}%`).join(', ')} is not 0%, 5% or 20%. Fix the line before pushing.`));
  const uncat = lines.filter((l) => l.kind === 'item' && (!l.category || l.category === 'default')).length;
  if (uncat) out.push(warn('warn', 'no_category', `${uncat} line${uncat === 1 ? ' has' : 's have'} no category, so ${uncat === 1 ? 'it posts' : 'they post'} to the default QuickBooks item.`));
  if (!lines.length) out.push(warn('block', 'no_lines', 'The invoice has no lines.'));
  const t = totalsOfLines(lines);
  if (kind === 'final' && t.gross_pence < 0) out.push(warn('block', 'negative_balance', `The balance would be ${money(t.gross_pence)}: more has been invoiced than the quote. Check the deposit and stage invoices.`));
  else if (kind === 'final' && lines.length && t.gross_pence === 0) out.push(warn('warn', 'nothing_owed', 'Nothing is left to invoice: the balance is £0.00.'));
  if (kind !== 'final' && lines.length && t.gross_pence <= 0) out.push(warn('block', 'not_positive', 'The invoice total must be more than £0.00.'));
  if (t.by_rate.some((r) => r.net_pence < 0) && t.gross_pence >= 0) out.push(warn('warn', 'negative_rate', `The net at ${t.by_rate.filter((r) => r.net_pence < 0).map((r) => `${r.rate}%`).join(', ')} VAT is below zero: the deductions do not fall at the same rates as the items. Check before pushing.`));
  return out;
}

const LINE_CODES = new Set(['vat_rate', 'no_category', 'no_lines', 'negative_balance', 'nothing_owed', 'not_positive', 'negative_rate']);
/** The non-line warnings the builder raised, with the line warnings worked out again from the lines as they are now. */
export const refreshWarnings = (existing: InvoiceWarning[], lines: InvoiceLine[], kind: InvoiceKind) => [...existing.filter((w) => !LINE_CODES.has(w.code)), ...lineWarnings(lines, kind)];

function quoteWarnings(quote: BuilderQuote | null): InvoiceWarning[] {
  if (!quote) return [warn('block', 'no_accepted_quote', 'The project has no accepted quote.')];
  const out: InvoiceWarning[] = [];
  if (quote.status !== 'accepted') out.push(warn('block', 'no_accepted_quote', `Quote ${quote.number} has not been accepted.`));
  const bad = [...new Set(quoteItemLines(quote.content).map((l) => Number(l.vat_rate)).filter((r) => !(ALLOWED_VAT_RATES as readonly number[]).includes(r)))];
  if (bad.length) out.push(warn('block', 'vat_rate', `Quote ${quote.number} has a line at ${bad.map((r) => `${r}%`).join(', ')} VAT: only 0%, 5% and 20% can be invoiced.`));
  return out;
}

/** Invoices that count: raised (pushed or later) and not voided. Drafts count for nothing until they are pushed. */
export const isRaised = (i: Pick<InvoiceRow, 'status'>) => i.status !== 'draft' && i.status !== 'void';

/**
 * Gross invoiced towards the quote so far: the project's raised deposit and stage invoices, each less the raised credit notes
 * against it (as the final invoice deducts them), never below zero each. `excludeId` leaves out the draft being checked.
 */
export function raisedTowardsQuote(prior: InvoiceRow[], projectId: string, excludeId?: string | null): number {
  const mine = prior.filter((i) => i.project_id === projectId && i.id !== excludeId);
  const credits = mine.filter((i) => isRaised(i) && i.kind === 'credit_note');
  return mine
    .filter((i) => isRaised(i) && (i.kind === 'deposit' || i.kind === 'stage'))
    .reduce((a, i) => a + Math.max(0, i.gross_pence - credits.filter((c) => c.credit_for === i.id).reduce((s, c) => s + c.gross_pence, 0)), 0);
}

/** Gross already credited on an invoice: every credit note against it that is not void (drafts too, so two drafts cannot both pass). */
export function creditedSoFar(prior: InvoiceRow[], invoiceId: string, excludeId?: string | null): number {
  return prior.filter((c) => c.kind === 'credit_note' && c.credit_for === invoiceId && c.status !== 'void' && c.id !== excludeId).reduce((a, c) => a + c.gross_pence, 0);
}

const sameLabel = (a: string | null | undefined, b: string | null | undefined) => String(a ?? '').trim().toLowerCase() === String(b ?? '').trim().toLowerCase();

/** The other stage invoices (draft or raised, not void) with this label on the project. */
const sameStage = (prior: InvoiceRow[], projectId: string, label: string | null, excludeId?: string | null) =>
  prior.filter((i) => i.kind === 'stage' && i.status !== 'void' && i.project_id === projectId && i.id !== excludeId && sameLabel(i.stage_label, label));

const stageExists = (others: InvoiceRow[]) =>
  warn('warn', 'stage_exists', others.some(isRaised) ? 'A stage invoice with this label has already been raised for this project.' : 'There is already a draft stage invoice with this label for this project.');

/** What a saved draft is checked against when it is edited: the quote (deposit, stage), the invoice it credits, the project's invoices. */
export type LimitContext = { quote?: BuilderQuote | null; invoice?: InvoiceRow | null; prior?: InvoiceRow[] };

/** The warnings limitWarnings works out; on an edit they replace the ones the draft had, never add to them. */
export const LIMIT_CODES = new Set(['no_source', 'no_accepted_quote', 'deposit_over_total', 'over_invoiced', 'stage_exists', 'over_credit']);

/**
 * The money limits for a draft as it is now, the same rules the builder applies: a deposit no more than the quote, deposits and
 * stages together no more than the quote (net of credit notes against them), a credit no more than is left on the invoice. A
 * deposit, stage or credit note whose source cannot be found is blocked. Nothing for a final (its limit is the balance line rule).
 */
export function limitWarnings(
  d: { id?: string | null; kind: InvoiceKind; project_id: string; gross_pence: number; stage_label?: string | null; credit_for?: string | null },
  ctx: LimitContext,
): InvoiceWarning[] {
  const out: InvoiceWarning[] = [];
  const prior = ctx.prior ?? [];
  if (d.kind === 'deposit' || d.kind === 'stage') {
    const q = ctx.quote;
    if (!q) return [warn('block', 'no_source', 'The quote this draft was made from cannot be found.')];
    if (q.status !== 'accepted') out.push(warn('block', 'no_accepted_quote', `Quote ${q.number} has not been accepted.`));
    const gross = totalsOf(q.content).gross;
    const raised = raisedTowardsQuote(prior, d.project_id, d.id);
    if (d.kind === 'deposit' && d.gross_pence > gross) out.push(warn('block', 'deposit_over_total', `The deposit (${money(d.gross_pence)}) is more than the quote total (${money(gross)}).`));
    else if (raised + d.gross_pence > gross) out.push(warn('block', 'over_invoiced', `With this invoice, deposits and stages would come to ${money(raised + d.gross_pence)}, more than the quote total (${money(gross)}).`));
    if (d.kind === 'stage') {
      const others = sameStage(prior, d.project_id, d.stage_label ?? null, d.id);
      if (others.length) out.push(stageExists(others));
    }
  } else if (d.kind === 'credit_note') {
    const inv = ctx.invoice;
    if (!inv || inv.id !== d.credit_for) return [warn('block', 'no_source', 'The invoice this credit note corrects cannot be found.')];
    const left = inv.gross_pence - creditedSoFar(prior, inv.id, d.id);
    if (d.gross_pence > left) out.push(warn('block', 'over_credit', `The credit (${money(d.gross_pence)}) is more than is left to credit on the invoice (${money(left)}).`));
  }
  return out;
}

/** Blocks an edit cannot clear (nothing in a draft's editable fields changes them). A draft that has one is not saved. */
export const PERMANENT_BLOCKS = new Set(['no_reason', 'credit_of_credit', 'credit_of_draft', 'credit_of_void']);

function finish(base: Omit<InvoiceDraft, 'totals' | 'warnings'>, warnings: InvoiceWarning[]): InvoiceDraft {
  const all = [...warnings, ...lineWarnings(base.lines, base.kind)];
  // One warning per code: the first is the most specific.
  const seen = new Set<string>();
  const uniq = all.filter((w) => (seen.has(w.code) ? false : (seen.add(w.code), true)));
  return { ...base, totals: totalsOfLines(base.lines), warnings: uniq };
}

function paymentLines(prefix: string, description: string, gross: number, quote: BuilderQuote, category: string): { lines: InvoiceLine[]; short: number } {
  const basis = totalsOf(quote.content).byRate.map((r) => ({ rate: r.rate, gross_pence: r.net + r.vat }));
  const { parts, short_pence } = splitGross(gross, basis);
  const lines = parts.map<InvoiceLine>((p) => ({
    id: `${prefix}-r${p.rate}`,
    kind: 'item',
    description,
    ...(parts.length > 1 ? { detail: `The part at ${p.rate}% VAT, in proportion to the quote` } : {}),
    qty: 1,
    unit_pence: p.net_pence,
    vat_rate: p.rate,
    net_pence: p.net_pence,
    vat_pence: p.vat_pence,
    category,
    tech_code: null,
    quote_line_id: null,
  }));
  return { lines, short: short_pence };
}

const ref = (q: BuilderQuote) => `${q.title} (${q.number})`;

// ---------------------------------------------------------------------------------------------------------------------
// Deposit

/**
 * The deposit invoice: crm_quotes.deposit_pence (gross) once the quote is accepted. One line per VAT rate the quote uses (one line
 * when the quote has one rate), split in proportion to each rate's share of the quote's gross. Due on issue by default.
 * `prior` is the project's invoices, to warn about a deposit already invoiced.
 */
export function buildDeposit(quote: BuilderQuote, project: BuilderProject, opts: BuildOpts & { prior?: InvoiceRow[] } = {}): InvoiceDraft {
  const warnings = quoteWarnings(quote);
  const dates = datesOf(opts, DEPOSIT_TERMS_DAYS);
  const dep = Math.round(Number(quote.deposit_pence) || 0);
  const gross = totalsOf(quote.content).gross;
  const raised = raisedTowardsQuote(opts.prior ?? [], project.id);
  let lines: InvoiceLine[] = [];
  if (dep <= 0) warnings.push(warn('block', 'no_deposit', `Quote ${quote.number} has no deposit.`));
  else if (dep > gross) warnings.push(warn('block', 'deposit_over_total', `The deposit (${money(dep)}) is more than the quote total (${money(gross)}).`));
  else if (raised + dep > gross) warnings.push(warn('block', 'over_invoiced', `With this deposit, deposits and stages would come to ${money(raised + dep)}, more than the quote total (${money(gross)}).`));
  else {
    const r = paymentLines('dep', `Deposit for ${ref(quote)}`, dep, quote, 'deposit');
    lines = r.lines;
    if (r.short) warnings.push(warn('info', 'deposit_rounded', `${money(dep)} cannot be split into net and VAT exactly; the invoice is ${money(dep - r.short)}.`));
  }
  const already = (opts.prior ?? []).filter((i) => i.kind === 'deposit' && i.status !== 'void' && i.project_id === project.id);
  if (already.length) warnings.push(warn('warn', 'deposit_exists', already.some(isRaised) ? 'A deposit invoice has already been raised for this project.' : 'There is already a draft deposit invoice for this project.'));
  return finish({ project_id: project.id, quote_id: quote.id, kind: 'deposit', title: `Deposit: ${ref(quote)}`, stage_label: null, credit_for: null, lines, ...dates }, warnings);
}

// ---------------------------------------------------------------------------------------------------------------------
// Stage

/**
 * A stage invoice: a fixed gross amount, or a percentage of the quote's gross rounded down to the penny (the HX-OG-05 schedule's
 * rule). VAT split as for the deposit. `prior` (the project's invoices) stops the deposits and stages invoiced (net of credit notes
 * against them) going over the quote, and flags another stage with the same label.
 */
export function buildStage(quote: BuilderQuote, project: BuilderProject, stage: StageInput, opts: BuildOpts & { prior?: InvoiceRow[] } = {}): InvoiceDraft {
  const warnings = quoteWarnings(quote);
  const dates = datesOf(opts, DEFAULT_TERMS_DAYS);
  const gross = totalsOf(quote.content).gross;
  const label = String(stage.label ?? '').trim().slice(0, 120) || 'Stage payment';
  const amount =
    stage.amount_pence != null && Number.isFinite(Number(stage.amount_pence))
      ? Math.round(Number(stage.amount_pence))
      : stage.percent != null && Number(stage.percent) > 0 && Number(stage.percent) <= 100
        ? Math.floor((gross * Number(stage.percent)) / 100)
        : 0;
  let lines: InvoiceLine[] = [];
  const raisedGross = raisedTowardsQuote(opts.prior ?? [], project.id);
  if (amount <= 0) warnings.push(warn('block', 'no_amount', 'The stage needs an amount or a percentage above zero.'));
  else if (raisedGross + amount > gross) warnings.push(warn('block', 'over_invoiced', `With this stage, deposits and stages would come to ${money(raisedGross + amount)}, more than the quote total (${money(gross)}).`));
  else {
    const r = paymentLines(`stg-${slug(label)}`, `${label}: ${ref(quote)}`, amount, quote, 'stage');
    lines = r.lines;
    if (r.short) warnings.push(warn('info', 'stage_rounded', `${money(amount)} cannot be split into net and VAT exactly; the invoice is ${money(amount - r.short)}.`));
  }
  const others = sameStage(opts.prior ?? [], project.id, label);
  if (others.length) warnings.push(stageExists(others));
  return finish({ project_id: project.id, quote_id: quote.id, kind: 'stage', title: `${label}: ${ref(quote)}`, stage_label: label, credit_for: null, lines, ...dates }, warnings);
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 24) || 'stage';

// ---------------------------------------------------------------------------------------------------------------------
// Final

/** Net and VAT by rate on an invoice's lines. */
function byRateOf(lines: InvoiceLine[]): Map<number, { net: number; vat: number; category: string }> {
  const m = new Map<number, { net: number; vat: number; category: string }>();
  for (const l of lines) {
    const r = Number(l.vat_rate) || 0;
    const cur = m.get(r) ?? { net: 0, vat: 0, category: l.category || 'default' };
    cur.net += l.net_pence;
    cur.vat += l.vat_pence;
    m.set(r, cur);
  }
  return m;
}

/** Title for the final invoice: the HX project ref, the quote number and the install date, where known. */
export function finalTitle(quote: BuilderQuote, project: BuilderProject): string {
  const inst = project.install_at ? londonYmd(new Date(project.install_at)) : null;
  return ['Final invoice', project.project_ref, quote.number, inst ? `installed ${longDate(inst)}` : null].filter(Boolean).join(' · ');
}

/** The memo / private note for QuickBooks: the same facts as the title, for the push to use. */
export function invoiceMemo(draft: Pick<InvoiceDraft, 'kind' | 'title'>, quote: Pick<BuilderQuote, 'number'> | null, project: BuilderProject): string {
  const inst = project.install_at ? londonYmd(new Date(project.install_at)) : null;
  return [project.project_ref, quote?.number ?? null, draft.kind === 'final' && inst ? `Installed ${inst}` : null, draft.title].filter(Boolean).join(' | ').slice(0, 1000);
}

/**
 * The final invoice: every charged quote line in full (text and internal lines left out; qty, unit, VAT, description and detail
 * copied), then each deposit and stage invoice already raised shown as a deduction, one line per VAT rate it was charged at,
 * reversing exactly the net and VAT it charged, less any credit notes raised against it. Drafts and voided invoices are not
 * deducted (a draft has not been issued; it is flagged instead). So the gross is what is still owed under the quote.
 */
export function buildFinal(quote: BuilderQuote | null, project: BuilderProject, priorInvoices: InvoiceRow[], opts: BuildOpts = {}): InvoiceDraft {
  const dates = datesOf(opts, DEFAULT_TERMS_DAYS);
  const warnings = quoteWarnings(quote);
  if (!quote || quote.status !== 'accepted') {
    return finish({ project_id: project.id, quote_id: quote?.id ?? null, kind: 'final', title: 'Final invoice', stage_label: null, credit_for: null, lines: [], ...dates }, warnings);
  }
  const items: InvoiceLine[] = quoteItemLines(quote.content).map((l) => {
    const c = categorise(l.description, project.tech_codes);
    return {
      id: `q-${l.id}`,
      kind: 'item',
      description: l.description,
      ...(l.detail ? { detail: l.detail } : {}),
      qty: l.qty,
      unit_pence: l.unit_pence,
      vat_rate: Number(l.vat_rate) || 0,
      ...priceOf(l),
      category: c.category,
      tech_code: c.tech_code,
      quote_line_id: l.id,
    };
  });

  const mine = priorInvoices.filter((i) => i.project_id === project.id);
  const toDeduct = mine.filter((i) => isRaised(i) && (i.kind === 'deposit' || i.kind === 'stage')).sort((a, b) => (a.issue_date ?? a.created_at).localeCompare(b.issue_date ?? b.created_at) || a.id.localeCompare(b.id));
  const credits = mine.filter((i) => isRaised(i) && i.kind === 'credit_note');
  const deductions: InvoiceLine[] = [];
  for (const inv of toDeduct) {
    const charged = byRateOf(inv.lines);
    for (const cn of credits.filter((c) => c.credit_for === inv.id)) {
      for (const [rate, v] of byRateOf(cn.lines)) {
        const cur = charged.get(rate) ?? { net: 0, vat: 0, category: v.category };
        cur.net -= v.net;
        cur.vat -= v.vat;
        charged.set(rate, cur);
      }
    }
    const what = inv.kind === 'deposit' ? 'deposit' : inv.stage_label ? `stage payment (${inv.stage_label})` : 'stage payment';
    const no = inv.qbo_doc_number ? ` invoice ${inv.qbo_doc_number}` : '';
    for (const [rate, v] of [...charged.entries()].sort((a, b) => a[0] - b[0])) {
      if (v.net === 0 && v.vat === 0) continue;
      deductions.push({
        id: `ded-${inv.id}-r${rate}`,
        kind: 'deduction',
        description: `Less ${what} invoiced${no}`,
        qty: 1,
        unit_pence: -v.net,
        vat_rate: rate,
        net_pence: -v.net,
        vat_pence: -v.vat,
        category: v.category,
        tech_code: null,
        deducts_invoice_id: inv.id,
        quote_line_id: null,
      });
    }
    if (inv.quote_id && inv.quote_id !== quote.id) warnings.push(warn('info', 'other_quote', `The ${what}${no} was raised against another quote; it is deducted all the same.`));
  }
  const drafts = mine.filter((i) => i.status === 'draft' && (i.kind === 'deposit' || i.kind === 'stage'));
  if (drafts.length) warnings.push(warn('info', 'draft_not_deducted', `${drafts.length} draft deposit or stage invoice${drafts.length === 1 ? ' is' : 's are'} not deducted: only invoices that have been pushed count.`));
  if (mine.some((i) => i.kind === 'final' && isRaised(i))) warnings.push(warn('block', 'final_exists', 'A final invoice has already been raised for this project. Use a credit note to correct it.'));
  else if (mine.some((i) => i.kind === 'final' && i.status === 'draft')) warnings.push(warn('warn', 'final_draft_exists', 'There is already a draft final invoice for this project.'));
  if (!project.install_at) warnings.push(warn('warn', 'no_install_date', 'The project has no install date.'));
  if (!project.project_ref) warnings.push(warn('warn', 'no_project_ref', 'The project has no HX reference yet.'));

  return finish({ project_id: project.id, quote_id: quote.id, kind: 'final', title: finalTitle(quote, project), stage_label: null, credit_for: null, lines: [...items, ...deductions], ...dates }, warnings);
}

// ---------------------------------------------------------------------------------------------------------------------
// Credit note

export type CreditOpts = BuildOpts & {
  /** Ids of item lines of the invoice to credit in full. */
  lines?: string[];
  /** A gross amount to credit, split across the invoice's VAT rates in proportion. */
  amount_pence?: number;
  reason: string;
  /** Credit notes already raised against this invoice, so the total credited never passes what was invoiced. */
  priorCredits?: InvoiceRow[];
};

/**
 * A credit note correcting an invoice that has been issued: chosen lines in full, or an amount, or (neither) everything not yet
 * credited. Amounts are positive on a 'credit_note'. Due on issue unless terms_days says otherwise.
 */
export function buildCreditNote(invoice: InvoiceRow, opts: CreditOpts): InvoiceDraft {
  const warnings: InvoiceWarning[] = [];
  const dates = datesOf(opts, 0);
  const reason = String(opts.reason ?? '').trim().slice(0, 300);
  if (!reason) warnings.push(warn('block', 'no_reason', 'Say why the credit note is being raised.'));
  if (invoice.kind === 'credit_note') warnings.push(warn('block', 'credit_of_credit', 'A credit note cannot be credited.'));
  if (invoice.status === 'draft') warnings.push(warn('block', 'credit_of_draft', 'This invoice is still a draft: edit it instead.'));
  if (invoice.status === 'void') warnings.push(warn('block', 'credit_of_void', 'This invoice has been voided.'));
  const left = invoice.gross_pence - creditedSoFar(opts.priorCredits ?? [], invoice.id);

  let lines: InvoiceLine[] = [];
  if (opts.lines && opts.lines.length) {
    const want = new Set(opts.lines);
    const chosen = invoice.lines.filter((l) => want.has(l.id));
    if (chosen.length !== want.size) warnings.push(warn('block', 'unknown_line', 'A chosen line is not on the invoice.'));
    if (chosen.some((l) => l.kind !== 'item' || l.net_pence < 0)) warnings.push(warn('block', 'credit_deduction', 'Deduction and negative lines cannot be credited on their own.'));
    lines = chosen.filter((l) => l.kind === 'item' && l.net_pence >= 0).map((l) => ({ ...l, id: `cn-${l.id}`, net_pence: l.net_pence, vat_pence: l.vat_pence, deducts_invoice_id: null }));
  } else {
    const amount = opts.amount_pence != null ? Math.round(Number(opts.amount_pence)) : left;
    if (!(amount > 0)) warnings.push(warn('block', 'no_amount', 'The credit must be more than £0.00.'));
    else {
      const rates = byRateOf(invoice.lines);
      const basis = [...rates.entries()].map(([rate, v]) => ({ rate, gross_pence: v.net + v.vat }));
      const { parts, short_pence } = splitGross(amount, basis);
      lines = parts.map((p) => ({
        id: `cn-r${p.rate}`,
        kind: 'item' as const,
        description: `Credit: ${reason || 'correction'}`,
        qty: 1,
        unit_pence: p.net_pence,
        vat_rate: p.rate,
        net_pence: p.net_pence,
        vat_pence: p.vat_pence,
        category: rates.get(p.rate)?.category ?? 'default',
        tech_code: null,
        quote_line_id: null,
      }));
      if (short_pence) warnings.push(warn('info', 'credit_rounded', `${money(amount)} cannot be split into net and VAT exactly; the credit is ${money(amount - short_pence)}.`));
    }
  }
  const t = totalsOfLines(lines);
  if (t.gross_pence > left) warnings.push(warn('block', 'over_credit', `The credit (${money(t.gross_pence)}) is more than is left to credit on the invoice (${money(left)}).`));
  const no = invoice.qbo_doc_number ? `invoice ${invoice.qbo_doc_number}` : invoice.title || 'invoice';
  return finish(
    { project_id: invoice.project_id, quote_id: invoice.quote_id, kind: 'credit_note', title: `Credit note for ${no}${reason ? `: ${reason}` : ''}`.slice(0, 300), stage_label: null, credit_for: invoice.id, lines, ...dates },
    warnings,
  );
}

// ---------------------------------------------------------------------------------------------------------------------
// Editing a draft

export type DraftPatch = { title?: unknown; issue_date?: unknown; due_date?: unknown; stage_label?: unknown; lines?: unknown };
export type PatchResult =
  | { ok: true; fields: { title?: string; issue_date?: string; due_date?: string; stage_label?: string | null; lines: InvoiceLine[]; net_pence: number; vat_pence: number; gross_pence: number; warnings: InvoiceWarning[] } }
  | { ok: false; error: string };

/**
 * A draft after an edit, checked: item lines may be changed, added or removed (each repriced by the quote's rule), deduction lines
 * are kept exactly as built (they mirror invoices already raised), totals and line warnings are worked out again, and so are the
 * money limits (limitWarnings) against `ctx`, replacing the ones the draft had. Pure.
 */
export function applyDraftPatch(
  row: Pick<InvoiceRow, 'id' | 'kind' | 'project_id' | 'stage_label' | 'credit_for' | 'lines' | 'warnings' | 'issue_date' | 'due_date'>,
  patch: DraftPatch,
  projectCodes: readonly string[] | null,
  ctx: LimitContext,
): PatchResult {
  const fields: Partial<Extract<PatchResult, { ok: true }>['fields']> = {};
  if (patch.title !== undefined) {
    const t = String(patch.title ?? '').trim().slice(0, 300);
    if (!t) return { ok: false, error: 'The title cannot be empty.' };
    fields.title = t;
  }
  if (patch.stage_label !== undefined) fields.stage_label = String(patch.stage_label ?? '').trim().slice(0, 120) || null;
  if (patch.issue_date !== undefined) {
    if (!isYmd(patch.issue_date)) return { ok: false, error: 'The issue date must be a date (YYYY-MM-DD).' };
    fields.issue_date = patch.issue_date;
  }
  if (patch.due_date !== undefined) {
    if (!isYmd(patch.due_date)) return { ok: false, error: 'The due date must be a date (YYYY-MM-DD).' };
    fields.due_date = patch.due_date;
  }
  const issue = fields.issue_date ?? row.issue_date;
  const due = fields.due_date ?? row.due_date;
  if (issue && due && due < issue) return { ok: false, error: 'The due date cannot be before the issue date.' };

  let lines = row.lines;
  if (patch.lines !== undefined) {
    if (!Array.isArray(patch.lines) || patch.lines.length > 200) return { ok: false, error: 'Lines must be a list.' };
    const items: InvoiceLine[] = [];
    const ids = new Set<string>();
    for (const [i, raw] of (patch.lines as unknown[]).entries()) {
      const l = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
      if (l.kind === 'deduction') continue; // deductions come from the saved draft, never from the request
      const description = String(l.description ?? '').trim().slice(0, 300);
      if (!description) return { ok: false, error: `Line ${i + 1} needs a description.` };
      const qty = Number(l.qty);
      if (!Number.isFinite(qty) || qty < 0 || qty > 100000) return { ok: false, error: `Line ${i + 1}: the quantity must be between 0 and 100,000.` };
      const unit = Number(l.unit_pence);
      if (!Number.isInteger(unit) || Math.abs(unit) > 1_000_000_000) return { ok: false, error: `Line ${i + 1}: the price must be whole pence.` };
      const rate = Number(l.vat_rate);
      if (!(ALLOWED_VAT_RATES as readonly number[]).includes(rate)) return { ok: false, error: `Line ${i + 1}: VAT must be 0%, 5% or 20%.` };
      let id = String(l.id ?? '').slice(0, 80) || `e-${i + 1}`;
      while (ids.has(id)) id = `${id}x`;
      ids.add(id);
      const auto = categorise(description, projectCodes);
      const category = typeof l.category === 'string' && /^[a-z_]{1,40}$/.test(l.category) ? l.category : auto.category;
      const tech = typeof l.tech_code === 'string' && /^[A-Z]{2}$/.test(l.tech_code) ? l.tech_code : auto.tech_code;
      const detail = String(l.detail ?? '').trim().slice(0, 600);
      items.push({
        id,
        kind: 'item',
        description,
        ...(detail ? { detail } : {}),
        qty,
        unit_pence: unit,
        vat_rate: rate,
        ...priceOf({ qty, unit_pence: unit, vat_rate: rate }),
        category,
        tech_code: tech,
        quote_line_id: typeof l.quote_line_id === 'string' ? l.quote_line_id.slice(0, 80) : null,
      });
    }
    lines = [...items, ...row.lines.filter((l) => l.kind === 'deduction')];
  }
  const t = totalsOfLines(lines);
  const stage_label = fields.stage_label !== undefined ? fields.stage_label : row.stage_label;
  const limits = limitWarnings({ id: row.id, kind: row.kind, project_id: row.project_id, gross_pence: t.gross_pence, stage_label, credit_for: row.credit_for }, ctx);
  // A final has no limits here: what it was built with stays.
  const kept = row.kind === 'final' ? (row.warnings ?? []) : (row.warnings ?? []).filter((w) => !LIMIT_CODES.has(w.code));
  return { ok: true, fields: { ...fields, lines, net_pence: t.net_pence, vat_pence: t.vat_pence, gross_pence: t.gross_pence, warnings: [...limits, ...refreshWarnings(kept, lines, row.kind)] } };
}

/** May this row be deleted? Only a draft that was never sent to QuickBooks (no id, no push attempted). HAP only. */
export const mayDelete = (r: Pick<InvoiceRow, 'status' | 'qbo_invoice_id' | 'push_request_id'>) => r.status === 'draft' && !r.qbo_invoice_id && !r.push_request_id;
/** May this row be edited? Only a draft never pushed. */
export const mayEdit = mayDelete;

/** Does any warning stop the push? */
export const isBlocked = (warnings: InvoiceWarning[]) => warnings.some((w) => w.level === 'block');
