import { expect, it } from 'vitest';
import { checkAnswer } from '@/lib/templates/answers';
import type { TemplateField } from '@/lib/templates/types';

const f = (o: Partial<TemplateField>) => ({ key: 'ir', label: 'IR', kind: 'number', unit: 'MΩ', ...o }) as TemplateField;

it('an open-ended number accepts a limit like >500', () => {
  expect(checkAnswer(f({ openEnded: true }), '> 500')).toEqual({ ok: true, value: '>500' });
});
it('an ordinary number still refuses it', () => {
  expect(checkAnswer(f({}), '>500').ok).toBe(false);
  expect(checkAnswer(f({ openEnded: true }), 'lots').ok).toBe(false);
});
