import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({}) }));

describe('the estimator address list', () => {
  it('counts the same house once, however it was typed', async () => {
    const { addressKey } = await import('@/lib/estimator/lookups');
    const a = addressKey('2 Marine Terrace, Sudbrook, Caldicot, NP26 5ST', 'NP26 5ST');
    expect(addressKey('2 marine terrace,  sudbrook, caldicot, np26 5st', 'np265st')).toBe(a);
    expect(addressKey('2 Marine Terrace, Sudbrook, Caldicot', 'NP26 5ST')).toBe(a);
    expect(addressKey('4 Marine Terrace, Sudbrook, Caldicot', 'NP26 5ST')).not.toBe(a);
  });
});
