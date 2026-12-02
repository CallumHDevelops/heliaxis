import { NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { daysUntil } from '@/lib/qbo/config';
import { notifyAdmins } from '@/lib/qbo/store';

export const dynamic = 'force-dynamic';

function authorized(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return process.env.NODE_ENV !== 'production';
  return req.headers.get('authorization') === `Bearer ${secret}`;
}

/**
 * Once a day: warn admins 30 days (and again at 7) before the QuickBooks refresh token reaches its hard limit,
 * so the connection never drops without notice. Makes no QuickBooks call.
 */
export async function GET(req: Request) {
  if (!authorized(req)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const db = createAdminClient();
  const { data } = await db.from('qbo_connection').select('status, refresh_expires_at, expiry_warned_at').eq('id', 1).maybeSingle();
  const c = data as { status?: string; refresh_expires_at?: string | null; expiry_warned_at?: string | null } | null;
  if (!c || c.status !== 'connected') return NextResponse.json({ ok: true, warned: false, reason: 'not connected' });
  const days = daysUntil(c.refresh_expires_at ?? null);
  if (days === null || days > 30) return NextResponse.json({ ok: true, warned: false, days });
  // Warn at 30 days, then at most weekly, then daily in the last 3 days.
  const last = c.expiry_warned_at ? Date.parse(c.expiry_warned_at) : 0;
  const gap = days <= 3 ? 20 * 3_600_000 : 7 * 86_400_000;
  if (Date.now() - last < gap) return NextResponse.json({ ok: true, warned: false, days });
  await notifyAdmins('QuickBooks connection runs out soon', `The saved QuickBooks connection reaches its limit in ${Math.max(days, 0)} day${days === 1 ? '' : 's'}. Press Reconnect in Finance › QuickBooks before then.`, 'qbo_expiry');
  await db.from('qbo_connection').update({ expiry_warned_at: new Date().toISOString() }).eq('id', 1);
  return NextResponse.json({ ok: true, warned: true, days });
}
