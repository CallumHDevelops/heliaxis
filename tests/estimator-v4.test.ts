import { describe, expect, it } from 'vitest';
import { cleanSettings, DEFAULT_SETTINGS, estimate, publicSettings, type Inputs } from '@/lib/estimator/calc';
import { chosenKey, displayOrder, kitLine, systemChoices } from '@/lib/estimator/choices';
import { parseQuoteInputs } from '@/lib/estimator/quote-input';
import { includedItems } from '@/lib/estimator/included';

const base: Inputs = { who: 'home', yieldKwhPerKwp: 950, shade: 'none', usage: { kind: 'bill', value: 120 }, daytime: 'some', battery: false, ev: false, heatpump: false };

describe('V4: the visitor’s own panel count', () => {
  it('uses the suggested size until the visitor changes it', () => {
    const e = estimate(base);
    expect(e.panels).toBe(e.panelsSuggested);
    expect(e.panelsMin).toBeLessThanOrEqual(e.panels);
    expect(e.panelsMax).toBeGreaterThanOrEqual(e.panels);
  });
  it('takes the chosen count, and the price and generation follow it', () => {
    const e = estimate(base);
    const more = estimate({ ...base, panels: e.panels + 2 });
    expect(more.panels).toBe(e.panels + 2);
    expect(more.generation).toBeGreaterThan(e.generation);
    expect(more.cost).toBeGreaterThan(e.cost);
  });
  it('never goes past what the roof takes, nor below the smallest system', () => {
    const roof = estimate({ ...base, maxPanels: 9, panels: 30 });
    expect(roof.panels).toBe(9);
    expect(roof.panelsMax).toBe(9);
    const tiny = estimate({ ...base, panels: 1 });
    expect(tiny.panels).toBe(tiny.panelsMin);
  });
  it('holds a single-phase home at the biggest inverter and says so', () => {
    const e = estimate({ ...base, panels: 40 });
    expect(e.panels).toBe(e.panelsMax);
    expect(e.phaseCapped).toBe(true);
  });
  it('gives the same answer from the browser’s price table as from the costs', () => {
    const own = { ...base, panels: 14, battery: true, batteryKwh: DEFAULT_SETTINGS.batteries.find((b) => b.active)!.kwh };
    const server = estimate(own, DEFAULT_SETTINGS);
    const browser = estimate(own, publicSettings(DEFAULT_SETTINGS));
    expect(browser.panels).toBe(server.panels);
    expect(Math.round(browser.cost)).toBe(Math.round(server.cost));
  });
  it('the quote form carries the panel count through to the server', () => {
    const q = parseQuoteInputs({ inputs: { ...base, panels: 12 } });
    expect(q?.inputs.panels).toBe(12);
    expect(parseQuoteInputs({ inputs: { ...base } })?.inputs.panels).toBeUndefined();
    expect(parseQuoteInputs({ inputs: { ...base, panels: 'x' } })?.inputs.panels).toBeUndefined();
  });
});

describe('V4: the systems to compare', () => {
  it('a home gets solar only plus one card per active battery, all with the same panels', () => {
    const list = systemChoices(base, DEFAULT_SETTINGS);
    const batteries = DEFAULT_SETTINGS.batteries.filter((b) => b.active);
    expect(list).toHaveLength(1 + batteries.length);
    expect(new Set(list.map((c) => c.e.panels)).size).toBe(1);
    expect(list.filter((c) => c.pick)).toHaveLength(1);
  });
  it('our recommended system is the battery used closest to 75% of its capacity on an average day', () => {
    const settings = cleanSettings({ batteries: [{ name: 'A', kwh: 3, cost: 900 }, { name: 'B', kwh: 5, cost: 1100 }, { name: 'C', kwh: 12, cost: 2600 }] });
    const list = systemChoices(base, settings);
    const pick = list.find((c) => c.pick)!;
    expect(pick.battery).toBe(true);
    const gap = (c: (typeof list)[number]) => Math.abs(Math.min(1.2, c.e.batteryUse) - 0.75);
    for (const c of list.filter((x) => x.battery)) expect(gap(pick)).toBeLessThanOrEqual(gap(c) + 0.02);
    // A bigger battery is used less of its capacity.
    const use = list.filter((c) => c.battery).map((c) => c.e.batteryUse);
    expect(use[0]).toBeGreaterThan(use[2]);
  });
  it('the admin can aim the battery at another share of its capacity', () => {
    const settings = cleanSettings({ batteryTargetPct: 40, batteries: [{ name: 'A', kwh: 3, cost: 900 }, { name: 'C', kwh: 12, cost: 2600 }] });
    expect(systemChoices(base, settings).find((c) => c.pick)!.kwh).toBe(12);
  });
  it('shows the recommended system in the middle of three, cheapest on the left', () => {
    const settings = cleanSettings({ batteries: [{ name: 'A', kwh: 5, cost: 1100 }, { name: 'B', kwh: 8.3, cost: 1500 }, { name: 'C', kwh: 12, cost: 2600 }] });
    const list = systemChoices(base, settings);
    const shown = displayOrder(list);
    expect(shown).toHaveLength(3);
    expect(shown[1].pick).toBe(true);
    expect(shown[0].e.cost).toBeLessThanOrEqual(shown[2].e.cost);
    // Whichever one is picked, it lands in the middle.
    for (const c of list) {
      const forced = list.map((x) => ({ ...x, pick: x === c }));
      expect(displayOrder(forced)[1].key).toBe(c.key);
    }
  });
  it('a business gets its one system and no pick', () => {
    const list = systemChoices({ ...base, who: 'business', daytime: 'office' }, DEFAULT_SETTINGS);
    expect(list).toHaveLength(1);
    expect(list[0].pick).toBe(false);
  });
  it('knows which card the answers are showing', () => {
    const list = systemChoices(base, DEFAULT_SETTINGS);
    expect(chosenKey(base, estimate(base), list)).toBe('none');
    const kwh = list[1].kwh;
    const withBattery = { ...base, battery: true, batteryKwh: kwh };
    expect(chosenKey(withBattery, estimate(withBattery), list)).toBe(list[1].key);
  });
  it('names the panel model when there is one, otherwise the wattage', () => {
    const c = systemChoices(base, DEFAULT_SETTINGS)[0];
    expect(kitLine(c, '', 450)).toMatch(new RegExp(`^${c.e.panels} × 450 W panels`));
    expect(kitLine(c, 'Aiko Neostar 450 W', 450)).toMatch(/Aiko Neostar 450 W/);
  });
});

describe('V4: trust details in the settings', () => {
  it('starts with the MCS and NAPIT numbers and leaves the rest empty (hidden)', () => {
    const s = cleanSettings({});
    expect(s.accreditations.find((a) => a.name === 'MCS')?.number).toBe('NAP-82308');
    expect(s.accreditations.find((a) => a.name === 'RECC')?.number).toBe('');
  });
  it('keeps only https register links', () => {
    const s = cleanSettings({ accreditations: [{ name: 'MCS', number: '1', url: 'javascript:alert(1)' }, { name: '', number: '2' }] });
    expect(s.accreditations).toEqual([{ name: 'MCS', number: '1', url: '' }]);
  });
  it('the review line stays off without a real count and rating', () => {
    expect(cleanSettings({ reviews: { on: true, rating: 4.9, count: 0 } }).reviews.on).toBe(false);
    expect(cleanSettings({ reviews: { on: true, rating: 0, count: 12 } }).reviews.on).toBe(false);
    expect(cleanSettings({ reviews: { on: true, rating: 4.9, count: 12 } }).reviews.on).toBe(true);
  });
  it('the included list names the panel model when it is set', () => {
    expect(includedItems({ panels: 11, inverter: null, batteryName: null, scaffolding: true, workmanshipYears: 0, panelModel: 'Aiko Neostar 450 W' })).toContain('11 Aiko Neostar 450 W solar panels');
    expect(includedItems({ panels: 11, inverter: null, batteryName: null, scaffolding: true, workmanshipYears: 0 })).toContain('11 solar panels');
  });
});

describe('V4: the government scheme banner', () => {
  it('starts on (Heliaxis is WHLS approved), with the WHLS wording', () => {
    const s = cleanSettings({});
    expect(s.scheme.on).toBe(true);
    expect(s.scheme.wording).toMatch(/Warm Homes Loan Scheme/);
  });
  it('cannot be switched on without wording', () => {
    expect(cleanSettings({ scheme: { on: true, wording: '' } }).scheme.on).toBe(false);
    expect(cleanSettings({ scheme: { on: true, wording: 'Approved installer.' } }).scheme.on).toBe(true);
  });
  it('takes the logo only from https or the site’s own assets folder, and the link only as https', () => {
    expect(cleanSettings({ scheme: { logoUrl: '/assets/whls-logo.png' } }).scheme.logoUrl).toBe('/assets/whls-logo.png');
    expect(cleanSettings({ scheme: { logoUrl: 'https://example.org/logo.svg' } }).scheme.logoUrl).toBe('https://example.org/logo.svg');
    expect(cleanSettings({ scheme: { logoUrl: 'javascript:x' } }).scheme.logoUrl).toBe('');
    expect(cleanSettings({ scheme: { link: 'http://x.org' } }).scheme.link).toBe('');
  });
});

describe('V4: package pictures', () => {
  it('keeps only https or /assets/ picture addresses', () => {
    const s = cleanSettings({ solarImageUrl: 'https://x.supabase.co/storage/v1/object/public/cms-media/estimator/a.webp', batteries: [{ name: 'B', kwh: 5, imageUrl: 'javascript:x' }, { name: 'C', kwh: 8, imageUrl: '/assets/c.png' }] });
    expect(s.solarImageUrl).toMatch(/^https:/);
    expect(s.batteries[0].imageUrl).toBeUndefined();
    expect(s.batteries[1].imageUrl).toBe('/assets/c.png');
  });
  it('each system card carries its own picture', () => {
    const settings = cleanSettings({ solarImageUrl: '/assets/solar.png', batteries: [{ name: 'GoodWe 5 kWh battery', kwh: 5, cost: 1100, imageUrl: '/assets/b5.png' }] });
    const list = systemChoices(base, settings);
    expect(list[0].imageUrl).toBe('/assets/solar.png');
    expect(list[1].imageUrl).toBe('/assets/b5.png');
  });
  it('the browser’s copy keeps the pictures but not the costs', () => {
    const settings = publicSettings(cleanSettings({ batteries: [{ name: 'B', kwh: 5, cost: 1100, imageUrl: '/assets/b.png' }] }));
    expect(settings.batteries[0].imageUrl).toBe('/assets/b.png');
    expect(settings.batteries[0].cost).toBe(0);
  });
});

describe('the panel size setting', () => {
  it('defaults to 1.05 m × 1.76 m and keeps a typed size within sensible bounds', () => {
    expect(cleanSettings({}).panelWidthM).toBe(1.05);
    expect(cleanSettings({}).panelHeightM).toBe(1.76);
    const s = cleanSettings({ panelWidthM: 1.134, panelHeightM: 1.961 });
    expect([s.panelWidthM, s.panelHeightM]).toEqual([1.134, 1.961]);
    expect(cleanSettings({ panelWidthM: 5, panelHeightM: 0.2 }).panelWidthM).toBe(1.5);
    expect(cleanSettings({ panelWidthM: 5, panelHeightM: 0.2 }).panelHeightM).toBe(1.4);
  });
});
