import { describe, expect, it } from 'vitest';
import { switchSection } from '@/lib/handover/inputs';
import { DRAFTS } from '@/lib/handover/settings-shared';

const where = { ev: 'EVISO', evcu: 'EVCU', cu: 'CU', ac: 'AC', dc: 'DC', battery: 'BAT', hp: 'HPISO', hpcu: 'HPCU' };

describe('switching-off sections, one per technology', () => {
  it('solar: consumer unit, AC, then DC, and the way back', () => {
    const s = switchSection('Solar panels', DRAFTS.shutdownSolar.text, () => false, where);
    expect(s.steps.slice(0, 4)).toEqual([
      '1. Switch off the circuit for your solar system at your consumer unit (fuse box): CU.',
      '2. Switch off the AC isolator: AC.',
      '3. Switch off the DC isolator: DC.',
      'To switch it back on, go the other way: 3, 2, then 1.',
    ]);
    expect(s.steps.join('\n')).toContain('live in daylight');
  });
  it('heat pump: stop it, then its isolator and circuit, with the frost line', () => {
    const s = switchSection('Heat pump', DRAFTS.shutdownHeatPump.text, () => false, where);
    expect(s.steps[0]).toMatch(/^Before you start: turn the heat pump off/);
    expect(s.steps[1]).toContain('HPISO');
    expect(s.steps[2]).toContain('HPCU');
    expect(s.steps.join('\n')).toContain('can freeze');
  });
  it('an EV charger with no isolator of its own: one step, back on at the same circuit', () => {
    const s = switchSection('EV charger', DRAFTS.shutdown.text, (l) => /^\d+\. Switch off the charger’s own isolator/.test(l), where);
    expect(s.steps).toContain('1. Switch off the charger’s circuit at your consumer unit (fuse box): EVCU.');
    expect(s.steps).toContain('To switch it back on, switch the same circuit back on.');
  });
  it('every draft ends with the safety line, and none of the old EV-first mix remains', () => {
    for (const k of ['shutdown', 'shutdownSolar', 'shutdownBattery', 'shutdownHeatPump'] as const) expect(DRAFTS[k].text).toContain('keep away from it and call us');
    expect(DRAFTS.shutdownSolar.text).not.toMatch(/EV charger/);
    expect(DRAFTS.shutdown.text).not.toMatch(/Solar|Battery/);
  });
});
