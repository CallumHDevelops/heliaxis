import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const { fresh } = createRequire(import.meta.url)('../../desktop/src/notify.js') as { fresh: (l: unknown, s: Set<string>) => { id: string }[] };

describe('desktop notifications', () => {
  it('only unread ones not seen before, and each only once', () => {
    const seen = new Set<string>();
    const list = [
      { id: 'a', read_at: null },
      { id: 'b', read_at: '2026-12-01T10:00:00Z' },
      { id: 'c', read_at: null },
    ];
    expect(fresh(list, seen).map((n) => n.id)).toEqual(['a', 'c']);
    expect(fresh(list, seen)).toEqual([]);
    expect(fresh([...list, { id: 'd', read_at: null }], seen).map((n) => n.id)).toEqual(['d']);
  });
  it('copes with rubbish from the server', () => {
    expect(fresh(null, new Set())).toEqual([]);
    expect(fresh([null, { id: 5 }, {}], new Set())).toEqual([]);
  });
});
