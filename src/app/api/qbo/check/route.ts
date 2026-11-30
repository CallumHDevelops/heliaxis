import { NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/qbo/admin-guard';
import { companyCheck, QboApiError } from '@/lib/qbo/client';
import { saveCompanyCheck } from '@/lib/qbo/store';
import { NotConnectedError } from '@/lib/qbo/token-manager';

export const dynamic = 'force-dynamic';

/** Read the company's settings again (country, VAT, classes, financial year). Reads only. */
export async function POST() {
  const s = await requireAdmin();
  if (!s) return NextResponse.json({ error: 'Admins only' }, { status: 403 });
  try {
    const check = await companyCheck(s.user.id);
    await saveCompanyCheck(check);
    return NextResponse.json({ ok: true, check });
  } catch (e) {
    if (e instanceof NotConnectedError) return NextResponse.json({ error: 'QuickBooks is not connected' }, { status: 409 });
    if (e instanceof QboApiError) return NextResponse.json({ error: e.message, status: e.status, intuit_tid: e.intuitTid }, { status: 502 });
    return NextResponse.json({ error: 'Could not read the company settings' }, { status: 500 });
  }
}
