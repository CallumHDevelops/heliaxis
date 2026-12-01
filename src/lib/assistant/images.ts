import type Anthropic from '@anthropic-ai/sdk';

/**
 * Pictures sent to Metis in a chat message (a screenshot of a diary, a note, a plan). Pure.
 * They are checked before anything uses them: the type must be one the model reads and must match the file's own first bytes,
 * the data must be real base64, and the total must fit the host's request limit (Vercel allows about 4.5 MB a request).
 * After the model has answered, a picture is not kept in the saved conversation: a short note stands in for it, so a thread
 * never grows by megabytes and later turns never pay to send it again.
 */

export type ImageIn = { mediaType: 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp'; data: string; name?: string };

export const MAX_IMAGES = 4;
/** Base64 characters across all pictures: about 3 MB of picture, under the 4.5 MB request limit with room for the text. */
export const MAX_BASE64_TOTAL = 4_000_000;
const TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'] as const;

/** What the first bytes say the file is. */
export function sniff(b64: string): ImageIn['mediaType'] | null {
  let head: Buffer;
  try {
    head = Buffer.from(b64.slice(0, 32), 'base64');
  } catch {
    return null;
  }
  if (head.length >= 4 && head[0] === 0x89 && head.toString('latin1', 1, 4) === 'PNG') return 'image/png';
  if (head.length >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return 'image/jpeg';
  if (head.length >= 4 && head.toString('latin1', 0, 4) === 'GIF8') return 'image/gif';
  if (head.length >= 12 && head.toString('latin1', 0, 4) === 'RIFF' && head.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}

export function validateImages(raw: unknown): { ok: true; images: ImageIn[] } | { ok: false; error: string } {
  if (raw === undefined || raw === null) return { ok: true, images: [] };
  if (!Array.isArray(raw)) return { ok: false, error: 'images must be a list.' };
  if (raw.length > MAX_IMAGES) return { ok: false, error: `Send at most ${MAX_IMAGES} pictures at a time.` };
  const out: ImageIn[] = [];
  let total = 0;
  for (const r of raw as Record<string, unknown>[]) {
    const mediaType = typeof r?.mediaType === 'string' ? r.mediaType : '';
    const data = typeof r?.data === 'string' ? r.data : '';
    if (!(TYPES as readonly string[]).includes(mediaType)) return { ok: false, error: 'Only PNG, JPEG, GIF or WebP pictures can be sent.' };
    if (!data || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) return { ok: false, error: 'A picture was not valid.' };
    total += data.length;
    if (total > MAX_BASE64_TOTAL) return { ok: false, error: 'Those pictures are too big to send together. Try one at a time, or a smaller screenshot.' };
    if (sniff(data) !== mediaType) return { ok: false, error: 'A picture was not the type it said it was.' };
    const name = typeof r.name === 'string' ? r.name.replace(/[^\w .()-]+/g, '').slice(0, 60) : undefined;
    out.push({ mediaType: mediaType as ImageIn['mediaType'], data, ...(name ? { name } : {}) });
  }
  return { ok: true, images: out };
}

/** The message content the model gets: the pictures first, then the words. */
export function contentWithImages(text: string, images: ImageIn[]): Anthropic.Beta.BetaContentBlockParam[] {
  return [...images.map((im) => ({ type: 'image' as const, source: { type: 'base64' as const, media_type: im.mediaType, data: im.data } })), { type: 'text' as const, text: text || 'Here is a picture.' }];
}

/** What is saved in the conversation in place of the pictures. */
export function noteFor(text: string, images: ImageIn[]): string {
  if (!images.length) return text;
  const names = images.map((i, n) => i.name || `picture ${n + 1}`).join(', ');
  return `${text}\n\n[The user attached ${images.length === 1 ? 'a picture' : `${images.length} pictures`} (${names}). You saw ${images.length === 1 ? 'it' : 'them'} when this was sent; ${images.length === 1 ? 'it is' : 'they are'} not kept in the conversation.]`.trim();
}
