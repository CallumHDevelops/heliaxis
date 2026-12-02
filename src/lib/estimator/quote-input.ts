/**
 * What the quote form sends, read defensively (it comes from a browser), and the consent wording shown with it. Pure: the route, the tests and the form share it.
 * The browser sends the answers to the questions, never prices: the server re-runs estimate() with the stored settings.
 */
import type { Daytime, Inputs, Shade } from './calc';

/** Bump when any wording below changes: each lead stores the version and the exact words it saw. */
export const CONSENT_VERSION = 'est-2026-11-v1';
export const CONSENT_WORDING = {
  quote: 'By choosing how to get it, you are asking us to send you this estimate and to answer questions about it.',
  emailFollowUps: 'We’ll also send you the odd follow-up about your quote and similar products. Untick if you’d rather we didn’t.',
  whatsappMarketing: 'Send me occasional offers and news from Heliaxis on WhatsApp too.',
} as const;

export type Delivery = 'email' | 'whatsapp' | 'both';
export const DELIVERIES: Delivery[] = ['email', 'whatsapp', 'both'];

export type ConsentRecord = {
  version: string;
  at: string;
  /** What they asked for: the quote itself needs no tick box. */
  delivery: Delivery;
  /** PECR soft opt-in: the box is ticked by default and says how to opt out. */
  emailFollowUps: boolean;
  /** Separate, unticked: WhatsApp offers and news beyond the quote. */
  whatsappMarketing: boolean;
  /** The words on screen when they sent it. */
  wording: typeof CONSENT_WORDING;
};

export function buildConsent(delivery: Delivery, emailFollowUps: boolean, whatsappMarketing: boolean, at = new Date()): ConsentRecord {
  return { version: CONSENT_VERSION, at: at.toISOString(), delivery, emailFollowUps, whatsappMarketing, wording: CONSENT_WORDING };
}

const DAYTIMES: Daytime[] = ['out', 'some', 'home', 'office', 'long', 'always', 'evening'];
const SHADES: Shade[] = ['none', 'some', 'lots'];
const num = (v: unknown, lo: number, hi: number, d: number) => {
  const n = Number(v);
  return v !== '' && v != null && Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d;
};

export type QuoteInputs = { inputs: Inputs; imp: number; exp: number };

/** The answers behind an estimate, clamped to sensible ranges; null when it is not an estimate at all. */
export function parseQuoteInputs(raw: unknown): QuoteInputs | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  const i = (o.inputs && typeof o.inputs === 'object' ? o.inputs : null) as Record<string, unknown> | null;
  if (!i) return null;
  if (i.who !== 'home' && i.who !== 'business') return null;
  const u = (i.usage && typeof i.usage === 'object' ? i.usage : {}) as Record<string, unknown>;
  const kind = u.kind === 'kwh' ? 'kwh' : 'bill';
  const monthly = Array.isArray(i.monthlyPerKwp) && i.monthlyPerKwp.length === 12 ? i.monthlyPerKwp.map((m) => num(m, 0, 400, 0)) : null;
  const battery = i.battery === true;
  const inputs: Inputs = {
    who: i.who,
    yieldKwhPerKwp: num(i.yieldKwhPerKwp, 300, 1500, 900),
    monthlyPerKwp: monthly && monthly.some((m) => m > 0) ? monthly : null,
    shade: SHADES.includes(i.shade as Shade) ? (i.shade as Shade) : 'none',
    usage: kind === 'kwh' ? { kind, value: num(u.value, 0, 1_000_000, 3800) } : { kind, value: num(u.value, 0, 50_000, 120) },
    daytime: DAYTIMES.includes(i.daytime as Daytime) ? (i.daytime as Daytime) : 'some',
    battery,
    ev: i.ev === true,
    heatpump: i.heatpump === true,
    maxPanels: num(i.maxPanels, 0, 300, 0) || undefined,
    sizeMode: i.sizeMode === 'roof' ? 'roof' : 'usage',
    batteryKwh: battery ? num(i.batteryKwh, 1, 30, 5) : undefined,
    phase: i.phase === 'three' ? 'three' : i.phase === 'single' ? 'single' : 'unknown',
    panels: num(i.panels, 0, 600, 0) || undefined,
    ...(() => {
      // Their own tariff, from the advanced option: a cheap overnight rate and the standing charge.
      const op = (i.offPeak && typeof i.offPeak === 'object' ? i.offPeak : null) as Record<string, unknown> | null;
      const offPeak = op ? { pence: num(op.pence, 0, 60, 8), start: Math.round(num(op.start, 0, 23, 23)), hours: Math.round(num(op.hours, 1, 12, 6)) } : null;
      const standing = i.standingPence === undefined || i.standingPence === null ? undefined : num(i.standingPence, 0, 150, 55);
      return { offPeak, ...(standing !== undefined ? { standingPence: standing } : {}) };
    })(),
  };
  return { inputs, imp: num(o.imp, 1, 100, 26.3), exp: num(o.exp, 0, 60, 12) };
}

/** A UK mobile as 447XXXXXXXXX (what WhatsApp wants), or null if it isn't one. */
export function normaliseUkMobile(v: unknown): string | null {
  let d = String(v ?? '').replace(/[^\d+]/g, '');
  if (d.startsWith('+')) d = d.slice(1);
  else if (d.startsWith('00')) d = d.slice(2);
  else if (d.startsWith('0')) d = `44${d.slice(1)}`;
  return /^447\d{9}$/.test(d) ? d : null;
}

export const validEmail = (v: unknown) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(v ?? '').trim()) && String(v).length <= 200;

const REF_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
/** HX-EST-XXXXXX: six characters with no look-alikes (0/O, 1/I). */
export function makeReference(random: (n: number) => Uint8Array): string {
  const b = random(6);
  return `HX-EST-${Array.from(b, (x) => REF_ALPHABET[x % REF_ALPHABET.length]).join('')}`;
}
export const REFERENCE_PATTERN = /HX-EST-[A-HJ-NP-Z2-9]{6}/;

/** Only a picture we looked up ourselves: the roof lookup's own signed link. */
/** The panel layout drawn on the roof picture in the PDF: where each panel sits, its size, and the building's outline. */
export type QuoteLayout = { centre: { lat: number; lng: number }; panelW: number; panelH: number; panels: { lat: number; lng: number; o: 'p' | 'l'; az: number; pt: number }[]; outline: { lat: number; lng: number }[] | null };

/** The layout as the browser sent it, checked: numbers within range, at most 120 panels, near the picture's centre. Null if it is not one. */
export function cleanLayout(v: unknown): QuoteLayout | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  const c = (o.centre && typeof o.centre === 'object' ? o.centre : null) as Record<string, unknown> | null;
  const lat = Number(c?.lat);
  const lng = Number(c?.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  // Within about 60 m of the centre: anything further is off the picture.
  const near = (p: Record<string, unknown>) => Number.isFinite(Number(p.lat)) && Number.isFinite(Number(p.lng)) && Math.abs(Number(p.lat) - lat) < 0.0006 && Math.abs(Number(p.lng) - lng) < 0.001;
  const panels = (Array.isArray(o.panels) ? o.panels : [])
    .slice(0, 120)
    .filter((p): p is Record<string, unknown> => !!p && typeof p === 'object' && near(p as Record<string, unknown>))
    .map((p) => ({ lat: Number(p.lat), lng: Number(p.lng), o: p.o === 'l' ? ('l' as const) : ('p' as const), az: num(p.az, 0, 360, 180), pt: num(p.pt, 0, 70, 30) }));
  const outline = Array.isArray(o.outline) ? o.outline.slice(0, 200).filter((p): p is Record<string, unknown> => !!p && typeof p === 'object' && near(p as Record<string, unknown>)).map((p) => ({ lat: Number(p.lat), lng: Number(p.lng) })) : [];
  if (!panels.length) return null;
  return { centre: { lat, lng }, panelW: num(o.panelW, 0.8, 1.5, 1.05), panelH: num(o.panelH, 1.4, 2.6, 1.76), panels, outline: outline.length >= 3 ? outline : null };
}

export function ownImagePath(v: unknown): string | null {
  const s = String(v ?? '');
  return /^\/api\/solar\/image\?lat=-?\d+\.\d+&lng=-?\d+\.\d+&sig=[a-f0-9]{20}$/.test(s) ? s : null;
}
