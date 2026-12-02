/**
 * The solar estimator's maths. Pure: used by the website tool, the admin settings page and the tests.
 *
 * Method (the same shape as MCS-style calculators): generation = system size × the yield per kWp for this
 * postcode, roof direction and pitch (from PVGIS, or a fallback table if it can't be reached) × a shading factor.
 * Savings = the generation used in the home (self-consumption) × the price paid for electricity, plus the rest
 * exported × the export rate. Everything that is an assumption is in EstimatorSettings, so it can be shown to the
 * visitor and changed by Heliaxis without touching code.
 */

import { blendedPence, simulate, type OffPeak, type Profile } from './energy';
import {
  batteryOption,
  buildPriceTable,
  chooseInverter,
  cleanBatteries,
  cleanImageUrl,
  cleanCosts,
  cleanInverters,
  DEFAULT_BATTERIES,
  DEFAULT_COSTS,
  DEFAULT_INVERTERS,
  gridRouteFor,
  homePrice,
  tableRow,
  type BatteryOption,
  type CostSettings,
  type Inverter,
  type Phase,
  type PriceTable,
} from './pricing';

/** One price on a package's list: what a system of this many panels costs, installed. */
export type PriceBand = { panels: number; price: number };
/**
 * A package Heliaxis sells (solar only, solar with a battery), with its own prices by panel count. The estimator uses the price list of the
 * matching active package for homes; with none, it falls back to the fixed cost plus price per kWp below.
 */
export type Package = {
  id: string;
  kind: 'solar' | 'solar_battery';
  name: string;
  summary: string;
  /** What is in it, one line each (shown to the visitor). */
  includes: string[];
  active: boolean;
  /** solar_battery: the battery in the package, kWh (the prices include it). */
  batteryKwh: number;
  /** 'costModel' (the default): the price is built up from our costs and marked up. 'bands': the hand-typed price list below (a fixed promotional price). */
  pricing: 'costModel' | 'bands';
  bands: PriceBand[];
};

/** The "why now" strip: each line hides itself after its expiry date (YYYY-MM-DD). */
export type Notices = { vatLine: string; vatExpires: string; priceRiseLine: string; priceRiseExpires: string };
/** The GoodWe award block: built, and off until the exact wording from the award is entered. */
export type Award = { on: boolean; title: string; wording: string; link: string; imageUrl: string };
/** Finance copy. Off until Heliaxis's status for credit broking is confirmed; figures only when switched on with a rate. */
/** One accreditation as the page shows it: the scheme, Heliaxis's number with it, and the public register where anyone can check it. Hidden until the number is filled in. */
export type Accreditation = { name: string; number: string; url: string };
/** The review line ("4.9 from 120 reviews on Google"): off, and hidden, until it is ticked on with a real count. */
export type Reviews = { on: boolean; source: string; rating: number; count: number; url: string };
/**
 * A government scheme Heliaxis is approved for (the Warm Homes Loan Scheme): its official logo and the wording its branding guidelines allow,
 * shown once under the systems. Off, and hidden, until it is ticked on with the wording; the logo only shows once the official file is added.
 */
export type Scheme = { on: boolean; name: string; wording: string; logoUrl: string; link: string };
export type Finance = { askOn: boolean; figuresOn: boolean; aprPct: number; termYears: number; /** The official Warm Homes Loan page to link to (left empty until confirmed). */ link: string; /** Other terms on offer, each at its own APR (the term above is the representative example). */ options: FinanceOption[]; /** The most of the price that can be paid as a deposit, per cent (0: no deposit choice). */ maxDepositPct: number };
export type FinanceOption = { months: number; aprPct: number };

/** The extra finance terms: whole months from 6 to 300 and an APR from 0 to 100, each term once, longest first, at most eight. */
export function cleanFinanceOptions(v: unknown): FinanceOption[] {
  const seen = new Set<number>();
  return (Array.isArray(v) ? v : [])
    .map((o) => ({ months: Math.round(Number((o as FinanceOption)?.months)), aprPct: Number((o as FinanceOption)?.aprPct) }))
    .filter((o) => o.months >= 6 && o.months <= 300 && Number.isFinite(o.aprPct) && o.aprPct >= 0 && o.aprPct <= 100 && !seen.has(o.months) && !!seen.add(o.months))
    .sort((a, b) => b.months - a.months)
    .slice(0, 8);
}

export type EstimatorSettings = {
  /** The packages on sale and their prices (homes). Empty: the formula below is used. */
  packages: Package[];
  /** What a kWh costs the customer, pence (Ofgem's cap is about 26p). */
  importPence: number;
  /** Daily standing charge, pence: taken out of a bill to find the kWh used. */
  standingPence: number;
  /** What exported electricity earns (Smart Export Guarantee), pence per kWh. */
  exportPence: number;
  panelWatts: number;
  /** The panel's size in metres (short side, long side): the roof layout packs panels of this size. */
  panelWidthM: number;
  panelHeightM: number;
  /** The battery we recommend is the one used closest to this share of its capacity on an average day (percent). */
  batteryTargetPct: number;
  /** The smart tariff the "with AI" figure assumes: its cheap rate (pence), when the cheap hours start (0 to 23) and how many there are. */
  smartOffPeakPence: number;
  smartOffPeakStart: number;
  smartOffPeakHours: number;
  /** The export tariff's evening peak the smart control sells into: its price (pence), start hour and length (0 hours: none). */
  smartExportPence: number;
  smartExportStart: number;
  smartExportHours: number;
  /** On a semi or terrace, panels stay at least this far (metres) from each party wall, where the roof meets next door's. */
  partyWallGapM: number;
  /** Installed price: a fixed part (scaffold, inverter, labour, grid paperwork) plus a price per kWp, for homes and businesses (pounds). Indicative: a survey sets the real price. */
  homeFixed: number;
  homePerKwp: number;
  businessFixed: number;
  businessPerKwp: number;
  /** Battery price per kWh of storage (pounds), and the size offered. */
  batteryPerKwh: number;
  batteryKwh: number;
  /** Yearly rise in electricity prices to assume over 25 years (per cent, 0 = today's prices). */
  priceRisePct: number;
  /** Panels lose a little each year (per cent). */
  degradationPct: number;
  /** kg of CO₂ saved per kWh of solar used or exported. */
  co2PerKwh: number;
  /** Homes: price from the cost build-up (true), or the old fixed cost plus price per kWp (false). Businesses always use the formula. */
  homeUsesCostModel: boolean;
  costs: CostSettings;
  inverters: Inverter[];
  batteries: BatteryOption[];
  /** Margin on price, per cent (price = cost / (1 - margin)): the low and high ends of the range shown; the middle (halfway) is used for payback. */
  marginLow: number;
  marginHigh: number;
  /** Pounds: no home job is priced under its cost plus this. */
  minProfit: number;
  /** The most DC (panels) per AC (inverter) the sizing allows. */
  maxDcAcRatio: number;
  /** AC kW a battery needs per kWh to charge and discharge usefully (0 turns the rule off). */
  batteryKwPerKwh: number;
  /** Allow a solar-only (non-hybrid) inverter on a home with no battery. */
  solarOnlyInverter: boolean;
  /** Years of workmanship warranty to quote; 0 leaves the line out until confirmed. */
  workmanshipYears: number;
  /** Show grouped prices on the PDF's what's-included list. */
  pdfShowLinePrices: boolean;
  notices: Notices;
  award: Award;
  finance: Finance;
  /** The panel named on the system cards ("Aiko Neostar 450 W"); empty: the cards just say the wattage. */
  panelModel: string;
  /** The picture on the solar-only card (each battery has its own); empty: no picture. */
  solarImageUrl: string;
  accreditations: Accreditation[];
  reviews: Reviews;
  scheme: Scheme;
  /** The browser's copy only: ready-made prices in place of the costs (see publicSettings). */
  priceTable?: PriceTable;
};

/** The settings that are plain numbers. */
export type NumKey = 'importPence' | 'standingPence' | 'exportPence' | 'panelWatts' | 'panelWidthM' | 'panelHeightM' | 'partyWallGapM' | 'batteryTargetPct' | 'smartOffPeakPence' | 'smartOffPeakStart' | 'smartOffPeakHours' | 'smartExportPence' | 'smartExportStart' | 'smartExportHours' | 'homeFixed' | 'homePerKwp' | 'businessFixed' | 'businessPerKwp' | 'batteryPerKwh' | 'batteryKwh' | 'priceRisePct' | 'degradationPct' | 'co2PerKwh' | 'marginLow' | 'marginHigh' | 'minProfit' | 'maxDcAcRatio' | 'batteryKwPerKwh' | 'workmanshipYears';

export const DEFAULT_SETTINGS: EstimatorSettings = {
  packages: [],
  importPence: 26.3,
  standingPence: 54.8,
  exportPence: 12,
  panelWatts: 450,
  panelWidthM: 1.05,
  panelHeightM: 1.76,
  partyWallGapM: 0.5,
  batteryTargetPct: 75,
  smartOffPeakPence: 8,
  smartOffPeakStart: 23,
  smartOffPeakHours: 6,
  smartExportPence: 24,
  smartExportStart: 16,
  smartExportHours: 3,
  homeFixed: 1500,
  homePerKwp: 1000,
  businessFixed: 2000,
  businessPerKwp: 850,
  batteryPerKwh: 800,
  batteryKwh: 5,
  priceRisePct: 0,
  degradationPct: 0.5,
  co2PerKwh: 0.2,
  homeUsesCostModel: true,
  costs: DEFAULT_COSTS,
  inverters: DEFAULT_INVERTERS,
  batteries: DEFAULT_BATTERIES,
  marginLow: 30,
  marginHigh: 35,
  minProfit: 2500,
  maxDcAcRatio: 1.35,
  batteryKwPerKwh: 0.5,
  solarOnlyInverter: false,
  workmanshipYears: 0,
  pdfShowLinePrices: false,
  // PLACEHOLDER: the price-rise line is a forecast until Ofgem announces (due 25 Nov 2026); Callum replaces it with Ofgem's figure.
  notices: { vatLine: '0% VAT on home solar and batteries ends 31 March 2027.', vatExpires: '2027-03-31', priceRiseLine: 'Energy bills are forecast to rise by about 26% in January 2027 (Cornwall Insight).', priceRiseExpires: '2026-11-25' },
  award: { on: false, title: '', wording: '', link: '', imageUrl: '' },
  finance: { askOn: false, figuresOn: false, aprPct: 0, termYears: 10, link: '', options: [], maxDepositPct: 50 },
  panelModel: '',
  solarImageUrl: '',
  // NAPIT and MCS numbers as on Heliaxis's own documents (src/lib/subcontractors/agreement.ts); the rest stay hidden until filled in.
  accreditations: [
    { name: 'MCS', number: 'NAP-82308', url: 'https://mcscertified.com' },
    { name: 'NAPIT', number: '82308', url: 'https://search.napit.org.uk' },
    { name: 'RECC', number: '', url: 'https://members.recc.org.uk' },
    { name: 'TrustMark', number: '', url: 'https://www.trustmark.org.uk' },
    { name: 'SSIP', number: '', url: 'https://ssip.org.uk' },
  ],
  reviews: { on: false, source: 'Google', rating: 0, count: 0, url: '' },
  // Heliaxis is WHLS approved: shown with our own "Finance through the Warm Homes Loan Scheme" badge until the official logo is added.
  scheme: { on: true, name: 'Warm Homes Loan Scheme', wording: 'Heliaxis is an approved Warm Homes Loan Scheme installer. Ask us about spreading the cost through the scheme.', logoUrl: '', link: '' },
};

/** Settings from storage or a request, each number kept within a sensible range, the rest defaulted. */
const txt = (v: unknown, n: number) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);

const httpsOr = (v: unknown, n: number) => (/^https:\/\//.test(txt(v, n)) ? txt(v, n) : '');

/** The accreditations from storage or a request: up to eight with a name. */
export function cleanAccreditations(v: unknown): Accreditation[] {
  if (!Array.isArray(v)) return DEFAULT_SETTINGS.accreditations;
  return v
    .slice(0, 8)
    .map((raw) => {
      const a = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
      return { name: txt(a.name, 40), number: txt(a.number, 40), url: httpsOr(a.url, 300) };
    })
    .filter((a) => a.name);
}

export function cleanScheme(v: unknown): Scheme {
  if (!v || typeof v !== 'object') return DEFAULT_SETTINGS.scheme;
  const o = v as Record<string, unknown>;
  const wording = txt(o.wording, 300);
  return {
    on: o.on === true && !!wording,
    name: txt(o.name, 80),
    wording,
    // The official file: hosted (https) or put in the site's own assets folder.
    logoUrl: cleanImageUrl(o.logoUrl),
    link: httpsOr(o.link, 300),
  };
}

export function cleanReviews(v: unknown): Reviews {
  const r = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  const rating = Math.min(5, Math.max(0, Math.round((Number(r.rating) || 0) * 10) / 10));
  const count = Math.min(1_000_000, Math.max(0, Math.round(Number(r.count) || 0)));
  // Only ever on with a real count and rating to show.
  return { on: r.on === true && count > 0 && rating > 0, source: txt(r.source, 40) || 'Google', rating, count, url: httpsOr(r.url, 300) };
}

/** The packages from storage or a request: up to six, each with sorted, de-duplicated price bands within sensible bounds. */
export function cleanPackages(v: unknown): Package[] {
  const out: Package[] = [];
  for (const raw of Array.isArray(v) ? v.slice(0, 6) : []) {
    const p = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
    const name = txt(p.name, 60);
    if (!name) continue;
    const bands = new Map<number, number>();
    for (const b of Array.isArray(p.bands) ? p.bands.slice(0, 40) : []) {
      const panels = Math.round(Number((b as { panels?: unknown })?.panels));
      const price = Number((b as { price?: unknown })?.price);
      if (Number.isFinite(panels) && panels >= 1 && panels <= 300 && Number.isFinite(price) && price > 0 && price <= 1_000_000) bands.set(panels, Math.round(price));
    }
    const kind = p.kind === 'solar_battery' ? 'solar_battery' : 'solar';
    const kwh = Number(p.batteryKwh);
    out.push({
      id: txt(p.id, 30).replace(/[^\w-]/g, '') || `pkg${out.length + 1}`,
      kind,
      name,
      summary: txt(p.summary, 200),
      includes: (Array.isArray(p.includes) ? p.includes : []).slice(0, 12).map((x) => txt(x, 120)).filter(Boolean),
      active: p.active !== false,
      batteryKwh: kind === 'solar_battery' && Number.isFinite(kwh) ? Math.min(30, Math.max(0, kwh)) : 0,
      pricing: p.pricing === 'bands' ? 'bands' : 'costModel',
      bands: [...bands].map(([panels, price]) => ({ panels, price })).sort((a, b) => a.panels - b.panels),
    });
  }
  return out;
}

/** The price for this many panels from a package's list: exact, or in between two prices, or carried on at the list's own rate beyond its ends. Null with no prices. */
export function priceFromBands(bands: PriceBand[], panels: number): number | null {
  const b = [...bands].sort((x, y) => x.panels - y.panels);
  if (!b.length) return null;
  const hit = b.find((x) => x.panels === panels);
  if (hit) return hit.price;
  const rate = (lo: PriceBand, hi: PriceBand) => (hi.price - lo.price) / Math.max(1, hi.panels - lo.panels);
  if (b.length === 1) return Math.max(0, Math.round((b[0].price / b[0].panels) * panels));
  if (panels < b[0].panels) return Math.max(0, Math.round(b[0].price - (b[0].panels - panels) * rate(b[0], b[1])));
  const last = b[b.length - 1];
  if (panels > last.panels) return Math.round(last.price + (panels - last.panels) * rate(b[b.length - 2], last));
  const hi = b.findIndex((x) => x.panels > panels);
  return Math.round(b[hi - 1].price + (panels - b[hi - 1].panels) * rate(b[hi - 1], b[hi]));
}

/** Settings from storage or a request, each number kept within a sensible range, the rest defaulted. */
export function cleanSettings(v: unknown): EstimatorSettings {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  const num = (k: NumKey, lo: number, hi: number): number => {
    const n = Number(o[k]);
    return Number.isFinite(n) && o[k] !== '' && o[k] != null ? Math.min(hi, Math.max(lo, n)) : DEFAULT_SETTINGS[k];
  };
  const bool = (v: unknown, d: boolean) => (v === undefined || v === null ? d : v === true || v === 'true');
  const obj = (v: unknown) => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {});
  const date = (v: unknown, d: string) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v ?? '')) ? String(v) : v === '' ? '' : d);
  const nt = obj(o.notices);
  const aw = obj(o.award);
  const fi = obj(o.finance);
  const dn = DEFAULT_SETTINGS.notices;
  return {
    packages: cleanPackages(o.packages),
    importPence: num('importPence', 5, 100),
    standingPence: num('standingPence', 0, 150),
    exportPence: num('exportPence', 0, 60),
    panelWatts: num('panelWatts', 250, 700),
    panelWidthM: num('panelWidthM', 0.8, 1.5),
    panelHeightM: num('panelHeightM', 1.4, 2.6),
    partyWallGapM: num('partyWallGapM', 0.3, 1.5),
    batteryTargetPct: num('batteryTargetPct', 30, 100),
    smartOffPeakPence: num('smartOffPeakPence', 0, 40),
    smartOffPeakStart: Math.round(num('smartOffPeakStart', 0, 23)),
    smartOffPeakHours: Math.round(num('smartOffPeakHours', 0, 12)),
    smartExportPence: num('smartExportPence', 0, 60),
    smartExportStart: Math.round(num('smartExportStart', 0, 23)),
    smartExportHours: Math.round(num('smartExportHours', 0, 8)),
    // Settings saved before fixed costs existed keep their old flat price per kWp.
    homeFixed: o.homeFixed === undefined && o.homePerKwp !== undefined ? 0 : num('homeFixed', 0, 50000),
    homePerKwp: num('homePerKwp', 300, 5000),
    businessFixed: o.businessFixed === undefined && o.businessPerKwp !== undefined ? 0 : num('businessFixed', 0, 100000),
    businessPerKwp: num('businessPerKwp', 300, 5000),
    batteryPerKwh: num('batteryPerKwh', 100, 3000),
    batteryKwh: num('batteryKwh', 2, 30),
    priceRisePct: num('priceRisePct', 0, 10),
    degradationPct: num('degradationPct', 0, 3),
    co2PerKwh: num('co2PerKwh', 0.01, 0.8),
    homeUsesCostModel: bool(o.homeUsesCostModel, true),
    costs: cleanCosts(o.costs),
    inverters: cleanInverters(o.inverters),
    batteries: cleanBatteries(o.batteries),
    marginLow: num('marginLow', 0, 90),
    marginHigh: num('marginHigh', 0, 90),
    minProfit: num('minProfit', 0, 100000),
    maxDcAcRatio: num('maxDcAcRatio', 1, 2),
    batteryKwPerKwh: num('batteryKwPerKwh', 0, 2),
    solarOnlyInverter: bool(o.solarOnlyInverter, false),
    workmanshipYears: Math.round(num('workmanshipYears', 0, 50)),
    pdfShowLinePrices: bool(o.pdfShowLinePrices, false),
    notices: {
      vatLine: nt.vatLine === undefined ? dn.vatLine : txt(nt.vatLine, 200),
      vatExpires: date(nt.vatExpires, dn.vatExpires),
      priceRiseLine: nt.priceRiseLine === undefined ? dn.priceRiseLine : txt(nt.priceRiseLine, 220),
      priceRiseExpires: date(nt.priceRiseExpires, dn.priceRiseExpires),
    },
    // The award stays off until its wording is filled in.
    award: { on: bool(aw.on, false) && !!txt(aw.wording, 400), title: txt(aw.title, 100), wording: txt(aw.wording, 400), link: txt(aw.link, 300), imageUrl: txt(aw.imageUrl, 300) },
    panelModel: txt(o.panelModel, 80),
    solarImageUrl: cleanImageUrl(o.solarImageUrl),
    accreditations: cleanAccreditations(o.accreditations),
    reviews: cleanReviews(o.reviews),
    scheme: cleanScheme(o.scheme),
    finance: { askOn: bool(fi.askOn, false), figuresOn: bool(fi.figuresOn, false) && Number(fi.aprPct) > 0, aprPct: Math.min(100, Math.max(0, Number(fi.aprPct) || 0)), termYears: Math.min(25, Math.max(1, Math.round(Number(fi.termYears) || 10))), link: /^https:\/\//.test(txt(fi.link, 300)) ? txt(fi.link, 300) : '', options: cleanFinanceOptions(fi.options), maxDepositPct: Math.min(90, Math.max(0, Math.round(Number(fi.maxDepositPct ?? 50)) || 0)) },
  };
}

/**
 * The settings for the visitor's browser: the same, but with our costs, margins and minimum profit taken out and ready-made prices put in their place, so the page
 * never carries what a job costs us. Estimates from this copy match the full settings exactly (the server re-prices every quote from the full ones).
 */
export function publicSettings(s: EstimatorSettings): EstimatorSettings {
  return {
    ...s,
    costs: { ...s.costs, panel: 0, mounting: 0, labourPerDay: 0, electrical: 0, admin: 0, ancillaryPerWatt: 0, scaffolding: 0 },
    inverters: [],
    batteries: s.batteries.map((b) => ({ ...b, cost: 0 })),
    marginLow: 0,
    marginHigh: 0,
    minProfit: 0,
    priceTable: buildPriceTable(s),
  };
}

export type Who = 'home' | 'business';
export type Shade = 'none' | 'some' | 'lots';
/** Homes: out, some, home. Businesses: when it is open (office hours, long hours, round the clock, evenings and weekends). */
export type Daytime = 'out' | 'some' | 'home' | 'office' | 'long' | 'always' | 'evening';
export const BUSINESS_HOURS: { key: Daytime; label: string; sub: string; short: string }[] = [
  { key: 'office', label: 'Weekdays, 9 to 5', sub: 'Office, workshop, school: closed evenings and weekends', short: '9 to 5' },
  { key: 'long', label: 'Long hours, 6 or 7 days', sub: 'Shop, café, garage, farm: early starts and late finishes', short: 'Long hours' },
  { key: 'always', label: 'Round the clock', sub: 'Care home, cold store, factory on shifts, 24/7', short: '24/7' },
  { key: 'evening', label: 'Evenings and weekends', sub: 'Pub, gym, club, hall: busiest after work', short: 'Evenings' },
];

/** Roof directions offered, with PVGIS's aspect (degrees from south; it is symmetrical) and the fallback factor. */
export const DIRECTIONS = [
  { key: 'south', label: 'South', aspect: 0, factor: 1.0 },
  { key: 'se_sw', label: 'South-east or south-west', aspect: 45, factor: 0.96 },
  { key: 'east_west', label: 'East or west', aspect: 90, factor: 0.86 },
  { key: 'ne_nw', label: 'North-east or north-west', aspect: 135, factor: 0.7 },
  { key: 'north', label: 'North', aspect: 180, factor: 0.58 },
] as const;
export type DirectionKey = (typeof DIRECTIONS)[number]['key'];

export const PITCHES = [
  { key: 'flat', label: 'Flat or nearly', angle: 10, factor: 0.9 },
  { key: 'low', label: 'Low pitch', angle: 20, factor: 0.96 },
  { key: 'typical', label: 'Typical house roof', angle: 35, factor: 1.0 },
  { key: 'steep', label: 'Steep', angle: 45, factor: 0.98 },
] as const;
export type PitchKey = (typeof PITCHES)[number]['key'];

export const SHADE_FACTOR: Record<Shade, number> = { none: 1, some: 0.9, lots: 0.78 };
const BASE_FALLBACK_YIELD = 950; // kWh per kWp a year for a south roof at a typical pitch in South Wales

export const directionOf = (k: string) => DIRECTIONS.find((d) => d.key === k) ?? DIRECTIONS[1];
export const pitchOf = (k: string) => PITCHES.find((p) => p.key === k) ?? PITCHES[2];

/** Yield per kWp if PVGIS can't be reached: the South Wales base scaled for the roof's direction and pitch. */
export const fallbackYield = (dir: string, pitch: string) => Math.round(BASE_FALLBACK_YIELD * directionOf(dir).factor * pitchOf(pitch).factor);

/** UK generation by month as a share of the year (sums to 1): used when only a yearly figure is known. */
export const MONTH_SHARE = [0.03, 0.047, 0.079, 0.113, 0.133, 0.138, 0.136, 0.118, 0.091, 0.061, 0.032, 0.022].map((x, _, a) => x / a.reduce((s, y) => s + y, 0));

export type Inputs = {
  who: Who;
  /** kWh per kWp a year for this roof (PVGIS or the fallback), before shading. */
  yieldKwhPerKwp: number;
  /** PVGIS's monthly kWh per kWp for this roof (12 numbers), if we have it. */
  monthlyPerKwp?: number[] | null;
  shade: Shade;
  usage: { kind: 'bill' | 'kwh'; value: number };
  daytime: Daytime;
  battery: boolean;
  ev: boolean;
  heatpump: boolean;
  /** The most panels the roof has room for, when a satellite lookup found the roof (0 or missing: not known). */
  maxPanels?: number;
  /** 'usage' (the default): sized to cover the electricity used. 'roof': as many panels as the roof takes. */
  sizeMode?: 'usage' | 'roof';
  /** Battery size when a battery is chosen (the settings' size if not given). */
  batteryKwh?: number;
  /** kWh per kWp a year for each panel the roof takes, best face first (a roof with more than one face). Overrides yieldKwhPerKwp. */
  panelYields?: number[];
  /** Homes: the supply. Single phase unless they say three ('unknown' counts as single). */
  phase?: Phase | 'unknown';
  /** The visitor's own panel count (the − and + on the results), held within what the roof and the supply take. Missing: we size it. */
  panels?: number;
  /** Their tariff's cheap overnight rate, if they have one (the advanced tariff option). Missing: a single rate. */
  offPeak?: OffPeak | null;
  /** Their standing charge, pence a day, when they have given it (the advanced tariff option). */
  standingPence?: number;
};

/** One side of the AI workings: a year's kWh and pounds, so the page can show how the figure is reached. */
export type Workings = { boughtDay: number; boughtCheap: number; buyCost: number; exported: number; exportedPeak: number; exportIncome: number; standing: number; bill: number; batteryOut: number };
const workingsOf = (r: ReturnType<typeof simulate>): Workings => ({ boughtDay: r.imported - r.importedOffPeak, boughtCheap: r.importedOffPeak, buyCost: r.buyCost, exported: r.exported, exportedPeak: r.exportedPeak, exportIncome: r.exportIncome, standing: r.standing, bill: r.billAfter, batteryOut: r.batteryOut });

export type Estimate = {
  /** kWh a year the home or site is expected to use, including an EV or heat pump if ticked. */
  consumption: number;
  kwp: number;
  panels: number;
  generation: number;
  selfPct: number;
  selfUsed: number;
  exported: number;
  /** £ a year saved on the bill plus export income. */
  saving: number;
  savingLow: number;
  savingHigh: number;
  cost: number;
  costLow: number;
  costHigh: number;
  paybackYears: number;
  paybackLow: number;
  paybackHigh: number;
  /** Total saved over 25 years less the cost. */
  net25: number;
  co2Tonnes: number;
  billNow: number;
  billAfter: number;
  monthly: number[];
  /** The panel count needs the network operator's G99 application (over 3.68 kW on one phase). */
  needsG99: boolean;
  batteryKwh: number;
  /** The roof, not the electricity use, is what limits the size. */
  roofLimited: boolean;
  /** The panels that would cover the electricity used, if the roof had no limit; and the most the roof takes (0: not known). */
  panelsWanted: number;
  roofPanels: number;
  /** Money position at the end of each year, 0 to 25 (negative until the system has paid for itself). */
  cashflow: number[];
  /** The package whose card it sits under (homes), or null when there is none. */
  packageName: string | null;
  /** How the price was made. */
  pricing: 'costModel' | 'bands' | 'formula';
  /** The inverter chosen (homes), its AC rating, and the grid route: G98 (we notify after install) or G99 (we apply before). */
  inverter: string | null;
  acKw: number;
  gridRoute: 'G98' | 'G99' | null;
  phase: Phase;
  /** A single-phase supply takes no bigger array, so the system was held at the largest the inverters take. */
  phaseCapped: boolean;
  /** The array the largest inverter takes on this supply, kWp (0: not known). */
  phaseCapKwp: number;
  /** The size we would suggest, and the fewest and most panels the visitor can choose (the roof and the supply set the most). */
  panelsSuggested: number;
  panelsMin: number;
  panelsMax: number;
  /** The share of the battery's capacity used on an average day (0 with no battery; above 1 when it fills more than once a day). */
  batteryUse: number;
  /** The same system run by smart (AI) battery control on a smart tariff (or on their own cheap-rate tariff): null without a battery. */
  smart: { saving: number; billAfter: number; batteryUse: number; net25: number; paybackYears: number; workings: { without: Workings; with: Workings } } | null;
};

const EV_KWH = 2000;
const profileOf = (who: Who, d: Daytime): Profile => (who === 'home' ? (d === 'out' || d === 'home' ? d : 'some') : d === 'office' || d === 'long' || d === 'always' || d === 'evening' ? d : 'office');
const HEATPUMP_KWH = 3000;
const SPREAD = 0.12; // the range shown either side of the central figure

export const roundTo = (n: number, step: number) => Math.round(n / step) * step;

/** kWh a year from what the visitor entered: a bill is turned into kWh using the unit rate and standing charge. */
export function consumptionFrom(usage: Inputs['usage'], s: EstimatorSettings): number {
  if (usage.kind === 'kwh') return Math.max(0, usage.value);
  const yearly = Math.max(0, usage.value) * 12;
  return Math.max(0, (yearly - (s.standingPence / 100) * 365) / (s.importPence / 100));
}

export function estimate(i: Inputs, s: EstimatorSettings = DEFAULT_SETTINGS): Estimate {
  const home = i.who === 'home';
  const profile = profileOf(i.who, i.daytime);
  const standingPence = i.standingPence ?? s.standingPence;
  // A bill is turned into kWh at the price they pay on average through the day (their cheap hours included).
  const base = i.usage.kind === 'kwh' ? Math.max(0, i.usage.value) : Math.max(0, (Math.max(0, i.usage.value) * 12 - (standingPence / 100) * 365) / (blendedPence(profile, s.importPence, i.offPeak) / 100));
  const consumption = base + (i.ev ? EV_KWH : 0) + (i.heatpump ? HEATPUMP_KWH : 0);
  const shadeF = SHADE_FACTOR[i.shade];
  const panelKw = s.panelWatts / 1000;

  // What n panels make a year: from each panel's own yield when the roof has several faces, otherwise one yield for all.
  const py = i.panelYields && i.panelYields.length ? i.panelYields : null;
  const avg = py ? py.reduce((a, b) => a + b, 0) / py.length : Math.max(300, i.yieldKwhPerKwp);
  const genFor = (n: number) => {
    const kwh = py ? py.slice(0, n).reduce((a, b) => a + b, 0) + Math.max(0, n - py.length) * avg : n * avg;
    return kwh * panelKw * shadeF;
  };

  // Size: enough panels to cover about 95% of the year's use, within what a home roof can take (2 to about 10 kWp) or a site's (5 to 250).
  const [minKwp, maxKwp] = home ? [2, 10] : [5, 250];
  const minPanels = Math.ceil((minKwp * 1000) / s.panelWatts);
  const typeMax = Math.floor((maxKwp * 1000) / s.panelWatts);
  const roofCap = i.maxPanels && i.maxPanels > 0 ? Math.max(4, i.maxPanels) : 0;
  const target = consumption * 0.95;
  let wanted = minPanels;
  while (wanted < typeMax && genFor(wanted) < target) wanted++;
  const cap = roofCap ? Math.min(typeMax, roofCap) : typeMax;
  const phase: Phase = home && i.phase === 'three' ? 'three' : 'single';
  // A single-phase supply takes no more than its largest inverter does (the array is held there, and the page says so).
  const supplyCapKwp = home ? (s.priceTable ? s.priceTable.capKwp[phase] : chooseInverter(s, 0, { phase }).capKwp) : 0;
  const supplyCap = supplyCapKwp > 0 ? Math.floor((supplyCapKwp * 1000) / s.panelWatts + 1e-9) : Infinity;
  const uncapped = i.sizeMode === 'roof' && roofCap ? cap : Math.min(wanted, cap);
  const suggested = Math.max(1, Math.min(uncapped, supplyCap));
  const panelsMax = Math.max(1, Math.min(cap, supplyCap));
  const panelsMin = Math.min(minPanels, panelsMax);
  const own = i.panels && Number.isFinite(i.panels) && i.panels > 0 ? Math.round(i.panels) : 0;
  const panels = own ? Math.min(panelsMax, Math.max(panelsMin, own)) : suggested;
  const phaseCapped = (own || uncapped) > supplyCap;
  const roofLimited = !own && !!roofCap && wanted > roofCap && i.sizeMode !== 'roof';
  const kwp = (panels * s.panelWatts) / 1000;
  const generation = genFor(panels);

  // How much is used in the building: limited by what is made and by what the building uses while the sun is up. A battery, an
  // electric car and a heat pump all raise that daytime use; a bigger system on the same use exports more of what it makes.
  // A home's price comes from the matching package's price list when there is one; the battery is then the package's.
  // A package set to 'bands' keeps a hand-typed price list (a fixed promotional price); otherwise a home is priced from the cost build-up.
  const pkgSolar = home ? s.packages.find((p) => p.active && p.kind === 'solar' && p.pricing === 'bands' && p.bands.length) : undefined;
  const pkgBattery = home && i.battery ? s.packages.find((p) => p.active && p.kind === 'solar_battery' && p.pricing === 'bands' && p.bands.length) : undefined;
  const useBands = home && (i.battery ? !!pkgBattery : !!pkgSolar);
  const useCostModel = home && !useBands && s.homeUsesCostModel;
  const wantKwh = i.batteryKwh ?? s.batteryKwh;
  const batteryKwh = !i.battery ? 0 : useCostModel ? (batteryOption(s, wantKwh)?.kwh ?? wantKwh) : (pkgBattery?.batteryKwh || wantKwh);
  // The year hour by hour: what is used straight from the panels, what the battery moves into the evening, what is bought and sold.
  const monthlyGen = (i.monthlyPerKwp && i.monthlyPerKwp.length === 12 ? (() => {
    const sum = i.monthlyPerKwp.reduce((a, b) => a + b, 0) || 1;
    return i.monthlyPerKwp.map((m) => (m / sum) * generation);
  })() : MONTH_SHARE.map((m) => m * generation));
  const run = (kwh: number, offPeak: OffPeak | null | undefined, smart = false) =>
    simulate({ monthlyGen, baseKwh: base, profile, evKwh: i.ev ? EV_KWH : 0, heatpumpKwh: i.heatpump ? HEATPUMP_KWH : 0, batteryKwh: kwh, importPence: s.importPence, exportPence: s.exportPence, standingPence, offPeak, smart, exportPeak: smart ? { pence: s.smartExportPence, start: s.smartExportStart, hours: s.smartExportHours } : null });
  const sim = run(batteryKwh, i.offPeak);
  const selfUsed = Math.min(generation, sim.selfUsed);
  const exported = Math.max(generation - selfUsed, 0);
  const selfPct = generation > 0 ? selfUsed / generation : 0;

  const imp = s.importPence / 100;
  const saving = Math.max(0, sim.billBefore - sim.billAfter);
  const formulaSolar = home ? s.homeFixed + kwp * s.homePerKwp : s.businessFixed + kwp * s.businessPerKwp;
  const fromBattery = pkgBattery ? priceFromBands(pkgBattery.bands, panels) : null;
  const fromSolar = pkgSolar ? priceFromBands(pkgSolar.bands, panels) : null;
  // The home's inverter and (on the cost model) price: from the browser's price table, or worked out from the costs.
  const sized = home ? (s.priceTable ? tableRow(s.priceTable, phase, batteryKwh, panels) : (() => { const p = homePrice(s, panels, { phase, batteryKwh }); return p.inverter ? { low: p.low, mid: p.mid, high: p.high, inverter: p.inverter.name, acKw: p.inverter.acKw } : null; })()) : null;
  let cost: number;
  let costLow: number;
  let costHigh: number;
  let packageName: string | null;
  let pricing: Estimate['pricing'];
  if (useCostModel && sized) {
    cost = sized.mid;
    costLow = sized.low;
    costHigh = sized.high;
    packageName = s.packages.find((p) => p.active && p.kind === (batteryKwh > 0 ? 'solar_battery' : 'solar'))?.name ?? null;
    pricing = 'costModel';
  } else {
    // Solar and battery package: its own price. Otherwise the solar package (or formula) plus the battery at its price per kWh.
    cost = fromBattery ?? (fromSolar ?? formulaSolar) + batteryKwh * s.batteryPerKwh;
    costLow = cost * (1 - 0.08);
    costHigh = cost * (1 + 0.08);
    packageName = fromBattery !== null ? (pkgBattery?.name ?? null) : fromSolar !== null ? (pkgSolar?.name ?? null) : null;
    pricing = useBands ? 'bands' : 'formula';
  }
  const savingLow = saving * (1 - SPREAD);
  const savingHigh = saving * (1 + SPREAD);
  const gridRoute = home ? (sized ? gridRouteFor(sized.acKw) : kwp > 3.68 ? 'G99' : 'G98') : null;

  const over25 = (save: number) => {
    const flow = [-cost];
    let t = 0;
    for (let y = 0; y < 25; y++) {
      t += save * Math.pow(1 - s.degradationPct / 100, y) * Math.pow(1 + s.priceRisePct / 100, y);
      flow.push(t - cost);
    }
    return { flow, total: t };
  };
  const { flow: cashflow, total } = over25(saving);
  const monthly = monthlyGen;

  const billNow = i.usage.kind === 'bill' ? i.usage.value * 12 : sim.billBefore;
  // With a battery: the same system run by smart (AI) control, charging in the cheap hours of a smart tariff (or of their own).
  const smartTariff: OffPeak = i.offPeak && i.offPeak.hours > 0 ? i.offPeak : { pence: s.smartOffPeakPence, start: s.smartOffPeakStart, hours: s.smartOffPeakHours };
  const smartSim = batteryKwh > 0 && smartTariff.hours > 0 ? run(batteryKwh, smartTariff, true) : null;
  // Against the bill they pay now: a move to the smart tariff counts too.
  const smartSaving = smartSim ? Math.max(0, sim.billBefore - smartSim.billAfter) : 0;
  const smart = smartSim ? { saving: smartSaving, billAfter: Math.max(billNow - smartSaving, 0), batteryUse: smartSim.batteryUse, net25: over25(smartSaving).total - cost, paybackYears: smartSaving > 0 ? cost / smartSaving : 0, workings: { without: workingsOf(sim), with: workingsOf(smartSim) } } : null;
  void imp;
  return {
    consumption,
    kwp,
    panels,
    generation,
    selfPct,
    selfUsed,
    exported,
    saving,
    savingLow,
    savingHigh,
    cost,
    costLow,
    costHigh,
    paybackYears: saving > 0 ? cost / saving : 0,
    paybackLow: savingHigh > 0 ? costLow / savingHigh : 0,
    paybackHigh: savingLow > 0 ? costHigh / savingLow : 0,
    net25: total - cost,
    co2Tonnes: ((selfUsed + exported) * s.co2PerKwh) / 1000,
    billNow,
    billAfter: Math.max(billNow - saving, 0),
    monthly,
    needsG99: gridRoute === 'G99',
    gridRoute,
    inverter: sized?.inverter ?? null,
    acKw: sized?.acKw ?? 0,
    phase,
    phaseCapped,
    phaseCapKwp: supplyCapKwp,
    panelsSuggested: suggested,
    panelsMin,
    panelsMax,
    pricing,
    batteryKwh,
    roofLimited,
    panelsWanted: wanted,
    roofPanels: roofCap,
    cashflow,
    packageName,
    batteryUse: sim.batteryUse,
    smart,
  };
}

/** A plain rating of the roof from what each kWp makes in a year (after shading): 1 to 5 suns. */
export function potentialOf(yieldPerKwpAfterShade: number): { suns: 1 | 2 | 3 | 4 | 5; label: string; line: string } {
  const y = yieldPerKwpAfterShade;
  if (y >= 900) return { suns: 5, label: 'Excellent solar potential', line: 'Your roof is a very good fit for solar.' };
  if (y >= 820) return { suns: 4, label: 'Very good solar potential', line: 'Solar should work well on your roof.' };
  if (y >= 720) return { suns: 3, label: 'Good solar potential', line: 'Solar can work well, with a little less from each panel.' };
  if (y >= 600) return { suns: 2, label: 'Fair solar potential', line: 'Solar can still pay back, but the roof is not ideal. A survey will tell us more.' };
  return { suns: 1, label: 'Limited solar potential', line: 'This roof is a poor match for solar as it is. We would look at other options on a survey.' };
}
