import { describe, expect, it } from 'vitest';
import { autoApplyAt, cleanPolicy, DEFAULT_POLICY, isProtected } from '@/lib/seo/policy';

describe('seo policy', () => {
  it('defaults to a person approving everything, with the home page protected', () => {
    expect(DEFAULT_POLICY.mode).toBe('review');
    expect(cleanPolicy({}).protectedPaths).toEqual(['/']);
    expect(autoApplyAt(DEFAULT_POLICY)).toBeNull();
  });
  it('cleans what is saved: limits, and the home page is always protected', () => {
    const p = cleanPolicy({ mode: 'auto_after_hold', holdDays: 99, maxPerWeek: 0, protectedPaths: ['/solar/', 'nope'], reviewerIds: ['x', '11111111-1111-1111-1111-111111111111'] });
    expect(p.holdDays).toBe(14);
    expect(p.maxPerWeek).toBe(1);
    expect(p.protectedPaths).toEqual(['/', '/solar']);
    expect(p.reviewerIds).toEqual(['11111111-1111-1111-1111-111111111111']);
  });
  it('holds a suggestion for the days chosen, or applies it at once', () => {
    const now = new Date('2026-12-01T09:00:00Z');
    expect(autoApplyAt(cleanPolicy({ mode: 'auto_after_hold', holdDays: 3 }), now)).toBe('2026-12-04T09:00:00.000Z');
    expect(autoApplyAt(cleanPolicy({ mode: 'auto_now' }), now)).toBe(now.toISOString());
  });
  it('a protected page protects what is under it', () => {
    const p = cleanPolicy({ protectedPaths: ['/areas'] });
    expect(isProtected(p, '/')).toBe(true);
    expect(isProtected(p, '/areas/cardiff')).toBe(true);
    expect(isProtected(p, '/about')).toBe(false);
  });
});
