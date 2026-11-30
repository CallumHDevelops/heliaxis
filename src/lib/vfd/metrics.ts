import { addDays, mondayOf } from '@/lib/finance/filters';

/**
 * Finance calculations. Pure code (no database, no network, no clock of its own): the dashboard and Iris both call
 * these, so they can never disagree about a figure. Money is integer pence; dates are London days (YYYY-MM-DD).
 * Customer, supplier and bank figures are GROSS (inc VAT), because that is the cash that moves.
 */

export type Doc = {
  qbo_id: string;
  doc_number: string | null;
  txn_date: string | null;
  due_date: string | null;
  total_pence: number | null;
  balance_pence: number | null;
  party_id: string | null;
  party_name: string | null;
  active: boolean;
  doc?: Record<string, unknown>;
};

export const BUCKETS = ['current', 'd1_30', 'd31_60', 'd61_90', 'd90plus'] as const;
export type Bucket = (typeof BUCKETS)[number];
export const BUCKET_LABEL: Record<Bucket, string> = { current: 'Current', d1_30: '1–30 days', d31_60: '31–60 days', d61_90: '61–90 days', d90plus: '90+ days' };

const dayDiff = (a: string, b: string) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86_400_000);

/** Days past due on `asOf` (0 or less = not due yet). A record with no due date counts from its own date. */
export function daysOverdue(d: Pick<Doc, 'due_date' | 'txn_date'>, asOf: string): number {
  const due = d.due_date ?? d.txn_date;
  return due ? dayDiff(due, asOf) : 0;
}

export function bucketOf(overdue: number): Bucket {
  if (overdue <= 0) return 'current';
  if (overdue <= 30) return 'd1_30';
  if (overdue <= 60) return 'd31_60';
  if (overdue <= 90) return 'd61_90';
  return 'd90plus';
}

const emptyBuckets = (): Record<Bucket, number> => ({ current: 0, d1_30: 0, d31_60: 0, d61_90: 0, d90plus: 0 });
const open = (d: Doc) => d.active && (d.balance_pence ?? 0) !== 0;

/* ── Bank ──────────────────────────────────────────────────────────────────────────────── */

export type BankAccount = { id: string; name: string; balance_pence: number };

/** Sum of the QuickBooks bank accounts (not credit cards), as of the last sync. */
export function bankBalance(accounts: Doc[]): { total: number; accounts: BankAccount[] } {
  const list = accounts
    .filter((a) => a.active && (a.doc?.AccountType === 'Bank'))
    .map((a) => ({ id: a.qbo_id, name: a.party_name ?? 'Bank account', balance_pence: a.total_pence ?? 0 }));
  return { total: list.reduce((n, a) => n + a.balance_pence, 0), accounts: list };
}

/* ── Ageing and balances (customers and suppliers) ─────────────────────────────────────── */

export type PartyBalance = {
  party_id: string;
  party_name: string;
  total: number;
  overdue: number;
  buckets: Record<Bucket, number>;
  /** Unapplied credit notes and payments: they reduce what is owed but are not aged. */
  credits: number;
  open_count: number;
  oldest_overdue_days: number;
  last_payment: string | null;
};

/**
 * What each party owes (customers) or is owed (suppliers). `invoices` are the open invoices or bills; `credits` are credit
 * memos / vendor credits / unapplied payments, which reduce the total. `payments` only gives the last payment date.
 */
export function partyBalances(invoices: Doc[], credits: Doc[], asOf: string, payments: Doc[] = []): PartyBalance[] {
  const m = new Map<string, PartyBalance>();
  const get = (d: Doc) => {
    const id = d.party_id ?? 'unknown';
    if (!m.has(id)) m.set(id, { party_id: id, party_name: d.party_name ?? 'Unknown', total: 0, overdue: 0, buckets: emptyBuckets(), credits: 0, open_count: 0, oldest_overdue_days: 0, last_payment: null });
    return m.get(id)!;
  };
  for (const d of invoices.filter(open)) {
    const p = get(d);
    const bal = d.balance_pence ?? 0;
    const over = daysOverdue(d, asOf);
    p.buckets[bucketOf(over)] += bal;
    p.total += bal;
    p.open_count += 1;
    if (over > 0) {
      p.overdue += bal;
      p.oldest_overdue_days = Math.max(p.oldest_overdue_days, over);
    }
  }
  for (const c of credits.filter(open)) {
    const p = get(c);
    const v = c.balance_pence ?? 0;
    p.credits += v;
    p.total -= v;
  }
  for (const pay of payments.filter((x) => x.active && x.txn_date)) {
    const p = m.get(pay.party_id ?? 'unknown');
    if (p && (!p.last_payment || pay.txn_date! > p.last_payment)) p.last_payment = pay.txn_date;
  }
  return [...m.values()].filter((p) => p.total !== 0 || p.open_count > 0).sort((a, b) => b.total - a.total);
}

export function totalAgeing(parties: PartyBalance[]) {
  const buckets = emptyBuckets();
  let total = 0;
  let overdue = 0;
  let credits = 0;
  for (const p of parties) {
    for (const b of BUCKETS) buckets[b] += p.buckets[b];
    total += p.total;
    overdue += p.overdue;
    credits += p.credits;
  }
  return { total, overdue, credits, buckets };
}

/** Largest single customer as a share of total debtors (0–100), and who. Null when nothing is owed. */
export function concentration(parties: PartyBalance[]): { name: string; pct: number } | null {
  const total = parties.reduce((n, p) => n + Math.max(p.total, 0), 0);
  if (total <= 0) return null;
  const top = parties.reduce((a, b) => (b.total > a.total ? b : a));
  return { name: top.party_name, pct: Math.round((top.total / total) * 1000) / 10 };
}

/** Debtor days = trade debtors ÷ invoiced sales in the last 90 days × 90 (gross). Null when nothing was invoiced. */
export function debtorDays(debtors: number, invoices: Doc[], asOf: string): number | null {
  const from = addDays(asOf, -90);
  const sales = invoices.filter((d) => d.active && d.txn_date && d.txn_date > from && d.txn_date <= asOf).reduce((n, d) => n + (d.total_pence ?? 0), 0);
  return sales > 0 ? Math.round((debtors / sales) * 90 * 10) / 10 : null;
}

/** Average days customers take to pay: paid invoices only, from invoice date to the payment date. */
export function averageDaysToPay(paid: { invoiced: string; paid: string }[]): number | null {
  if (!paid.length) return null;
  return Math.round((paid.reduce((n, p) => n + Math.max(0, dayDiff(p.invoiced, p.paid)), 0) / paid.length) * 10) / 10;
}

/** Open bills due Monday to Sunday of the week containing `day`, plus what is already overdue. */
export function dueThisWeek(bills: Doc[], day: string): { week: Doc[]; overdue: Doc[]; weekTotal: number; overdueTotal: number; from: string; to: string } {
  const from = mondayOf(day);
  const to = addDays(from, 6);
  const live = bills.filter(open);
  const week = live.filter((b) => b.due_date && b.due_date >= from && b.due_date <= to).sort((a, b) => (a.due_date! < b.due_date! ? -1 : 1));
  const overdue = live.filter((b) => b.due_date && b.due_date < from).sort((a, b) => (a.due_date! < b.due_date! ? -1 : 1));
  const sum = (l: Doc[]) => l.reduce((n, b) => n + (b.balance_pence ?? 0), 0);
  return { week, overdue, weekTotal: sum(week), overdueTotal: sum(overdue), from, to };
}

/**
 * Whether our ageing agrees with QuickBooks' own AgedReceivables/AgedPayables report to the penny. Returns the difference
 * in pence (0 = agrees). QuickBooks ages unapplied credits inside the buckets; this module nets them off the total, so a
 * non-zero difference is shown to the user, never hidden.
 */
export const differenceFromReport = (ours: number, reportTotal: number) => ours - reportTotal;

/* ── Profit and loss for a period, from QuickBooks' monthly columns ─────────────────────── */

type PnlLike = { columns: { title: string; start: string | null; end: string | null }[]; totals: Record<string, number[]> };

export type PeriodPnl = {
  income: number;
  cogs: number;
  gross_profit: number;
  expenses: number;
  net: number;
  /** Gross margin % ((income − cost of sales) ÷ income), null with no income. */
  gross_margin_pct: number | null;
  months: number;
  /** True when the period does not line up with whole months, so the nearest whole months were used. */
  approximate: boolean;
};

/** Adds up the month columns that sit inside [from, to]. A column that straddles the edge is included if more than half of it is inside. */
export function pnlForPeriod(p: PnlLike, from: string, to: string): PeriodPnl {
  const cols = p.columns.map((c, i) => ({ c, i })).filter((x) => x.c.start && x.c.end);
  const mid = (s: string, e: string) => (Date.parse(`${s}T12:00:00Z`) + Date.parse(`${e}T12:00:00Z`)) / 2;
  let approximate = false;
  const use = cols.filter(({ c }) => {
    const whole = c.start! >= from && c.end! <= to;
    if (whole) return true;
    const overlap = c.start! <= to && c.end! >= from;
    if (!overlap) return false;
    approximate = true;
    const m = mid(c.start!, c.end!);
    return m >= Date.parse(`${from}T00:00:00Z`) && m <= Date.parse(`${to}T23:59:59Z`);
  });
  const sum = (k: string) => use.reduce((n, { i }) => n + (p.totals[k]?.[i] ?? 0), 0);
  const income = sum('Income');
  const cogs = sum('COGS');
  return {
    income,
    cogs,
    gross_profit: income - cogs,
    expenses: sum('Expenses'),
    net: sum('NetIncome'),
    gross_margin_pct: income > 0 ? Math.round(((income - cogs) / income) * 1000) / 10 : null,
    months: use.length,
    approximate,
  };
}

/** Change from `then` to `now` as a percentage (null when there is nothing to compare with). */
export function changePct(now: number, then: number | null | undefined): number | null {
  if (then === null || then === undefined || then === 0) return null;
  return Math.round(((now - then) / Math.abs(then)) * 1000) / 10;
}
