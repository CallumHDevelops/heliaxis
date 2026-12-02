import { NextResponse } from 'next/server';
import { FORBIDDEN, requireFinance } from '@/lib/finance/access';
import { loadCustomerCard } from '@/lib/finance/project-finance-server';

export const dynamic = 'force-dynamic';
type Ctx = { params: Promise<{ kind: string; id: string }> };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * GET /api/admin/finance/customers/<contact|organisation>/<id> : the QuickBooks balance and open invoices for a contact or an
 * organisation, from the synced tables. Finance users only (403 otherwise), so the card shows nothing to anyone else.
 */
export async function GET(_: Request, { params }: Ctx) {
  if (!(await requireFinance())) return NextResponse.json(FORBIDDEN, { status: 403 });
  const { kind, id } = await params;
  if ((kind !== 'contact' && kind !== 'organisation') || !UUID.test(id)) return NextResponse.json({ error: 'Not found.' }, { status: 404 });
  try {
    const card = await loadCustomerCard(kind, id);
    if (!card) return NextResponse.json({ error: 'Not found.' }, { status: 404 });
    return NextResponse.json({ card }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch {
    return NextResponse.json({ error: 'Could not read the QuickBooks balance.' }, { status: 500 });
  }
}
