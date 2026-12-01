/**
 * The systems a visitor can compare on the results: for a home, solar on its own and solar with each battery on offer, all with the same
 * panels; for a business, just its system. One is marked as our recommended system: for a home, the battery whose capacity is used
 * closest to 75% on an average day (see recommendedBattery); with no battery on offer, the one that pays for itself soonest. Pure: the results screen and the tests use it.
 */
import { estimate, type Estimate, type EstimatorSettings, type Inputs } from './calc';

export type SystemChoice = {
  key: string;
  title: string;
  /** The battery's name, or what the system is for a solar-only choice. */
  sub: string;
  battery: boolean;
  kwh: number;
  /** The battery's own name from the admin, or null with no battery. */
  batteryName: string | null;
  e: Estimate;
  /** The card's picture from the admin, or null. */
  imageUrl: string | null;
  /** Our recommended system: the quickest to pay for itself. Only ever set when there is more than one choice. */
  pick: boolean;
};

export function systemChoices(inputs: Inputs, settings: EstimatorSettings): SystemChoice[] {
  if (inputs.who !== 'home') {
    const e = estimate(inputs, settings);
    const batteryName = e.batteryKwh ? `${e.batteryKwh} kWh battery` : null;
    return [{ key: 'own', title: 'Your system', sub: batteryName ? 'Solar with a battery' : 'Solar panels and inverter', battery: e.batteryKwh > 0, kwh: e.batteryKwh, batteryName, e, imageUrl: settings.solarImageUrl || null, pick: false }];
  }
  const list: SystemChoice[] = [
    { key: 'none', title: 'Solar only', sub: 'Panels and inverter', battery: false, kwh: 0, batteryName: null, e: estimate({ ...inputs, battery: false, batteryKwh: undefined }, settings), imageUrl: settings.solarImageUrl || null, pick: false },
    ...settings.batteries
      .filter((b) => b.active)
      .map((b) => ({
        key: String(b.kwh),
        title: `Solar + ${b.kwh} kWh battery`,
        sub: b.name,
        battery: true,
        kwh: b.kwh,
        batteryName: b.name,
        e: estimate({ ...inputs, battery: true, batteryKwh: b.kwh }, settings),
        imageUrl: b.imageUrl || null,
        pick: false,
      })),
  ];
  const rec = recommendedBattery(list, settings);
  if (rec) rec.pick = true;
  else if (list.length > 1) {
    const pays = (c: SystemChoice) => (c.e.paybackYears > 0 ? c.e.paybackYears : Infinity);
    const best = list.reduce((a, c) => (pays(c) < pays(a) - 0.25 || (Math.abs(pays(c) - pays(a)) <= 0.25 && c.e.cost < a.e.cost) ? c : a));
    best.pick = true;
  }
  return list;
}

/**
 * The battery we recommend: the one whose capacity is used closest to the target share on an average day (75% unless the admin sets
 * another). A battery much bigger than that sits part-empty most days; a smaller one is full by lunchtime and the rest is exported.
 * Between two equally close, the bigger one. Null when no battery is on offer.
 */
export function recommendedBattery<T extends { battery: boolean; kwh: number; e: { batteryUse: number } }>(list: T[], settings: Pick<EstimatorSettings, 'batteryTargetPct'>): T | null {
  const target = (settings.batteryTargetPct || 75) / 100;
  const bats = list.filter((c) => c.battery);
  if (!bats.length) return null;
  return bats.reduce((a, c) => {
    const da = Math.abs(Math.min(1.2, a.e.batteryUse) - target);
    const dc = Math.abs(Math.min(1.2, c.e.batteryUse) - target);
    return dc < da - 0.02 || (Math.abs(dc - da) <= 0.02 && c.kwh > a.kwh) ? c : a;
  });
}

/**
 * The cards to show, cheapest first, at most three, with the recommended one in the middle when there are three: the next cheaper on
 * its left and the next dearer on its right (or the two nearest in price when it is the cheapest or dearest).
 */
export function displayOrder(choices: SystemChoice[]): SystemChoice[] {
  const byCost = [...choices].sort((a, b) => a.e.cost - b.e.cost);
  if (byCost.length <= 2) return byCost;
  const i = Math.max(0, byCost.findIndex((c) => c.pick));
  const pick = byCost[i];
  const others = byCost.filter((c) => c !== pick).sort((a, b) => Math.abs(a.e.cost - pick.e.cost) - Math.abs(b.e.cost - pick.e.cost));
  const cheaper = byCost.slice(0, i).reverse()[0];
  const dearer = byCost.slice(i + 1)[0];
  const left = cheaper ?? others.find((c) => c !== dearer)!;
  const right = dearer ?? others.find((c) => c !== left)!;
  const [l, r] = left.e.cost <= right.e.cost ? [left, right] : [right, left];
  return [l, pick, r];
}

/** Which choice the current answers are showing. */
export function chosenKey(inputs: Inputs, r: Estimate, choices: SystemChoice[]): string {
  if (choices.length === 1) return choices[0].key;
  if (!inputs.battery) return 'none';
  return choices.find((c) => c.battery && Math.abs(c.kwh - r.batteryKwh) < 0.01)?.key ?? 'none';
}

/** "11 × Aiko Neostar 450 W · GoodWe 5 kW hybrid · GoodWe 5 kWh battery": the kit in one line, from what the admin has named. */
export function kitLine(c: { e: Estimate; batteryName: string | null }, panelModel: string, panelWatts: number): string {
  return [`${c.e.panels} × ${panelModel || `${panelWatts} W panels`}`, c.e.inverter, c.batteryName].filter(Boolean).join(' · ');
}
