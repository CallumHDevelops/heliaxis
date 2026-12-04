import { inflateSync } from 'node:zlib';
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFNumber, PDFRawStream, PDFRef, PDFStream, type PDFObject } from 'pdf-lib';
import sharp from 'sharp';

/**
 * Making a PDF smaller without changing how it looks: the big pictures inside it (photos and scans, which are nearly all the
 * weight of a manual) are shrunk to what a screen or a printed A4 page needs and saved as JPEG again. Text, drawings and page
 * layout are left exactly as they are. Never applied to signed or protected files. Anything unusual is left alone, and the
 * original is returned whenever the result isn't clearly smaller.
 */

const MAX_EDGE = 1600; // px: about 190 dpi across A4, sharp for print and screen
const QUALITY = 68;
const MIN_JPEG_BYTES = 80 * 1024;
const MIN_FLATE_BYTES = 400 * 1024;

const name = (o: PDFObject | undefined) => (o instanceof PDFName ? o.decodeText() : undefined);
const num = (o: PDFObject | undefined) => (o instanceof PDFNumber ? o.asNumber() : undefined);

/** The filter, when there is exactly one. */
function filterOf(d: PDFDict): string | undefined {
  const f = d.get(PDFName.of('Filter'));
  if (f instanceof PDFArray) return f.size() === 1 ? name(f.lookup(0)) : undefined;
  return name(f);
}

/** How many colour channels the image has (null: not one we handle). */
function channels(doc: PDFDocument, d: PDFDict): number | null {
  const cs = d.get(PDFName.of('ColorSpace'));
  const n = name(cs);
  if (n === 'DeviceGray') return 1;
  if (n === 'DeviceRGB') return 3;
  if (n === 'DeviceCMYK') return 4;
  if (cs instanceof PDFArray && name(cs.lookup(0)) === 'ICCBased') {
    const prof = doc.context.lookup(cs.get(1));
    const c = prof instanceof PDFStream ? num(prof.dict.get(PDFName.of('N'))) : undefined;
    return c === 1 || c === 3 || c === 4 ? c : null;
  }
  return null;
}

/** Undo PNG-style row prediction (/Predictor 10 to 15) on inflated image data. */
function unpredict(data: Uint8Array, width: number, channels: number): Uint8Array {
  const bpp = channels;
  const row = width * channels;
  const rows = Math.floor(data.length / (row + 1));
  const out = new Uint8Array(rows * row);
  for (let y = 0; y < rows; y++) {
    const f = data[y * (row + 1)];
    for (let x = 0; x < row; x++) {
      const raw = data[y * (row + 1) + 1 + x];
      const a = x >= bpp ? out[y * row + x - bpp] : 0;
      const b = y > 0 ? out[(y - 1) * row + x] : 0;
      const c = x >= bpp && y > 0 ? out[(y - 1) * row + x - bpp] : 0;
      let v = raw;
      if (f === 1) v = raw + a;
      else if (f === 2) v = raw + b;
      else if (f === 3) v = raw + ((a + b) >> 1);
      else if (f === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        v = raw + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c);
      }
      out[y * row + x] = v & 255;
    }
  }
  return out;
}

export type Compressed = { bytes: Uint8Array; before: number; after: number; images: number };

export async function compressPdf(input: Uint8Array, opts: { deadline?: number; minSaving?: number } = {}): Promise<Compressed> {
  const before = input.length;
  const unchanged: Compressed = { bytes: input, before, after: before, images: 0 };
  let doc: PDFDocument;
  try {
    doc = await PDFDocument.load(input, { ignoreEncryption: true, updateMetadata: false });
  } catch {
    return unchanged;
  }
  if (doc.isEncrypted) return unchanged;
  // A signed file is never touched: any change would break the signature.
  const range = PDFName.of('ByteRange');
  if (doc.context.enumerateIndirectObjects().some(([, o]) => o instanceof PDFDict && o.has(range))) return unchanged;
  let changed = 0;
  const imageKey = PDFName.of('Subtype');
  for (const [ref, obj] of doc.context.enumerateIndirectObjects()) {
    if (opts.deadline && Date.now() > opts.deadline) break;
    if (!(obj instanceof PDFRawStream) || !(ref instanceof PDFRef)) continue;
    const d = obj.dict;
    if (name(d.get(imageKey)) !== 'Image') continue;
    if (d.get(PDFName.of('ImageMask')) || d.get(PDFName.of('Mask')) instanceof PDFArray) continue;
    if (num(d.get(PDFName.of('BitsPerComponent'))) !== 8) continue;
    const w = num(d.get(PDFName.of('Width')));
    const h = num(d.get(PDFName.of('Height')));
    const ch = channels(doc, d);
    const filter = filterOf(d);
    if (!w || !h || !ch || (filter !== 'DCTDecode' && filter !== 'FlateDecode')) continue;
    const size = obj.contents.length;
    const big = Math.max(w, h) > MAX_EDGE;
    if (size < (filter === 'DCTDecode' ? MIN_JPEG_BYTES : MIN_FLATE_BYTES) && !(big && size > MIN_JPEG_BYTES)) continue;
    try {
      let img: sharp.Sharp;
      if (filter === 'DCTDecode') {
        img = sharp(obj.contents, { failOn: 'none' });
      } else {
        const parms = d.get(PDFName.of('DecodeParms'));
        const pd = parms instanceof PDFDict ? parms : undefined;
        if (ch === 4) continue;
        let raw: Uint8Array = inflateSync(obj.contents);
        const predictor = pd ? (num(pd.get(PDFName.of('Predictor'))) ?? 1) : 1;
        if (predictor >= 10) raw = unpredict(raw, w, ch);
        else if (predictor !== 1) continue;
        if (raw.length < w * h * ch) continue;
        img = sharp(raw, { raw: { width: w, height: h, channels: ch as 1 | 3 } });
      }
      const out = await img
        .resize({ width: MAX_EDGE, height: MAX_EDGE, fit: 'inside', withoutEnlargement: true })
        .toColourspace(ch === 1 ? 'b-w' : 'srgb')
        .jpeg({ quality: QUALITY, mozjpeg: true })
        .toBuffer({ resolveWithObject: true });
      if (out.data.length > size * 0.85) continue; // not worth it
      const nd = d.clone();
      nd.set(PDFName.of('Width'), PDFNumber.of(out.info.width));
      nd.set(PDFName.of('Height'), PDFNumber.of(out.info.height));
      nd.set(PDFName.of('Filter'), PDFName.of('DCTDecode'));
      nd.set(PDFName.of('ColorSpace'), PDFName.of(out.info.channels === 1 ? 'DeviceGray' : 'DeviceRGB'));
      nd.delete(PDFName.of('DecodeParms'));
      nd.delete(PDFName.of('Decode'));
      doc.context.assign(ref, PDFRawStream.of(nd, new Uint8Array(out.data)));
      changed++;
    } catch {
      /* an image we can't read stays as it was */
    }
  }
  if (!changed) return unchanged;
  const bytes = await doc.save({ useObjectStreams: true });
  const min = opts.minSaving ?? 0.1;
  if (bytes.length > before * (1 - min)) return unchanged;
  return { bytes, before, after: bytes.length, images: changed };
}
