import { crmSession, json } from '@/lib/crm/server';
import { createUploadSlot } from '@/lib/assistant/uploads';

export const dynamic = 'force-dynamic';

/** { name, size }: a one-off address to upload one file for Metis to read (the file is deleted once she has read it). */
export async function POST(req: Request) {
  const s = await crmSession();
  if (!s) return json({ error: 'unauthorized' }, 401);
  const b = await req.json().catch(() => ({}));
  const r = await createUploadSlot(s.user.id, typeof b.name === 'string' ? b.name : '', Number(b.size));
  return r.ok ? json(r) : json({ error: r.error }, 400);
}
