import { addDays, mondayOf } from '@/lib/finance/filters';
import type { Doc } from './metrics';

/**
 * The 13-week cash forecast (dashboard spec §4.2). Pure. Weeks run Monday to Sunday in London time starting with the
 * current week; each week's opening is the previous week's closing (week 1 = the bank balance), and
 * closing = opening + money in − money out, always. Nothing here is stored: scenarios only change the inputs.
 */

export type Recurring = { name: string; amount_pence: number; frequency: 'weekly' | 'monthly' | 'quarterly' | 'yearly'; next_date: string; category?: string };
export type ManualItem = { name: string; amount_pence: number; date: string };
export type PipelineDeposit = { name: string; amount_pence: number; date: string };

export type ForecastInput = {
  /** Today in London (YYYY-MM-DD). */
  today: string;
  bank_pence: number;
  /** Open customer invoices (balance > 0). */
  invoices: Doc[];
  /** Open supplier bills (balance > 0): approved, because QuickBooks only holds posted bills. */
  bills: Doc[];
  /** Supplier invoices in the inbox not yet approved (their own shade). */
  awaiting_approval?: { name: string; amount_pence: number; due_date: string }[];
  /** Open purchase orders not yet invoiced, dated by required-by date + supplier terms. */
  open_pos?: { name: string; amount_pence: number; date: string }[];
  /** Stage payments on accepted projects that are not invoiced yet. */
  scheduled_stages?: ManualItem[];
  pipeline?: PipelineDeposit[];
  include_pipeline?: boolean;
  manual_in?: ManualItem[];
  manual_out?: ManualItem[];
  recurring?: Recurring[];
  /** CIS payments to HMRC and VAT payments (estimates), with their dates. */
  cis?: ManualItem[];
  vat?: ManualItem[];
  /** Each customer's average days late (default 0, capped at 60). Key = QuickBooks customer id. */
  avg_days_late?: Record<string, number>;
  default_days_late?: number;
  /** 'week1' or 'week2' for invoices already overdue (week 2 for customers who usually pay late). */
  overdue_in?: 'week1' | 'week2';
  minimum_balance_pence?: number;
  /** Scenario: every customer pays this many extra days late. */
  extra_days_late?: number;
  weeks?: number;
};

export type Line = { label: string; amount_pence: number; kind: string; ref?: string | null; overdue_expected?: boolean };
export type Week = {
  index: number;
  from: string;
  to: string;
  opening: number;
  in_: number;
  out: number;
  closing: number;
  below_minimum: boolean;
  items_in: Line[];
  items_out: Line[];
};
export type Forecast = { weeks: Week[]; low_point: { week: number; from: string; closing: number }; minimum_balance_pence: number; below_minimum_weeks: number[] };

export const MAX_DAYS_LATE = 60;

/** The dates a recurring cost falls on between two days (inclusive). */
export function occurrences(r: Recurring, from: string, to: string): string[] {
  const out: string[] = [];
  let d = r.next_date;
  const step = (s: string): string => {
    if (r.frequency === 'weekly') return addDays(s, 7);
    const months = r.frequency === 'monthly' ? 1 : r.frequency === 'quarterly' ? 3 : 12;
    const y = Number(s.slice(0, 4));
    const m = Number(s.slice(5, 7));
    const total = y * 12 + (m - 1) + months;
    const ny = Math.floor(total / 12);
    const nm = (total % 12) + 1;
    const last = new Date(Date.UTC(ny, nm, 0)).getUTCDate();
    // Keep the original day of month where it exists (the 31st falls on the 30th in April).
    const day = Math.min(Number(r.next_date.slice(8, 10)), last);
    return `${ny}-${String(nm).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  };
  for (let guard = 0; guard < 500 && d <= to; guard++) {
    if (d >= from) out.push(d);
    d = step(d);
  }
  return out;
}

export function buildForecast(i: ForecastInput): Forecast {
  const n = i.weeks ?? 13;
  const start = mondayOf(i.today);
  const end = addDays(start, n * 7 - 1);
  const weekOf = (date: string): number => {
    if (date < start) return 0; // already past: lands in week 1
    if (date > end) return -1;
    return Math.floor((Date.parse(`${date}T12:00:00Z`) - Date.parse(`${start}T12:00:00Z`)) / (7 * 86_400_000));
  };
  const weeks: Week[] = Array.from({ length: n }, (_, k) => ({ index: k + 1, from: addDays(start, k * 7), to: addDays(start, k * 7 + 6), opening: 0, in_: 0, out: 0, closing: 0, below_minimum: false, items_in: [], items_out: [] }));
  const put = (list: 'in' | 'out', w: number, line: Line) => {
    if (w < 0 || w >= n || !line.amount_pence) return;
    const wk = weeks[w];
    (list === 'in' ? wk.items_in : wk.items_out).push(line);
    if (list === 'in') wk.in_ += line.amount_pence;
    else wk.out += line.amount_pence;
  };

  // Money in: open invoices on due date + how late that customer usually pays.
  for (const inv of i.invoices) {
    if (!inv.active || (inv.balance_pence ?? 0) <= 0) continue;
    const late = Math.min(MAX_DAYS_LATE, Math.max(0, (i.avg_days_late?.[inv.party_id ?? ''] ?? i.default_days_late ?? 0) + (i.extra_days_late ?? 0)));
    const due = inv.due_date ?? inv.txn_date ?? i.today;
    const expected = addDays(due, late);
    let w = weekOf(expected);
    let overdueExpected = false;
    if (expected < i.today) {
      // Already late: expect it soon, never in the past. Week 1, or week 2 if the setting says so or this customer pays late.
      const paysLate = (i.avg_days_late?.[inv.party_id ?? ''] ?? 0) > 0;
      w = (i.overdue_in ?? 'week1') === 'week2' || paysLate ? 1 : 0;
      overdueExpected = true;
    }
    put('in', w, { label: `${inv.party_name ?? 'Customer'} · invoice ${inv.doc_number ?? ''}`.trim(), amount_pence: inv.balance_pence!, kind: 'invoice', ref: inv.qbo_id, overdue_expected: overdueExpected });
  }
  for (const s of i.scheduled_stages ?? []) put('in', weekOf(s.date), { label: s.name, amount_pence: s.amount_pence, kind: 'scheduled' });
  if (i.include_pipeline) for (const p of i.pipeline ?? []) put('in', weekOf(p.date), { label: p.name, amount_pence: p.amount_pence, kind: 'pipeline' });
  for (const m of i.manual_in ?? []) put('in', weekOf(m.date), { label: m.name, amount_pence: m.amount_pence, kind: 'manual' });

  // Money out.
  for (const b of i.bills) {
    if (!b.active || (b.balance_pence ?? 0) <= 0) continue;
    put('out', weekOf(b.due_date ?? b.txn_date ?? i.today), { label: `${b.party_name ?? 'Supplier'} · bill ${b.doc_number ?? ''}`.trim(), amount_pence: b.balance_pence!, kind: 'bill', ref: b.qbo_id });
  }
  for (const a of i.awaiting_approval ?? []) put('out', weekOf(a.due_date), { label: `${a.name} (not yet approved)`, amount_pence: a.amount_pence, kind: 'unapproved' });
  for (const p of i.open_pos ?? []) put('out', weekOf(p.date), { label: `${p.name} (PO, not yet invoiced)`, amount_pence: p.amount_pence, kind: 'po' });
  for (const c of i.cis ?? []) put('out', weekOf(c.date), { label: c.name, amount_pence: c.amount_pence, kind: 'cis' });
  for (const v of i.vat ?? []) put('out', weekOf(v.date), { label: `${v.name} (estimate)`, amount_pence: v.amount_pence, kind: 'vat' });
  for (const r of i.recurring ?? []) for (const d of occurrences(r, start, end)) put('out', weekOf(d), { label: r.name, amount_pence: r.amount_pence, kind: 'recurring' });
  for (const m of i.manual_out ?? []) put('out', weekOf(m.date), { label: m.name, amount_pence: m.amount_pence, kind: 'manual' });

  const min = i.minimum_balance_pence ?? 0;
  let opening = i.bank_pence;
  for (const w of weeks) {
    w.opening = opening;
    w.closing = w.opening + w.in_ - w.out;
    w.below_minimum = w.closing < min;
    opening = w.closing;
  }
  const low = weeks.reduce((a, b) => (b.closing < a.closing ? b : a), weeks[0]);
  return { weeks, low_point: { week: low.index, from: low.from, closing: low.closing }, minimum_balance_pence: min, below_minimum_weeks: weeks.filter((w) => w.below_minimum).map((w) => w.index) };
}
