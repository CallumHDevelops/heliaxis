import { NextResponse } from 'next/server';
import { FORBIDDEN, requireFinance } from '@/lib/finance/access';
import { penceCell, toCsv } from '@/lib/finance/csv';
import { DEFAULT_FILTERS, currentRange, parseFilters } from '@/lib/finance/filters';
import { loadFinanceModel } from '@/lib/finance/read-model';
import { BUCKET_LABEL, BUCKETS, daysOverdue } from '@/lib/vfd/metrics';

export const dynamic = 'force-dynamic';

/** GET /api/admin/finance/export?table=customers|suppliers|payment-run|forecast|pnl : a CSV of the table, finance users only. */
export async function GET(req: Request) {
  if (!(await requireFinance())) return NextResponse.json(FORBIDDEN, { status: 403 });
  const url = new URL(req.url);
  const table = url.searchParams.get('table') ?? '';
  const filters = parseFilters(Object.fromEntries(url.searchParams)) ?? DEFAULT_FILTERS;
  const m = await loadFinanceModel(filters);
  let header: string[] = [];
  let rows: unknown[][] = [];

  if (table === 'customers') {
    header = ['Customer', ...BUCKETS.map((b) => BUCKET_LABEL[b]), 'Credits', 'Total', 'Last payment'];
    rows = m.customers.parties.map((p) => [p.party_name, ...BUCKETS.map((b) => penceCell(p.buckets[b])), penceCell(-p.credits), penceCell(p.total), p.last_payment ?? '']);
  } else if (table === 'suppliers') {
    header = ['Supplier', ...BUCKETS.map((b) => BUCKET_LABEL[b]), 'Total'];
    rows = m.suppliers.parties.map((p) => [p.party_name, ...BUCKETS.map((b) => penceCell(p.buckets[b])), penceCell(p.total)]);
  } else if (table === 'payment-run') {
    header = ['Supplier', 'Bill number', 'Due', 'Days overdue', 'Amount owing'];
    rows = [...m.suppliers.week.overdue, ...m.suppliers.week.week].map((b) => [b.party_name ?? '', b.doc_number ?? '', b.due_date ?? '', Math.max(0, daysOverdue(b, m.today)), penceCell(b.balance_pence)]);
  } else if (table === 'forecast' && m.forecast) {
    header = ['Week', 'Starting', 'Opening', 'Money in', 'Money out', 'Closing'];
    rows = m.forecast.weeks.map((w) => [w.index, w.from, penceCell(w.opening), penceCell(w.in_), penceCell(w.out), penceCell(w.closing)]);
  } else if (table === 'pnl' && m.pnl.monthly) {
    const range = currentRange(filters, m.settings.fy_start_month);
    const idx = m.pnl.monthly.columns.map((c, i) => ({ c, i })).filter((x) => x.c.start && x.c.end && x.c.end >= range.from && x.c.start <= range.to);
    header = ['', ...idx.map((x) => x.c.title)];
    const lines: [string, 'Income' | 'COGS' | 'GrossProfit' | 'Expenses' | 'NetIncome'][] = [['Income', 'Income'], ['Cost of sales', 'COGS'], ['Gross profit', 'GrossProfit'], ['Overheads', 'Expenses'], ['Net profit', 'NetIncome']];
    rows = lines.map(([label, k]) => [label, ...idx.map((x) => penceCell(m.pnl.monthly!.totals[k][x.i]))]);
  } else {
    return NextResponse.json({ error: 'Unknown table, or no data for it yet.' }, { status: 404 });
  }
  return new NextResponse(toCsv(header, rows), { headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="heliaxis-${table}-${m.today}.csv"`, 'Cache-Control': 'private, no-store' } });
}
