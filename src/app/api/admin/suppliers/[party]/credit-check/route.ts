import { requireFinance } from '@/lib/finance/access';
import { FORBIDDEN_FINANCE, json } from '@/lib/suppliers/http';
import { newPoCheck } from '@/lib/suppliers/report';
import { buildReports, listTerms, loadParty } from '@/lib/suppliers/server';
import { parsePartyKey } from '@/lib/suppliers/types';

export const dynamic = 'force-dynamic';
type Ctx = { params: Promise<{ party: string }> };

/**
 * GET /api/admin/suppliers/<key>/credit-check?gross_pence=123456 : would a new PO of this gross take the account past 80% of
 * its credit limit, or over it? Finance users. For the PO screen to warn before an order is sent.
 */
export async function GET(req: Request, { params }: Ctx) {
  if (!(await requireFinance())) return json(FORBIDDEN_FINANCE, 403);
  const { party: key } = await params;
  if (!parsePartyKey(key)) return json({ error: 'Supplier not found.' }, 404);
  const gross = Number(new URL(req.url).searchParams.get('gross_pence'));
  if (!Number.isInteger(gross) || gross < 0) return json({ error: 'gross_pence must be a whole number of pence.' }, 400);
  const party = await loadParty(key);
  if (!party) return json({ error: 'Supplier not found.' }, 404);
  const { reports } = await buildReports([party], await listTerms());
  const credit = reports.get(party.key)!.credit;
  return json({ credit, check: newPoCheck(credit, gross), on_stop: party.account_status === 'on_stop', closed: party.account_status === 'closed' });
}
