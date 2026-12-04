'use client';

import { useEffect, useRef, useState } from 'react';
import { BUSINESS_HOURS, estimate, potentialOf, roundTo, SHADE_FACTOR, type Daytime, type EstimatorSettings, type Inputs, type Shade } from '@/lib/estimator/calc';
import { compassWord } from '@/lib/estimator/roof';
import { buildEstimateMessage } from '@/lib/estimator/lead';
import { includedItems } from '@/lib/estimator/included';
import { chosenKey, displayOrder, systemChoices, type SystemChoice } from '@/lib/estimator/choices';
import { track } from '@/lib/estimator/analytics';
import { pixel } from '@/lib/meta-pixel';
import { whatsappHref } from '@/components/site/WhatsAppButton';
import { BrandIcon } from '@/app/admin/crm/CrmUi';
import { BookStep, JourneyBar, type BookingSetup } from './BookStep';
import { SystemExplained } from './SystemExplained';
import { PHONE, PHONE_HREF, QuoteCapture, QuoteModal, StickyBar, useExitIntent, type QuoteDone } from './QuoteParts';
import { SchemeBadge } from './SchemeBadge';
import { OBJECT_NAMES, planeLetter, SolarMap, type RoofHit } from './RoofMap';
import { House3D } from './House3D';
import { roofLines, roofLinesLabel } from '@/lib/estimator/map-house';
import { AiWorkings } from './AiWorkings';
import type { OffPeak } from '@/lib/estimator/energy';

const gbp = (n: number) => '£' + Math.round(n).toLocaleString('en-GB');
const gbpRound = (n: number, step = 50) => gbp(Math.round(n / step) * step);
const num = (n: number) => Math.round(n).toLocaleString('en-GB');
const yrs = (n: number) => (Math.round(n * 2) / 2).toString().replace(/\.0$/, '');
const MONTHS = ['J', 'F', 'M', 'A', 'M', 'J', 'J', 'A', 'S', 'O', 'N', 'D'];
const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export type Controls = { offPeak: OffPeak | null; setOffPeak: (o: OffPeak | null) => void; standing: number; setStanding: (p: number) => void; panelsOwn: number; setPanelsOwn: (n: number) => void; batteryKwh: number; setBatteryKwh: (k: number) => void; phase: 'unknown' | 'single' | 'three'; setPhase: (p: 'unknown' | 'single' | 'three') => void; sizeMode: 'usage' | 'roof'; setSizeMode: (m: 'usage' | 'roof') => void; shade: Shade; setShade: (s: Shade) => void; daytime: Daytime; setDaytime: (d: Daytime) => void; battery: boolean; setBattery: (b: boolean) => void; ev: boolean; setEv: (b: boolean) => void; heatpump: boolean; setHeatpump: (b: boolean) => void };
type Est = ReturnType<typeof estimate>;

/** The open monopitch spark from the brand kit, for the eyebrows. */
const Spark = ({ size = 14 }: { size?: number }) => (
  <svg viewBox="0 0 24 24" width={size} height={size} fill="#F8BC1E" aria-hidden="true">
    {[0, 90, 180, 270].map((a) => (
      <g key={a} transform={`rotate(${a} 12 12)`}>
        <path d="M11 9.6 L13 9.6 L13 0.8 L11 3 Z" />
      </g>
    ))}
  </svg>
);

const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
const MATERIAL_NAMES: Record<string, string> = { slate: 'slate roof', concrete_tile: 'concrete tiles', clay_tile: 'clay tiles', metal: 'metal roof', felt: 'felt or membrane', other: 'roof covering checked' };
const reducedMotion = () => typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/** Sections fade up as they scroll into view (once each). Re-checked after every render, so parts that appear later are caught too. */
function useReveal(root: React.RefObject<HTMLElement | null>) {
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const items = el.querySelectorAll<HTMLElement>('.v5-rv:not(.in)');
    if (reducedMotion() || typeof IntersectionObserver === 'undefined') {
      items.forEach((x) => x.classList.add('in'));
      return;
    }
    const io = new IntersectionObserver(
      (es) =>
        es.forEach((e) => {
          if (e.isIntersecting) {
            e.target.classList.add('in');
            io.unobserve(e.target);
          }
        }),
      { threshold: 0.15 },
    );
    items.forEach((x) => io.observe(x));
    return () => io.disconnect();
  });
}

/** A number that counts to its value, and glides to a new value when the visitor changes something. */
function Count({ value, format }: { value: number; format: (n: number) => string }) {
  const [shown, setShown] = useState(0);
  const from = useRef(0);
  const still = reducedMotion();
  useEffect(() => {
    if (still) {
      from.current = value;
      return;
    }
    const start = from.current;
    const t0 = performance.now();
    let raf = 0;
    const step = (t: number) => {
      const k = Math.min(1, (t - t0) / 1100);
      const v = start + (value - start) * (1 - Math.pow(1 - k, 4));
      setShown(v);
      from.current = v;
      if (k < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [value, still]);
  return <>{format(still ? value : shown)}</>;
}

/** Without a satellite roof: the system itself, as panels that drop into place. */
function PanelGrid({ panels }: { panels: number }) {
  const cols = Math.min(8, Math.max(4, Math.ceil(Math.sqrt(panels * 1.6))));
  return (
    <div className="v5-grid" style={{ gridTemplateColumns: `repeat(${cols}, 1fr)` }} role="img" aria-label={`${panels} solar panels`}>
      {Array.from({ length: panels }, (_, i) => (
        <i key={i} style={{ animationDelay: `${300 + i * 60}ms` }} />
      ))}
    </div>
  );
}

/** The money over 25 years: below the line until the system has paid for itself, then everything above it is the customer's. */
function CashChart({ cashflow }: { cashflow: number[] }) {
  const lo = Math.min(...cashflow, 0);
  const hi = Math.max(...cashflow, 1);
  const X = (i: number) => 40 + i * 24;
  const Y = (v: number) => 40 + ((hi - v) / (hi - lo || 1)) * 160;
  const d = 'M' + cashflow.map((v, i) => `${X(i).toFixed(1)},${Y(v).toFixed(1)}`).join(' L');
  const be = cashflow.findIndex((v) => v >= 0);
  const end = cashflow[cashflow.length - 1];
  return (
    <svg className="v5-cash" viewBox="0 0 660 236" role="img" aria-label={`Running total over 25 years${be > 0 ? `: paid for itself in about ${be} years` : ''}, about ${gbpRound(end, 100)} ahead after 25 years`}>
      <line x1="40" x2="640" y1={Y(0)} y2={Y(0)} className="zero" />
      <path d={`${d} L${X(cashflow.length - 1)},${Y(0)} L${X(0)},${Y(0)}Z`} className="area" />
      <path d={d} className="line" pathLength={100} />
      {be > 0 && (
        <>
          <circle cx={X(be)} cy={Y(cashflow[be])} r="7" className="be" />
          <text x={X(be) + 12} y={Y(cashflow[be]) + 22} className="belab">
            Paid for itself
          </text>
        </>
      )}
      <text x={X(cashflow.length - 1) - 4} y={Y(end) - 12} textAnchor="end" className="endlab">
        {end >= 0 ? '+' : '−'}
        {gbpRound(Math.abs(end), 100)}
      </text>
      {[0, 5, 10, 15, 20, 25].map((i) => (
        <text key={i} x={X(i)} y="226" textAnchor="middle" className="ax">
          {i}
        </text>
      ))}
      <text x="640" y="236" textAnchor="end" className="ax">
        YEARS
      </text>
    </svg>
  );
}

/** A plain drawing of what is fitted, until a product photo is uploaded in the admin. */
function KitDrawing({ battery }: { battery: number }) {
  const h = battery ? Math.min(56, 26 + battery * 3.2) : 0;
  return (
    <svg className="v5-sys__img" viewBox="0 0 300 150" role="img" aria-label="Panels, inverter and battery">
      <rect width="300" height="150" fill="var(--paper-2)" />
      <rect x="58" y="22" width="92" height="104" fill="#1b2230" />
      {[1, 2, 3].map((i) => (
        <line key={`c${i}`} x1={58 + i * 23} y1="22" x2={58 + i * 23} y2="126" stroke="#3d3a31" strokeWidth="1.5" />
      ))}
      {[1, 2, 3].map((j) => (
        <line key={`r${j}`} x1="58" y1={22 + j * 26} x2="150" y2={22 + j * 26} stroke="#3d3a31" strokeWidth="1.5" />
      ))}
      <rect x="160" y="68" width="32" height="42" rx="2" fill="var(--card)" stroke="var(--ink)" strokeWidth="2" />
      <circle cx="176" cy="82" r="3" fill="var(--solar)" />
      {h > 0 && (
        <>
          <rect x="202" y={126 - h} width="46" height={h} rx="2" fill="var(--card)" stroke="var(--ink)" strokeWidth="2" />
          <rect x="210" y={134 - h} width="30" height="4" fill="var(--solar)" />
        </>
      )}
      <line x1="36" y1="128" x2="264" y2="128" stroke="rgba(33,31,24,.25)" strokeWidth="2" />
    </svg>
  );
}

/** − and + for a price in pence, one step at a time. */
function Stepper({ label, value, onChange, step = 1, min = 1, max = Infinity, show = (n: number) => `${Math.round(n * 10) / 10}p` }: { label: string; value: number; onChange: (n: number) => void; step?: number; min?: number; max?: number; show?: (n: number) => string }) {
  return (
    <div className="est-step">
      <span>{label}</span>
      <div>
        <button type="button" aria-label={`Lower ${label}`} disabled={value <= min} onClick={() => onChange(Math.max(min, Math.round((value - step) * 10) / 10))}>
          −
        </button>
        <b>{show(value)}</b>
        <button type="button" aria-label={`Raise ${label}`} disabled={value >= max} onClick={() => onChange(Math.min(max, Math.round((value + step) * 10) / 10))}>
          +
        </button>
      </div>
    </div>
  );
}

/** What goes into the CRM with the enquiry: the figures they saw, so the call starts from them. */
function estimateMessage(r: Est, inputs: Inputs, address: string) {
  return buildEstimateMessage({
    kwp: r.kwp,
    panels: r.panels,
    batteryKwh: r.batteryKwh,
    generation: num(r.generation),
    saving: gbp(r.saving),
    cost: gbpRound(r.cost, 100),
    payback: yrs(r.paybackYears),
    uses: inputs.usage.kind === 'bill' ? `£${inputs.usage.value}/month` : `${num(inputs.usage.value)} kWh/year`,
    shade: inputs.shade,
    daytime: BUSINESS_HOURS.find((h) => h.key === inputs.daytime)?.label ?? inputs.daytime,
    ev: !!inputs.ev,
    heatpump: !!inputs.heatpump,
    roof: address || 'answered by the visitor',
    packageName: r.packageName ?? null,
  });
}

/**
 * The results, as a landing page of their own. The roof and the saving lead; then the money over time; the systems side by side with
 * our recommended one in the middle; the roof as we measured it; the working, with everything that can be changed; who we are and what
 * happens next; and one last push to book. Every figure comes from the same estimate the quote PDF uses.
 */
export function Result({ knownAddress, rates, setRates, roofHit, r, withBattery, inputs, settings, postcode, town, source, note, controls, onRestart, bookingSetup = null }: { bookingSetup?: BookingSetup | null; rates: { imp: number; exp: number }; setRates: (r: { imp: number; exp: number }) => void; roofHit: RoofHit | null; r: Est; withBattery: Est | null; inputs: Inputs; settings: EstimatorSettings; postcode: string; town: string; source: 'pvgis' | 'fallback'; note: string; controls: Controls; onRestart: () => void; knownAddress: string }) {
  const root = useRef<HTMLDivElement>(null);
  useReveal(root);
  // The last step, booking a consultation for one system (its key), and the side panel on one system.
  const [bookKey, setBookKey] = useState<string | null>(null);
  const booking = bookKey !== null;
  // The system explained under the cards (its key), once one is chosen.
  const [explainKey, setExplainKey] = useState<string | null>(null);
  const [quoteDone, setQuoteDone] = useState<QuoteDone | null>(null);
  const [exitOpen, setExitOpen] = useState(false);
  // The roof view at the top: the 3D house when we have it, until the visitor picks another.
  const [picked, setView] = useState<'photo' | 'planes' | '3d' | null>(null);
  const [view3d, setView3d] = useState<'built' | 'planes'>('built');
  const [show3d, setShow3d] = useState(false);
  const sec3d = useRef<HTMLElement>(null);
  const captureRef = useRef<HTMLDivElement>(null);
  useExitIntent(!quoteDone && !booking, () => setExitOpen(true));
  // The big 3D view loads its library only once its section comes near the screen.
  useEffect(() => {
    const el = sec3d.current;
    if (!el || show3d || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver((es) => es.some((e) => e.isIntersecting) && setShow3d(true), { rootMargin: '300px' });
    io.observe(el);
    return () => io.disconnect();
  });
  useEffect(() => {
    track('est_results_viewed');
    pixel('ViewContent', { content_name: 'solar-estimate', content_category: inputs.who, currency: 'GBP', value: Math.round(r.cost), kwp: Number(r.kwp.toFixed(2)), battery: r.batteryKwh > 0 });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // Once they have sent the survey form, the buttons say so (remembered on this device for a month, per postcode).
  const [requested, setRequested] = useState(() => {
    try {
      const o = JSON.parse(window.localStorage.getItem('hx-est-survey') || 'null') as { postcode?: string; at?: number } | null;
      return !!o && o.postcode === postcode && Date.now() - (o.at ?? 0) < 30 * 864e5;
    } catch {
      return false;
    }
  });
  const sent = () => {
    setRequested(true);
    try {
      window.localStorage.setItem('hx-est-survey', JSON.stringify({ postcode, at: Date.now() }));
    } catch {
      // Not remembered: the page still shows it for now.
    }
  };

  /** The answers (never prices) the server works the quote out from. */
  const quotePayload = () => ({
    inputs: { who: inputs.who, yieldKwhPerKwp: inputs.yieldKwhPerKwp, monthlyPerKwp: inputs.monthlyPerKwp, shade: inputs.shade, usage: inputs.usage, daytime: inputs.daytime, battery: inputs.battery, batteryKwh: inputs.batteryKwh, ev: inputs.ev, heatpump: inputs.heatpump, maxPanels: inputs.maxPanels, sizeMode: inputs.sizeMode, phase: inputs.phase, panels: inputs.panels, offPeak: inputs.offPeak ?? null, standingPence: inputs.standingPence },
    imp: settings.importPence,
    exp: settings.exportPence,
    postcode,
    address: knownAddress || roofHit?.address || '',
    mapPath: roofHit?.map?.imageUrl ?? null,
    // The panels as shown, for the layout drawn in the PDF.
    layout: roofHit?.map ? { centre: roofHit.map.centre, panelW: roofHit.map.panelW, panelH: roofHit.map.panelH, panels: roofHit.map.panels.slice(0, r.panels), outline: roofHit.map.outline } : null,
  });
  const openQuote = () => {
    track('est_quote_cta');
    const el = captureRef.current;
    el?.scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'center' });
    window.setTimeout(() => el?.querySelector<HTMLInputElement>('input')?.focus({ preventScroll: true }), 450);
  };
  const bookSurvey = () => {
    track('est_survey_clicked');
    setExitOpen(false);
    setBookKey(chosen);
  };
  /** Choose a system and go on to booking it. */
  const bookThis = (c: SystemChoice) => {
    choose(c);
    track('est_survey_clicked', { battery_kwh: c.battery ? c.kwh : 0 });
    setExitOpen(false);
    setBookKey(c.key);
  };
  /** Open the chosen system's explanation under the cards and take them to it (or to its list of what is included). */
  const explain = (c: SystemChoice, at: 'v5-explained' | 'v5-included' = 'v5-explained') => {
    track('est_system_details', { battery_kwh: c.battery ? c.kwh : 0, at });
    choose(c);
    setExplainKey(c.key);
    window.setTimeout(() => document.getElementById(at)?.scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'start' }), 80);
  };
  const choose = (c: SystemChoice) => {
    track('est_package_changed', { battery_kwh: c.battery ? c.kwh : 0 });
    controls.setBattery(c.battery);
    if (c.battery) controls.setBatteryKwh(c.kwh);
  };

  const home = inputs.who === 'home';
  const yieldAfterShade = inputs.yieldKwhPerKwp * SHADE_FACTOR[inputs.shade];
  const pot = potentialOf(yieldAfterShade);
  const usedPct = r.generation > 0 ? (r.selfUsed / r.generation) * 100 : 0;
  const billCut = r.billNow > 0 ? Math.max(0, Math.min(100, Math.round((1 - r.billAfter / r.billNow) * 100))) : 0;
  const placeLine = roofHit ? roofHit.address : [town, postcode].filter(Boolean).join(' · ');
  const map = roofHit?.map ?? null;
  const hasPlanes = !!(map?.planes?.length || map?.faces?.length);
  const roofPlanes = map?.planes ?? [];
  const roofObjects = map?.objects ?? [];
  const has3d = roofPlanes.some((p) => !!p.plane);
  // "Ridge, hips and valleys": the lines the 3D draws where the planes meet, for its key.
  const linesLabel = map && has3d ? roofLinesLabel(roofLines(map)) : '';
  const view = picked ?? (has3d ? '3d' : 'photo');
  const choices = systemChoices(inputs, settings);
  const shown = displayOrder(choices);
  const chosen = chosenKey(inputs, r, choices);
  const chosenChoice = choices.find((c) => c.key === chosen);
  // The battery to talk about: theirs when they have chosen one, otherwise the one we recommend (used closest to 75% a day).
  const recBat = home ? (choices.find((c) => c.pick && c.battery) ?? null) : null;
  const batChoice = r.batteryKwh ? (chosenChoice?.battery ? chosenChoice : null) : recBat;
  const batE = r.batteryKwh ? r : (recBat?.e ?? null);
  const smart = batE?.smart ?? null;
  const capPct = (u: number) => Math.min(100, Math.round(u * 100));
  const hourName = (h: number) => { const x = ((h % 24) + 24) % 24; return x === 0 ? 'midnight' : x === 12 ? 'noon' : x < 12 ? `${x}am` : `${x - 12}pm`; };
  const ownTariff = !!controls.offPeak;
  const smartTariff = controls.offPeak ?? { pence: settings.smartOffPeakPence, start: settings.smartOffPeakStart, hours: settings.smartOffPeakHours };
  const batteryName = r.batteryKwh ? (settings.batteries.find((b) => Math.abs(b.kwh - r.batteryKwh) < 0.01)?.name ?? `${r.batteryKwh} kWh battery`) : null;
  const pkgOf = settings.packages.find((p) => p.active && p.kind === (r.batteryKwh ? 'solar_battery' : 'solar'));
  const included = includedItems({ panels: r.panels, inverter: r.inverter, batteryName, scaffolding: settings.costs.scaffoldingOn || !home, workmanshipYears: settings.workmanshipYears, packageIncludes: pkgOf?.includes, panelModel: settings.panelModel });
  const upsell = (['ev', 'heatpump'] as const).map((k) => ({ k, label: k === 'ev' ? 'An electric car' : 'A heat pump', on: !!inputs[k], delta: estimate({ ...inputs, [k]: !inputs[k] }, settings).saving - r.saving }));
  const accreditations = settings.accreditations.filter((a) => a.name && a.number);
  const panelLine = `${settings.panelModel || `${settings.panelWatts} W`} solar panels`;
  const scaffold = settings.costs.scaffoldingOn || !home;
  const max = Math.max(...r.monthly, 1);

  const art = (c: SystemChoice) =>
    c.imageUrl ? (
      // eslint-disable-next-line @next/next/no-img-element
      <img className="v5-sys__img" src={c.imageUrl} alt={`${c.title}: what is fitted`} loading="lazy" />
    ) : (
      <KitDrawing battery={c.kwh} />
    );
  const includedFor = (c: SystemChoice) => includedItems({ panels: c.e.panels, inverter: c.e.inverter, batteryName: c.batteryName, scaffolding: scaffold, workmanshipYears: settings.workmanshipYears, packageIncludes: settings.packages.find((p) => p.active && p.kind === (c.battery ? 'solar_battery' : 'solar'))?.includes, panelModel: settings.panelModel });
  const DAY_WORDS: Record<string, string> = { out: 'Out most of the day', some: 'Home some of the day', home: 'Home most of the day' };
  const assumptions = [
    `${num(r.consumption)} kWh a year`,
    DAY_WORDS[inputs.daytime] ?? BUSINESS_HOURS.find((h) => h.key === inputs.daytime)?.label ?? 'Your daytime use',
    controls.offPeak ? `${controls.offPeak.pence}p overnight, ${settings.importPence}p by day` : `${settings.importPence}p a kWh to buy`,
    `${settings.exportPence}p a kWh for exports`,
    settings.priceRisePct > 0 ? `Prices rising ${settings.priceRisePct}% a year` : 'Electricity prices held at today’s',
  ];
  const kit = (c: SystemChoice) => [`${c.e.panels} × ${panelLine}`, c.e.inverter, c.batteryName ?? (home && c.e.inverter ? 'Ready for a battery later' : null), scaffold ? 'Scaffolding included' : null, 'All electrical work and the grid application', 'MCS certificate and handover pack'].filter(Boolean) as string[];

  const explainChoice = explainKey ? (choices.find((c) => c.key === explainKey) ?? null) : null;
  const bookChoice = bookKey !== null ? (choices.find((c) => c.key === bookKey) ?? chosenChoice ?? choices[0]) : null;
  if (bookChoice) {
    return (
      <div className="v5 v5-booking">
        <BookStep
          c={bookChoice}
          art={art(bookChoice)}
          scaffold={scaffold}
          settings={settings}
          setup={bookingSetup}
          roofHit={roofHit}
          postcode={postcode}
          address={knownAddress || roofHit?.address || ''}
          type={inputs.heatpump ? 'solar_ashp' : 'solar'}
          who={inputs.who}
          picks={['Solar panels', ...(bookChoice.battery ? ['Battery storage'] : []), ...(inputs.heatpump ? ['Heat pump'] : []), ...(inputs.ev ? ['EV charger'] : [])]}
          message={estimateMessage(r, inputs, roofHit?.address ?? '')}
          onBack={() => { setBookKey(null); window.setTimeout(() => document.getElementById('v5-systems')?.scrollIntoView({ block: 'start' }), 60); }}
          onExplain={() => { setBookKey(null); setExplainKey(bookChoice.key); window.setTimeout(() => document.getElementById('v5-explained')?.scrollIntoView({ block: 'start' }), 80); }}
          onSent={sent}
        />
      </div>
    );
  }

  return (
    <div className="v5" ref={root}>
      {/* 1. The roof and the saving. */}
      <section className="v5-hero v5-dark" aria-labelledby="v5-save">
        <div className="wrap v5-journeywrap">
          <JourneyBar at={2} />
        </div>
        <div className="wrap v5-hero__in">
          <div className={`v5-stage v5-rv${view === 'planes' ? ' planes' : ''}`}>
            {map && hasPlanes && (
              <div className="v5-tabs" role="group" aria-label="Roof view">
                {([...(has3d ? [['3d', '3D']] : []), ['photo', 'Satellite'], ['planes', 'Roof planes']] as ['photo' | 'planes' | '3d', string][]).map(([k, label]) => (
                  <button key={k} type="button" aria-pressed={view === k} onClick={() => setView(k)}>
                    {label}
                  </button>
                ))}
              </div>
            )}
            {map && roofHit && view === '3d' ? (
              <House3D map={map} panels={r.panels} className="v5-h3d" />
            ) : map && roofHit ? (
              <SolarMap map={map} panels={r.panels} address={roofHit.address} planes={view === 'planes'} />
            ) : (
              <PanelGrid panels={r.panels} />
            )}
          </div>
          <div className="v5-say v5-rv">
            <span className="v5-eb">
              <Spark /> Your solar estimate
            </span>
            <p className="v5-addr">{[placeLine, pot.label.toLowerCase()].filter(Boolean).join(' · ')}</p>
            <span className="v5-k" id="v5-save">
              You could save
            </span>
            <div className="v5-big" aria-live="polite">
              <Count value={roundTo(r.saving, 10)} format={(n) => gbp(roundTo(n, 10))} />
              <small>a year</small>
            </div>
            {r.net25 > 0 && (
              <p className="v5-over">
                That is about <b>{gbpRound(r.net25, 100)}</b> over 25 years, after paying for the system.
              </p>
            )}
            <div className="v5-chips">
              <span>
                <b>{r.panels}</b> panels · {r.kwp.toFixed(2)} kWp
              </span>
              {roofHit && (
                <span>
                  Faces {compassWord(roofHit.roof.bearing)} · {roofHit.roof.angle}°
                </span>
              )}
              {r.paybackYears > 0 && (
                <span>
                  Pays for itself in <b>about {yrs(r.paybackYears)} years</b>
                </span>
              )}
              {billCut > 0 && (
                <span>
                  Bill <b>−{billCut}%</b>
                </span>
              )}
            </div>
            {smart && (
              <button type="button" className="v5-aichip" onClick={() => document.getElementById('v5-ai')?.scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'center' })}>
                <i className="v5-ai">AI</i>
                <span>
                  With {r.batteryKwh ? 'your battery' : 'our recommended battery'} and AI control: about <b>{gbpRound(smart.saving, 10)} a year</b>
                </span>
              </button>
            )}
            <div className="v5-ctl">
              <div className="v5-step" role="group" aria-label="Number of panels">
                <button type="button" aria-label="One panel fewer" disabled={r.panels <= r.panelsMin} onClick={() => { track('est_panels_changed', { dir: -1 }); controls.setPanelsOwn(r.panels - 1); }}>
                  −
                </button>
                <b>
                  {r.panels} panels<small>{r.kwp.toFixed(2)} kWp</small>
                </b>
                <button type="button" aria-label="One panel more" disabled={r.panels >= r.panelsMax} onClick={() => { track('est_panels_changed', { dir: 1 }); controls.setPanelsOwn(r.panels + 1); }}>
                  +
                </button>
              </div>
              <p className="v5-hint">
                {controls.panelsOwn && r.panels !== r.panelsSuggested ? (
                  <>
                    Your choice.{' '}
                    <button type="button" className="est-link" onClick={() => controls.setPanelsOwn(0)}>
                      Back to our suggestion ({r.panelsSuggested})
                    </button>
                  </>
                ) : (
                  <>Sized for your {num(r.consumption)} kWh a year.</>
                )}
                {roofHit && r.roofPanels > r.panels && r.panelsMax >= r.roofPanels && (
                  <>
                    {' '}
                    <button type="button" className="est-link" onClick={() => { track('est_panels_changed', { dir: 'fill' }); controls.setPanelsOwn(r.roofPanels); }}>
                      Room for {r.roofPanels} on this roof
                    </button>
                  </>
                )}
              </p>
            </div>
            {r.phaseCapped && <p className="v5-hint">On a single-phase supply the biggest system we can fit is about {r.phaseCapKwp.toFixed(1)} kWp. A three-phase supply allows more.</p>}
            <div className="v5-acts">
              <a className="btn btn-solar" href="#v5-systems" onClick={() => track('est_options_cta')}>
                {shown.length > 1 ? `See my ${shown.length === 3 ? 'three' : 'two'} options` : 'See my system'}
              </a>
              <button type="button" className="btn v5-ghost" onClick={openQuote}>
                Email me this
              </button>
            </div>
            <button type="button" className="est-link v5-again" onClick={onRestart}>
              Start again
            </button>
          </div>
        </div>
      </section>

      {/* 2. The money. */}
      <section className="v5-sec" aria-labelledby="v5-money">
        <div className="wrap">
          <span className="v5-eb v5-rv">
            <Spark /> Your savings
          </span>
          <h2 id="v5-money" className="v5-rv">
            {billCut >= 10 ? `Your electricity bill drops by about ${roundTo(billCut, 5)}%.` : 'What solar does to your bill.'}
          </h2>
          <p className="v5-lead v5-rv">
            {chosenChoice && shown.length > 1 ? `With ${chosenChoice.title.toLowerCase()} you` : 'You'} use about {Math.round(usedPct)}% of what the panels make in your own {home ? 'home' : 'building'}, and are paid for the rest you send to the grid.
          </p>
          <div className="v5-sav">
            <div className="v5-bills v5-rv">
              <div className="v5-bill">
                <div className="lb">
                  <span>Your electricity bill now</span>
                  <span className="mono">{gbp(r.billNow)} a year</span>
                </div>
                <div className="v5-bar now">
                  <i style={{ width: '100%' }} />
                </div>
              </div>
              <div className="v5-bill">
                <div className="lb">
                  <span>With solar{r.batteryKwh ? ' and a battery' : ''}</span>
                  <span className="mono">{gbp(r.billAfter)} a year</span>
                </div>
                <div className="v5-bar after">
                  <i style={{ width: `${Math.max(3, (r.billAfter / Math.max(r.billNow, 1)) * 100)}%` }} />
                </div>
              </div>
              {!r.batteryKwh && recBat && (
                <div className="v5-bill">
                  <div className="lb">
                    <span>With our recommended battery</span>
                    <span className="mono">{gbp(recBat.e.billAfter)} a year</span>
                  </div>
                  <div className="v5-bar bat">
                    <i style={{ width: `${Math.max(3, (recBat.e.billAfter / Math.max(r.billNow, 1)) * 100)}%` }} />
                  </div>
                </div>
              )}
              {smart && (
                <div className="v5-bill">
                  <div className="lb">
                    <span>
                      And with AI battery control <i className="v5-ai">AI</i>
                    </span>
                    <span className="mono">{gbp(smart.billAfter)} a year</span>
                  </div>
                  <div className="v5-bar ai">
                    <i style={{ width: `${Math.max(3, (smart.billAfter / Math.max(r.billNow, 1)) * 100)}%` }} />
                  </div>
                </div>
              )}
              <div className="v5-stats">
                <div>
                  <b>
                    <Count value={roundTo(Math.max(0, r.net25), 100)} format={(n) => gbp(roundTo(n, 100))} />
                  </b>
                  <span>ahead after 25 years</span>
                </div>
                <div>
                  <b>
                    <Count value={Math.round(usedPct)} format={(n) => `${Math.round(n)}%`} />
                  </b>
                  <span>of your solar used {home ? 'at home' : 'on site'}</span>
                </div>
                <div>
                  <b>
                    <Count value={r.co2Tonnes} format={(n) => n.toFixed(1)} />
                  </b>
                  <span>tonnes of CO₂ saved a year</span>
                </div>
              </div>
            </div>
            <div className="v5-chart v5-rv">
              <h3>Money in your pocket, year by year</h3>
              <p>{r.paybackYears > 0 && r.paybackYears <= 25 ? `The system has paid for itself after about ${yrs(r.paybackYears)} years. Everything after that is yours.` : 'How the running total builds over 25 years.'}</p>
              <CashChart cashflow={r.cashflow} />
            </div>
          </div>
          {batChoice && batE && (
            <div className="v5-batt v5-rv" id="v5-ai">
              <div className="v5-batt__say">
                <span className="v5-eb">
                  <Spark /> {r.batteryKwh ? 'Your battery' : 'Our recommended battery'}
                </span>
                <h3>{batChoice.batteryName ?? `${batE.batteryKwh} kWh battery`}</h3>
                <p>
                  Sized for you: on an average day it is used about <b>{capPct(batE.batteryUse)}%</b> of its capacity. Big enough to carry your daytime sun into the evening, without paying for storage that sits empty.
                </p>
                <dl className="v5-batt__facts">
                  <div>
                    <dt>Saves a year</dt>
                    <dd>about {gbpRound(batE.saving, 10)}</dd>
                  </div>
                  {!r.batteryKwh && (
                    <div>
                      <dt>More than solar alone</dt>
                      <dd>+{gbpRound(Math.max(0, batE.saving - r.saving), 10)}</dd>
                    </div>
                  )}
                  <div>
                    <dt>Your solar used at home</dt>
                    <dd>{Math.round(batE.selfPct * 100)}%</dd>
                  </div>
                </dl>
                {!r.batteryKwh && recBat && (
                  <button type="button" className="btn btn-solar" onClick={() => choose(recBat)}>
                    Add this battery to my estimate
                  </button>
                )}
              </div>
              {smart && (
                <div className="v5-aibox">
                  <span className="v5-ai v5-ai--big">AI</span>
                  <h3>With AI battery control: about {gbpRound(smart.saving, 10)} a year</h3>
                  <p>
                    The battery’s smart control reads tomorrow’s weather forecast and your tariff’s prices. It buys cheap electricity overnight, keeps what your home will need, and sells what is left when export prices are highest.
                  </p>
                  <ul>
                    <li>
                      <b>+{gbpRound(Math.max(0, smart.saving - batE.saving), 10)}</b> a year on top of the battery alone
                    </li>
                    {smart.paybackYears > 0 && smart.paybackYears <= 25 && (
                      <li>
                        Pays for itself in about <b>{yrs(smart.paybackYears)} years</b>
                      </li>
                    )}
                  </ul>
                  <p className="v5-aibox__fine">
                    Our estimate, worked out hour by hour {ownTariff ? 'on the tariff you entered' : `on a smart tariff: cheap electricity at ${smartTariff.pence}p from ${hourName(smartTariff.start)} to ${hourName(smartTariff.start + smartTariff.hours)}`}
                    {settings.smartExportHours > 0 ? `, and ${settings.smartExportPence}p for exports from ${hourName(settings.smartExportStart)} to ${hourName(settings.smartExportStart + settings.smartExportHours)}` : ''}. Tariffs change, and what you save depends on yours. We help you choose one.
                  </p>
                  <AiWorkings without={smart.workings.without} withAi={smart.workings.with} billNow={r.billNow} labels={[ownTariff ? 'Battery, no AI' : 'Battery, no AI, your tariff', 'With AI, smart tariff']} dark />
                </div>
              )}
            </div>
          )}
        </div>
      </section>

      {/* 3. The systems, our recommendation in the middle. */}
      <section className="v5-sec v5-alt" id="v5-systems" aria-labelledby="v5-sys">
        <div className="wrap">
          <span className="v5-eb v5-rv">
            <Spark /> {shown.length > 1 ? 'Your options' : 'Your system'}
          </span>
          <h2 id="v5-sys" className="v5-rv">
            {shown.length > 1 ? `${shown.length === 3 ? 'Three' : 'Two'} systems, all sized for your roof.` : `Your ${r.panels}-panel system.`}
          </h2>
          <p className="v5-lead v5-rv">{shown.length > 1 ? `The same ${r.panels} panels on each. The difference is the battery, which lets you use your daytime sun in the evening.` : 'Sized from your answers. Your free survey confirms it.'}</p>
          <div className={`v5-systems n${shown.length}`}>
            {shown.map((c) => {
              const rec = c.pick && shown.length > 1;
              const on = c.key === chosen;
              return (
                <article key={c.key} className={`v5-sys v5-rv${rec ? ' rec' : ''}`} aria-label={rec ? `${c.title}, our recommended system` : c.title}>
                  {rec && (
                    <div className="v5-rtag">
                      <Spark /> Our recommended system
                    </div>
                  )}
                  <div className="v5-sys__in">
                    {art(c)}
                    <div className="v5-sys__body">
                      <div className="v5-sys__head">
                        <h3>{c.title}</h3>
                        {on && shown.length > 1 && <span className="v5-tag">Showing above</span>}
                      </div>
                      {rec && <p className="v5-why">{c.battery ? `The right size for you: used about ${capPct(c.e.batteryUse)}% of its capacity on an average day.` : `Pays for itself soonest of the ${shown.length}.`}</p>}
                      <ul className="v5-kit">
                        {kit(c).map((k) => (
                          <li key={k}>{k}</li>
                        ))}
                      </ul>
                      <div className="v5-money">
                        <span className="v5-k">Saves a year</span>
                        <b className="save">about {gbpRound(c.e.saving, 10)}</b>
                        <span className="sub">
                          {c.e.net25 > 0 ? `${gbpRound(c.e.net25, 100)} ahead after 25 years · ` : ''}
                          {Math.round(c.e.selfPct * 100)}% of your solar used {home ? 'at home' : 'on site'}
                        </span>
                      </div>
                      <div className="v5-price">
                        <span className="v5-k">Fitted price</span>
                        <b>{gbpRound(c.e.cost)}</b>
                        <span className="sub">
                          {gbpRound(c.e.costLow)} to {gbpRound(c.e.costHigh)} until surveyed · {home ? '0% VAT' : 'plus VAT'}
                        </span>
                      </div>
                      {c.battery && c.e.smart && (
                        <p className="v5-sys__ai">
                          <i className="v5-ai">AI</i> With AI battery control about <b>{gbpRound(c.e.smart.saving, 10)}</b> a year
                        </p>
                      )}
                      {c.e.paybackYears > 0 && (
                        <p className="v5-pay">
                          Pays for itself in about <b>{yrs(c.e.paybackYears)} years</b>
                        </p>
                      )}
                      <button type="button" className={`btn ${rec || shown.length === 1 ? 'btn-solar' : 'v5-line'} v5-w`} onClick={() => explain(c)}>
                        Choose this system
                      </button>
                      <button type="button" className="est-link v5-sml" onClick={() => explain(c, 'v5-included')}>
                        See what’s included
                      </button>
                      <button type="button" className="est-link v5-sml" onClick={() => { choose(c); openQuote(); }}>
                        Email me this quote
                      </button>
                      {!on && shown.length > 1 && (
                        <button type="button" className="est-link v5-sml" onClick={() => { choose(c); document.getElementById('v5-save')?.scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'center' }); }}>
                          Show this one in my figures
                        </button>
                      )}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
          <p className="v5-note v5-rv">
            All prices fitted{home ? ', 0% VAT' : ', plus VAT'}{scaffold ? ', scaffolding included' : ''}. Your free survey fixes the price in writing.
          </p>
        </div>
      </section>

      {explainChoice && (
        <SystemExplained
          key={explainChoice.key}
          c={explainChoice}
          art={art(explainChoice)}
          included={includedFor(explainChoice)}
          scaffold={scaffold}
          home={home}
          settings={settings}
          assumptions={assumptions}
          onBook={() => bookThis(explainChoice)}
          onEmail={() => { choose(explainChoice); openQuote(); }}
          onAdjust={() => document.getElementById('v5-work')?.scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'start' })}
          onClose={() => { setExplainKey(null); document.getElementById('v5-systems')?.scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'start' }); }}
        />
      )}

      {/* 4. The roof as we measured it. */}
      {roofHit && (
        <section className="v5-sec" aria-labelledby="v5-roof">
          <div className="wrap">
            <span className="v5-eb v5-rv">
              <Spark /> Your roof, measured
            </span>
            <h2 id="v5-roof" className="v5-rv">
              {roofPlanes.length > 1 ? `We found ${roofPlanes.length} roof planes.` : roofHit.roof.segments > 1 ? `We found ${roofHit.roof.segments} roof planes.` : 'We measured your roof.'}
            </h2>
            <p className="v5-lead v5-rv">From aerial height data and satellite pictures we work out each plane’s pitch, direction and size, find anything on the roof, keep panels clear of the edges and of every object, and leave shaded spots empty.</p>
            {roofPlanes.length > 0 && (
              <div className="v5-planes">
                {roofPlanes.map((p, i) => (
                  <div key={i} className={`v5-plane v5-rv${p.panels > 0 ? ' used' : ''}`} style={{ transitionDelay: `${i * 80}ms` }}>
                    <div className="v5-plane__id">
                      <i>{planeLetter(i)}</i>
                      <b>Faces {compassWord(p.bearing)}</b>
                    </div>
                    <dl>
                      <dt>Pitch</dt>
                      <dd>{p.pitch}°</dd>
                      <dt>Direction</dt>
                      <dd>{p.bearing}°</dd>
                      <dt>Area</dt>
                      <dd>{p.areaM2} m²</dd>
                    </dl>
                    <span className="v5-plane__use">{p.panels > 0 ? `${p.panels} panel${p.panels === 1 ? '' : 's'} fit here` : p.usable ? 'Usable, not needed for this size' : p.pitch < 10 ? 'Flat roof: not used here' : 'Not used: too little sun'}</span>
                  </div>
                ))}
              </div>
            )}
            {(roofObjects.length > 0 || map?.storeys) && (
              <div className="v5-objs v5-rv">
                {roofObjects.map((o, i) => (
                  <span key={i}>
                    <b>{OBJECT_NAMES[o.kind] ?? o.kind}</b>
                    {o.ai === 'found' ? ' · found by AI' : ''}
                    {o.heightM > 0 ? ` · stands ${o.heightM.toFixed(1)} m proud` : ''} · kept clear
                  </span>
                ))}
                {map?.review ? (
                  <span className="v5-objs__ai">
                    <i className="v5-ai">AI</i> <b>Checked by AI</b>
                    {[map.review.material ? MATERIAL_NAMES[map.review.material] : null, map.review.confirmed ? `${map.review.confirmed} confirmed` : null, map.review.added ? `${map.review.added} more found` : null].filter(Boolean).map((t) => ` · ${t}`).join('')}
                  </span>
                ) : null}
                {map?.storeys ? (
                  <span className="v5-objs__h">
                    <b>{map.storeys === 1 ? 'Single storey' : `${map.storeys} storeys`}</b>
                    {map.eaveM ? ` · eaves about ${map.eaveM.toFixed(1)} m up` : ''}
                  </span>
                ) : null}
              </div>
            )}
            <div className="v5-facts v5-rv">
              <div>
                <span className="v5-k">Main plane faces</span>
                <b>{cap(compassWord(roofHit.roof.bearing))}</b>
              </div>
              <div>
                <span className="v5-k">Pitch</span>
                <b>{roofHit.roof.angle}°</b>
              </div>
              <div>
                <span className="v5-k">Main plane area</span>
                <b>{roofHit.roof.areaM2} m²</b>
              </div>
              <div>
                <span className="v5-k">Room for</span>
                <b>{roofHit.roof.maxPanels} panels</b>
              </div>
              <div>
                <span className="v5-k">Shade</span>
                <b>{roofHit.roof.shade === 'none' ? 'Little' : roofHit.roof.shade === 'some' ? 'Some' : 'Quite a lot'}</b>
              </div>
              <div>
                <span className="v5-k">Each kWp makes</span>
                <b>{num(yieldAfterShade)} kWh a year</b>
              </div>
            </div>
            <div className="v5-method v5-rv">
              <div>
                <i>01</i>
                <b>Boundary</b>
                <span>Your building’s outline, so a neighbour’s roof is never counted.</span>
              </div>
              <div>
                <i>02</i>
                <b>Planes</b>
                <span>Every slope found from the heights, with its pitch and direction.</span>
              </div>
              <div>
                <i>03</i>
                <b>Clearances</b>
                <span>Panels kept back from the edges and from anything standing off the roof.</span>
              </div>
              <div>
                <i>04</i>
                <b>Sun</b>
                <span>Yearly sunshine on each spot, so shaded corners stay empty.</span>
              </div>
            </div>
            {roofHit.imageryDate && <p className="v5-note v5-rv">Satellite picture from {roofHit.imageryDate}.</p>}
          </div>
        </section>
      )}

      {/* 4b. The house in 3D, from the same measurements. */}
      {map && roofHit && has3d && (
        <section className="v5-sec v5-dark" aria-labelledby="v5-3d" ref={sec3d}>
          <div className="wrap">
            <span className="v5-eb v5-rv">
              <Spark /> Your home in 3D
            </span>
            <h2 id="v5-3d" className="v5-rv">
              See exactly where it goes.
            </h2>
            <div className="v5-three">
              <div className="v5-stage v5-stage--3d v5-rv">
                <div className="v5-tabs" role="group" aria-label="3D view">
                  {([['built', 'As built'], ['planes', 'Roof planes']] as const).map(([k, label]) => (
                    <button key={k} type="button" aria-pressed={view3d === k} onClick={() => setView3d(k)}>
                      {label}
                    </button>
                  ))}
                </div>
                {show3d ? <House3D map={map} panels={r.panels} planesView={view3d === 'planes'} className="v5-h3d" /> : <div className="h3d v5-h3d" />}
              </div>
              <div className="v5-rv">
                <p className="v5-lead">Drag to turn your home. Switch to roof planes to see how each slope is used and what we keep clear.</p>
                <ul className="v5-legend">
                  <li><i style={{ background: '#F8BC1E' }} />Planes with panels</li>
                  <li><i style={{ background: '#A69F8E' }} />Planes we leave empty</li>
                  <li><i style={{ background: '#8a5a44' }} />Chimneys and other objects, kept clear</li>
                  {linesLabel ? <li><i style={{ background: 'linear-gradient(#F8BC1E 0 40%, #211f18 40% 60%, #A69F8E 60%)' }} />{linesLabel}, where the planes meet</li> : null}
                  {map.outline?.length ? <li><i style={{ background: '#f8bc1e', height: 4 }} />Your property’s boundary</li> : null}
                  {map.neighbours?.length ? <li><i style={{ background: '#9a948a' }} />The {map.neighbours.length > 1 ? 'houses' : 'house'} joined on to yours</li> : null}
                  <li><i style={{ background: '#1b2230' }} />{r.panels} panels, {r.kwp.toFixed(2)} kWp</li>
                </ul>
                <p className="v5-note" style={{ textAlign: 'left' }}>For illustration only: a model from aerial height data and pictures, not a design. Your survey confirms every measurement.</p>
              </div>
            </div>
          </div>
        </section>
      )}

      {/* 5. The working, and everything that can be changed. */}
      <section className="v5-sec v5-work" aria-labelledby="v5-work">
        <div className="wrap">
          <span className="v5-eb v5-rv">
            <Spark /> How we worked it out
          </span>
          <h2 id="v5-work" className="v5-rv">
            The working, and what you can change.
          </h2>
          <div className="v5-workgrid">
            <div className="est-card est-pad est-chartcard v5-rv">
              <h3>What it makes, month by month</h3>
              <svg className="est-chart" viewBox="0 0 320 130" role="img" aria-label="Solar generation by month in kilowatt hours">
                {[0, 0.5, 1].map((t) => (
                  <g key={t}>
                    <line x1="28" x2="316" y1={100 - t * 84} y2={100 - t * 84} stroke="currentColor" opacity=".12" />
                    <text x="24" y={103 - t * 84} textAnchor="end" fontSize="8" fill="currentColor" opacity=".6">
                      {num(max * t)}
                    </text>
                  </g>
                ))}
                {r.monthly.map((m, i) => {
                  const h = (m / max) * 84;
                  return (
                    <g key={i}>
                      <title>{`${MONTH_NAMES[i]}: ${num(m)} kWh`}</title>
                      <rect className="v5-mbar" style={{ animationDelay: `${i * 50}ms` }} x={32 + i * 24} y={100 - h} width="17" height={h} fill="var(--solar)" />
                      <text x={40.5 + i * 24} y="114" textAnchor="middle" fontSize="9" fill="currentColor" opacity=".7">
                        {MONTHS[i]}
                      </text>
                    </g>
                  );
                })}
              </svg>
              <p className="est-note">
                {num(r.generation)} kWh a year: {num(r.selfUsed)} used {home ? 'at home' : 'on site'}, {num(r.exported)} exported. {source === 'pvgis' ? `Satellite weather data${town ? ` for ${town}` : ''}, for your roof’s direction and pitch.` : 'Typical South Wales sunshine for your roof.'}
              </p>
              {withBattery && !home && (
                <div className="est-battery">
                  <b>With a {withBattery.batteryKwh} kWh battery</b>
                  <span>
                    you would use about {Math.round(withBattery.selfPct * 100)}% of your solar (instead of {Math.round(r.selfPct * 100)}%) and save about {gbp(withBattery.saving)} a year, for {gbpRound(withBattery.cost - r.cost, 100)} more.
                  </span>
                  <button type="button" className="est-link" onClick={() => controls.setBattery(true)}>
                    Add a battery to my estimate
                  </button>
                </div>
              )}
            </div>
            <div className="est-card est-pad est-adjust v5-rv">
              <h3>Change something</h3>
              <div className="est-adj__g">
                <span className="est-adj__lab">Add to your system</span>
                <div className="est-tog3" role="group" aria-label="Add to your system">
                  {([['Battery', controls.battery, controls.setBattery], ['Electric car', controls.ev, controls.setEv], ['Heat pump', controls.heatpump, controls.setHeatpump]] as const).map(([label, on, set]) => (
                    <button key={label} type="button" className={on ? 'on' : ''} aria-pressed={on} onClick={() => set(!on)}>
                      {label}
                    </button>
                  ))}
                </div>
                {upsell.some((u) => !u.on && u.delta >= 1) && (
                  <p className="est-note">
                    {upsell
                      .filter((u) => !u.on && u.delta >= 1)
                      .map((u, i) => `${i ? u.label.toLowerCase() : u.label} adds about ${gbp(u.delta)} a year to your saving`)
                      .join('; ')}
                    .
                  </p>
                )}
              </div>
              <div className="est-adj__g">
                <span className="est-adj__lab">Shade on the roof</span>
                <div className="est-tog3 seg" role="group" aria-label="Shade">
                  {([['none', 'None'], ['some', 'Some'], ['lots', 'Lots']] as const).map(([sh, label]) => (
                    <button key={sh} type="button" className={controls.shade === sh ? 'on' : ''} aria-pressed={controls.shade === sh} onClick={() => controls.setShade(sh)}>
                      {label}
                    </button>
                  ))}
                </div>
              </div>
              <div className="est-adj__g">
                <span className="est-adj__lab">{home ? 'Who is home in the day' : 'When you are open'}</span>
                <div className="est-tog3 seg" role="group" aria-label={home ? 'Who is home in the day' : 'When you are open'}>
                  {(home ? ([['out', 'Out all day'], ['some', 'Some days'], ['home', 'Home all day']] as const) : (BUSINESS_HOURS.map((h) => [h.key, h.short]) as [Daytime, string][])).map(([d, label]) => (
                    <button key={d} type="button" className={controls.daytime === d ? 'on' : ''} aria-pressed={controls.daytime === d} onClick={() => controls.setDaytime(d)}>
                      {label}
                    </button>
                  ))}
                </div>
              </div>
              {home && (r.phaseCapped || r.kwp >= 7 || controls.phase !== 'unknown') && (
                <div className="est-adj__g">
                  <span className="est-adj__lab">Do you know if you have a three-phase supply?</span>
                  <div className="est-tog3 seg" role="group" aria-label="Electricity supply">
                    {([['unknown', 'Not sure'], ['single', 'Single phase'], ['three', 'Three phase']] as const).map(([k, label]) => (
                      <button key={k} type="button" className={controls.phase === k ? 'on' : ''} aria-pressed={controls.phase === k} onClick={() => controls.setPhase(k)}>
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              <div className="est-adj__g">
                <span className="est-adj__lab">Electricity prices</span>
                <div className="est-steppers">
                  <Stepper label="You pay" value={rates.imp} onChange={(n) => setRates({ ...rates, imp: n })} />
                  <Stepper label="You export at" value={rates.exp} onChange={(n) => setRates({ ...rates, exp: n })} />
                </div>
                <details className="est-adv" open={ownTariff}>
                  <summary>Advanced: enter your tariff</summary>
                  <p className="est-note">From your bill or your supplier’s app. We work your figures out hour by hour on it, battery included.</p>
                  <div className="est-tog3 seg" role="group" aria-label="Your tariff">
                    <button type="button" className={!ownTariff ? 'on' : ''} aria-pressed={!ownTariff} onClick={() => controls.setOffPeak(null)}>
                      One price all day
                    </button>
                    <button type="button" className={ownTariff ? 'on' : ''} aria-pressed={ownTariff} onClick={() => controls.setOffPeak(controls.offPeak ?? { pence: settings.smartOffPeakPence, start: settings.smartOffPeakStart, hours: settings.smartOffPeakHours || 6 })}>
                      Cheaper hours overnight
                    </button>
                  </div>
                  <div className="est-steppers">
                    {controls.offPeak && (
                      <>
                        <Stepper label="Cheap rate" value={controls.offPeak.pence} min={0} onChange={(n) => controls.setOffPeak({ ...controls.offPeak!, pence: n })} />
                        <Stepper label="Cheap hours start" value={controls.offPeak.start} min={-Infinity} show={hourName} onChange={(n) => controls.setOffPeak({ ...controls.offPeak!, start: ((Math.round(n) % 24) + 24) % 24 })} />
                        <Stepper label="Cheap hours last" value={controls.offPeak.hours} min={1} max={12} show={(n) => `${n} hours`} onChange={(n) => controls.setOffPeak({ ...controls.offPeak!, hours: Math.round(n) })} />
                      </>
                    )}
                    <Stepper label="Standing charge a day" value={controls.standing} min={0} step={1} onChange={controls.setStanding} />
                  </div>
                  {controls.offPeak && <p className="est-note">“You pay” above is then your daytime rate.</p>}
                </details>
              </div>
              {r.gridRoute && <p className="est-note">{r.gridRoute === 'G99' ? 'We handle the grid application for you: your network operator approves a system this size before it goes in (a G99 application).' : 'We handle the grid application for you: this size just needs your network operator told after the install (a G98 notification).'}</p>}
              {note && <p className="est-note">{note}</p>}
            </div>
          </div>
          <details className="assumptions v5-rv">
            <summary>What’s behind the numbers</summary>
            <ul>
              <li>Yield: {num(inputs.yieldKwhPerKwp)} kWh per kWp a year for your postcode, roof direction and pitch ({source === 'pvgis' ? 'EU PVGIS data' : 'typical South Wales figure'}), less shading of {inputs.shade === 'none' ? '0' : inputs.shade === 'some' ? '10' : '22'}%.</li>
              <li>Electricity price {settings.importPence}p per kWh; export payment {settings.exportPence}p per kWh (Smart Export Guarantee rates vary from about 4p to 15p).</li>
              <li>You use about {Math.round(r.selfPct * 100)}% of the solar yourself{r.batteryKwh ? `, with the battery` : ''}{inputs.ev ? ', with an electric car' : ''}{inputs.heatpump ? ', with a heat pump' : ''}. We work this out hour by hour through a dull, an average and a bright day in every month, from how a home like yours uses electricity through the day.</li>
              {batE && <li>Battery: we recommend the size used closest to {settings.batteryTargetPct}% of its capacity on an average day. {r.batteryKwh ? 'Yours' : 'Ours'} is used about {capPct(batE.batteryUse)}%. We allow for 90% of it being usable and about 10% lost charging and discharging.</li>}
              {smart && <li>AI battery control: the battery charges in the cheap hours only as far as the forecast sun will not cover (or fully when that pays), and sells what the house will not need in the export peak. Real results depend on your tariff, the weather and how you use electricity.</li>}
              {ownTariff && controls.offPeak && <li>Your tariff: {rates.imp}p by day, {controls.offPeak.pence}p from {hourName(controls.offPeak.start)} to {hourName(controls.offPeak.start + controls.offPeak.hours)}, standing charge {controls.standing}p a day.</li>}
              <li>{r.pricing === 'costModel' ? `Priced for ${r.panels} panels with ${r.inverter ?? 'a GoodWe hybrid inverter'}${r.batteryKwh ? ' and a battery' : ''}, including scaffolding, fitting, electrical work, the grid application and MCS certificate.` : r.packageName ? `Priced from our ${r.packageName} package for ${r.panels} panels${r.batteryKwh ? ', with its battery' : ''}.` : `${home ? 'Home' : 'Business'} price £${(home ? settings.homeFixed : settings.businessFixed).toLocaleString('en-GB')} fixed plus £${(home ? settings.homePerKwp : settings.businessPerKwp).toLocaleString('en-GB')} per kWp installed${r.batteryKwh ? `, plus £${(settings.batteryPerKwh * settings.batteryKwh).toLocaleString('en-GB')} for the battery` : ''}.`} Savings are shown ±12%. The survey sets the real price.</li>
              <li>25-year figure: panels lose {settings.degradationPct}% a year and electricity prices are assumed {settings.priceRisePct ? `to rise ${settings.priceRisePct}% a year` : 'not to rise (today’s prices, a cautious view)'}.</li>
              <li>CO₂: about {r.co2Tonnes.toFixed(1)} tonnes a year, at {settings.co2PerKwh} kg per kWh.</li>
            </ul>
          </details>
        </div>
      </section>

      {/* 6. Who we are, and what happens next. */}
      <section className="v5-sec" aria-labelledby="v5-trust">
        <div className="wrap">
          <span className="v5-eb v5-rv">
            <Spark /> Why Heliaxis
          </span>
          <h2 id="v5-trust" className="v5-rv">
            Accredited, local, and you can check us.
          </h2>
          <div className="v5-trust">
            <div className="v5-rv">
              {settings.scheme.on && (
                <div className="v5-scheme">
                  {settings.scheme.logoUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={settings.scheme.logoUrl} alt={`${settings.scheme.name} logo`} height={48} loading="lazy" />
                  ) : (
                    <SchemeBadge name={settings.scheme.name || 'Warm Homes Loan Scheme'} />
                  )}
                  <p>
                    {settings.scheme.wording}
                    {settings.scheme.link && (
                      <>
                        {' '}
                        <a href={settings.scheme.link} target="_blank" rel="noopener noreferrer">
                          About the scheme
                        </a>
                      </>
                    )}
                  </p>
                </div>
              )}
              {accreditations.length > 0 && (
                <div className="v5-verify">
                  {accreditations.map((a) =>
                    a.url ? (
                      <a key={a.name} href={a.url} target="_blank" rel="noopener noreferrer" aria-label={`${a.name} ${a.number}: check the register`}>
                        {a.name} <span>{a.number}</span>
                      </a>
                    ) : (
                      <span key={a.name} className="v5-verify__plain">
                        {a.name} <span>{a.number}</span>
                      </span>
                    ),
                  )}
                </div>
              )}
              {settings.reviews.on && (
                <p className="v5-reviews">
                  <BrandIcon k="star" size={18} />{' '}
                  {settings.reviews.url ? (
                    <a href={settings.reviews.url} target="_blank" rel="noopener noreferrer">
                      {settings.reviews.rating.toFixed(1)} from {settings.reviews.count.toLocaleString('en-GB')} reviews on {settings.reviews.source}
                    </a>
                  ) : (
                    `${settings.reviews.rating.toFixed(1)} from ${settings.reviews.count.toLocaleString('en-GB')} reviews on ${settings.reviews.source}`
                  )}
                </p>
              )}
              <ul className="v5-assure">
                {included.map((x) => (
                  <li key={x}>{x}</li>
                ))}
              </ul>
            </div>
            <ol className="v5-steps v5-rv" aria-label="What happens next">
              <li>
                <i>01</i>
                <p>
                  <b>Free survey</b>
                  <span>We check your roof, shading and electrics.</span>
                </p>
              </li>
              <li>
                <i>02</i>
                <p>
                  <b>Fixed price in writing</b>
                  <span>Your design and final price, with no obligation.</span>
                </p>
              </li>
              <li>
                <i>03</i>
                <p>
                  <b>Grid application</b>
                  <span>We {r.gridRoute === 'G98' ? 'notify' : 'apply to'} your network operator for you.</span>
                </p>
              </li>
              <li>
                <i>04</i>
                <p>
                  <b>Installation</b>
                  <span>Fitted, then your MCS certificate and handover pack.</span>
                </p>
              </li>
            </ol>
          </div>
        </div>
      </section>

      {/* 7. One last push: book, or have it sent. */}
      <section className="v5-final v5-dark" aria-labelledby="v5-final">
        <div className="wrap v5-final__in">
          <div className="v5-rv">
            <span className="v5-eb">
              <Spark /> Next step
            </span>
            <h2 id="v5-final">Start saving about {gbpRound(r.saving, 10)} a year.</h2>
            <p>Book your free survey and we will fix your price in writing. Or have this estimate sent to you as a PDF to think it over.</p>
            <div className="v5-acts">
              {requested ? (
                <span className="v5-done" role="status">
                  Survey request received. We’ll be in touch soon.
                </span>
              ) : (
                <button type="button" className="btn btn-solar" onClick={bookSurvey}>
                  Book my free survey
                </button>
              )}
              <a className="btn v5-ghost" href={PHONE_HREF} onClick={() => track('est_call_click', { from: 'final' })}>
                Call {PHONE}
              </a>
              <a className="btn v5-ghost" href={whatsappHref('Hi Heliaxis, I have just used your solar estimator.')} target="_blank" rel="noopener noreferrer" onClick={() => track('est_whatsapp_click', { from: 'final' })}>
                WhatsApp us
              </a>
            </div>
          </div>
          <div className="est-card est-pad est-quotecard v5-rv" id="est-quote" ref={captureRef}>
            <h3>Send me my full quote</h3>
            <p className="est-sub">A PDF of {chosenChoice && shown.length > 1 ? `the ${chosenChoice.title.toLowerCase()} system` : 'this estimate'} with what is included and what happens next, by email, WhatsApp or both.</p>
            <QuoteCapture buildPayload={quotePayload} onDone={setQuoteDone} onBook={bookSurvey} done={quoteDone} pixelData={{ currency: 'GBP', value: Math.round(r.cost), kwp: Number(r.kwp.toFixed(2)), battery: r.batteryKwh > 0 }} />
          </div>
        </div>
        <p className="wrap v5-disc">This is an estimate, not a quote. Your free survey checks your roof, shading, electrics and meter, and gives exact figures. Heliaxis is an MCS-certified installer in South Wales.</p>
      </section>

      <StickyBar onQuote={openQuote} hidden={!!quoteDone} />
      <QuoteModal open={exitOpen} onClose={() => setExitOpen(false)}>
        <h3 className="est-qmodal__h">Want this sent to you?</h3>
        <p className="est-sub">We’ll email your estimate as a PDF.</p>
        <QuoteCapture buildPayload={quotePayload} onDone={setQuoteDone} onBook={bookSurvey} done={quoteDone} pixelData={{ currency: 'GBP', value: Math.round(r.cost), kwp: Number(r.kwp.toFixed(2)), battery: r.batteryKwh > 0 }} />
      </QuoteModal>
    </div>
  );
}
