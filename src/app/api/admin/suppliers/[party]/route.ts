import { requireFinance } from '@/lib/finance/access';
import { body, fail, FORBIDDEN_FINANCE, isAdminSession, json } from '@/lib/suppliers/http';
import { loadAccountPage, saveAccount } from '@/lib/suppliers/server';
import { cleanAccount, parsePartyKey } from '@/lib/suppliers/types';

export const dynamic = 'force-dynamic';
type Ctx = { params: Promise<{ party: string }> };

/** GET /api/admin/suppliers/<supplier-uuid | subcontractor-uuid> : the account, contacts, bank details (masked for non-admins), log and live report. */
export async function GET(_: Request, { params }: Ctx) {
  const s = await requireFinance();
  if (!s) return json(FORBIDDEN_FINANCE, 403);
  const { party } = await params;
  if (!parsePartyKey(party)) return json({ error: 'Supplier not found.' }, 404);
  try {
    const page = await loadAccountPage(party, { id: s.user.id, admin: isAdminSession(s) });
    return page ? json(page) : json({ error: 'Supplier not found.' }, 404);
  } catch (e) {
    return fail(e, 'Could not load the supplier.');
  }
}

/** PATCH : terms, credit limit, status, our account number, early-payment discount, statement day, statement requests switch, notes. Finance users. */
export async function PATCH(req: Request, { params }: Ctx) {
  const s = await requireFinance();
  if (!s) return json(FORBIDDEN_FINANCE, 403);
  const { party } = await params;
  if (!parsePartyKey(party)) return json({ error: 'Supplier not found.' }, 404);
  const c = cleanAccount(await body(req));
  if (!c.ok) return json({ error: c.error }, 400);
  try {
    await saveAccount(party, c.fields, s.user.id);
    return json({ ok: true });
  } catch (e) {
    return fail(e, 'Could not save the account.');
  }
}
