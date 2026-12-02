import 'server-only';
import { createAdminClient } from '@/lib/supabase/admin';
import { addDays, currentRange, compareRange, londonDay, type FinanceFilters } from './filters';
import { loadSettings, type FinanceSettings } from './settings';
import { buildForecast, type Forecast } from '@/lib/vfd/forecast';
import { averageDaysToPay, bankBalance, concentration, debtorDays, dueThisWeek, partyBalances, pnlForPeriod, totalAgeing, changePct, type Doc, type PartyBalance, type PeriodPnl } from '@/lib/vfd/metrics';
import { parseAged, parsePnl, type Pnl } from '@/lib/qbo/reports';
import { latestSnapshot } from '@/lib/qbo/snapshots';
import { getConnection } from '@/lib/qbo/store';

/**
 * The finance read model: what each Finance tab shows, built from the synced QuickBooks tables (qbo_docs, qbo_financial_snapshots)
 * and the CRM. Nothing here calls QuickBooks. The calculations are in src/lib/vfd (shared with Iris); this file only fetches and assembles.
 */

const db = () => createAdminClient();

/** Every row (the API returns 1,000 at a time). */
async function all<T>(build: (from: number, to: number) => PromiseLike<{ data: unknown; error: unknown }>): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await build(from, from + 999);
    if (error) return out;
    const rows = (data ?? []) as T[];
    out.push(...rows);
    if (rows.length < 1000) return out;
  }
}

const COLS = 'qbo_id, doc_number, txn_date, due_date, total_pence, balance_pence, party_id, party_name, active, doc, fetched_at';
type DocRow = Doc & { fetched_at: string };

const byEntity = (entity: string, extra?: (q: ReturnType<typeof base>) => ReturnType<typeof base>) =>
  all<DocRow>((a, b) => {
    let q = base(entity);
    if (extra) q = extra(q);
    return q.range(a, b);
  });
const base = (entity: string) => db().from('qbo_docs').select(COLS).eq('entity', entity).eq('active', true);

export type Freshness = { syncedAt: string | null; reportsAt: string | null; stale: boolean; connected: boolean };

export type FinanceModel = {
  today: string;
  settings: FinanceSettings;
  freshness: Freshness;
  hasData: boolean;
  bank: ReturnType<typeof bankBalance>;
  customers: { parties: PartyBalance[]; ageing: ReturnType<typeof totalAgeing>; debtorDays: number | null; avgDaysToPay: number | null; concentration: { name: string; pct: number } | null; reportTotal: number | null };
  suppliers: { parties: PartyBalance[]; ageing: ReturnType<typeof totalAgeing>; week: ReturnType<typeof dueThisWeek>; reportTotal: number | null };
  openInvoices: Doc[];
  openBills: Doc[];
  forecast: Forecast | null;
  pnl: { now: PeriodPnl | null; prev: PeriodPnl | null; byClass: Pnl | null; monthly: Pnl | null; fetchedAt: string | null; error: string | null };
};

export async function loadFinanceModel(filters: FinanceFilters): Promise<FinanceModel> {
  const settings = await loadSettings();
  const today = londonDay(Date.now());
  const conn = await getConnection().catch(() => null);
  const connected = conn?.status === 'connected';

  const [accounts, invoices, bills, creditMemos, vendorCredits, payments] = await Promise.all([
    byEntity('Account'),
    byEntity('Invoice', (q) => q.or(`txn_date.gte.${addDays(today, -400)},balance_pence.gt.0`)), // every open one, however old
    byEntity('Bill', (q) => q.or(`txn_date.gte.${addDays(today, -400)},balance_pence.gt.0`)),
    byEntity('CreditMemo', (q) => q.gt('balance_pence', 0)),
    byEntity('VendorCredit', (q) => q.gt('balance_pence', 0)),
    byEntity('Payment', (q) => q.gte('txn_date', addDays(today, -400))),
  ]);
  const hasData = accounts.length + invoices.length + bills.length > 0;
  const openInvoices = invoices.filter((d) => (d.balance_pence ?? 0) > 0);
  const openBills = bills.filter((d) => (d.balance_pence ?? 0) > 0);

  const bank = bankBalance(accounts);
  const custParties = partyBalances(openInvoices, creditMemos, today, payments);
  const custAgeing = totalAgeing(custParties);
  const suppParties = partyBalances(openBills, vendorCredits, today);

  // Average days to pay: only from invoices that are now fully paid, using the last payment date for that customer is not exact, so use the payment lines.
  const paidPairs: { invoiced: string; paid: string }[] = [];
  const paymentsByInvoice = new Map<string, string>();
  for (const p of payments) {
    const lines = ((p.doc?.Line as { LinkedTxn?: { TxnId: string; TxnType: string }[] }[]) ?? []).flatMap((l) => l.LinkedTxn ?? []);
    for (const t of lines) if (t.TxnType === 'Invoice' && p.txn_date) paymentsByInvoice.set(t.TxnId, p.txn_date > (paymentsByInvoice.get(t.TxnId) ?? '') ? p.txn_date : paymentsByInvoice.get(t.TxnId)!);
  }
  for (const inv of invoices) if ((inv.balance_pence ?? 0) === 0 && inv.txn_date && paymentsByInvoice.has(inv.qbo_id)) paidPairs.push({ invoiced: inv.txn_date, paid: paymentsByInvoice.get(inv.qbo_id)! });

  // Customers' own pace, for the forecast: average days late over their paid invoices.
  const lateByCustomer: Record<string, number> = {};
  const acc = new Map<string, { sum: number; n: number }>();
  for (const inv of invoices) {
    const paid = paymentsByInvoice.get(inv.qbo_id);
    if ((inv.balance_pence ?? 0) !== 0 || !paid || !inv.due_date || !inv.party_id) continue;
    const late = Math.max(0, Math.round((Date.parse(`${paid}T12:00:00Z`) - Date.parse(`${inv.due_date}T12:00:00Z`)) / 86_400_000));
    const a = acc.get(inv.party_id) ?? { sum: 0, n: 0 };
    acc.set(inv.party_id, { sum: a.sum + late, n: a.n + 1 });
  }
  for (const [id, a] of acc) lateByCustomer[id] = Math.round(a.sum / a.n);

  const forecast = hasData
    ? buildForecast({
        today,
        bank_pence: bank.total,
        invoices: openInvoices,
        bills: openBills,
        avg_days_late: lateByCustomer,
        default_days_late: settings.default_days_late,
        overdue_in: settings.overdue_in,
        minimum_balance_pence: settings.minimum_balance_pence,
        recurring: settings.recurring,
        vat: settings.vat_payments,
      })
    : null;

  // Reports.
  const [ar, ap, pnlM, pnlC] = await Promise.all([latestSnapshot<never>('aged_receivables'), latestSnapshot<never>('aged_payables'), latestSnapshot<never>('pnl_monthly'), latestSnapshot<never>('pnl_by_class')]);
  const monthly = pnlM.payload ? parsePnl(pnlM.payload) : null;
  const range = currentRange(filters, settings.fy_start_month);
  const cmp = compareRange(range, filters.compare);

  const syncedAt = [accounts, invoices, bills].flat().reduce<string | null>((m, d) => (!m || d.fetched_at > m ? d.fetched_at : m), null);
  const newest = [syncedAt, pnlM.fetchedAt].filter(Boolean).sort().at(-1) ?? null;
  const stale = !newest || Date.now() - Date.parse(newest) > settings.freshness_hours * 3_600_000;

  return {
    today,
    settings,
    freshness: { syncedAt, reportsAt: pnlM.fetchedAt, stale, connected },
    hasData,
    bank,
    customers: {
      parties: custParties,
      ageing: custAgeing,
      debtorDays: debtorDays(custAgeing.total, invoices, today),
      avgDaysToPay: averageDaysToPay(paidPairs),
      concentration: concentration(custParties),
      reportTotal: ar.payload ? parseAged(ar.payload).total : null,
    },
    suppliers: { parties: suppParties, ageing: totalAgeing(suppParties), week: dueThisWeek(openBills, today), reportTotal: ap.payload ? parseAged(ap.payload).total : null },
    openInvoices,
    openBills,
    forecast,
    pnl: {
      now: monthly ? pnlForPeriod(monthly, range.from, range.to) : null,
      prev: monthly && cmp ? pnlForPeriod(monthly, cmp.from, cmp.to) : null,
      byClass: pnlC.payload ? parsePnl(pnlC.payload) : null,
      monthly,
      fetchedAt: pnlM.fetchedAt,
      error: pnlM.lastError,
    },
  };
}

export { changePct };
