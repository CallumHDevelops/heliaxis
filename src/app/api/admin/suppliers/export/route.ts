import { NextResponse } from 'next/server';
import { requireFinance } from '@/lib/finance/access';
import { overviewCsv, reportCsv } from '@/lib/suppliers/csv';
import { FORBIDDEN_FINANCE, json } from '@/lib/suppliers/http';
import { sortOverview } from '@/lib/suppliers/report';
import { buildOverview, buildReports, listTerms, loadParty } from '@/lib/suppliers/server';

export const dynamic = 'force-dynamic';

/**
 * GET /api/admin/suppliers/export            : the overview as CSV.
 * GET /api/admin/suppliers/export?party=<key> : one supplier's report as CSV.
 * Finance users only. Never includes bank details.
 */
export async function GET(req: Request) {
  if (!(await requireFinance())) return json(FORBIDDEN_FINANCE, 403);
  const key = new URL(req.url).searchParams.get('party');
  let csv: string;
  let name: string;
  try {
    if (key) {
      const p = await loadParty(key);
      if (!p) return json({ error: 'Supplier not found.' }, 404);
      const { reports } = await buildReports([p], await listTerms());
      csv = reportCsv(p.name, reports.get(p.key)!);
      name = `supplier-${p.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'report'}`;
    } else {
      const o = await buildOverview();
      csv = overviewCsv(sortOverview(o.rows, 'balance'));
      name = 'suppliers';
    }
  } catch {
    return json({ error: 'Could not build the export.' }, 500);
  }
  return new NextResponse(csv, {
    headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${name}-${new Date().toISOString().slice(0, 10)}.csv"`, 'Cache-Control': 'private, no-store' },
  });
}
