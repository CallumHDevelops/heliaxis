import { describe, expect, it } from 'vitest';
import { MAX_BASE64_TOTAL, contentWithImages, noteFor, sniff, validateImages } from '@/lib/assistant/images';
import { addMinutes, hhmm, postcodeIn } from '@/lib/assistant/schedule-pure';
import { MAIL_TOOLS, filterTerm } from '@/lib/assistant/mail-tools';
import { SCHEDULE_TOOLS } from '@/lib/assistant/schedule-tools';
import { TOOLS } from '@/lib/assistant/tools';

const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]).toString('base64');
const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0]).toString('base64');

describe('pictures sent to Metis', () => {
  it('knows a file by its first bytes', () => {
    expect(sniff(png)).toBe('image/png');
    expect(sniff(jpg)).toBe('image/jpeg');
    expect(sniff(Buffer.from('hello world, not a picture').toString('base64'))).toBeNull();
  });
  it('accepts a real picture and nothing', () => {
    expect(validateImages(undefined)).toEqual({ ok: true, images: [] });
    const r = validateImages([{ mediaType: 'image/png', data: png, name: 'sched<ule>.png' }]);
    expect(r.ok && r.images[0].name).toBe('schedule.png');
  });
  it('refuses a wrong type, a mislabelled file, bad base64, too many and too big', () => {
    expect(validateImages([{ mediaType: 'application/pdf', data: png }]).ok).toBe(false);
    expect(validateImages([{ mediaType: 'image/jpeg', data: png }]).ok).toBe(false);
    expect(validateImages([{ mediaType: 'image/png', data: 'not base64 !!' }]).ok).toBe(false);
    expect(validateImages(Array(5).fill({ mediaType: 'image/png', data: png })).ok).toBe(false);
    expect(validateImages([{ mediaType: 'image/png', data: png + 'A'.repeat(MAX_BASE64_TOTAL) }]).ok).toBe(false);
    expect(validateImages('x').ok).toBe(false);
  });
  it('sends pictures first and keeps only a note in the saved chat', () => {
    const blocks = contentWithImages('first four are today', [{ mediaType: 'image/png', data: png }]);
    expect(blocks.map((b) => b.type)).toEqual(['image', 'text']);
    const note = noteFor('first four are today', [{ mediaType: 'image/png', data: png, name: 'a.png' }]);
    expect(note).toContain('first four are today');
    expect(note).toContain('a.png');
    expect(note).not.toContain(png);
  });
});

describe('booking helpers', () => {
  it('finds and tidies a UK postcode', () => {
    expect(postcodeIn('81 Woodlands Road, Glasgow g3 6ab')).toBe('G3 6AB');
    expect(postcodeIn('SW1A1AA')).toBe('SW1A 1AA');
    expect(postcodeIn('81 Woodlands Road')).toBeNull();
  });
  it('checks and adds times', () => {
    expect(hhmm('14:30')).toBe(true);
    expect(hhmm('2.30')).toBe(false);
    expect(hhmm('24:00')).toBe(false);
    expect(addMinutes('09:00', 90)).toBe('10:30');
    expect(addMinutes('23:30', 60)).toBeNull();
  });
});

describe('mail search and scheduling tools', () => {
  it('cleans search words so they cannot change the filter', () => {
    expect(filterTerm('Martin),from_address.ilike.%')).not.toMatch(/[,()%]/);
    expect(filterTerm('  Martin   Smith ')).toBe('Martin Smith');
  });
  it('are registered, not strict, and the mail tool is read-only in what it says', () => {
    const names = TOOLS.map((t) => t.name);
    for (const t of [...MAIL_TOOLS, ...SCHEDULE_TOOLS]) expect(names).toContain(t.name);
    expect(MAIL_TOOLS[0].description).toMatch(/never sends/i);
    expect(SCHEDULE_TOOLS.find((t) => t.name === 'schedule_diary_entries')!.description).toMatch(/confirmed false/);
  });
});

describe('documents sent to Metis', () => {
  const docx = 'UEsDBBQAAAAIAFMBhF3HHBc8CgAAAAgAAAATAAAAW0NvbnRlbnRfVHlwZXNdLnhtbLMJqSxILda3AwBQSwMEFAAAAAgAUwGEXfSxcpNzAAAAwAAAABEAAAB3b3JkL2RvY3VtZW50LnhtbLMpt0rJTy7NTc0rsbMpt0rKT6kE0QUgoghElNgFlxaVpVYqJBVlpqYpqCXmFlgr5OWXpBbb6INkQWQRmATrQdbom5paohCUmZyRWJSikFiiYGioZ2yAoqvcqiQxSR9Ji1N+YolCZWJRChbD9WHO00dyMwBQSwECFAAUAAAACABTAYRdxxwXPAoAAAAIAAAAEwAAAAAAAAAAAAAAgAEAAAAAW0NvbnRlbnRfVHlwZXNdLnhtbFBLAQIUABQAAAAIAFMBhF30sXKTcwAAAMAAAAARAAAAAAAAAAAAAACAATsAAAB3b3JkL2RvY3VtZW50LnhtbFBLBQYAAAAAAgACAIAAAADdAAAAAAA=';
  const pdf = Buffer.from('%PDF-1.4 fake').toString('base64');
  it('reads the words out of a Word file', async () => {
    const { docxText, DOCX } = await import('@/lib/assistant/images');
    expect(docxText(Buffer.from(docx, 'base64'))).toBe('Survey brief & notes\nMeet Richard at 11.30\tBoat yard');
    const r = validateImages([{ mediaType: DOCX, data: docx, name: 'brief.docx' }]);
    expect(r.ok && r.images[0].text).toContain('Meet Richard');
    expect(r.ok && r.images[0].data).toBe('');
  });
  it('passes a PDF on as a document and text as text', () => {
    const r = validateImages([{ mediaType: 'application/pdf', data: pdf, name: 'a.pdf' }, { mediaType: 'text/plain', data: Buffer.from('a,b\n1,2').toString('base64'), name: 'x.csv' }]);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const blocks = contentWithImages('read these', r.images);
    expect(blocks.map((b) => b.type)).toEqual(['document', 'text', 'text']);
    expect(JSON.stringify(blocks[1])).toContain('a,b');
  });
  it('refuses a fake PDF, a broken Word file and binary posing as text', () => {
    expect(validateImages([{ mediaType: 'application/pdf', data: png }]).ok).toBe(false);
    expect(validateImages([{ mediaType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', data: Buffer.from('PK\u0003\u0004nonsense nonsense').toString('base64') }]).ok).toBe(false);
    expect(validateImages([{ mediaType: 'text/plain', data: Buffer.from([65, 0, 66]).toString('base64') }]).ok).toBe(false);
  });
});

describe('picture note on screen', () => {
  it('shows a short marker instead of the saved note', async () => {
    const { showPictureNote } = await import('@/lib/assistant/thread');
    const saved = noteFor('add the meeting', [{ mediaType: 'image/png', data: 'AAAA', name: 'image.png' }]);
    expect(showPictureNote(saved)).toBe('add the meeting\n\n📎 Attachment');
    expect(showPictureNote('plain message')).toBe('plain message');
  });
});

describe('organisation tools', () => {
  it('create_organisation and link_opportunity_to_organisation are registered and not strict', async () => {
    const { TOOLS } = await import('@/lib/assistant/tools');
    const { STRICT_TOOLS } = await import('@/lib/assistant/run');
    for (const n of ['create_organisation', 'link_opportunity_to_organisation', 'update_contact', 'update_organisation']) {
      expect(TOOLS.map((t) => t.name)).toContain(n);
      expect(STRICT_TOOLS.has(n)).toBe(false);
    }
  });
});

describe('empty words', () => {
  it('never saves the word null as a value', async () => {
    const { nz } = await import('@/lib/assistant/org-tools');
    expect(nz('null')).toBe('');
    expect(nz(' None ')).toBe('');
    expect(nz(null)).toBe('');
    expect(nz('Compliance Manager')).toBe('Compliance Manager');
  });
});

describe('gap log and null words', () => {
  it('turns the word null into nothing for every tool', async () => {
    const { noNullWords } = await import('@/lib/assistant/tools');
    expect(noNullWords({ email: 'null', role: ' None ', name: 'Luke', n: 3, x: null })).toEqual({ email: '', role: '', name: 'Luke', n: 3, x: null });
  });
  it('log_gap is registered and not strict', async () => {
    const { TOOLS } = await import('@/lib/assistant/tools');
    const { STRICT_TOOLS } = await import('@/lib/assistant/run');
    expect(TOOLS.map((t) => t.name)).toContain('log_gap');
    expect(STRICT_TOOLS.has('log_gap')).toBe(false);
  });
});

describe('big file uploads', () => {
  it('knows the types by extension and refuses the rest before touching storage', async () => {
    const { mediaTypeFor, createUploadSlot, loadUploads, MAX_UPLOAD_BYTES } = await import('@/lib/assistant/uploads');
    expect(mediaTypeFor('Samsung datasheet (2).PDF')).toBe('application/pdf');
    expect(mediaTypeFor('brief.docx')).toContain('wordprocessingml');
    expect(mediaTypeFor('model.exe')).toBeNull();
    const bad = await createUploadSlot('u1', 'virus.exe', 1000);
    expect(bad.ok).toBe(false);
    const big = await createUploadSlot('u1', 'huge.pdf', MAX_UPLOAD_BYTES + 1);
    expect(big.ok).toBe(false);
    const other = await loadUploads('u1', [{ path: 'someone-else/abc-file.pdf' }]);
    expect(other.ok).toBe(false);
    const sneaky = await loadUploads('u1', [{ path: 'u1/../someone-else/x.pdf' }]);
    expect(sneaky.ok).toBe(false);
    expect((await loadUploads('u1', undefined)).ok).toBe(true);
  });
});
