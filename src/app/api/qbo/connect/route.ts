import { NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/qbo/admin-guard';
import { missingEnv } from '@/lib/qbo/config';
import { makeState } from '@/lib/qbo/crypto';
import { authorizeUrl } from '@/lib/qbo/oauth';

export const dynamic = 'force-dynamic';

const back = (req: Request, q: string) => NextResponse.redirect(new URL(`/admin/finance/quickbooks?${q}`, req.url));

/** Start connecting: send the admin to Intuit, with a signed `state` in a short-lived cookie (the CSRF check). */
export async function GET(req: Request) {
  const s = await requireAdmin();
  if (!s) return NextResponse.json({ error: 'Admins only' }, { status: 403 });
  if (missingEnv().length) return back(req, 'error=not_configured');
  const { state, cookie } = makeState(s.user.id);
  const res = NextResponse.redirect(await authorizeUrl(state));
  res.cookies.set('qbo_state', cookie, { httpOnly: true, secure: true, sameSite: 'lax', path: '/api/qbo', maxAge: 600 });
  return res;
}
