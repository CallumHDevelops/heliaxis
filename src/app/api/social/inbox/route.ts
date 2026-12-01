import { NextResponse } from 'next/server';
import { requirePortal } from '@/lib/auth';
import { INBOX_VIEWS, loadInbox, type InboxView } from '@/lib/social/inbox-list';

export const dynamic = 'force-dynamic';

/** The list beside the open comment in Social monitoring (?view=open|critical|quotes|done|ignored). */
export async function GET(req: Request) {
  const session = await requirePortal('social_monitoring');
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const v = new URL(req.url).searchParams.get('view') ?? 'open';
  const view = (INBOX_VIEWS as string[]).includes(v) ? (v as InboxView) : 'open';
  return NextResponse.json(await loadInbox(view, session.profile.role === 'admin'), { headers: { 'Cache-Control': 'no-store' } });
}
