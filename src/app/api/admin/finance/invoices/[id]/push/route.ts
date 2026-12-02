import { NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/qbo/admin-guard';
import { pushInvoice } from '@/lib/qbo/push';
import { publishAfterPush } from '@/lib/invoices/publish';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;
type Ctx = { params: Promise<{ id: string }> };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NO_STORE = { 'Cache-Control': 'private, no-store' };
/** Publishing after the push must finish (or give up) this long after the request began: 15s inside maxDuration. */
const publishDeadline = (started: number) => started + (maxDuration - 15) * 1000;

/**
 * POST /api/admin/finance/invoices/<id>/push : the "Push to QuickBooks" click. Admins only (403 otherwise).
 * 200 pushed (with QuickBooks' number and totals, and the mismatch flag); 409 with candidates when the customer match needs a
 * choice (answer at /api/admin/finance/qbo/customer-match, then push again); 422 blocked (e.g. an unmapped VAT rate, named).
 * A retry is safe: the same invoice version always uses the same requestid, so QuickBooks never makes a second invoice.
 */
export async function POST(_: Request, { params }: Ctx) {
  const s = await requireAdmin();
  if (!s) return NextResponse.json({ error: 'Only an admin can push invoices to QuickBooks.' }, { status: 403 });
  const { id } = await params;
  if (!UUID.test(id)) return NextResponse.json({ error: 'Invoice not found.' }, { status: 404 });
  const started = Date.now();
  const r = await pushInvoice(id, s.user.id).catch(() => null);
  if (!r) return NextResponse.json({ error: 'The push did not finish. Push again: it will not make a second invoice.' }, { status: 500 });
  switch (r.status) {
    case 'pushed':
      // The official PDF: HAP, the customer's portal and the QuickBooks attachment. It answers within the route's time
      // limit (with a "publish again" warning if it ran out), so staff always see that the push itself succeeded.
      r.warnings.push(...(await publishAfterPush(id, s.user.id, undefined, { deadline: publishDeadline(started) })));
      return NextResponse.json({ ok: true, invoice: r.invoice, warnings: r.warnings }, { headers: NO_STORE });
    case 'choose':
      return NextResponse.json({ error: r.message, code: 'choose_customer', customer: r.customer, candidates: r.candidates }, { status: 409, headers: NO_STORE });
    case 'blocked':
      return NextResponse.json({ error: r.reasons.join(' '), code: 'blocked', reasons: r.reasons }, { status: 422 });
    case 'refused':
      return NextResponse.json({ error: r.message, code: r.code }, { status: r.http });
    case 'error':
      return NextResponse.json({ error: r.message, intuit_tid: r.intuitTid }, { status: r.http });
  }
}
