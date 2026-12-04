import 'server-only';
import { createAdminClient } from '@/lib/supabase/admin';
import { MAX_IMAGES, validateImages, type ImageIn } from './images';

/**
 * Bigger files (datasheets, specifications) cannot travel inside the chat request: the host stops a request at about 4.5 MB.
 * So the page first uploads the file straight to private storage with a one-off signed address made here, then sends only
 * the file's path with its message. Metis reads it from storage, and the copy is deleted straight after.
 */
export const UPLOAD_BUCKET = 'metis-uploads';
/** One file. Anthropic reads PDFs up to 32 MB and 100 pages. */
export const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;
/** All the files of one message, as base64 (a third larger than the files themselves). */
const MAX_TOTAL_BASE64 = 30_000_000;

const EXT: Record<string, ImageIn['mediaType']> = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  txt: 'text/plain',
  csv: 'text/plain',
  md: 'text/plain',
  json: 'text/plain',
  tsv: 'text/plain',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
};

export const mediaTypeFor = (name: string): ImageIn['mediaType'] | null => EXT[name.split('.').pop()?.toLowerCase() ?? ''] ?? null;

const safeName = (name: string) => name.replace(/[^\w.() -]+/g, '').replace(/\s+/g, ' ').trim().slice(0, 80) || 'file';

/** A one-off address the page can upload one file to, in this person's own folder. */
export async function createUploadSlot(userId: string, name: string, size: number): Promise<{ ok: true; path: string; token: string; uploadUrl: string } | { ok: false; error: string }> {
  const clean = safeName(name);
  if (!mediaTypeFor(clean)) return { ok: false, error: 'I can read pictures, PDFs, Word (.docx) files and text or CSV files. For a spreadsheet, save it as CSV first.' };
  if (!(size > 0) || size > MAX_UPLOAD_BYTES) return { ok: false, error: 'That file is too big (the limit is 20 MB). Try a smaller one, or just the pages you need.' };
  const path = `${userId}/${crypto.randomUUID()}-${clean}`;
  const { data, error } = await createAdminClient().storage.from(UPLOAD_BUCKET).createSignedUploadUrl(path);
  if (error || !data) return { ok: false, error: 'Could not start the upload. Try again.' };
  return { ok: true, path, token: data.token, uploadUrl: data.signedUrl };
}

export type UploadRef = { path: string; name?: string };

/** The uploaded files named in a message, read from storage (only from this person's own folder) and then deleted. */
export async function loadUploads(userId: string, refs: unknown): Promise<{ ok: true; images: ImageIn[] } | { ok: false; error: string }> {
  if (refs === undefined || refs === null) return { ok: true, images: [] };
  if (!Array.isArray(refs)) return { ok: false, error: 'files must be a list.' };
  if (refs.length > MAX_IMAGES) return { ok: false, error: `Send at most ${MAX_IMAGES} files at a time.` };
  // Only this person's own folder, checked before storage is touched.
  const paths = (refs as UploadRef[]).map((r) => (typeof r?.path === 'string' ? r.path : ''));
  if (paths.some((p) => !p.startsWith(`${userId}/`) || p.includes('..') || p.length > 300)) return { ok: false, error: 'That file was not found.' };
  if (!paths.length) return { ok: true, images: [] };
  const store = createAdminClient().storage.from(UPLOAD_BUCKET);
  const raw: { mediaType: string; data: string; name?: string }[] = [];
  for (const path of paths) {
    const { data, error } = await store.download(path);
    if (error || !data) return { ok: false, error: 'That file did not upload properly. Try attaching it again.' };
    const buf = Buffer.from(await data.arrayBuffer());
    if (buf.length > MAX_UPLOAD_BYTES) return { ok: false, error: 'That file is too big (the limit is 20 MB).' };
    const name = path.slice(path.lastIndexOf('/') + 1).replace(/^[0-9a-f-]{36}-/, '');
    const mediaType = mediaTypeFor(name);
    if (!mediaType) return { ok: false, error: 'I can read pictures, PDFs, Word (.docx) files and text or CSV files.' };
    raw.push({ mediaType, data: buf.toString('base64'), name });
  }
  // The copies are deleted whether or not they could be read.
  await store.remove(paths).catch(() => null);
  return validateImages(raw, MAX_TOTAL_BASE64);
}
