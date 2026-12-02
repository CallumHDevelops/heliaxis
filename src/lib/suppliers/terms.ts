/**
 * Supplier and subcontractor payment terms, and the due date they give a supplier invoice. PURE: no database, no clock.
 * Dates are whole days as ISO strings (YYYY-MM-DD); arithmetic is done at noon UTC so the clock change never moves a day.
 *
 * The kinds (supabase/supplier-accounts.sql, supplier_terms.kind):
 *  - proforma            pay before dispatch: due on the invoice date.
 *  - on_delivery         due on the delivery date (the invoice date when we don't know the delivery date).
 *  - days_from_invoice   N days after the invoice date (7, 14, 30 …).
 *  - days_end_of_month   "N days end of month". Two readings are in use in the UK, so each term says which (eom_rule):
 *        'days_after_month_end' (the default): N days after the last day of the invoice month.
 *              30 days EOM, invoice 15 Jan 2027 → 31 Jan + 30 days = 2 Mar 2027.
 *        'month_end_after': the last day of the month N/30 months after the invoice month (N must be a multiple of 30).
 *              30 days EOM, invoice 15 Jan 2027 → 28 Feb 2027; 60 days EOM → 31 Mar 2027.
 *  - custom              N days from the invoice date (basis 'invoice_date') or from the end of the invoice month
 *                        (basis 'month_end', read with the term's eom_rule as above).
 */

export const TERMS_KINDS = ['proforma', 'on_delivery', 'days_from_invoice', 'days_end_of_month', 'custom'] as const;
export type TermsKind = (typeof TERMS_KINDS)[number];
export const TERMS_BASES = ['invoice_date', 'month_end'] as const;
export type TermsBasis = (typeof TERMS_BASES)[number];
export const EOM_RULES = ['days_after_month_end', 'month_end_after'] as const;
export type EomRule = (typeof EOM_RULES)[number];

export type Terms = {
  kind: TermsKind;
  /** Days for days_from_invoice, days_end_of_month and custom; ignored for proforma and on_delivery. */
  days: number | null;
  /** custom only: count from the invoice date or from the end of the invoice month. */
  basis?: TermsBasis | null;
  /** How "end of month" is read (days_end_of_month, and custom from month end). Default 'days_after_month_end'. */
  eom_rule?: EomRule | null;
};

export const KIND_LABEL: Record<TermsKind, string> = {
  proforma: 'Proforma (pay before dispatch)',
  on_delivery: 'On delivery',
  days_from_invoice: 'Days from invoice',
  days_end_of_month: 'Days end of month',
  custom: 'Custom',
};
export const EOM_RULE_LABEL: Record<EomRule, string> = {
  days_after_month_end: 'N days after the end of the invoice month',
  month_end_after: 'Last day of the month N/30 months after the invoice month',
};

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const pad = (n: number) => String(n).padStart(2, '0');
const utc = (s: string) => Date.parse(`${s}T12:00:00Z`);
const fromUtc = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** A real calendar day (rejects 2027-02-29, 2026-13-01 …). */
export function isDay(s: unknown): s is string {
  if (typeof s !== 'string' || !ISO.test(s)) return false;
  const t = utc(s);
  return Number.isFinite(t) && fromUtc(t) === s;
}

export const addDays = (s: string, n: number) => fromUtc(utc(s) + n * 86_400_000);
export const daysBetween = (a: string, b: string) => Math.round((utc(b) - utc(a)) / 86_400_000);
export const lastDayOfMonth = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
/** The last day of `s`'s month, `plusMonths` months on (0 = the same month). Handles December → January and leap years. */
export function monthEnd(s: string, plusMonths = 0): string {
  const t = Number(s.slice(0, 4)) * 12 + (Number(s.slice(5, 7)) - 1) + plusMonths;
  const y = Math.floor(t / 12);
  const m = (t % 12) + 1;
  return `${y}-${pad(m)}-${pad(lastDayOfMonth(y, m))}`;
}

const wholeDays = (d: number | null | undefined) => (typeof d === 'number' && Number.isInteger(d) && d >= 0 ? d : null);

/** From the end of the invoice month, read with the term's rule. Null when the rule cannot be applied (month_end_after with N not a multiple of 30). */
function fromMonthEnd(invoiceDate: string, days: number, rule: EomRule): string | null {
  if (rule === 'month_end_after') {
    if (days % 30 !== 0) return null;
    return monthEnd(invoiceDate, days / 30);
  }
  return addDays(monthEnd(invoiceDate), days);
}

export type DueResult = { due: string; explain: string } | { due: null; explain: string };

/**
 * The due date a supplier invoice gets from the supplier's terms. `deliveryDate` is only used by on_delivery terms.
 * Null with a reason when it can't be worked out (no invoice date, terms incomplete): never a guess.
 */
export function dueDate(invoiceDate: string | null | undefined, terms: Terms | null | undefined, opts: { deliveryDate?: string | null } = {}): DueResult {
  if (!isDay(invoiceDate)) return { due: null, explain: 'No invoice date, so no due date from terms.' };
  if (!terms) return { due: null, explain: 'No payment terms are set for this supplier.' };
  const days = wholeDays(terms.days);
  const rule: EomRule = terms.eom_rule ?? 'days_after_month_end';
  switch (terms.kind) {
    case 'proforma':
      return { due: invoiceDate, explain: 'Proforma: due on the invoice date (pay before dispatch).' };
    case 'on_delivery':
      return isDay(opts.deliveryDate)
        ? { due: opts.deliveryDate, explain: 'On delivery: due on the delivery date.' }
        : { due: invoiceDate, explain: 'On delivery: no delivery date known, so due on the invoice date.' };
    case 'days_from_invoice':
      if (days === null) return { due: null, explain: 'The terms have no number of days.' };
      return { due: addDays(invoiceDate, days), explain: `${days} days from the invoice date.` };
    case 'days_end_of_month': {
      if (days === null) return { due: null, explain: 'The terms have no number of days.' };
      const due = fromMonthEnd(invoiceDate, days, rule);
      if (!due) return { due: null, explain: `${days} days is not a whole number of months, so "last day of the month" terms cannot be applied.` };
      return { due, explain: rule === 'month_end_after' ? `${days} days end of month: the last day of the month ${days / 30} month${days === 30 ? '' : 's'} after the invoice month.` : `${days} days after the end of the invoice month.` };
    }
    case 'custom': {
      if (days === null) return { due: null, explain: 'The terms have no number of days.' };
      if (terms.basis === 'month_end') {
        const due = fromMonthEnd(invoiceDate, days, rule);
        if (!due) return { due: null, explain: `${days} days is not a whole number of months, so "last day of the month" terms cannot be applied.` };
        return { due, explain: `${days} days from the end of the invoice month.` };
      }
      return { due: addDays(invoiceDate, days), explain: `${days} days from the invoice date.` };
    }
    default:
      return { due: null, explain: 'Unknown terms.' };
  }
}

export type DueComparison = {
  /** The date to use: the earlier of the two, or whichever exists. */
  use: string | null;
  source: 'same' | 'stated' | 'computed' | 'none';
  /** True when both exist and they are different days: flag it. */
  differs: boolean;
  /** stated − computed in days (negative: the invoice asks for payment sooner than the terms). */
  diffDays: number;
  message: string | null;
};

/**
 * The invoice's stated due date against the one the terms give. Brief: "If the invoice states a different due date, flag the
 * difference; use the earlier date unless I change it." So: same → use it; different → the earlier, flagged; one missing → the other.
 */
export function compareDueDates(stated: string | null | undefined, computed: string | null | undefined): DueComparison {
  const s = isDay(stated) ? stated : null;
  const c = isDay(computed) ? computed : null;
  if (!s && !c) return { use: null, source: 'none', differs: false, diffDays: 0, message: 'No due date on the invoice and none from the terms.' };
  if (!s) return { use: c, source: 'computed', differs: false, diffDays: 0, message: null };
  if (!c) return { use: s, source: 'stated', differs: false, diffDays: 0, message: null };
  const diff = daysBetween(c, s);
  if (diff === 0) return { use: s, source: 'same', differs: false, diffDays: 0, message: null };
  const earlier = diff < 0 ? s : c;
  const n = Math.abs(diff);
  return {
    use: earlier,
    source: diff < 0 ? 'stated' : 'computed',
    differs: true,
    diffDays: diff,
    message: diff < 0
      ? `The invoice says it is due ${n} day${n === 1 ? '' : 's'} sooner than the terms allow (${s} instead of ${c}). Using the invoice's date, the earlier one.`
      : `The invoice says it is due ${n} day${n === 1 ? '' : 's'} later than the terms (${s} instead of ${c}). Using the terms' date, the earlier one.`,
  };
}

/** "30 days end of month", "Proforma", "14 days". */
export function termsLabel(t: Terms | null | undefined): string {
  if (!t) return 'No terms set';
  const d = wholeDays(t.days);
  switch (t.kind) {
    case 'proforma':
      return 'Proforma';
    case 'on_delivery':
      return 'On delivery';
    case 'days_from_invoice':
      return d === null ? 'Days from invoice' : `${d} days`;
    case 'days_end_of_month':
      return d === null ? 'End of month' : `${d} days end of month`;
    case 'custom':
      return d === null ? 'Custom' : t.basis === 'month_end' ? `${d} days from month end` : `${d} days from invoice`;
    default:
      return 'Terms';
  }
}

/**
 * Days the terms usually give (for "payment performance": days we take vs their terms). Exact for invoice-based terms;
 * for end-of-month terms it depends on the invoice date, so the per-invoice dueDate() is used there instead.
 */
export function nominalDays(t: Terms | null | undefined): number | null {
  if (!t) return null;
  if (t.kind === 'proforma' || t.kind === 'on_delivery') return 0;
  return wholeDays(t.days);
}

export type TermsInput = { name: string; kind: TermsKind; days: number | null; basis: TermsBasis | null; eom_rule: EomRule };

/** A terms row from a request, checked. Days 0–365; the kinds that need days must have them; month_end_after needs a multiple of 30. */
export function cleanTerms(b: Record<string, unknown>): { ok: true; terms: TermsInput } | { ok: false; error: string } {
  const name = String(b.name ?? '').replace(/\s+/g, ' ').trim().slice(0, 60);
  if (!name) return { ok: false, error: 'The terms need a name, e.g. "30 days end of month".' };
  const kind = String(b.kind ?? '') as TermsKind;
  if (!TERMS_KINDS.includes(kind)) return { ok: false, error: 'Pick a kind of terms.' };
  const eom_rule = (EOM_RULES as readonly string[]).includes(String(b.eom_rule)) ? (String(b.eom_rule) as EomRule) : 'days_after_month_end';
  if (kind === 'proforma' || kind === 'on_delivery') return { ok: true, terms: { name, kind, days: null, basis: null, eom_rule } };
  const raw = b.days === '' || b.days === null || b.days === undefined ? NaN : Number(b.days);
  if (!Number.isInteger(raw) || raw < 0 || raw > 365) return { ok: false, error: 'Days must be a whole number from 0 to 365.' };
  let basis: TermsBasis | null = null;
  if (kind === 'custom') {
    basis = (TERMS_BASES as readonly string[]).includes(String(b.basis)) ? (String(b.basis) as TermsBasis) : null;
    if (!basis) return { ok: false, error: 'Custom terms count from the invoice date or from the end of the month: pick one.' };
  }
  const fromMonthEndTerms = kind === 'days_end_of_month' || basis === 'month_end';
  if (fromMonthEndTerms && eom_rule === 'month_end_after' && (raw === 0 || raw % 30 !== 0)) {
    return { ok: false, error: '"Last day of the month" terms need 30, 60, 90 … days.' };
  }
  return { ok: true, terms: { name, kind, days: raw, basis, eom_rule } };
}

/**
 * The QuickBooks Term for these terms (Type STANDARD, DueDays), or null when QuickBooks can't hold them exactly.
 * QuickBooks' STANDARD term is "due N days after the bill date"; its DATE_DRIVEN term is "due on day D of the month (next month
 * if within X days)", which can't express "N days after the end of the month" or "two months on", so end-of-month terms are not
 * sent as a Term: HAP puts the due date it works out on every bill it posts instead.
 */
export function qboTermPayload(name: string, t: Terms): { Name: string; Type: 'STANDARD'; DueDays: number; Active: true } | null {
  const clean = name.replace(/[:\t\r\n]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 31);
  if (t.kind === 'proforma' || t.kind === 'on_delivery') return { Name: clean, Type: 'STANDARD', DueDays: 0, Active: true };
  const d = wholeDays(t.days);
  if (d === null) return null;
  if (t.kind === 'days_from_invoice' || (t.kind === 'custom' && t.basis === 'invoice_date')) return { Name: clean, Type: 'STANDARD', DueDays: d, Active: true };
  return null;
}
