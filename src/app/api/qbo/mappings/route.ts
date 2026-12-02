import { NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/qbo/admin-guard';
import { QboApiError } from '@/lib/qbo/client';
import { loadMappings, parseMappingRequest, saveMapping, verifyChoice } from '@/lib/qbo/mappings';
import type { QboRef } from '@/lib/qbo/mapping-types';
import { NotConnectedError } from '@/lib/qbo/token-manager';

export const dynamic = 'force-dynamic';

/**
 * Save one VAT / item / class mapping. Admins only. The chosen QuickBooks id is checked against QuickBooks (one read)
 * and stored with QuickBooks' own name. Sending qboId null clears the mapping in HAP (nothing in QuickBooks changes).
 */
export async function POST(req: Request) {
  const s = await requireAdmin();
  if (!s) return NextResponse.json({ error: 'Admins only' }, { status: 403 });
  const parsed = parseMappingRequest(await req.json().catch(() => null));
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
  const r = parsed.req;
  try {
    let ref: QboRef | null = null;
    if (r.qboId) {
      ref = await verifyChoice(r.kind, r.qboId, s.user.id);
      if (!ref) return NextResponse.json({ error: 'QuickBooks has no active record with that id. Reload the page and pick again.' }, { status: 400 });
    }
    await saveMapping(r, ref, s.user.id);
    return NextResponse.json({ ok: true, mappings: await loadMappings() });
  } catch (e) {
    if (e instanceof NotConnectedError) return NextResponse.json({ error: 'QuickBooks is not connected.' }, { status: 409 });
    if (e instanceof QboApiError) return NextResponse.json({ error: e.message, intuit_tid: e.intuitTid }, { status: 502 });
    return NextResponse.json({ error: e instanceof Error && e.message.startsWith('Could not save') ? e.message : 'Could not save that mapping.' }, { status: 500 });
  }
}
