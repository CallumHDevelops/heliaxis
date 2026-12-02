import { NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/qbo/admin-guard';
import { revokeToken } from '@/lib/qbo/oauth';
import { clearConnection, logSync, readRefreshToken } from '@/lib/qbo/store';

export const dynamic = 'force-dynamic';

/** Disconnect: tell Intuit to revoke the refresh token (best effort), then wipe ours. Nothing in QuickBooks is deleted. */
export async function POST() {
  const s = await requireAdmin();
  if (!s) return NextResponse.json({ error: 'Admins only' }, { status: 403 });
  const rt = await readRefreshToken();
  const revoked = rt ? await revokeToken(rt) : false;
  await clearConnection('Disconnected by an admin');
  await logSync({ direction: 'auth', callClass: 'Auth', status: 'ok', entity: 'disconnect', error: revoked ? null : 'revoke call did not succeed; local tokens cleared', actor: s.user.id });
  return NextResponse.json({ ok: true, revoked });
}
