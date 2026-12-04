import { randomBytes } from 'node:crypto';
import { PDFDocument } from 'pdf-lib';
import sharp from 'sharp';
import { expect, it } from 'vitest';
import { compressPdf } from '@/lib/documents/compress-pdf';

/** A noisy picture, like a scan: big as a JPEG. */
async function noise(w: number, h: number, channels: 1 | 3) {
  return randomBytes(w * h * channels);
}

async function pdfWith(kind: 'jpeg' | 'png') {
  const w = 3000;
  const h = 2000;
  const raw = await noise(w, h, 3);
  const doc = await PDFDocument.create();
  const page = doc.addPage([595, 842]);
  const img = kind === 'jpeg' ? await doc.embedJpg(await sharp(raw, { raw: { width: w, height: h, channels: 3 } }).jpeg({ quality: 95 }).toBuffer()) : await doc.embedPng(await sharp(raw, { raw: { width: w, height: h, channels: 3 } }).png().toBuffer());
  page.drawImage(img, { x: 20, y: 300, width: 555, height: 370 });
  page.drawText('Manual text stays', { x: 20, y: 100 });
  return doc.save();
}

it('shrinks a big JPEG inside a PDF and keeps the page', async () => {
  const src = await pdfWith('jpeg');
  const r = await compressPdf(src);
  expect(r.images).toBe(1);
  expect(r.after).toBeLessThan(r.before * 0.6);
  const back = await PDFDocument.load(r.bytes);
  expect(back.getPageCount()).toBe(1);
  expect(back.getPage(0).getSize()).toEqual({ width: 595, height: 842 });
}, 60_000);

it('shrinks a big lossless picture too', async () => {
  const r = await compressPdf(await pdfWith('png'));
  expect(r.images).toBe(1);
  expect(r.after).toBeLessThan(r.before * 0.5);
  expect((await PDFDocument.load(r.bytes)).getPageCount()).toBe(1);
}, 60_000);

it('leaves a PDF with nothing big alone, and bad input alone', async () => {
  const d = await PDFDocument.create();
  d.addPage();
  const small = await d.save();
  expect((await compressPdf(small)).bytes).toBe(small);
  const junk = new Uint8Array([1, 2, 3]);
  expect((await compressPdf(junk)).bytes).toBe(junk);
});
