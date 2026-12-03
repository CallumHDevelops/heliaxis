import { describe, expect, it } from 'vitest';
import { aliasDigits, displayPhone, toE164 } from '@/lib/calls/phone';
import { guardWebhook, parseRinkelEvent, secretMatches, sourceIp } from '@/lib/calls/webhook';
import { mapSpeakers, toSegments } from '@/lib/calls/speakers';
import { parseAnalysis, tidyAnalysis, type CallAnalysis } from '@/lib/calls/analysis-schema';
import { peaksFromPcm } from '@/lib/calls/audio';
import { audioKeepUntil } from '@/lib/calls/retention';
import { backoffMs } from '@/lib/calls/rinkel';
import { tailPatterns } from '@/lib/calls/match';
import sample from '../fixtures/calls/analysis.json';

describe('phone normalisation', () => {
  it.each([
    ['+447700900123', '+447700900123'],
    ['07700 900123', '+447700900123'],
    ['07700900123', '+447700900123'],
    ['0044 7700 900123', '+447700900123'],
    ['447700900123', '+447700900123'],
    ['(01633) 123456', '+441633123456'],
    ['+44 (0)1633 123456', '+441633123456'],
  ])('%s → %s', (raw, e164) => expect(toE164(raw)).toBe(e164));

  it.each([[''], [null], ['anonymous'], ['12'], ['not a number']])('%s → null', (raw) => expect(toE164(raw as string | null)).toBeNull());

  it('keeps foreign numbers in E.164', () => expect(toE164('+31850609000')).toBe('+31850609000'));
  it('alias digits drop the plus', () => expect(aliasDigits('+441291672595')).toBe('441291672595'));
  it('displays UK numbers nationally', () => expect(displayPhone('+447700900123')).toBe('07700 900123'));
  it('narrows lookups by the tail digits in several groupings', () => expect(tailPatterns('+447700900123')).toContain('700900123'));
});

describe('webhook guard', () => {
  const SECRET = 'x'.repeat(40);
  const h = (ip: string | null) => new Headers(ip ? { 'x-real-ip': ip } : {});

  it('accepts the right secret from a Rinkel address', () => {
    expect(guardWebhook(SECRET, h('82.199.77.220'), { secret: SECRET })).toEqual({ ok: true, ip: '82.199.77.220' });
    expect(guardWebhook(SECRET, h('188.122.73.177'), { secret: SECRET }).ok).toBe(true);
  });
  it('rejects a wrong secret', () => expect(guardWebhook('y'.repeat(40), h('82.199.77.220'), { secret: SECRET })).toMatchObject({ ok: false, status: 401 }));
  it('rejects another address', () => expect(guardWebhook(SECRET, h('1.2.3.4'), { secret: SECRET })).toMatchObject({ ok: false, status: 403 }));
  it('rejects a missing address', () => expect(guardWebhook(SECRET, h(null), { secret: SECRET })).toMatchObject({ ok: false, status: 403 }));
  it('refuses everything until a secret is configured', () => expect(guardWebhook(SECRET, h('82.199.77.220'), { secret: '' })).toMatchObject({ ok: false }));
  it('never matches a short configured secret', () => expect(secretMatches('short', 'short')).toBe(false));
  it('can turn the address check off (behind a proxy)', () => expect(guardWebhook(SECRET, h('1.2.3.4'), { secret: SECRET, ipCheck: 'off' }).ok).toBe(true));
  it('prefers the Vercel header', () => expect(sourceIp(new Headers({ 'x-vercel-forwarded-for': '82.199.77.220', 'x-forwarded-for': '9.9.9.9' }))).toBe('82.199.77.220'));
});

describe('Rinkel events', () => {
  it('reads JSON', () => {
    const e = parseRinkelEvent(JSON.stringify({ id: 'abc', cause: 'ANSWERED', users: ['u1'] }), 'application/json', 'callEnd');
    expect(e).toMatchObject({ event: 'callEnd', id: 'abc', body: { cause: 'ANSWERED', users: ['u1'] } });
  });
  it('reads form-encoded arrays', () => {
    const e = parseRinkelEvent('id=abc&cause=ANSWERED&users%5B%5D=u1&users%5B%5D=u2', 'application/x-www-form-urlencoded', null);
    expect(e).toMatchObject({ event: 'callEnd', id: 'abc', body: { users: ['u1', 'u2'] } });
  });
  it('tells insights apart without a hint', () => expect(parseRinkelEvent('{"id":"a","sentiment":"POSITIVE"}', 'application/json', null).event).toBe('callInsights'));
  it('survives junk', () => expect(parseRinkelEvent('{not json', 'application/json', null)).toMatchObject({ id: null, event: 'unknown' }));
});

describe('speaker mapping', () => {
  const u = (speaker: string, text: string, start: number) => ({ speaker, text, start_ms: start, end_ms: start + 1000, confidence: 0.9 });
  it('finds staff from the introduction on an inbound call', () => {
    const m = mapSpeakers([u('A', 'Good morning, Heliaxis, Cory speaking.', 0), u('B', 'Hi Cory, I filled in your form about solar.', 1500)], { direction: 'inbound', staffFirstNames: ['Cory'], customerFirstName: 'Sarah' });
    expect(m.map).toEqual({ A: 'staff', B: 'customer' });
    expect(m.confidence).toBe('high');
  });
  it('handles the customer answering an outbound call', () => {
    const m = mapSpeakers([u('A', 'Hello?', 0), u('B', "Hi, is that Sarah? It's Cory from Heliaxis.", 900)], { direction: 'outbound', staffFirstNames: ['Cory'], customerFirstName: 'Sarah' });
    expect(m.map).toEqual({ A: 'customer', B: 'staff' });
  });
  it('flags low confidence when nobody introduces themselves', () => {
    const m = mapSpeakers([u('A', 'Hello.', 0), u('B', 'Hello.', 900)], { direction: 'inbound', staffFirstNames: ['Cory'] });
    expect(m.confidence).toBe('low');
  });
  it('a voicemail is the caller alone', () => {
    const m = mapSpeakers([u('A', 'Hi, ring me back please.', 0)], { direction: 'inbound', staffFirstNames: [], voicemail: true });
    expect(m.map).toEqual({ A: 'customer' });
  });
  it('labels segments', () => {
    const utts = [u('A', 'Heliaxis, Cory speaking.', 0), u('B', 'Hi Cory.', 1200)];
    const segs = toSegments(utts, mapSpeakers(utts, { direction: 'inbound', staffFirstNames: ['Cory'] }), { staff: 'Cory (Heliaxis)', customer: 'Mrs Jones' });
    expect(segs.map((s) => s.label)).toEqual(['Cory (Heliaxis)', 'Mrs Jones']);
  });
});

describe('analysis validation', () => {
  it('accepts the sample', () => expect(parseAnalysis(sample).ok).toBe(true));
  it('accepts it as JSON text', () => expect(parseAnalysis(JSON.stringify(sample)).ok).toBe(true));
  it('rejects text that is not JSON', () => expect(parseAnalysis('Here is the analysis: {')).toEqual({ ok: false, error: 'not JSON' }));
  it('rejects a missing field', () => {
    const { headline: _h, ...rest } = sample as Record<string, unknown>;
    void _h;
    const r = parseAnalysis(rest);
    expect(r.ok).toBe(false);
  });
  it('rejects a bad enum', () => expect(parseAnalysis({ ...sample, sentiment: { value: 'ecstatic', reason: '' } }).ok).toBe(false));

  it('tidies: snaps timestamps to transcript lines, clips labels, drops bad dates and unknown jobs', () => {
    const segs = [0, 4000, 9000].map((s) => ({ speaker: 'staff' as const, label: 'x', start_ms: s, end_ms: s + 3000, text: 't', confidence: null }));
    const a = parseAnalysis(sample);
    if (!a.ok) throw new Error(a.error);
    const messy: CallAnalysis = {
      ...a.value,
      headline: 'h'.repeat(200),
      key_moments: [{ timestamp_ms: 99_999_999, label: 'A very long label that goes on and on and on', type: 'price' }],
      promises_by_us: [{ ...a.value.promises_by_us[0]!, timestamp_ms: 5000, due: 'next friday' }],
      project_match: { project_id: 'not-a-job', confidence: 'high', reason: 'x' },
    };
    const t = tidyAnalysis(messy, segs, 12_000, ['job-1']);
    expect(t.headline.length).toBeLessThanOrEqual(90);
    expect(t.key_moments[0]!.timestamp_ms).toBe(9000);
    expect(t.key_moments[0]!.label.length).toBeLessThanOrEqual(35);
    expect(t.promises_by_us[0]!.timestamp_ms).toBe(4000);
    expect(t.promises_by_us[0]!.due).toBeNull();
    expect(t.project_match.project_id).toBeNull();
  });
});

describe('waveform peaks', () => {
  it('normalises to the loudest bucket', () => {
    const pcm = Buffer.alloc(8000 * 2);
    for (let i = 0; i < 8000; i++) pcm.writeInt16LE(i < 4000 ? 1000 : 16000, i * 2);
    const p = peaksFromPcm(pcm, 4);
    expect(p).toHaveLength(4);
    expect(Math.max(...p)).toBe(1);
    expect(p[0]).toBeCloseTo(0.06, 2);
  });
  it('is empty for silence of no length', () => expect(peaksFromPcm(Buffer.alloc(0))).toEqual([]));
});

describe('retention', () => {
  const s = { followWarranty: true, audioMonthsUnlinked: 24, warrantyYears: 10 };
  it('keeps calls on open jobs', () => expect(audioKeepUntil({ startedAt: '2020-01-01T00:00:00Z', project: { stage: 'installing', handover_at: null, updated_at: null } }, s)).toBe('keep'));
  it('keeps handed-over jobs for the warranty term', () => {
    const d = audioKeepUntil({ startedAt: '2025-01-01T00:00:00Z', project: { stage: 'handover', handover_at: '2025-06-01T00:00:00Z', updated_at: null } }, s) as Date;
    expect(d.toISOString().slice(0, 10)).toBe('2035-06-01');
  });
  it('deletes unlinked audio after the set months', () => {
    const d = audioKeepUntil({ startedAt: '2025-01-01T00:00:00Z', project: null }, s) as Date;
    expect(d.toISOString().slice(0, 10)).toBe('2027-01-01');
  });
});

describe('Rinkel backoff', () => {
  it('grows and caps', () => {
    expect(backoffMs(1, () => 1)).toBe(4000);
    expect(backoffMs(10, () => 1)).toBe(30_000);
    expect(backoffMs(3, () => 0)).toBe(0);
  });
});
