import { requireAdmin } from '@/lib/qbo/admin-guard';
import { body, fail, json } from '@/lib/suppliers/http';
import { approveBankChange, closeBankChange, recordPhoneCheck, requestBankChange } from '@/lib/suppliers/server';
import { cleanBankRequest, cleanPhoneCheck, parsePartyKey } from '@/lib/suppliers/types';

export const dynamic = 'force-dynamic';
type Ctx = { params: Promise<{ party: string }> };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * POST /api/admin/suppliers/<key>/bank : bank details, admins only. Never from an email: an admin types them in.
 *   { action: 'request', account_name, sort_code, account_number, reason }   one admin asks for a change
 *   { action: 'phone_check', request_id, phone_number_called, phone_spoke_to, phone_check_note }   the call is recorded
 *   { action: 'approve', request_id, note }   a SECOND admin approves (the database refuses the requester, or no phone check)
 *   { action: 'reject' | 'cancel', request_id, note }
 * Responses never include the numbers; the page reloads them.
 */
export async function POST(req: Request, { params }: Ctx) {
  const s = await requireAdmin();
  if (!s) return json({ error: 'Only an admin can change bank details.' }, 403);
  const { party } = await params;
  if (!parsePartyKey(party)) return json({ error: 'Supplier not found.' }, 404);
  const b = await body(req);
  const action = String(b.action ?? '');
  const requestId = String(b.request_id ?? '');
  const note = String(b.note ?? '').trim().slice(0, 500) || null;
  try {
    if (action === 'request') {
      const c = cleanBankRequest(b);
      if (!c.ok) return json({ error: c.error }, 400);
      await requestBankChange(party, c.value, s.user.id);
      return json({ ok: true, message: 'Saved as a request. Phone them on the number we already hold to check, then a second admin approves it.' });
    }
    if (!UUID.test(requestId)) return json({ error: 'Request not found.' }, 404);
    if (action === 'phone_check') {
      const c = cleanPhoneCheck(b);
      if (!c.ok) return json({ error: c.error }, 400);
      await recordPhoneCheck(party, requestId, c.value, s.user.id);
      return json({ ok: true, message: 'Phone check recorded.' });
    }
    if (action === 'approve') {
      await approveBankChange(party, requestId, s.user.id, note);
      return json({ ok: true, message: 'Approved: these are now the bank details on file.' });
    }
    if (action === 'reject' || action === 'cancel') {
      await closeBankChange(party, requestId, action === 'reject' ? 'rejected' : 'cancelled', s.user.id, note);
      return json({ ok: true, message: action === 'reject' ? 'Rejected. The bank details on file are unchanged.' : 'Cancelled.' });
    }
    return json({ error: 'Unknown action.' }, 400);
  } catch (e) {
    return fail(e);
  }
}
