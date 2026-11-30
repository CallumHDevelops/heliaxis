import { describe, expect, it } from 'vitest';
import { priorities, typicalCycle, winRates, type Job } from '@/lib/crm/predict';

const job = (o: Partial<Job>): Job => ({ id: Math.random().toString(36).slice(2), title: 't', stage: 'lead', source: 'google', products: ['solar'], createdAt: '2026-01-01T00:00:00Z', movedAt: '2026-01-01T00:00:00Z', wonAt: null, quoteGross: null, quoteStatus: null, ...o });
const won = (n: number, source: string) => Array.from({ length: n }, () => job({ stage: 'complete', source, wonAt: '2026-01-21T00:00:00Z', quoteGross: 9000 }));
const lost = (n: number, source: string) => Array.from({ length: n }, () => job({ stage: 'lost', source }));

describe('winRates', () => {
  it('pulls a small sample towards the overall rate and flags it', () => {
    const jobs = [...won(1, 'tiny'), ...won(10, 'big'), ...lost(10, 'big')];
    const { overall, rates } = winRates(jobs, (j) => [j.source]);
    expect(overall).toBeCloseTo(11 / 21);
    const tiny = rates.find((r) => r.key === 'tiny')!;
    expect(tiny.rate).toBe(1);
    expect(tiny.shrunk).toBeLessThan(0.8);
    expect(tiny.thin).toBe(true);
    expect(rates.find((r) => r.key === 'big')!.thin).toBe(false);
  });
});

describe('typicalCycle', () => {
  it('is the middle days from created to won', () => expect(typicalCycle(won(3, 'a'))).toEqual({ days: 20, n: 3 }));
});

describe('priorities', () => {
  const now = new Date('2026-03-01T00:00:00Z');
  it('puts a quoted, quiet job from a good source before a fresh lead from a poor one', () => {
    const history = [...won(10, 'referral'), ...lost(4, 'referral'), ...won(1, 'meta'), ...lost(12, 'meta')];
    const quoted = job({ id: 'q', stage: 'quote_sent', source: 'referral', quoteGross: 12000, quoteStatus: 'sent', movedAt: '2026-02-22T00:00:00Z' });
    const fresh = job({ id: 'f', stage: 'lead', source: 'meta', movedAt: '2026-02-27T00:00:00Z' });
    const out = priorities([...history, quoted, fresh], now);
    expect(out.map((p) => p.job.id)).toEqual(['q', 'f']);
    expect(out[0].reasons[0]).toContain('Quote of £12,000 sent');
  });
  it('ignores jobs that are decided', () => expect(priorities([...won(3, 'a'), ...lost(2, 'a')], now)).toEqual([]));
});
