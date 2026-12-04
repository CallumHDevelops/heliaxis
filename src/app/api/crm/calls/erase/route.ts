import { crmSession, isUuid, json } from '@/lib/crm/server';
import { eraseCallsFor } from '@/lib/calls/retention';
import { toE164 } from '@/lib/calls/phone';

export const dynamic = 'force-dynamic';

/**
 * An erasure request (admins): every call with a customer, by record and/or phone number, with its
 * recording, transcript, analysis and timeline entry. Logged in call_audit (without the number).
 */
export async function POST(req: Request) {
  const session = await crmSession();
  if (!session || session.profile.role !== 'admin') return json({ error: 'Only admins can erase calls' }, 403);
  const body = (await req.json().catch(() => null)) as { enquiryId?: string; phone?: string } | null;
  const enquiryId = body?.enquiryId && isUuid(body.enquiryId) ? body.enquiryId : undefined;
  const e164 = toE164(body?.phone ?? null) ?? undefined;
  if (!enquiryId && !e164) return json({ error: 'Give a customer or a phone number' }, 400);
  const erased = await eraseCallsFor({ enquiryId, e164 }, session.user.id);
  return json({ ok: true, erased });
}
