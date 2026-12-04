import { describe, expect, it } from 'vitest';
import { AUTOMATIONS } from './registry';

describe('automated messages register', () => {
  it('has unique ids and every field filled in', () => {
    const ids = AUTOMATIONS.map((a) => a.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const a of AUTOMATIONS) {
      for (const k of ['name', 'trigger', 'wording', 'timing', 'offSwitch', 'loggedAs'] as const) expect(a[k].trim().length, `${a.id}.${k}`).toBeGreaterThan(2);
      // Staff push-only nudges have no customer channel.
      if (a.audience !== 'Staff') expect(a.channels.length, a.id).toBeGreaterThan(0);
      expect(a.files.length, a.id).toBeGreaterThan(0);
    }
  });
  it('points at code that exists', async () => {
    const { existsSync } = await import('node:fs');
    for (const a of AUTOMATIONS) for (const f of a.files) expect(existsSync(f), `${a.id}: ${f}`).toBe(true);
  });
});
