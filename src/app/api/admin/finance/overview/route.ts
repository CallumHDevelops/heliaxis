import { NextResponse } from 'next/server';
import { FORBIDDEN, requireFinance } from '@/lib/finance/access';
import { parseFilters, periodRange, compareRange } from '@/lib/finance/filters';
import { loadPipeline } from '@/lib/finance/pipeline-data';
import { weightedPipeline } from '@/lib/finance/pipeline';

export const dynamic = 'force-dynamic';

/** GET /api/admin/finance/overview?period=ytd&compare=prev&tech=PV : ready-to-render JSON, checked on the server (403 without finance). */
export async function GET(req: Request) {
  if (!(await requireFinance())) return NextResponse.json(FORBIDDEN, { status: 403 });
  const url = new URL(req.url);
  const filters = parseFilters(Object.fromEntries(url.searchParams));
  const range = periodRange(filters, Date.now());
  const { rows, asOf } = await loadPipeline(filters.tech);
  return NextResponse.json({ filters, range, compare: compareRange(range, filters.compare), pipeline: rows, weightedPipelinePence: weightedPipeline(rows), asOf }, { headers: { 'Cache-Control': 'private, max-age=60' } });
}
