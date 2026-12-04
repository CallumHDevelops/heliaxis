import { NextResponse } from 'next/server';
import { requirePortal } from '@/lib/auth';
import { accessToken, twilioConfigured } from '@/lib/calls/twilio';

export const dynamic = 'force-dynamic';

/** A one-hour calling token for the signed-in person (CRM access needed). 503 when the dialler isn't set up, so the page falls back to a normal phone link. */
export async function GET() {
  const session = await requirePortal('crm');
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  if (!twilioConfigured()) return NextResponse.json({ error: 'not configured' }, { status: 503 });
  // The person's id travels inside the token, so a call can't be placed as someone else.
  const token = accessToken(session.user.id, { staffId: session.user.id });
  return NextResponse.json({ token, ttl: 3600 }, { headers: { 'Cache-Control': 'no-store' } });
}
