import { requireFinance } from '@/lib/finance/access';
import { FORBIDDEN_FINANCE, fail, json } from '@/lib/suppliers/http';
import { accountsReady, buildOverview } from '@/lib/suppliers/server';

export const dynamic = 'force-dynamic';

/** GET /api/admin/suppliers : the Suppliers overview (every supplier and subcontractor, from synced data). Finance users only. */
export async function GET() {
  if (!(await requireFinance())) return json(FORBIDDEN_FINANCE, 403);
  if (!(await accountsReady())) return json({ error: 'Supplier accounts appear once supplier-accounts.sql has been run.' }, 409);
  try {
    return json(await buildOverview());
  } catch (e) {
    return fail(e, 'Could not load the suppliers.');
  }
}
