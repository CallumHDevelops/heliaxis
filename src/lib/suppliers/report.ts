import { addDays, fyStart, mondayOf } from '@/lib/finance/filters';
import { gbp2 } from '@/lib/finance/format';
import { toPence } from '@/lib/qbo/money';
import { daysOverdue, debtorDays, type Doc } from '@/lib/vfd/metrics';
import { daysBetween, dueDate, termsLabel, type Terms } from './terms';

/**
 * The live supplier report (brief: "Live supplier report"; dashboard spec §4.5). PURE: no database, no network, no clock of its
 * own. Inputs are the synced QuickBooks bills, vendor credits and bill payments for one vendor (qbo_docs), HAP's purchase orders
 * for that supplier or subcontractor, and the account (terms, limit, discount). Money is integer pence; balances are GROSS
 * (inc VAT, the cash that moves); spend is from bill line amounts (ex VAT).
 */

export type PoRow = {
  id: string;
  po_number: string;
  project_id: string | null;
  project_ref: string | null;
  status: string;
  gross_pence: number;
  supplier_invoice_ref: string | null;
  /** Their invoice total, when recorded: the PO is invoiced even if the reference was left blank. */
  supplier_invoice_pence?: number | null;
  /** Paid (labour POs often stand in for the invoice): no longer committed spend. */
  paid_on?: string | null;
  created_at: string;
};

/** A supplier invoice approved in HAP but not yet posted to QuickBooks as a bill (the finance inbox, once it exists). */
export type UnpostedInvoice = { ref: string | null; gross_pence: number };

export type StatementCheck = { statement_date: string | null; received_at: string; status: 'agreed' | 'differences'; their_balance_pence: number | null; our_balance_pence: number | null };

export type ReportInput = {
  today: string;
  fyStartMonth: number;
  terms: Terms | null;
  credit_limit_pence: number | null;
  discount: { pct: number; days: number } | null;
  bills: Doc[];
  vendorCredits: Doc[];
  billPayments: Doc[];
  pos: PoRow[];
  unposted: UnpostedInvoice[];
  /** QuickBooks project sub-customer id → the HAP project (qbo_entity_map local_type 'project'). */
  projectByQboCustomer: Record<string, { id: string; ref: string | null }>;
  /** QuickBooks Class id → technology code (qbo_class_map). */
  techByQboClass: Record<string, string>;
  statement: StatementCheck | null;
};

const live = (d: Doc) => d.active;
const openDoc = (d: Doc) => d.active && (d.balance_pence ?? 0) > 0;
const dueOf = (d: Doc) => d.due_date ?? d.txn_date;

/* ── Ageing ───────────────────────────────────────────────────────────────────────────────────────────────────────── */

export type Ageing = { not_due: number; due_this_week: number; d1_30: number; d31_60: number; d60plus: number; credits: number; overdue: number; balance: number };

/**
 * Not yet due (due after this Sunday), due this week (today to Sunday), overdue 1–30 / 31–60 / 60+ days. Open vendor credits
 * (credit notes owed to us) reduce the balance but are not aged.
 */
export function ageing(bills: Doc[], credits: Doc[], today: string): Ageing {
  const sunday = addDays(mondayOf(today), 6);
  const a: Ageing = { not_due: 0, due_this_week: 0, d1_30: 0, d31_60: 0, d60plus: 0, credits: 0, overdue: 0, balance: 0 };
  for (const b of bills.filter(openDoc)) {
    const bal = b.balance_pence ?? 0;
    const over = daysOverdue(b, today);
    const due = dueOf(b);
    if (over > 0) {
      a.overdue += bal;
      if (over <= 30) a.d1_30 += bal;
      else if (over <= 60) a.d31_60 += bal;
      else a.d60plus += bal;
    } else if (due && due <= sunday) a.due_this_week += bal;
    else a.not_due += bal;
    a.balance += bal;
  }
  for (const c of credits.filter(openDoc)) {
    a.credits += c.balance_pence ?? 0;
    a.balance -= c.balance_pence ?? 0;
  }
  return a;
}

/* ── Due soon, and early-payment discounts ────────────────────────────────────────────────────────────────────────── */

export type DueRow = {
  qbo_id: string;
  doc_number: string | null;
  txn_date: string | null;
  due_date: string | null;
  balance_pence: number;
  overdue: boolean;
  /** The early-payment discount on this bill, if the account has one and the bill is unpaid (not part paid). */
  discount: { deadline: string; pence: number; available: boolean } | null;
};

/** The discount on one bill: pct of the bill's total, if paid by txn_date + days. Only for bills not yet part paid. */
export function discountFor(b: Doc, discount: ReportInput['discount'], today: string): DueRow['discount'] {
  if (!discount || !b.txn_date) return null;
  const total = b.total_pence ?? 0;
  if (total <= 0 || (b.balance_pence ?? 0) !== total) return null;
  const deadline = addDays(b.txn_date, discount.days);
  // Percent with up to 2 decimals, as hundredths, so the sum is whole numbers; rounded to the nearest penny.
  const pence = Math.round((total * Math.round(discount.pct * 100)) / 10000);
  return { deadline, pence, available: deadline >= today };
}

const toRow = (b: Doc, today: string, discount: ReportInput['discount']): DueRow => ({
  qbo_id: b.qbo_id,
  doc_number: b.doc_number,
  txn_date: b.txn_date,
  due_date: b.due_date,
  balance_pence: b.balance_pence ?? 0,
  overdue: daysOverdue(b, today) > 0,
  discount: discountFor(b, discount, today),
});

export type DueSoon = {
  thisWeek: { from: string; to: string; rows: DueRow[]; total: number };
  nextWeek: { from: string; to: string; rows: DueRow[]; total: number };
  overdue: { rows: DueRow[]; total: number };
  /** Discounts still available that run out by the end of next week: lost if we miss the date. */
  discountsAtRisk: { rows: DueRow[]; total: number; thisWeekTotal: number };
};

export function dueSoon(bills: Doc[], today: string, discount: ReportInput['discount']): DueSoon {
  const mon = mondayOf(today);
  const sun = addDays(mon, 6);
  const nextMon = addDays(mon, 7);
  const nextSun = addDays(mon, 13);
  const open = bills.filter(openDoc).sort((a, b) => (dueOf(a) ?? '').localeCompare(dueOf(b) ?? ''));
  const rows = open.map((b) => toRow(b, today, discount));
  const sum = (l: DueRow[]) => l.reduce((n, r) => n + r.balance_pence, 0);
  const overdue = rows.filter((r) => r.overdue);
  const thisWeek = rows.filter((r) => !r.overdue && (r.due_date ?? r.txn_date ?? '') <= sun);
  const nextWeek = rows.filter((r) => { const d = r.due_date ?? r.txn_date ?? ''; return d >= nextMon && d <= nextSun; });
  const atRisk = rows.filter((r) => r.discount && r.discount.available && r.discount.deadline <= nextSun).sort((a, b) => a.discount!.deadline.localeCompare(b.discount!.deadline));
  return {
    thisWeek: { from: mon, to: sun, rows: thisWeek, total: sum(thisWeek) },
    nextWeek: { from: nextMon, to: nextSun, rows: nextWeek, total: sum(nextWeek) },
    overdue: { rows: overdue, total: sum(overdue) },
    discountsAtRisk: {
      rows: atRisk,
      total: atRisk.reduce((n, r) => n + r.discount!.pence, 0),
      thisWeekTotal: atRisk.filter((r) => r.discount!.deadline <= sun).reduce((n, r) => n + r.discount!.pence, 0),
    },
  };
}

/** The next date we have a bill to pay (today or later); overdue bills are shown separately. */
export function nextPaymentDate(bills: Doc[], today: string): string | null {
  const days = bills.filter(openDoc).map(dueOf).filter((d): d is string => !!d && d >= today).sort();
  return days[0] ?? null;
}

/* ── Purchase orders: committed spend ─────────────────────────────────────────────────────────────────────────────── */

/**
 * Open POs not yet invoiced or paid: sent, confirmed or delivered, with no supplier invoice (reference or total) recorded and no
 * paid date. Drafts are not committed.
 */
export const isCommitted = (p: PoRow) =>
  ['sent', 'confirmed', 'delivered'].includes(p.status) && !(p.supplier_invoice_ref ?? '').trim() && (p.supplier_invoice_pence === null || p.supplier_invoice_pence === undefined) && !p.paid_on;

export type ProjectAmount = { project_id: string | null; ref: string; pence: number; count: number };

export function committedByProject(pos: PoRow[]): { total: number; projects: ProjectAmount[] } {
  const m = new Map<string, ProjectAmount>();
  for (const p of pos.filter(isCommitted)) {
    const k = p.project_id ?? '-';
    const a = m.get(k) ?? { project_id: p.project_id, ref: p.project_ref ?? 'No project', pence: 0, count: 0 };
    a.pence += p.gross_pence;
    a.count += 1;
    m.set(k, a);
  }
  const projects = [...m.values()].sort((a, b) => b.pence - a.pence);
  return { total: projects.reduce((n, p) => n + p.pence, 0), projects };
}

/* ── Credit limit ─────────────────────────────────────────────────────────────────────────────────────────────────── */

export const CREDIT_WARN_PCT = 80;

export type CreditUse = {
  limit: number | null;
  balance: number;
  open_pos: number;
  unposted: number;
  used: number;
  /** Used as a percent of the limit, 1 decimal place; null with no limit. */
  pct: number | null;
  level: 'no_limit' | 'ok' | 'warn' | 'over';
  headroom: number | null;
};

const pctOf = (used: number, limit: number) => Math.round((used / limit) * 1000) / 10;
const levelOf = (used: number, limit: number | null): CreditUse['level'] => {
  if (limit === null) return 'no_limit';
  if (used > limit) return 'over';
  if (limit === 0 ? used > 0 : used * 100 >= limit * CREDIT_WARN_PCT) return 'warn';
  return 'ok';
};

/** Credit used = what we owe (gross) + approved but unposted invoices + open POs not yet invoiced. Warning at 80%. */
export function creditUse(limit: number | null, balance: number, openPos: number, unposted: number): CreditUse {
  const used = Math.max(0, balance) + openPos + unposted;
  return {
    limit,
    balance,
    open_pos: openPos,
    unposted,
    used,
    pct: limit && limit > 0 ? pctOf(used, limit) : null,
    level: levelOf(used, limit),
    headroom: limit === null ? null : limit - used,
  };
}

/** Would a new PO of `gross` take us over the limit (or past the 80% warning)? */
export function newPoCheck(c: CreditUse, gross: number): { after: number; pct: number | null; level: CreditUse['level']; exceeds: boolean; message: string | null } {
  const after = c.used + Math.max(0, gross);
  const level = levelOf(after, c.limit);
  const pct = c.limit && c.limit > 0 ? pctOf(after, c.limit) : null;
  const exceeds = level === 'over';
  const message = c.limit === null
    ? null
    : exceeds
      ? `This order would take the account over its credit limit by ${gbp2(after - c.limit)}.`
      : level === 'warn'
        ? `This order would use ${pct}% of the credit limit.`
        : null;
  return { after, pct, level, exceeds, message };
}

/* ── Spend by project and technology (bill lines, ex VAT) ─────────────────────────────────────────────────────────── */

type Line = { Amount?: unknown; DetailType?: string; AccountBasedExpenseLineDetail?: LineDetail; ItemBasedExpenseLineDetail?: LineDetail };
type LineDetail = { CustomerRef?: { value?: string }; ClassRef?: { value?: string } };

export type Spend = { total: number; byProject: { key: string; label: string; pence: number }[]; byTech: { key: string; pence: number }[] };

/**
 * Each expense line's ex-VAT pence. A TaxExcluded bill's line Amounts are already net. A bill entered 'Inclusive of tax' can carry
 * gross line Amounts: when its lines add up to the bill total (TotalAmt) and it has VAT (TxnTaxDetail.TotalTax), the net total is
 * shared across the lines in proportion, rounded so the lines add up to it exactly. Lines that already add up to the net total
 * are left as they are.
 */
export function netLinePence(doc: Record<string, unknown> | null | undefined, lines: Line[]): number[] {
  const amounts = lines.map((l) => toPence(l.Amount));
  if (doc?.GlobalTaxCalculation !== 'TaxInclusive') return amounts;
  const tax = toPence((doc.TxnTaxDetail as { TotalTax?: unknown } | undefined)?.TotalTax ?? 0);
  const gross = toPence(doc.TotalAmt ?? 0);
  const sum = amounts.reduce((n, a) => n + a, 0);
  if (tax <= 0 || sum === 0 || sum !== gross) return amounts;
  const net = gross - tax;
  let cum = 0;
  let prev = 0;
  return amounts.map((a) => {
    cum += a;
    const upTo = Math.round((cum * net) / sum);
    const share = upTo - prev;
    prev = upTo;
    return share;
  });
}

/**
 * Spend in [from, to] by bill date: each expense line's amount ex VAT (see netLinePence), grouped by the
 * project on the line (its CustomerRef, a HAP project's sub-customer) and the technology (its ClassRef, from qbo_class_map).
 * Each line counts once in each grouping, so a multi-technology project never double counts.
 */
export function spend(bills: Doc[], from: string, to: string, projects: ReportInput['projectByQboCustomer'], techs: ReportInput['techByQboClass']): Spend {
  const byP = new Map<string, { key: string; label: string; pence: number }>();
  const byT = new Map<string, number>();
  let total = 0;
  for (const b of bills.filter(live)) {
    if (!b.txn_date || b.txn_date < from || b.txn_date > to) continue;
    const lines = (Array.isArray(b.doc?.Line) ? (b.doc!.Line as Line[]) : []).filter((l) => l.DetailType === 'AccountBasedExpenseLineDetail' || l.DetailType === 'ItemBasedExpenseLineDetail');
    const nets = netLinePence(b.doc, lines);
    lines.forEach((l, i) => {
      const d = l.AccountBasedExpenseLineDetail ?? l.ItemBasedExpenseLineDetail ?? {};
      const pence = nets[i];
      total += pence;
      const cust = d.CustomerRef?.value;
      const proj = cust ? projects[cust] : undefined;
      const pk = proj ? proj.id : cust ? `qbo-${cust}` : '-';
      const label = proj ? (proj.ref ?? 'Project') : cust ? 'Not a HAP project' : 'No project';
      const p = byP.get(pk) ?? { key: pk, label, pence: 0 };
      p.pence += pence;
      byP.set(pk, p);
      const cls = d.ClassRef?.value;
      const tech = cls ? (techs[cls] ?? 'Other class') : 'No technology';
      byT.set(tech, (byT.get(tech) ?? 0) + pence);
    });
  }
  return {
    total,
    byProject: [...byP.values()].sort((a, b) => b.pence - a.pence),
    byTech: [...byT.entries()].map(([key, pence]) => ({ key, pence })).sort((a, b) => b.pence - a.pence),
  };
}

/* ── Payment performance ──────────────────────────────────────────────────────────────────────────────────────────── */

export type LatePayment = { qbo_id: string; doc_number: string | null; due_date: string; paid_on: string; days_late: number };
export type Performance = { paid: number; avg_days_to_pay: number | null; avg_days_allowed: number | null; late: number; avg_days_late: number | null; late_list: LatePayment[] };

/** When each bill was paid: the latest BillPayment that links to it. */
export function paidDates(payments: Doc[]): Map<string, string> {
  const m = new Map<string, string>();
  for (const p of payments.filter((x) => x.active && x.txn_date)) {
    const links = ((p.doc?.Line as { LinkedTxn?: { TxnId?: string; TxnType?: string }[] }[] | undefined) ?? []).flatMap((l) => l.LinkedTxn ?? []);
    for (const t of links) if (t.TxnType === 'Bill' && t.TxnId && (!m.has(t.TxnId) || p.txn_date! > m.get(t.TxnId)!)) m.set(t.TxnId, p.txn_date!);
  }
  return m;
}

/**
 * Bills fully paid: days from the bill date to the payment, against the days their terms allowed (the bill's due date, or the
 * terms' date when QuickBooks has none). Late = paid after the due date.
 */
export function paymentPerformance(bills: Doc[], payments: Doc[], terms: Terms | null): Performance {
  const paid = paidDates(payments);
  let n = 0;
  let sumDays = 0;
  let sumAllowed = 0;
  let nAllowed = 0;
  let sumLate = 0;
  const late: LatePayment[] = [];
  for (const b of bills.filter(live)) {
    const on = paid.get(b.qbo_id);
    if (!on || !b.txn_date || (b.balance_pence ?? 0) !== 0 || (b.total_pence ?? 0) <= 0) continue;
    n += 1;
    sumDays += Math.max(0, daysBetween(b.txn_date, on));
    const due = b.due_date ?? dueDate(b.txn_date, terms).due;
    if (due) {
      sumAllowed += Math.max(0, daysBetween(b.txn_date, due));
      nAllowed += 1;
      const l = daysBetween(due, on);
      if (l > 0) {
        sumLate += l;
        late.push({ qbo_id: b.qbo_id, doc_number: b.doc_number, due_date: due, paid_on: on, days_late: l });
      }
    }
  }
  const r1 = (v: number) => Math.round(v * 10) / 10;
  return {
    paid: n,
    avg_days_to_pay: n ? r1(sumDays / n) : null,
    avg_days_allowed: nAllowed ? r1(sumAllowed / nAllowed) : null,
    late: late.length,
    avg_days_late: late.length ? r1(sumLate / late.length) : null,
    late_list: late.sort((a, b) => b.paid_on.localeCompare(a.paid_on)).slice(0, 10),
  };
}

/* ── The whole report ─────────────────────────────────────────────────────────────────────────────────────────────── */

export type StatementStatus = { status: 'agreed' | 'differences' | 'none'; received_at: string | null; statement_date: string | null; difference_pence: number | null };

export function statementStatus(s: StatementCheck | null): StatementStatus {
  if (!s) return { status: 'none', received_at: null, statement_date: null, difference_pence: null };
  const diff = s.their_balance_pence !== null && s.our_balance_pence !== null ? s.their_balance_pence - s.our_balance_pence : null;
  return { status: s.status, received_at: s.received_at, statement_date: s.statement_date, difference_pence: diff };
}

export type SupplierReport = {
  today: string;
  terms: string;
  ageing: Ageing;
  due: DueSoon;
  next_payment: string | null;
  credit: CreditUse;
  committed: ReturnType<typeof committedByProject>;
  spend: { month: Spend; ytd: Spend; monthFrom: string; ytdFrom: string };
  performance: Performance;
  statement: StatementStatus;
  credit_notes: { qbo_id: string; doc_number: string | null; txn_date: string | null; balance_pence: number }[];
  open_bills: number;
};

export function supplierReport(i: ReportInput): SupplierReport {
  const a = ageing(i.bills, i.vendorCredits, i.today);
  const committed = committedByProject(i.pos);
  const unposted = i.unposted.reduce((n, u) => n + Math.max(0, u.gross_pence), 0);
  const monthFrom = `${i.today.slice(0, 7)}-01`;
  const ytdFrom = fyStart(i.today, i.fyStartMonth);
  return {
    today: i.today,
    terms: termsLabel(i.terms),
    ageing: a,
    due: dueSoon(i.bills, i.today, i.discount),
    next_payment: nextPaymentDate(i.bills, i.today),
    credit: creditUse(i.credit_limit_pence, a.balance, committed.total, unposted),
    committed,
    spend: {
      month: spend(i.bills, monthFrom, i.today, i.projectByQboCustomer, i.techByQboClass),
      ytd: spend(i.bills, ytdFrom, i.today, i.projectByQboCustomer, i.techByQboClass),
      monthFrom,
      ytdFrom,
    },
    performance: paymentPerformance(i.bills, i.billPayments, i.terms),
    statement: statementStatus(i.statement),
    credit_notes: i.vendorCredits.filter(openDoc).map((c) => ({ qbo_id: c.qbo_id, doc_number: c.doc_number, txn_date: c.txn_date, balance_pence: c.balance_pence ?? 0 })),
    open_bills: i.bills.filter(openDoc).length,
  };
}

/* ── The overview: every supplier and subcontractor ───────────────────────────────────────────────────────────────── */

export type OverviewRow = {
  key: string;
  kind: 'supplier' | 'subcontractor';
  name: string;
  linked: boolean;
  status: string;
  terms: string;
  balance: number;
  not_due: number;
  due_this_week: number;
  d1_30: number;
  d31_60: number;
  d60plus: number;
  overdue: number;
  credit_limit: number | null;
  credit_pct: number | null;
  credit_level: CreditUse['level'];
  next_payment: string | null;
  statement: StatementStatus['status'];
  statement_requests_on: boolean;
  discounts_this_week: number;
};

export function overviewTotals(rows: OverviewRow[], allBills: Doc[], today: string) {
  const owed = rows.reduce((n, r) => n + r.balance, 0);
  return {
    owed,
    overdue: rows.reduce((n, r) => n + r.overdue, 0),
    due_this_week: rows.reduce((n, r) => n + r.due_this_week, 0),
    discounts_this_week: rows.reduce((n, r) => n + r.discounts_this_week, 0),
    over_limit: rows.filter((r) => r.credit_level === 'over').length,
    near_limit: rows.filter((r) => r.credit_level === 'warn').length,
    // Creditor days: trade creditors ÷ bills in the last 90 days × 90 (gross), the same formula as debtor days.
    creditor_days: debtorDays(owed, allBills, today),
  };
}

export type SortKey = 'name' | 'balance' | 'overdue' | 'credit' | 'next';
export function sortOverview(rows: OverviewRow[], key: SortKey, dir: 'asc' | 'desc' = key === 'name' || key === 'next' ? 'asc' : 'desc'): OverviewRow[] {
  const v = (r: OverviewRow): number | string => (key === 'name' ? r.name.toLowerCase() : key === 'balance' ? r.balance : key === 'overdue' ? r.overdue : key === 'credit' ? (r.credit_pct ?? -1) : (r.next_payment ?? '9999-12-31'));
  const s = [...rows].sort((a, b) => {
    const x = v(a);
    const y = v(b);
    const c = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y));
    return (dir === 'desc' ? -c : c) || a.name.localeCompare(b.name);
  });
  return s;
}

/** One overview row from a party and its report. */
export function overviewRow(p: { key: string; kind: 'supplier' | 'subcontractor'; name: string; linked: boolean; status: string; statement_requests_on: boolean }, r: SupplierReport): OverviewRow {
  return {
    ...p,
    terms: r.terms,
    balance: r.ageing.balance,
    not_due: r.ageing.not_due,
    due_this_week: r.ageing.due_this_week,
    d1_30: r.ageing.d1_30,
    d31_60: r.ageing.d31_60,
    d60plus: r.ageing.d60plus,
    overdue: r.ageing.overdue,
    credit_limit: r.credit.limit,
    credit_pct: r.credit.pct,
    credit_level: r.credit.level,
    next_payment: r.next_payment,
    statement: r.statement.status,
    discounts_this_week: r.due.discountsAtRisk.thisWeekTotal,
  };
}
