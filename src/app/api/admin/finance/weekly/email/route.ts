import { NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/qbo/admin-guard';
import { saveSetting } from '@/lib/finance/settings';

export const dynamic = 'force-dynamic';

/** POST { on: boolean }: turn the Monday email to finance staff on or off. Admins only; the change is logged with the other Finance settings. */
export async function POST(req: Request) {
  const s = await requireAdmin();
  if (!s) return NextResponse.json({ error: 'Only admins can change this.' }, { status: 403 });
  const body = (await req.json().catch(() => null)) as { on?: unknown } | null;
  if (typeof body?.on !== 'boolean') return NextResponse.json({ error: 'Say on or off.' }, { status: 400 });
  try {
    await saveSetting('weekly_report_email', body.on, s.user.id);
  } catch {
    return NextResponse.json({ error: 'Could not save that setting. Has supabase/qbo-data.sql been run?' }, { status: 500 });
  }
  return NextResponse.json({ ok: true, on: body.on });
}
