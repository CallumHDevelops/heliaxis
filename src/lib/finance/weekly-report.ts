import { londonDay, mondayOf } from './filters';
import { gbp2 } from './format';
import { penceCell, toCsv } from './csv';
import { daysOverdue, dueThisWeek, type BankAccount, type Doc } from '@/lib/vfd/metrics';
import { toPence } from '@/lib/qbo/money';

/**
 * The weekly payments report (brief: "Weekly payments report", M10). PURE: no database, no network, no clock of its own.
 * The delivery module (weekly-delivery.ts) fetches the inputs, calls buildWeeklyReport and stores the result.
 *
 * Money is integer pence. Dates are London days (YYYY-MM-DD), so a window that crosses the BST/GMT change is still
 * exactly seven calendar days. "This week" and "overdue" come from the shared dueThisWeek (src/lib/vfd/metrics.ts), the
 * same calculation the Finance dashboard uses: Monday to Sunday of the report's week, by due date, and anything due before
 * that Monday is overdue. So the report, the dashboard and Metis never disagree about a week. Every total is the sum of
 * the lines it heads, computed here and nowhere else.
 * HAP never pays anything: this is a list for a person to pay from the bank.
 */

export const REPORT_VERSION = 1;

/* ── Inputs ───────────────────────────────────────────────────────────────────────────── */

/** A HAP invoice whose totals differ from QuickBooks' (crm_invoices.totals_mismatch). */
export type MismatchInvoice = { id: string; doc_number: string | null; title: string | null; gross_pence: number; qbo_total_pence: number | null; project_ref?: string | null };

/** A supplier invoice waiting for approval in the finance inbox (not built yet: pass null). */
export type AwaitingApproval = { id: string; supplier: string; invoice_number: string | null; due_date: string | null; gross_pence: number; job_ref: string | null };

/** A flag raised by another part of HAP (duplicates, changed bank details, unverified CIS subs). */
export type ExternalFlag = { kind: Exclude<FlagKind, 'totals_mismatch'>; text: string; href?: string | null };

export type WeeklyInputs = {
  /** Open QuickBooks bills (balance > 0), as the read model gives them. */
  openBills: Doc[];
  /** Open QuickBooks invoices (balance > 0). */
  openInvoices: Doc[];
  bank: { total: number; accounts: BankAccount[] };
  freshness: { syncedAt: string | null; stale: boolean; connected: boolean };
  /** The refresh from QuickBooks just before the build failed (figures are then the last synced ones). */
  refreshError?: string | null;
  mismatches?: MismatchInvoice[];
  /** Null until the finance inbox exists. */
  awaitingApproval?: AwaitingApproval[] | null;
  /** Last chaser sent per QuickBooks invoice id (ISO date or timestamp), when HAP knows it. */
  lastChasers?: Record<string, string>;
  /** Items still in QuickBooks' bank feed "For review", when readable (not readable through the API today). */
  forReviewCount?: number | null;
  otherFlags?: ExternalFlag[];
};

/* ── Output ───────────────────────────────────────────────────────────────────────────── */

export type PayLine = {
  qbo_id: string;
  supplier: string;
  invoice_number: string | null;
  job_ref: string | null;
  due_date: string | null;
  days_overdue: number;
  /** Bill total before any CIS deduction. */
  gross_pence: number;
  cis_pence: number;
  /** What is still owed in QuickBooks (the bill's balance): what to pay. */
  net_pence: number;
  part_paid: boolean;
};

export type InLine = {
  qbo_id: string;
  customer: string;
  invoice_number: string | null;
  job_ref: string | null;
  due_date: string | null;
  days_overdue: number;
  balance_pence: number;
  last_chaser: string | null;
};

export type FlagKind = 'totals_mismatch' | 'possible_duplicate' | 'bank_details_changed' | 'cis_unverified';
export type Flag = { kind: FlagKind; text: string; href: string | null };

export type Totals = { gross_pence: number; cis_pence: number; net_pence: number; count: number };

export type WeeklyReport = {
  version: number;
  /** The London day the report was built for, and the Monday of its week. */
  day: string;
  week_start: string;
  /** The seven days covered by "this week": Monday to Sunday of `day`'s week, inclusive (as the dashboard's dueThisWeek). */
  window: { from: string; to: string };
  freshness: { synced_at: string | null; stale: boolean; connected: boolean; refresh_error: string | null };
  to_pay: Totals & { groups: { due_date: string; totals: Totals; lines: PayLine[] }[] };
  overdue_to_pay: Totals & { lines: PayLine[] };
  awaiting_approval: { available: boolean; note: string | null; lines: AwaitingApproval[]; total_pence: number };
  due_in: { this_week_pence: number; overdue_pence: number; total_pence: number; count: number; this_week: InLine[]; overdue: InLine[] };
  cash: {
    available: boolean;
    label: string;
    bank_pence: number;
    as_of: string | null;
    for_review_count: number | null;
    minus_to_pay_pence: number;
    plus_receipts_pence: number;
    expected_end_pence: number;
    /** Not counted in the expected position, shown so nothing is hidden. */
    overdue_to_pay_pence: number;
    overdue_in_pence: number;
  };
  flags: Flag[];
  /** Figures that are estimates or may be out of date, in words. */
  notes: string[];
  stale: boolean;
  summary: string;
};

/* ── Helpers ──────────────────────────────────────────────────────────────────────────── */

const HX = /\bHX-\d{3,5}[A-Z]{0,12}\b/;

type Line = { Amount?: unknown; Description?: unknown; [k: string]: unknown };
const linesOf = (d: Doc): Line[] => (Array.isArray(d.doc?.Line) ? (d.doc!.Line as Line[]) : []);
const refName = (o: unknown): string => (o && typeof o === 'object' && typeof (o as { name?: unknown }).name === 'string' ? (o as { name: string }).name : '');
const detailOf = (l: Line): Record<string, unknown> => {
  for (const k of ['AccountBasedExpenseLineDetail', 'ItemBasedExpenseLineDetail', 'SalesItemLineDetail']) if (l[k] && typeof l[k] === 'object') return l[k] as Record<string, unknown>;
  return {};
};

/** The HX project or customer reference a record carries: memo, private note, line descriptions, line customer, then the party name. */
export function jobRefOf(d: Doc): string | null {
  const texts: string[] = [];
  const doc = d.doc ?? {};
  for (const k of ['PrivateNote', 'Memo']) if (typeof doc[k] === 'string') texts.push(doc[k] as string);
  if (doc.CustomerMemo) texts.push(typeof doc.CustomerMemo === 'string' ? doc.CustomerMemo : String((doc.CustomerMemo as { value?: unknown }).value ?? ''));
  for (const l of linesOf(d)) {
    if (typeof l.Description === 'string') texts.push(l.Description);
    texts.push(refName(detailOf(l).CustomerRef));
  }
  texts.push(refName(doc.CustomerRef));
  texts.push(d.party_name ?? '');
  for (const t of texts) {
    const m = t.toUpperCase().match(HX);
    if (m) return m[0];
  }
  return null;
}

/**
 * CIS deducted on a bill: lines with a negative amount that say CIS (description, account or item name).
 * QuickBooks UK records the deduction as such a line, so the bill's total is already net of it.
 */
export function cisOf(d: Doc): number {
  let cis = 0;
  for (const l of linesOf(d)) {
    const amt = toPence(l.Amount);
    if (amt >= 0) continue;
    const det = detailOf(l);
    const words = [typeof l.Description === 'string' ? l.Description : '', refName(det.AccountRef), refName(det.ItemRef)].join(' ');
    if (/\bCIS\b/i.test(words)) cis += -amt;
  }
  return cis;
}

const sumTotals = (lines: PayLine[]): Totals => ({
  gross_pence: lines.reduce((n, l) => n + l.gross_pence, 0),
  cis_pence: lines.reduce((n, l) => n + l.cis_pence, 0),
  net_pence: lines.reduce((n, l) => n + l.net_pence, 0),
  count: lines.length,
});

const byDueThenSupplier = (a: { due_date: string | null; qbo_id: string }, b: { due_date: string | null; qbo_id: string }) =>
  (a.due_date ?? '') < (b.due_date ?? '') ? -1 : (a.due_date ?? '') > (b.due_date ?? '') ? 1 : a.qbo_id < b.qbo_id ? -1 : a.qbo_id > b.qbo_id ? 1 : 0;

const open = (d: Doc) => d.active && (d.balance_pence ?? 0) > 0;

/** The London day a report built at `now` is for, and the Monday of that week. */
export function reportDay(now: number): { day: string; week_start: string } {
  const day = londonDay(now);
  return { day, week_start: mondayOf(day) };
}

/** True during 07:00–07:59 London time on a Monday: the one hour the scheduled run acts in (two UTC crons, one hits it). */
export function isReportHour(now: number): boolean {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', weekday: 'short', hour: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(now));
  const wd = parts.find((p) => p.type === 'weekday')?.value;
  const hour = Number(parts.find((p) => p.type === 'hour')?.value);
  return wd === 'Mon' && hour === 7;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** "£X to pay this week across N bills; £Y overdue from customers". */
export function summaryLine(r: Pick<WeeklyReport, 'to_pay' | 'due_in' | 'stale'>): string {
  const s = `${gbp2(r.to_pay.net_pence)} to pay this week across ${plural(r.to_pay.count, 'bill')}; ${gbp2(r.due_in.overdue_pence)} overdue from customers`;
  return r.stale ? `${s} (figures may be out of date)` : s;
}

/* ── The report ───────────────────────────────────────────────────────────────────────── */

export function buildWeeklyReport(input: WeeklyInputs, today: string): WeeklyReport {

  const payLine = (b: Doc): PayLine => {
    const cis = cisOf(b);
    const net = b.balance_pence ?? 0;
    const total = b.total_pence ?? 0;
    return {
      qbo_id: b.qbo_id,
      supplier: b.party_name ?? 'Unknown supplier',
      invoice_number: b.doc_number,
      job_ref: jobRefOf(b),
      due_date: b.due_date,
      days_overdue: Math.max(0, daysOverdue(b, today)),
      gross_pence: total + cis,
      cis_pence: cis,
      net_pence: net,
      part_paid: net < total,
    };
  };

  const bills = input.openBills.filter(open);
  const billWeek = dueThisWeek(bills, today);
  const { from, to } = billWeek;
  const weekBills = billWeek.week.map(payLine).sort(byDueThenSupplier);
  const overdueBills = billWeek.overdue.map(payLine).sort(byDueThenSupplier);
  const undatedBills = bills.filter((b) => !b.due_date);

  const groups: WeeklyReport['to_pay']['groups'] = [];
  for (const l of weekBills) {
    const g = groups.at(-1);
    if (g && g.due_date === l.due_date) g.lines.push(l);
    else groups.push({ due_date: l.due_date!, totals: sumTotals([]), lines: [l] });
  }
  for (const g of groups) g.totals = sumTotals(g.lines);

  const inLine = (i: Doc): InLine => ({
    qbo_id: i.qbo_id,
    customer: i.party_name ?? 'Unknown customer',
    invoice_number: i.doc_number,
    job_ref: jobRefOf(i),
    due_date: i.due_date,
    days_overdue: Math.max(0, daysOverdue(i, today)),
    balance_pence: i.balance_pence ?? 0,
    last_chaser: input.lastChasers?.[i.qbo_id] ?? null,
  });
  const invoices = input.openInvoices.filter(open);
  const invWeek = dueThisWeek(invoices, today);
  const inWeek = invWeek.week.map(inLine).sort(byDueThenSupplier);
  const inOverdue = invWeek.overdue.map(inLine).sort(byDueThenSupplier);
  const undatedInvoices = invoices.filter((i) => !i.due_date);
  const sumIn = (l: InLine[]) => l.reduce((n, x) => n + x.balance_pence, 0);

  const toPay = sumTotals(weekBills);
  const overdue = sumTotals(overdueBills);
  const receipts = sumIn(inWeek);
  const overdueIn = sumIn(inOverdue);

  const awaiting = input.awaitingApproval ?? null;
  const stale = input.freshness.stale || !!input.refreshError || !input.freshness.connected;
  const cashAvailable = input.freshness.connected && input.bank.accounts.length > 0;

  const flags: Flag[] = [
    ...(input.mismatches ?? []).map((m) => ({
      kind: 'totals_mismatch' as const,
      text: `Invoice ${m.doc_number ?? m.title ?? m.id}${m.project_ref ? ` (${m.project_ref})` : ''}: HAP says ${gbp2(m.gross_pence)}, QuickBooks says ${m.qbo_total_pence === null ? 'nothing yet' : gbp2(m.qbo_total_pence)}.`,
      href: null,
    })),
    ...(input.otherFlags ?? []).map((f) => ({ kind: f.kind, text: f.text, href: f.href ?? null })),
  ];

  const notes: string[] = [];
  if (!input.freshness.connected) notes.push('QuickBooks is not connected: every figure is from the last sync and may be out of date.');
  else if (input.refreshError) notes.push('The refresh from QuickBooks before this report did not finish: figures are from the last sync and may be out of date.');
  else if (input.freshness.stale) notes.push('QuickBooks data is older than the freshness setting: figures may be out of date.');
  if ([...weekBills, ...overdueBills].some((l) => l.cis_pence > 0)) notes.push('CIS deducted is read from the bill lines marked CIS in QuickBooks; gross is the bill total plus that deduction.');
  if ([...weekBills, ...overdueBills].some((l) => l.part_paid)) notes.push('Part-paid bills show what is still owed as the amount to pay.');
  if (undatedBills.length) notes.push(`${plural(undatedBills.length, 'open bill')} (${gbp2(undatedBills.reduce((n, b) => n + (b.balance_pence ?? 0), 0))}) ${undatedBills.length === 1 ? 'has' : 'have'} no due date in QuickBooks, so ${undatedBills.length === 1 ? 'it is' : 'they are'} not in this week or overdue (as on the Finance dashboard).`);
  if (undatedInvoices.length) notes.push(`${plural(undatedInvoices.length, 'open customer invoice')} (${gbp2(undatedInvoices.reduce((n, i) => n + (i.balance_pence ?? 0), 0))}) ${undatedInvoices.length === 1 ? 'has' : 'have'} no due date in QuickBooks, so ${undatedInvoices.length === 1 ? 'it is' : 'they are'} not in due to come in.`);
  notes.push('Bills come from QuickBooks only. Subcontractor payments recorded only in HAP (labour purchase orders) and any CIS deduction recorded in HAP rather than on the QuickBooks bill are not included yet.');
  notes.push('The expected end-of-week position is an estimate: it assumes every bill due this week is paid and every invoice due this week is paid on time. Overdue amounts are shown but not counted.');

  const report: WeeklyReport = {
    version: REPORT_VERSION,
    day: today,
    week_start: mondayOf(today),
    window: { from, to },
    freshness: { synced_at: input.freshness.syncedAt, stale, connected: input.freshness.connected, refresh_error: input.refreshError ?? null },
    to_pay: { ...toPay, groups },
    overdue_to_pay: { ...overdue, lines: overdueBills },
    awaiting_approval: awaiting
      ? { available: true, note: null, lines: [...awaiting].sort((a, b) => ((a.due_date ?? '9999') < (b.due_date ?? '9999') ? -1 : 1)), total_pence: awaiting.reduce((n, a) => n + a.gross_pence, 0) }
      : { available: false, note: 'Supplier invoices waiting for approval will appear here once the finance inbox is set up.', lines: [], total_pence: 0 },
    due_in: { this_week_pence: receipts, overdue_pence: overdueIn, total_pence: receipts + overdueIn, count: inWeek.length + inOverdue.length, this_week: inWeek, overdue: inOverdue },
    cash: {
      available: cashAvailable,
      label: `QuickBooks balance, as of ${input.freshness.syncedAt ? asOfWords(input.freshness.syncedAt) : 'no sync yet'}`,
      bank_pence: input.bank.total,
      as_of: input.freshness.syncedAt,
      for_review_count: input.forReviewCount ?? null,
      minus_to_pay_pence: toPay.net_pence,
      plus_receipts_pence: receipts,
      expected_end_pence: input.bank.total - toPay.net_pence + receipts,
      overdue_to_pay_pence: overdue.net_pence,
      overdue_in_pence: overdueIn,
    },
    flags,
    notes,
    stale,
    summary: '',
  };
  report.summary = summaryLine(report);
  return report;
}

/** "Mon 30 Nov 2026, 07:02" in London time. */
export function asOfWords(iso: string): string {
  return new Date(iso).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/London' });
}

/* ── CSV ──────────────────────────────────────────────────────────────────────────────── */

/** The report as one CSV: a Section column, then the lines of each section. Amounts in pounds with two decimals. */
export function weeklyReportCsv(r: WeeklyReport): string {
  const header = ['Section', 'Name', 'Invoice number', 'Job', 'Due', 'Days overdue', 'Gross', 'CIS deducted', 'Net payable / owed', 'Last chaser'];
  const pay = (section: string) => (l: PayLine) => [section, l.supplier, l.invoice_number ?? '', l.job_ref ?? '', l.due_date ?? '', l.days_overdue, penceCell(l.gross_pence), penceCell(l.cis_pence), penceCell(l.net_pence), ''];
  const inc = (section: string) => (l: InLine) => [section, l.customer, l.invoice_number ?? '', l.job_ref ?? '', l.due_date ?? '', l.days_overdue, '', '', penceCell(l.balance_pence), l.last_chaser ?? ''];
  const rows: unknown[][] = [
    ...r.to_pay.groups.flatMap((g) => g.lines.map(pay('To pay this week'))),
    ['To pay this week: total', '', '', '', '', '', penceCell(r.to_pay.gross_pence), penceCell(r.to_pay.cis_pence), penceCell(r.to_pay.net_pence), ''],
    ...r.overdue_to_pay.lines.map(pay('Overdue to pay')),
    ['Overdue to pay: total', '', '', '', '', '', penceCell(r.overdue_to_pay.gross_pence), penceCell(r.overdue_to_pay.cis_pence), penceCell(r.overdue_to_pay.net_pence), ''],
    ...r.awaiting_approval.lines.map((a) => ['Waiting for approval', a.supplier, a.invoice_number ?? '', a.job_ref ?? '', a.due_date ?? '', '', penceCell(a.gross_pence), '', '', '']),
    ...r.due_in.overdue.map(inc('Overdue from customers')),
    ...r.due_in.this_week.map(inc('Due in this week')),
    ['Due to come in: total', '', '', '', '', '', '', '', penceCell(r.due_in.total_pence), ''],
  ];
  if (r.cash.available) {
    rows.push(['Cash', r.cash.label, '', '', '', '', '', '', penceCell(r.cash.bank_pence), '']);
    rows.push(['Cash', 'Minus payments due this week', '', '', '', '', '', '', penceCell(r.cash.minus_to_pay_pence), '']);
    rows.push(['Cash', 'Plus receipts expected this week', '', '', '', '', '', '', penceCell(r.cash.plus_receipts_pence), '']);
    rows.push(['Cash', 'Expected end-of-week position (estimate)', '', '', '', '', '', '', penceCell(r.cash.expected_end_pence), '']);
  }
  for (const f of r.flags) rows.push(['Flag', f.text, '', '', '', '', '', '', '', '']);
  return toCsv(header, rows);
}
