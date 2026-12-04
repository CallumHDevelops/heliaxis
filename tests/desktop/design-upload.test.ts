import { describe, expect, it } from 'vitest';
import { HEAT_PUMP_TEMPLATES } from '@/lib/templates/seed/heat-pump';

describe('heat pump certificate: figures that come from the design', () => {
  it('flags them, so the form can offer to upload the design', () => {
    const keys: string[] = [];
    for (const t of HEAT_PUMP_TEMPLATES) for (const s of t.sections) if (s.type === 'fields') for (const f of s.fields) if (f.fromDesign) keys.push(f.key);
    expect(keys).toEqual(expect.arrayContaining(['design_flow_temp', 'rated_capacity', 'scop', 'space_heating_demand', 'hot_water_demand']));
  });
});
