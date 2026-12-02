import { NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/qbo/admin-guard';
import { sendInvoice } from '@/lib/qbo/push';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;
type Ctx = { params: Promise<{ id: string }> };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * POST /api/admin/finance/invoices/<id>/send : the explicit Send click. Admins only (403 otherwise). Emails a pushed invoice to
 * the customer's stored email through QuickBooks. Body (optional): { confirmMismatch?: true, confirmChanged?: true,
 * confirmResend?: true } after the admin has seen a totals mismatch, a change made in QuickBooks since the push, or that
 * QuickBooks already shows it as emailed (a 409 with a code says which).
 */
export async function POST(req: Request, { params }: Ctx) {
  const s = await requireAdmin();
  if (!s) return NextResponse.json({ error: 'Only an admin can send invoices.' }, { status: 403 });
  const { id } = await params;
  if (!UUID.test(id)) return NextResponse.json({ error: 'Invoice not found.' }, { status: 404 });
  const b = ((await req.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  const r = await sendInvoice(id, s.user.id, { confirmMismatch: b.confirmMismatch === true, confirmChanged: b.confirmChanged === true, confirmResend: b.confirmResend === true }).catch(() => null);
  if (!r) return NextResponse.json({ error: 'The invoice could not be sent. Try again in a minute.' }, { status: 500 });
  switch (r.status) {
    case 'sent':
      return NextResponse.json({ ok: true, to: r.to, sent_at: r.sent_at });
    case 'conflict':
      return NextResponse.json({ error: r.message, code: 'changed_in_quickbooks', qbo: r.qbo }, { status: 409 });
    case 'refused':
      return NextResponse.json({ error: r.message, code: r.code }, { status: r.http });
    case 'error':
      return NextResponse.json({ error: r.message, intuit_tid: r.intuitTid }, { status: r.http });
  }
}
