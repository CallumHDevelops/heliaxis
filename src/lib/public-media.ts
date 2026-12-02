import 'server-only';
import { createAdminClient } from '@/lib/supabase/admin';

/** The public bucket the website's own pictures live in (the CMS and the estimator share it). */
export const PUBLIC_MEDIA_BUCKET = String(process.env.CMS_MEDIA_BUCKET || 'cms-media');
export const PUBLIC_IMAGE_TYPES = ['image/webp', 'image/jpeg', 'image/png', 'image/avif'];

export function safeName(name: string): string {
  return (
    String(name || 'image')
      .toLowerCase()
      .replace(/[^a-z0-9._-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 80) || 'image'
  );
}

async function ensureBucket(bucket: string) {
  const admin = createAdminClient();
  const { data } = await admin.storage.getBucket(bucket);
  if (data) return;
  await admin.storage.createBucket(bucket, { public: true, fileSizeLimit: '20MB', allowedMimeTypes: PUBLIC_IMAGE_TYPES });
}

/** Store a picture in the public bucket under `folder/` (dated, with a random part so names never clash) and return its public address. */
export async function uploadPublicImage(file: File, folder: string): Promise<{ ok: true; url: string; path: string; bucket: string } | { ok: false; error: string }> {
  const bucket = PUBLIC_MEDIA_BUCKET;
  await ensureBucket(bucket);
  const ext = (safeName(file.name).split('.').pop() || 'webp').replace(/[^a-z0-9]/g, '') || 'webp';
  const base = safeName(file.name.replace(/\.[^.]+$/, '')) || 'image';
  const path = `${folder}/${new Date().toISOString().slice(0, 10)}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}-${base}.${ext}`;
  const admin = createAdminClient();
  const { error } = await admin.storage.from(bucket).upload(path, new Uint8Array(await file.arrayBuffer()), { upsert: false, contentType: file.type || 'image/webp', cacheControl: '31536000' });
  if (error) return { ok: false, error: error.message };
  const { data } = admin.storage.from(bucket).getPublicUrl(path);
  return { ok: true, url: data.publicUrl, path, bucket };
}
