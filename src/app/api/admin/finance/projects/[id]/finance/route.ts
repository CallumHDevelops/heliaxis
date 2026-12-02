import { NextResponse } from 'next/server';
import { FORBIDDEN, requireFinance } from '@/lib/finance/access';
import { loadProjectFinance } from '@/lib/finance/project-finance-server';

export const dynamic = 'force-dynamic';
type Ctx = { params: Promise<{ id: string }> };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NO_STORE = { 'Cache-Control': 'private, no-store' };

/**
 * GET /api/admin/finance/projects/<id>/finance : the project's Finance panel (invoiced, paid, outstanding, overdue days, each
 * invoice with its status, QuickBooks number and link). Finance users only (403 otherwise). Reads HAP's tables and the synced
 * QuickBooks tables; nothing is fetched from QuickBooks. A lead has no Finance panel (409).
 */
export async function GET(_: Request, { params }: Ctx) {
  const s = await requireFinance();
  if (!s) return NextResponse.json(FORBIDDEN, { status: 403 });
  const { id } = await params;
  if (!UUID.test(id)) return NextResponse.json({ error: 'Project not found.' }, { status: 404 });
  try {
    const r = await loadProjectFinance(id, s.profile.role === 'admin');
    if (!r) return NextResponse.json({ error: 'Project not found.' }, { status: 404 });
    if ('lead' in r) return NextResponse.json({ error: 'This is a lead, not a project: it has no invoices until the job is won.', code: 'lead' }, { status: 409 });
    return NextResponse.json(r, { headers: NO_STORE });
  } catch {
    return NextResponse.json({ error: 'Could not read the project’s finance. Try again.' }, { status: 500 });
  }
}
