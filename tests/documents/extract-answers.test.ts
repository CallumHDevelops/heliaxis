import { describe, expect, it } from 'vitest';
import { askableFields, checkProposed, fitValue } from '@/lib/documents/extract-answers';
import type { TemplateField } from '@/lib/templates/types';

const f = (o: Partial<TemplateField>) => ({ key: 'k', label: 'K', kind: 'text', ...o }) as TemplateField;

describe('fitValue', () => {
  it('numbers lose units and commas', () => {
    expect(fitValue(f({ kind: 'number' }), '1,250 kWh')).toBe('1250');
    expect(fitValue(f({ kind: 'number' }), 'abc')).toBeNull();
  });
  it('choices must match an option', () => {
    expect(fitValue(f({ kind: 'choice', options: ['Gas', 'Oil'] }), 'gas')).toBe('Gas');
    expect(fitValue(f({ kind: 'choice', options: ['Gas'] }), 'Coal')).toBeNull();
  });
  it('yes/no and dates', () => {
    expect(fitValue(f({ kind: 'yesno' }), 'Yes')).toBe('yes');
    expect(fitValue(f({ kind: 'date' }), '05/03/2026')).toBe('2026-03-05');
    expect(fitValue(f({ kind: 'date' }), '31/02/2026')).toBeNull();
  });
  it('"nothing" words are never answers', () => {
    for (const w of ['null', 'None', 'n/a', 'not stated', '']) expect(fitValue(f({}), w)).toBeNull();
  });
});

describe('checkProposed', () => {
  const fields = [f({ key: 'a', kind: 'number' }), f({ key: 'b' })];
  it('fills blanks only, keeps answered, rejects misfits', () => {
    const r = checkProposed(fields, { b: 'mine' }, [{ key: 'a', value: '5 kW' }, { key: 'b', value: 'theirs' }, { key: 'zz', value: 'x' }]);
    expect(r.fill.map((x) => [x.key, x.value])).toEqual([['a', '5']]);
    expect(r.kept.map((x) => x.key)).toEqual(['b']);
    expect(checkProposed(fields, {}, [{ key: 'a', value: 'big' }]).rejected).toHaveLength(1);
  });
  it('replace overwrites', () => {
    expect(checkProposed(fields, { b: 'mine' }, [{ key: 'b', value: 'new' }], true).fill[0].value).toBe('new');
  });
});

it('askableFields skips calc fields', () => {
  expect(askableFields([{ type: 'fields', fields: [f({ key: 'x' }), f({ key: 'y', calc: 'x*2' } as never)] }]).map((x) => x.key)).toEqual(['x']);
});
