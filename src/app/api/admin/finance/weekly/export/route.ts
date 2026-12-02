import { NextResponse } from 'next/server';
import { FORBIDDEN, requireFinance } from '@/lib/finance/access';
import { loadLatestWeeklyReport } from '@/lib/finance/weekly-delivery';
import { weeklyReportCsv } from '@/lib/finance/weekly-report';

export const dynamic = 'force-dynamic';

/** GET /api/admin/finance/weekly/export: the latest weekly payments report as CSV, finance users only. */
export async function GET() {
  if (!(await requireFinance())) return NextResponse.json(FORBIDDEN, { status: 403 });
  const r = await loadLatestWeeklyReport();
  if (!r?.payload) return NextResponse.json({ error: 'No weekly report yet. Press Run now first.' }, { status: 404 });
  return new NextResponse(weeklyReportCsv(r.payload), {
    headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="heliaxis-weekly-payments-${r.week_start}.csv"`, 'Cache-Control': 'private, no-store' },
  });
}
