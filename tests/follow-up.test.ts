import { describe, expect, it } from 'vitest';
import { nextRound } from '@/lib/crm/follow-up';

const DAY = 86_400_000;
describe('nextRound', () => {
  const now = Date.parse('2026-12-07T09:00:00Z');
  it('starts with round 1', () => expect(nextRound([], now)).toBe(1));
  it('waits four days before the second nudge', () => {
    expect(nextRound([{ round: 1, at: now - 2 * DAY }], now)).toBeNull();
    expect(nextRound([{ round: 1, at: now - 4 * DAY }], now)).toBe(2);
  });
  it('stops after two', () => expect(nextRound([{ round: 1, at: now - 9 * DAY }, { round: 2, at: now - 5 * DAY }], now)).toBeNull());
});
