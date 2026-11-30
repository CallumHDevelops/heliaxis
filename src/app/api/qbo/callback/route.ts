import { NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/qbo/admin-guard';
import { companyCheck } from '@/lib/qbo/client';
import { qboEnv } from '@/lib/qbo/config';
import { checkState } from '@/lib/qbo/crypto';
import { exchangeCode, OAuthError } from '@/lib/qbo/oauth';
import { logSync, saveCompanyCheck, saveNewConnection } from '@/lib/qbo/store';

export const dynamic = 'force-dynamic';

/** Where Intuit sends the admin back with ?code=…&realmId=…&state=…. The code and tokens are never shown or logged. */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const done = (q: string) => {
    const res = NextResponse.redirect(new URL(`/admin/finance/quickbooks?${q}`, req.url));
    res.cookies.set('qbo_state', '', { path: '/api/qbo', maxAge: 0 });
    return res;
  };
  const s = await requireAdmin();
  if (!s) return NextResponse.json({ error: 'Admins only' }, { status: 403 });

  if (url.searchParams.get('error')) return done('error=denied'); // the person said no at Intuit
  const cookie = req.headers.get('cookie')?.match(/(?:^|;\s*)qbo_state=([^;]+)/)?.[1];
  if (!checkState(url.searchParams.get('state'), cookie ? decodeURIComponent(cookie) : undefined, s.user.id)) {
    await logSync({ direction: 'auth', callClass: 'Auth', status: 'error', error: 'state check failed', actor: s.user.id });
    return done('error=state');
  }
  const code = url.searchParams.get('code');
  const realmId = url.searchParams.get('realmId');
  if (!code || !realmId || !/^\d{6,20}$/.test(realmId)) return done('error=missing');

  try {
    const t = await exchangeCode(code);
    const at = Date.now();
    await saveNewConnection({
      realmId,
      environment: qboEnv(),
      accessToken: t.accessToken,
      refreshToken: t.refreshToken,
      accessExpiresAt: new Date(at + t.expiresIn * 1000),
      refreshExpiresAt: new Date(at + t.refreshExpiresIn * 1000),
      connectedBy: s.user.id,
    });
    await logSync({ direction: 'auth', callClass: 'Auth', status: 'ok', intuitTid: t.intuitTid, entity: 'connect', actor: s.user.id });
  } catch (e) {
    await logSync({ direction: 'auth', callClass: 'Auth', status: 'error', error: e instanceof OAuthError ? e.code : 'connect failed', intuitTid: e instanceof OAuthError ? e.intuitTid : null, actor: s.user.id });
    return done('error=exchange');
  }

  // First look at the company (country, VAT, classes, financial year). A failure here doesn't undo the connection.
  try {
    await saveCompanyCheck(await companyCheck(s.user.id));
  } catch {
    return done('connected=1&check=failed');
  }
  return done('connected=1');
}
