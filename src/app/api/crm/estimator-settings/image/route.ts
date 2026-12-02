import { crmSession, json } from '@/lib/crm/server';
import { PUBLIC_IMAGE_TYPES, uploadPublicImage } from '@/lib/public-media';

export const dynamic = 'force-dynamic';

/** A picture for a system card on the solar estimator (or the scheme logo). Admins only; returns its public address to save in the settings. */
export async function POST(req: Request) {
  const s = await crmSession();
  if (!s) return json({ error: 'unauthorized' }, 401);
  if (s.profile.role !== 'admin') return json({ error: 'Only an admin can change the estimator.' }, 403);
  const form = await req.formData().catch(() => null);
  const file = form?.get('file');
  if (!(file instanceof File)) return json({ error: 'Choose a picture to upload.' }, 400);
  if (!PUBLIC_IMAGE_TYPES.includes(file.type)) return json({ error: 'Use a JPG, PNG, WebP or AVIF picture.' }, 400);
  if (file.size > 8 * 1024 * 1024) return json({ error: 'That picture is over 8 MB. Use a smaller one.' }, 400);
  const r = await uploadPublicImage(file, 'estimator');
  return r.ok ? json({ url: r.url }) : json({ error: r.error }, 500);
}
