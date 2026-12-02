import { NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/qbo/admin-guard';
import { publishInvoice } from '@/lib/invoices/publish';
import { publishReceipt } from '@/lib/invoices/receipt';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;
type Ctx = { params: Promise<{ id: string }> };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * POST /api/admin/finance/invoices/<id>/publish : "Publish again", for when publishing after the push did not finish
 * (the PDF, the customer's portal, the QuickBooks attachment), and the receipt of a paid invoice. Admins only: it attaches
 * a file in QuickBooks. Safe to repeat: the same invoice gives the same file, and the attachment has a fixed requestid.
 * Nothing is emailed.
 */
export async function POST(_: Request, { params }: Ctx) {
  const s = await requireAdmin();
  if (!s) return NextResponse.json({ error: 'Only an admin can publish invoices.' }, { status: 403 });
  const { id } = await params;
  if (!UUID.test(id)) return NextResponse.json({ error: 'Invoice not found.' }, { status: 404 });
  const r = await publishInvoice(id, s.user.id).catch(() => null);
  if (!r) return NextResponse.json({ error: 'Publishing did not finish. Try again.' }, { status: 500 });
  if (r.status !== 'published') return NextResponse.json({ error: r.message, code: r.status }, { status: 409 });
  const receipt = await publishReceipt(id).catch(() => null);
  return NextResponse.json(
    { ok: true, document_id: r.documentId, sha256: r.sha256, version: r.version, attached: r.attached, warnings: r.warnings, receipt: receipt?.status === 'published' ? receipt.documentId : null },
    { headers: { 'Cache-Control': 'private, no-store' } },
  );
}
