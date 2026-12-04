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

describe('picture note on screen', () => {
  it('shows a short marker instead of the saved note', async () => {
    const { showPictureNote } = await import('@/lib/assistant/thread');
    const saved = noteFor('add the meeting', [{ mediaType: 'image/png', data: 'AAAA', name: 'image.png' }]);
    expect(showPictureNote(saved)).toBe('add the meeting\n\n📷 Picture attached');
    expect(showPictureNote('plain message')).toBe('plain message');
  });
});
