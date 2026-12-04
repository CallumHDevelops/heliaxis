import type Anthropic from '@anthropic-ai/sdk';
import { inflateRawSync } from 'node:zlib';

/**
 * Files sent to Metis in a chat message: pictures (a screenshot of a diary, a note, a plan) and documents (PDF, Word, plain text
 * or CSV). Pure. They are checked before anything uses them: the type must be one we read and must match the file's own first
 * bytes, the data must be real base64, and the total must fit the host's request limit (Vercel allows about 4.5 MB a request).
 * Pictures and PDFs go to the model as they are; Word and text files are turned into text here. After the model has answered, a
 * file is not kept in the saved conversation: a short note stands in for it, so a thread never grows by megabytes and later
 * turns never pay to send it again.
 */

export const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
export type ImageIn = { mediaType: 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp' | 'application/pdf' | typeof DOCX | 'text/plain'; data: string; name?: string; /** Set for Word and text files: what they say. */ text?: string };

export const MAX_IMAGES = 4;
/** Base64 characters across all files: about 3 MB of file, under the 4.5 MB request limit with room for the text. */
export const MAX_BASE64_TOTAL = 4_000_000;
/** How much of a Word or text file is passed on. */
export const MAX_TEXT_CHARS = 60_000;
const TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'application/pdf', DOCX, 'text/plain'] as const;

const isImage = (t: string) => t.startsWith('image/');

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
  if (head.length >= 5 && head.toString('latin1', 0, 5) === '%PDF-') return 'application/pdf';
  if (head.length >= 4 && head[0] === 0x50 && head[1] === 0x4b && head[2] === 3 && head[3] === 4) return DOCX; // a zip: checked further when opened
  return null;
}

/** The words in a Word (.docx) file: it is a zip, and word/document.xml holds the text. Null if it is not a readable Word file. */
export function docxText(buf: Buffer): string | null {
  try {
    // Find the end-of-directory record, then walk the directory for word/document.xml.
    let eocd = -1;
    for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65_600); i--) {
      if (buf.readUInt32LE(i) === 0x06054b50) {
        eocd = i;
        break;
      }
    }
    if (eocd < 0) return null;
    const count = buf.readUInt16LE(eocd + 10);
    let p = buf.readUInt32LE(eocd + 16);
    for (let n = 0; n < count && p + 46 <= buf.length; n++) {
      if (buf.readUInt32LE(p) !== 0x02014b50) return null;
      const method = buf.readUInt16LE(p + 10);
      const csize = buf.readUInt32LE(p + 20);
      const nameLen = buf.readUInt16LE(p + 28);
      const extraLen = buf.readUInt16LE(p + 30);
      const commentLen = buf.readUInt16LE(p + 32);
      const local = buf.readUInt32LE(p + 42);
      const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
      if (name === 'word/document.xml') {
        const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
        const raw = buf.subarray(start, start + csize);
        const xml = (method === 0 ? raw : inflateRawSync(raw, { maxOutputLength: 20_000_000 })).toString('utf8');
        const decode = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
        return decode(
          xml
            .replace(/<w:tab\s*\/>/g, '\t')
            .replace(/<w:(br|cr)\s*\/>/g, '\n')
            .replace(/<\/w:p>/g, '\n')
            .replace(/<\/w:tc>/g, '\t')
            .replace(/<[^>]+>/g, '')
        )
          .replace(/[ \t]+\n/g, '\n')
          .replace(/\n{3,}/g, '\n\n')
          .trim();
      }
      p += 46 + nameLen + extraLen + commentLen;
    }
    return null;
  } catch {
    return null;
  }
}

export function validateImages(raw: unknown, maxTotal: number = MAX_BASE64_TOTAL): { ok: true; images: ImageIn[] } | { ok: false; error: string } {
  if (raw === undefined || raw === null) return { ok: true, images: [] };
  if (!Array.isArray(raw)) return { ok: false, error: 'files must be a list.' };
  if (raw.length > MAX_IMAGES) return { ok: false, error: `Send at most ${MAX_IMAGES} files at a time.` };
  const out: ImageIn[] = [];
  let total = 0;
  for (const r of raw as Record<string, unknown>[]) {
    const mediaType = typeof r?.mediaType === 'string' ? r.mediaType : '';
    const data = typeof r?.data === 'string' ? r.data : '';
    if (!(TYPES as readonly string[]).includes(mediaType)) return { ok: false, error: 'I can read pictures (PNG, JPEG, GIF, WebP), PDFs, Word (.docx) files and plain text or CSV files.' };
    if (!data || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) return { ok: false, error: 'A file was not valid.' };
    total += data.length;
    if (total > maxTotal) return { ok: false, error: 'Those files are too big to send together. Try one at a time, or a smaller file.' };
    const name = typeof r.name === 'string' ? r.name.replace(/[^\w .()-]+/g, '').slice(0, 60) : undefined;
    let text: string | undefined;
    if (mediaType === 'text/plain') {
      text = Buffer.from(data, 'base64').toString('utf8');
      if (text.includes('\u0000')) return { ok: false, error: 'That file is not plain text.' };
    } else {
      if (sniff(data) !== mediaType) return { ok: false, error: 'A file was not the type it said it was.' };
      if (mediaType === DOCX) {
        text = docxText(Buffer.from(data, 'base64')) ?? undefined;
        if (text === undefined) return { ok: false, error: 'I could not read that Word file. Save it as a PDF and try again.' };
      }
    }
    if (text !== undefined) text = text.slice(0, MAX_TEXT_CHARS);
    out.push({ mediaType: mediaType as ImageIn['mediaType'], data: text !== undefined ? '' : data, ...(name ? { name } : {}), ...(text !== undefined ? { text } : {}) });
  }
  return { ok: true, images: out };
}

/** The message content the model gets: the files first, then the words. */
export function contentWithImages(text: string, images: ImageIn[]): Anthropic.Beta.BetaContentBlockParam[] {
  const blocks: Anthropic.Beta.BetaContentBlockParam[] = images.map((im, n) => {
    if (isImage(im.mediaType)) return { type: 'image' as const, source: { type: 'base64' as const, media_type: im.mediaType as 'image/png', data: im.data } };
    if (im.mediaType === 'application/pdf') return { type: 'document' as const, title: im.name || `Document ${n + 1}`, source: { type: 'base64' as const, media_type: 'application/pdf' as const, data: im.data } };
    return { type: 'text' as const, text: `Attached file "${im.name || `file ${n + 1}`}":\n\n${im.text ?? ''}` };
  });
  return [...blocks, { type: 'text' as const, text: text || (images.every((i) => isImage(i.mediaType)) ? 'Here is a picture.' : 'Here is a file.') }];
}

/** What is saved in the conversation in place of the files. */
export function noteFor(text: string, images: ImageIn[]): string {
  if (!images.length) return text;
  const names = images.map((i, n) => i.name || `file ${n + 1}`).join(', ');
  const many = images.length > 1;
  return `${text}\n\n[The user attached ${many ? `${images.length} files` : 'a file'} (${names}). You saw ${many ? 'them' : 'it'} when this was sent; ${many ? 'they are' : 'it is'} not kept in the conversation.]`.trim();
}
