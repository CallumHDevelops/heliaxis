import { describe, expect, it } from 'vitest';
import { blendedPence, simulate, type EnergyIn } from '@/lib/estimator/energy';
import { DEFAULT_SETTINGS, estimate, MONTH_SHARE, type Inputs } from '@/lib/estimator/calc';

const gen = (kwh: number) => MONTH_SHARE.map((m) => m * kwh);
const base: EnergyIn = { monthlyGen: gen(4400), baseKwh: 4700, profile: 'some', evKwh: 0, heatpumpKwh: 0, batteryKwh: 0, importPence: 26, exportPence: 12, standingPence: 55 };

describe('the year hour by hour', () => {
  it('adds up: what is made is used or exported, what is used is made or bought', () => {
    for (const kwh of [0, 5]) {
      const r = simulate({ ...base, batteryKwh: kwh });
      expect(r.generation).toBeCloseTo(4400, 0);
      expect(r.used).toBeCloseTo(4700, 0);
      // Battery losses are the only gap.
      expect(r.selfUsed + r.imported).toBeGreaterThanOrEqual(r.used - 1);
      expect(r.selfUsed + r.imported).toBeLessThanOrEqual(r.used * 1.06);
    }
  });
  it('a home that is out all day uses less of its solar, and a battery lifts it', () => {
    const out = simulate({ ...base, profile: 'out' });
    const home = simulate({ ...base, profile: 'home' });
    const bat = simulate({ ...base, profile: 'out', batteryKwh: 5 });
    expect(out.selfUsed).toBeLessThan(home.selfUsed);
    expect(bat.selfUsed / bat.generation).toBeGreaterThan(out.selfUsed / out.generation + 0.15);
    expect(bat.batteryUse).toBeGreaterThan(0.3);
    expect(bat.batteryUse).toBeLessThan(1);
  });
  it('a cheap overnight rate fills the battery from the grid in winter, so it is used more and the bill falls further', () => {
    const offPeak = { pence: 8, start: 23, hours: 6 };
    const flat = simulate({ ...base, batteryKwh: 5 });
    const timer = simulate({ ...base, batteryKwh: 5, offPeak });
    expect(timer.batteryUse).toBeGreaterThan(flat.batteryUse);
    expect(timer.billAfter).toBeLessThan(flat.billAfter);
    expect(timer.importedOffPeak).toBeGreaterThan(0);
  });
  it('smart control (forecast and selling at the peak) beats a fixed timer on the same tariff', () => {
    const offPeak = { pence: 8, start: 23, hours: 6 };
    const timer = simulate({ ...base, batteryKwh: 5, offPeak });
    const smart = simulate({ ...base, batteryKwh: 5, offPeak, smart: true, exportPeak: { pence: 24, start: 16, hours: 3 } });
    expect(smart.billAfter).toBeLessThan(timer.billAfter);
    // Without a better export price, forecasting alone never makes it worse.
    const forecast = simulate({ ...base, batteryKwh: 5, offPeak, smart: true });
    expect(forecast.billAfter).toBeLessThanOrEqual(timer.billAfter + 1);
  });
  it('a bill turns into kWh at the average price paid through the day', () => {
    expect(blendedPence('some', 26, null)).toBe(26);
    const b = blendedPence('some', 26, { pence: 8, start: 23, hours: 6 });
    expect(b).toBeGreaterThan(8);
    expect(b).toBeLessThan(26);
  });
});

describe('the estimate with a battery', () => {
  const inputs: Inputs = { who: 'home', yieldKwhPerKwp: 985, shade: 'none', usage: { kind: 'bill', value: 120 }, daytime: 'some', battery: true, batteryKwh: 5, ev: false, heatpump: false, maxPanels: 10 };
  it('gives how much of the battery is used, and the smart-control figure on top', () => {
    const e = estimate(inputs, DEFAULT_SETTINGS);
    expect(e.batteryUse).toBeGreaterThan(0.3);
    expect(e.smart).not.toBeNull();
    expect(e.smart!.saving).toBeGreaterThan(e.saving);
    expect(e.smart!.paybackYears).toBeLessThan(e.paybackYears);
  });
  it('no battery, no smart figure', () => {
    expect(estimate({ ...inputs, battery: false }, DEFAULT_SETTINGS).smart).toBeNull();
  });
  it('their own cheap-rate tariff changes the saving', () => {
    const own = estimate({ ...inputs, offPeak: { pence: 7, start: 0, hours: 5 } }, DEFAULT_SETTINGS);
    const flat = estimate(inputs, DEFAULT_SETTINGS);
    expect(own.saving).not.toBeCloseTo(flat.saving, 0);
  });
});
