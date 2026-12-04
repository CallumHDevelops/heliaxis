import { createUploadSlot } from '@/lib/assistant/uploads';
import { desktopSession } from '@/lib/desktop/auth';
import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

/** { name, size }: a one-off address to upload one file for Metis to read (the file is deleted once she has read it). */
export async function POST(req: Request) {
  const a = await desktopSession(req);
  if ('error' in a) return NextResponse.json({ error: a.error }, { status: a.status });
  const b = await req.json().catch(() => ({}));
  const r = await createUploadSlot(a.session.user.id, typeof b.name === 'string' ? b.name : '', Number(b.size));
  return NextResponse.json(r.ok ? r : { error: r.error }, { status: r.ok ? 200 : 400, headers: { 'Cache-Control': 'no-store' } });
}
