import { describe, expect, it } from 'vitest';
import { DEFAULT_DEPOSIT_PCT, defaultDepositPence } from '@/lib/quotes/settings';

describe('default deposit', () => {
  it('is a quarter of the total, to the penny', () => {
    expect(DEFAULT_DEPOSIT_PCT).toBe(25);
    expect(defaultDepositPence(1_200_000, 25)).toBe(300_000);
    expect(defaultDepositPence(1_000_001, 25)).toBe(250_000);
  });
  it('is nothing when switched off or there is no total', () => {
    expect(defaultDepositPence(1_200_000, 0)).toBe(0);
    expect(defaultDepositPence(0, 25)).toBe(0);
  });
});
