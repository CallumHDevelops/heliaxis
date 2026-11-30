import { NextResponse } from 'next/server';
import { requirePortal } from '@/lib/auth';
import { uploadPublicImage } from '@/lib/public-media';

export async function POST(req: Request) {
  const session = await requirePortal('cms');
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });

  try {
    const form = await req.formData();
    const file = form.get('file');
    if (!(file instanceof File)) {
      return NextResponse.json({ error: 'file is required' }, { status: 400 });
    }
    if (!file.type || !file.type.startsWith('image/')) {
      return NextResponse.json({ error: 'Only image files are allowed' }, { status: 400 });
    }
    const r = await uploadPublicImage(file, 'cms');
    if (!r.ok) return NextResponse.json({ error: r.error }, { status: 500 });
    return NextResponse.json({ ok: true, url: r.url, path: r.path, bucket: r.bucket });
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'Could not upload image';
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
