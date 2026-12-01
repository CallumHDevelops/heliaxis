import { afterEach, describe, expect, it, vi } from 'vitest';
import { callCostUsd } from '@/lib/social/costs';

const load = async (env?: string) => {
  vi.resetModules();
  if (env === undefined) delete process.env.METIS_MODEL;
  else process.env.METIS_MODEL = env;
  return import('@/lib/assistant/run');
};
afterEach(() => {
  delete process.env.METIS_MODEL;
  vi.resetModules();
});

describe('which model Metis chats on', () => {
  it('is Sonnet 5.5 by default', async () => {
    expect((await load()).METIS_CHAT_MODEL).toBe('claude-sonnet-5-5');
  });
  it('can be set to another model from the environment, without a code change', async () => {
    expect((await load('claude-opus-5-5')).METIS_CHAT_MODEL).toBe('claude-opus-5-5');
  });
  it('ignores a value that is not a sensible model name, so a typo can never break Metis', async () => {
    for (const bad of ['', 'gpt-4o', 'claude sonnet', 'claude-', '../x', 'claude-' + 'a'.repeat(80)]) expect((await load(bad)).METIS_CHAT_MODEL, bad).toBe('claude-sonnet-5-5');
  });
  it('leaves HAP’s document and photo reading on Opus', async () => {
    expect((await load()).ASSISTANT_MODEL).toBe('claude-opus-5-5');
  });
});

describe('what the chat costs', () => {
  const hi = { input_tokens: 15140, output_tokens: 38 };
  it('prices Sonnet at half of Opus for the same tokens', () => {
    const opus = callCostUsd('claude-opus-5-5', hi);
    const sonnet = callCostUsd('claude-sonnet-5-5', hi);
    expect(opus).toBeCloseTo(0.0613, 3);
    expect(sonnet).toBeCloseTo(opus / 2, 4);
  });
  it('makes a cached prompt about a tenth of the price to read', () => {
    const cold = callCostUsd('claude-sonnet-5-5', { input_tokens: 15140, output_tokens: 38 });
    const warm = callCostUsd('claude-sonnet-5-5', { input_tokens: 100, cache_read_input_tokens: 15040, output_tokens: 38 });
    expect(warm).toBeLessThan(cold / 5);
  });
});
