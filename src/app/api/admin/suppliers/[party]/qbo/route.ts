import { QboApiError } from '@/lib/qbo/client';
import { requireAdmin } from '@/lib/qbo/admin-guard';
import { NotConnectedError } from '@/lib/qbo/token-manager';
import { json } from '@/lib/suppliers/http';
import { syncVendor, VendorSyncError } from '@/lib/suppliers/qbo-vendor';
import { ensureAccount, listContacts, listTerms, loadParty, logEvent } from '@/lib/suppliers/server';
import { accountsContacts, ourAccountNumber, parsePartyKey } from '@/lib/suppliers/types';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;
type Ctx = { params: Promise<{ party: string }> };

/**
 * POST /api/admin/suppliers/<key>/qbo : the "Sync to QuickBooks" click. Admins only. Makes or updates the QuickBooks Vendor
 * (and the Term for their terms, where QuickBooks can hold it) and stores the link. Never deletes or renames in QuickBooks.
 * A retry is safe: creates carry a requestid, and a linked vendor is updated, never made twice.
 */
export async function POST(_: Request, { params }: Ctx) {
  const s = await requireAdmin();
  if (!s) return json({ error: 'Only an admin can sync suppliers to QuickBooks.' }, 403);
  const { party: key } = await params;
  if (!parsePartyKey(key)) return json({ error: 'Supplier not found.' }, 404);
  const party = await loadParty(key);
  if (!party) return json({ error: 'Supplier not found.' }, 404);
  if (party.archived) return json({ error: 'This supplier is archived. Bring it back before syncing it to QuickBooks.' }, 409);
  const terms = party.terms_id ? ((await listTerms()).find((t) => t.id === party.terms_id) ?? null) : null;
  const accounts = accountsContacts(await listContacts(party.account_id))[0];
  try {
    const r = await syncVendor(
      {
        localId: party.key,
        kind: party.kind,
        name: party.name,
        ref: party.ref,
        ourAccountNumber: ourAccountNumber(party),
        email: accounts?.email ?? party.email,
        phone: accounts?.phone ?? party.phone,
        address: party.address,
        vatNumber: party.vat_number,
        terms,
        cis: party.cis,
      },
      { actor: s.user.id },
    );
    const accountId = await ensureAccount(key, s.user.id);
    await logEvent(accountId, s.user.id, 'qbo_synced', { vendor: r.qboId, action: r.action, term: r.term.status });
    const termWords = r.term.status === 'not_supported' ? r.term.message : r.term.status === 'created' ? 'Their terms were added to QuickBooks.' : r.term.status === 'none' ? 'No terms are set, so none were sent.' : '';
    const done = r.action === 'created' ? 'Added to QuickBooks.' : r.action === 'adopted' ? 'Linked to the supplier of the same name already in QuickBooks, and updated.' : 'Updated in QuickBooks.';
    return json({ ok: true, qboId: r.qboId, action: r.action, term: r.term.status, message: [done, termWords].filter(Boolean).join(' ') });
  } catch (e) {
    if (e instanceof VendorSyncError) return json({ error: e.message }, 409);
    if (e instanceof NotConnectedError) return json({ error: 'QuickBooks is not connected. Connect it in Finance settings, then try again.' }, 409);
    if (e instanceof QboApiError) return json({ error: `QuickBooks said: ${e.message}`, intuit_tid: e.intuitTid }, e.status === 429 ? 429 : 502);
    return json({ error: 'The sync did not finish. Try again: it will not make a second supplier.' }, 500);
  }
}
