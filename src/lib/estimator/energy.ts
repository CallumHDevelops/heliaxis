/**
 * A year of electricity, hour by hour: what the panels make, what the home or business uses, what a battery stores and gives back,
 * and what is bought and sold at the tariff's prices. Each month is a dull, an average and a bright day (weighted to the month's
 * total), so a battery is not credited with the steady sunshine an "average day" would give it. Pure and fast: the estimate runs
 * it for every system it compares.
 */

/** A cheap overnight rate: its price, when it starts (hour of the day, 0 to 23) and how many hours it lasts. */
export type OffPeak = { pence: number; start: number; hours: number };

export type EnergyIn = {
  /** kWh the panels make in each month (12 numbers). */
  monthlyGen: number[];
  /** kWh a year used by the home or business, before an electric car or heat pump. */
  baseKwh: number;
  profile: Profile;
  evKwh: number;
  heatpumpKwh: number;
  /** Usable battery, kWh (0: none). */
  batteryKwh: number;
  importPence: number;
  exportPence: number;
  standingPence: number;
  offPeak?: OffPeak | null;
  /**
   * Smart (AI) control: fills the battery in the cheap hours only as far as tomorrow's forecast sun will not, and sells what it
   * holds in the export peak when that pays. Without it the battery runs on a timer: full every night in the cheap hours.
   */
  smart?: boolean;
  /** A higher export price at certain hours (an export tariff that pays more at the evening peak): only smart control uses it. */
  exportPeak?: OffPeak | null;
};

export type EnergyOut = {
  /** kWh a year used in total. */
  used: number;
  generation: number;
  /** Solar used in the building, straight away or through the battery. */
  selfUsed: number;
  exported: number;
  imported: number;
  importedOffPeak: number;
  /** kWh a year the battery gives back, and the share of its capacity that is on an average day. */
  batteryOut: number;
  batteryUse: number;
  /** £ a year: the bill without solar, with it, and the export payment (already taken off billAfter). */
  billBefore: number;
  billAfter: number;
  exportIncome: number;
  /** kWh a year exported in the export peak (smart control only), the cost of what is bought, and the standing charge (£). */
  exportedPeak: number;
  buyCost: number;
  standing: number;
};

export type Profile = 'out' | 'some' | 'home' | 'office' | 'long' | 'always' | 'evening';

const DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
/** Hours of daylight in South Wales, month by month. */
const DAYLIGHT = [8.2, 9.8, 11.8, 13.8, 15.6, 16.5, 16.1, 14.6, 12.5, 10.4, 8.7, 7.8];
/** Household use through the year (winter more, summer less), averaging 1. */
const SEASON = [1.16, 1.1, 1.03, 0.95, 0.89, 0.85, 0.85, 0.88, 0.93, 1.0, 1.1, 1.18];
/** A heat pump's year: most of it in the winter months. */
const HEATING = [0.17, 0.145, 0.12, 0.075, 0.035, 0.015, 0.012, 0.013, 0.035, 0.08, 0.13, 0.17];
/** A dull, an average and a bright day: how much sun each gets against the month's average, and how often. */
const DAY_TYPES = [
  { sun: 0.35, w: 0.3 },
  { sun: 1.0, w: 0.4 },
  { sun: 1.65, w: 0.3 },
];

// The shape of a day's use, hour 0 to 23 (relative; each is scaled to its day's total).
const SHAPES: Record<Profile, number[]> = {
  // Out at work: a morning and a long evening peak, little in the day.
  out: [0.5, 0.4, 0.35, 0.35, 0.35, 0.4, 0.8, 1.3, 1.1, 0.6, 0.5, 0.5, 0.55, 0.5, 0.5, 0.6, 0.9, 1.5, 2.0, 2.1, 1.8, 1.5, 1.1, 0.7],
  // Home some of the time: in between.
  some: [0.5, 0.4, 0.35, 0.35, 0.35, 0.4, 0.75, 1.2, 1.1, 0.85, 0.85, 0.9, 1.0, 0.9, 0.85, 0.9, 1.1, 1.5, 1.8, 1.8, 1.6, 1.3, 1.0, 0.7],
  // Home most days: use spread through the day.
  home: [0.5, 0.4, 0.35, 0.35, 0.35, 0.4, 0.7, 1.1, 1.15, 1.1, 1.1, 1.15, 1.3, 1.15, 1.05, 1.05, 1.2, 1.5, 1.7, 1.6, 1.45, 1.2, 0.95, 0.7],
  // Businesses: office hours, long hours, round the clock, evenings.
  office: [0.3, 0.3, 0.3, 0.3, 0.3, 0.35, 0.5, 1.0, 1.7, 1.9, 1.9, 1.9, 1.8, 1.9, 1.9, 1.8, 1.6, 1.0, 0.5, 0.4, 0.35, 0.3, 0.3, 0.3],
  long: [0.35, 0.35, 0.35, 0.35, 0.35, 0.4, 0.7, 1.2, 1.5, 1.6, 1.6, 1.6, 1.6, 1.6, 1.6, 1.6, 1.6, 1.5, 1.4, 1.2, 0.9, 0.6, 0.45, 0.4],
  always: [0.85, 0.85, 0.85, 0.85, 0.85, 0.9, 0.95, 1.05, 1.1, 1.1, 1.1, 1.1, 1.1, 1.1, 1.1, 1.1, 1.1, 1.05, 1.05, 1.0, 1.0, 0.95, 0.9, 0.9],
  evening: [0.6, 0.4, 0.3, 0.3, 0.3, 0.3, 0.3, 0.35, 0.4, 0.45, 0.6, 0.9, 1.2, 1.2, 1.1, 1.1, 1.4, 1.9, 2.2, 2.3, 2.2, 2.0, 1.6, 1.0],
};
/** A heat pump through the day: mornings and evenings most. */
const HP_SHAPE = [0.6, 0.55, 0.55, 0.55, 0.6, 0.9, 1.5, 1.6, 1.3, 1.0, 0.9, 0.85, 0.85, 0.85, 0.9, 1.0, 1.2, 1.4, 1.5, 1.4, 1.3, 1.1, 0.9, 0.7];

const norm = (a: number[]) => {
  const s = a.reduce((x, y) => x + y, 0) || 1;
  return a.map((x) => x / s);
};

/** The share of a day's sun in each hour of a day `len` hours long, centred on 1 pm (clock time, summer time included). */
function sunShape(len: number): number[] {
  const mid = 13;
  const out = new Array(24).fill(0);
  for (let h = 0; h < 24; h++) {
    // Each hour's share is the area under a sine hump over that hour (sampled finely).
    let s = 0;
    for (let k = 0; k < 6; k++) {
      const t = h + (k + 0.5) / 6;
      const x = (t - (mid - len / 2)) / len;
      if (x > 0 && x < 1) s += Math.pow(Math.sin(Math.PI * x), 1.4);
    }
    out[h] = s;
  }
  return norm(out);
}

const inOffPeak = (h: number, o: OffPeak | null | undefined) => !!o && o.hours > 0 && ((h - o.start + 24) % 24) < o.hours;

/** Every hour of the year, summed. */
export function simulate(x: EnergyIn): EnergyOut {
  const o = x.offPeak && x.offPeak.hours > 0 ? x.offPeak : null;
  const cap = Math.max(0, x.batteryKwh) * 0.9;
  const power = Math.max(2.5, x.batteryKwh * 0.6);
  const eff = 0.95; // each way, so about 90% there and back
  const shape = norm(SHAPES[x.profile] ?? SHAPES.some);
  const hp = norm(HP_SHAPE);
  // An electric car charges in the cheap hours when there are some, otherwise in the evening.
  const evHours = o ? Array.from({ length: 24 }, (_, h) => (inOffPeak(h, o) ? 1 : 0)) : [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 0];
  const evShape = norm(evHours);
  const seasonSum = SEASON.reduce((a, m, i) => a + m * DAYS[i], 0);
  const grid = (h: number) => (inOffPeak(h, o) ? o!.pence : x.importPence) / 100;
  // Charging from the grid at night only pays when the cheap rate, after losses, is below the day rate.
  const gridCharge = !!o && cap > 0 && o.pence / (eff * eff) < x.importPence;
  const xp = x.smart && x.exportPeak && x.exportPeak.hours > 0 && cap > 0 ? x.exportPeak : null;
  const sellPrice = (h: number) => (xp && inOffPeak(h, xp) ? xp.pence : x.exportPence) / 100;
  // Buying cheap to sell at the peak pays when the peak price beats the cheap rate after losses there and back.
  const arbitrage = !!xp && !!o && xp.pence * eff * eff > o.pence;

  let used = 0, generation = 0, exported = 0, imported = 0, importedOff = 0, batteryOut = 0, before = 0, after = 0, income = 0, expPeak = 0;
  for (let m = 0; m < 12; m++) {
    const sun = sunShape(DAYLIGHT[m]);
    const dayBase = (x.baseKwh * SEASON[m]) / seasonSum;
    const dayHp = (x.heatpumpKwh * HEATING[m]) / DAYS[m];
    const dayEv = x.evKwh / 365;
    const load = shape.map((f, h) => dayBase * f + dayHp * hp[h] + dayEv * evShape[h]);
    for (const dt of DAY_TYPES) {
      const dayGen = (x.monthlyGen[m] / DAYS[m]) * dt.sun;
      const pv = sun.map((f) => dayGen * f);
      // What the battery should hold when the cheap hours end: enough for the dear hours the sun will not cover.
      let target = 0;
      // Smart control fills the battery right up when buying cheap beats keeping room for the sun (the cheap rate is below what
      // exporting that sun pays, or it can sell at the peak); otherwise it buys only what the forecast says the sun will not cover.
      if (gridCharge && (!x.smart || arbitrage || o!.pence <= x.exportPence)) target = cap;
      else if (gridCharge) {
        let deficit = 0;
        let surplus = 0;
        for (let h = 0; h < 24; h++) {
          if (inOffPeak(h, o)) continue;
          deficit += Math.max(0, load[h] - pv[h]);
          surplus += Math.max(0, pv[h] - load[h]);
        }
        target = Math.min(cap, Math.max(0, deficit - surplus * eff * eff * 0.8));
      }
      // Two passes: the first settles how full the battery is at midnight; the second is counted.
      let soc = 0;
      for (let pass = 0; pass < 2; pass++) {
        const count = pass === 1;
        let dUsed = 0, dGen = 0, dExp = 0, dImp = 0, dImpOff = 0, dOut = 0, dBefore = 0, dAfter = 0, dInc = 0, dExpPeak = 0;
        for (let h = 0; h < 24; h++) {
          const L = load[h];
          const S = pv[h];
          const cheap = inOffPeak(h, o);
          dUsed += L;
          dGen += S;
          dBefore += L * grid(h);
          let buy = 0;
          let sell = 0;
          if (xp && inOffPeak(h, xp) && soc > 0) {
            // The export peak: keep what the house needs until the cheap hours, sell the rest.
            let keep = 0;
            for (let k = h + 1; k < h + 24; k++) {
              const kh = k % 24;
              if (inOffPeak(kh, o)) break;
              keep += Math.max(0, load[kh] - pv[kh]);
            }
            const spareKwh = Math.max(0, soc * eff - keep - Math.max(0, L - S));
            const out = Math.min(spareKwh, Math.max(0, power - Math.max(0, L - S)));
            if (out > 0) {
              soc -= out / eff;
              sell += out;
              dOut += out;
            }
          }
          if (S >= L) {
            // Spare sun: into the battery, then the grid.
            let spare = S - L;
            if (cap > 0) {
              const put = Math.min(spare, power, (cap - soc) / eff);
              soc += put * eff;
              spare -= put;
            }
            sell += spare;
          } else {
            let need = L - S;
            // In the cheap hours the house runs from the grid and the battery fills; otherwise the battery covers what it can.
            if (cap > 0 && !cheap) {
              const give = Math.min(need, power, soc * eff);
              soc -= give / eff;
              need -= give;
              dOut += give;
            }
            buy = need;
          }
          if (cheap && gridCharge && soc < target) {
            const put = Math.min(power, (target - soc) / eff);
            soc += put * eff;
            buy += put;
          }
          dImp += buy;
          if (cheap) dImpOff += buy;
          dExp += sell;
          dAfter += buy * grid(h);
          dInc += sell * sellPrice(h);
          if (xp && inOffPeak(h, xp)) dExpPeak += sell;
        }
        if (count) {
          const n = DAYS[m] * dt.w;
          used += dUsed * n;
          generation += dGen * n;
          exported += dExp * n;
          imported += dImp * n;
          importedOff += dImpOff * n;
          batteryOut += dOut * n;
          before += dBefore * n;
          after += dAfter * n;
          income += dInc * n;
          expPeak += dExpPeak * n;
        }
      }
    }
  }
  const standing = (x.standingPence / 100) * 365;
  return {
    used,
    generation,
    selfUsed: Math.max(0, generation - exported),
    exported,
    imported,
    importedOffPeak: importedOff,
    batteryOut,
    batteryUse: cap > 0 ? batteryOut / (cap * 365) : 0,
    billBefore: before + standing,
    billAfter: after + standing - income,
    exportIncome: income,
    exportedPeak: expPeak,
    buyCost: after,
    standing,
  };
}

/** The price of a kWh averaged over how this profile uses electricity through the day (for turning a bill into kWh). */
export function blendedPence(profile: Profile, importPence: number, offPeak: OffPeak | null | undefined, evShare = 0): number {
  if (!offPeak || offPeak.hours <= 0) return importPence;
  const shape = norm(SHAPES[profile] ?? SHAPES.some);
  const cheapShare = shape.reduce((a, f, h) => a + (inOffPeak(h, offPeak) ? f : 0), 0);
  const share = Math.min(1, cheapShare * (1 - evShare) + evShare);
  return importPence * (1 - share) + offPeak.pence * share;
}
