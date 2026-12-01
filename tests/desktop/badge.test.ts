import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const { badgePng, badgeText } = createRequire(import.meta.url)('../../desktop/src/badge.js') as { badgePng: (n: number) => Buffer | null; badgeText: (n: number) => string };

describe('taskbar badge', () => {
  it('says nothing for none, the number, and 9+ above nine', () => {
    expect(badgeText(0)).toBe('');
    expect(badgeText(4)).toBe('4');
    expect(badgeText(10)).toBe('9+');
  });
  it('draws a real PNG, or nothing', () => {
    expect(badgePng(0)).toBeNull();
    const b = badgePng(7)!;
    expect(b.subarray(1, 4).toString()).toBe('PNG');
    expect(b.readUInt32BE(16)).toBe(32);
  });
});
