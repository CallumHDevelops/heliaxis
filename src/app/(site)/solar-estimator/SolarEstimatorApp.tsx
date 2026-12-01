'use client';

import { useEffect, useRef, useState } from 'react';
import {
  BUSINESS_HOURS,
  DIRECTIONS,
  PITCHES,
  estimate,
  fallbackYield,
  type Daytime,
  type DirectionKey,
  type EstimatorSettings,
  type Inputs,
  type PitchKey,
  type Shade,
  type Who,
} from '@/lib/estimator/calc';
import { compassWord } from '@/lib/estimator/roof';
import { TalkLine } from './QuoteParts';
import { TrustBar } from './TrustBar';
import { track } from '@/lib/estimator/analytics';
import type { OffPeak } from '@/lib/estimator/energy';
import { Result } from './ResultsV5';
import { SolarMap, type RoofHit } from './RoofMap';

const gbp = (n: number) => '£' + Math.round(n).toLocaleString('en-GB');
const num = (n: number) => Math.round(n).toLocaleString('en-GB');
const PC = /^[A-Z]{1,2}\d[A-Z\d]?\s?\d[A-Z]{2}$/i;

type Yield = { kwhPerKwp: number; monthly: number[] | null; town: string; source: 'pvgis' | 'fallback' } | null;
const SHORT_DIR: Record<string, string> = { south: 'South', se_sw: 'SE or SW', east_west: 'East or west', ne_nw: 'NE or NW', north: 'North' };
const STEPS = ['Where', 'Roof', 'Shade', 'Usage', 'Daytime', 'Extras'] as const;

function Opt({ on, onClick, title, sub, icon }: { on: boolean; onClick: () => void; title: string; sub?: string; icon?: React.ReactNode }) {
  return (
    <button type="button" className={`est-opt${on ? ' on' : ''}`} aria-pressed={on} onClick={onClick}>
      {icon && <span className="est-opt__i">{icon}</span>}
      <b>{title}</b>
      {sub && <small>{sub}</small>}
    </button>
  );
}

/** A little roof drawing: the pitch as an angle, the direction as an arrow, so the choice is easy to picture. */
function RoofIcon({ angle }: { angle: number }) {
  const h = 6 + angle * 0.32;
  return (
    <svg viewBox="0 0 40 28" width="40" height="28" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={`M3 24 L20 ${24 - h} L37 24`} />
      <path d="M7 24 V26 H33 V24" />
    </svg>
  );
}
const Compass = ({ deg }: { deg: number }) => (
  <svg viewBox="0 0 28 28" width="28" height="28" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <circle cx="14" cy="14" r="11" opacity=".35" />
    <g transform={`rotate(${180 - deg} 14 14)`}>
      <path d="M14 5 L18 15 H10 Z" fill="currentColor" />
    </g>
  </svg>
);

export function SolarEstimatorApp({ settings, roofLookup = false, addressPicker = false }: { settings: EstimatorSettings; roofLookup?: boolean; addressPicker?: boolean }) {
  // With ?debug on the page address: the roof lookup's raw answer, to copy and send (never shown otherwise).
  const [debugText, setDebugText] = useState('');
  const [step, setStep] = useState(0);
  const [done, setDone] = useState(false);
  // Between the last question and the results: a short "building your estimate" moment.
  const [building, setBuilding] = useState(false);
  // Which way the last change of question went, so the next one slides in from the right side.
  const [dirn, setDirn] = useState<'fwd' | 'back'>('fwd');
  const [who, setWho] = useState<Who>('home');
  const [postcode, setPostcode] = useState('');
  const [dir, setDir] = useState<DirectionKey>('se_sw');
  const [pitch, setPitch] = useState<PitchKey>('typical');
  const [shade, setShade] = useState<Shade>('none');
  const [kind, setKind] = useState<'bill' | 'kwh'>('bill');
  const [bill, setBill] = useState(120);
  const [kwh, setKwh] = useState(3800);
  const [daytime, setDaytime] = useState<Daytime>('some');
  const [battery, setBattery] = useState(false);
  const [batteryKwh, setBatteryKwh] = useState(settings.batteries.find((b) => b.active)?.kwh ?? settings.batteryKwh);
  // Their supply: single phase unless they say three ('unknown' counts as single).
  const [phase, setPhase] = useState<'unknown' | 'single' | 'three'>('unknown');
  const [sizeMode, setSizeMode] = useState<'usage' | 'roof'>('usage');
  // The visitor's own panel count from the − and + on the results (0: our suggested size).
  const [panelsOwn, setPanelsOwn] = useState(0);
  const [ev, setEv] = useState(false);
  // The advanced tariff option on the results: a cheap overnight rate (null: a single rate) and their standing charge.
  const [offPeak, setOffPeak] = useState<OffPeak | null>(null);
  const [standing, setStanding] = useState<number | null>(null);
  const [heatpump, setHeatpump] = useState(false);
  const [house, setHouse] = useState('');
  // The address picker: what they have typed, the suggestions for it, and the property they chose.
  const [query, setQuery] = useState('');
  const [sugs, setSugs] = useState<{ id: string; address: string }[]>([]);
  const [pickedId, setPickedId] = useState('');
  const [typed, setTyped] = useState(false);
  const [rates, setRates] = useState({ imp: settings.importPence, exp: settings.exportPence });
  const [roofHit, setRoofHit] = useState<RoofHit | null>(null);
  // 'ask': we found a roof, the visitor has not said yet; 'yes': use it; 'no': they will answer the questions.
  const [roofChoice, setRoofChoice] = useState<'ask' | 'yes' | 'no'>('no');
  const [looking, setLooking] = useState(false);
  // The lookup has an answer: the loading sparks finish before the screen changes.
  const [lookDone, setLookDone] = useState(false);
  // The address we know for the survey form, so it is not asked again.
  const [knownAddress, setKnownAddress] = useState('');
  // They chose to answer the roof questions themselves instead of giving an address.
  const [skipLookup, setSkipLookup] = useState(false);
  const [lookNote, setLookNote] = useState('');
  const [yieldData, setYieldData] = useState<Yield>(null);
  const [yieldNote, setYieldNote] = useState('');
  const head = useRef<HTMLDivElement>(null);

  // "Add to my quote" further down the page ticks that extra (and the battery's size stays as it was).
  useEffect(() => {
    const onAdd = (e: Event) => {
      const what = (e as CustomEvent<string>).detail;
      if (what === 'battery') setBattery(true);
      else if (what === 'ev') setEv(true);
      else if (what === 'heatpump') setHeatpump(true);
    };
    window.addEventListener('hx-est-add', onAdd);
    return () => window.removeEventListener('hx-est-add', onAdd);
  }, []);

  const pcOk = PC.test(postcode.trim());
  const picker = addressPicker && roofLookup && !skipLookup && !typed;
  useEffect(() => {
    if (!picker || pickedId || query.trim().length < 3) return;
    const ctl = new AbortController();
    const t = setTimeout(() => {
      fetch(`/api/solar/address?q=${encodeURIComponent(query.trim())}`, { signal: ctl.signal })
        .then((r) => r.json())
        .then((d) => setSugs(Array.isArray(d?.suggestions) ? d.suggestions : []))
        .catch(() => undefined);
    }, 250);
    return () => {
      clearTimeout(t);
      ctl.abort();
    };
  }, [picker, pickedId, query]);
  // The roof's yield: asked for when the visitor has given a postcode and roof, and again if they change them.
  useEffect(() => {
    if (!pcOk || step < 2 || roofChoice === 'yes') return;
    const ctl = new AbortController();
    fetch(`/api/solar/yield?pc=${encodeURIComponent(postcode.trim())}&dir=${dir}&pitch=${pitch}`, { signal: ctl.signal })
      .then((r) => r.json())
      .then((d) => {
        if (d && d.kwhPerKwp) setYieldData(d);
        setYieldNote(d?.error ?? '');
      })
      .catch(() => undefined);
    return () => ctl.abort();
  }, [pcOk, postcode, dir, pitch, step >= 2, roofChoice]); // eslint-disable-line react-hooks/exhaustive-deps

  const inputs: Inputs = {
    who,
    yieldKwhPerKwp: roofChoice === 'yes' && roofHit ? roofHit.kwhPerKwp : (yieldData?.kwhPerKwp ?? fallbackYield(dir, pitch)),
    monthlyPerKwp: roofChoice === 'yes' && roofHit ? roofHit.monthly : (yieldData?.monthly ?? null),
    maxPanels: roofChoice === 'yes' && roofHit ? roofHit.roof.maxPanels : undefined,
    sizeMode,
    shade,
    usage: kind === 'bill' ? { kind: 'bill', value: bill } : { kind: 'kwh', value: kwh },
    daytime,
    battery,
    batteryKwh: battery ? batteryKwh : undefined,
    ev,
    heatpump,
    phase,
    panels: panelsOwn || undefined,
    offPeak,
    standingPence: standing ?? undefined,
  };
  const live: EstimatorSettings = { ...settings, importPence: rates.imp, exportPence: rates.exp };
  const r = estimate(inputs, live);
  const withBattery = battery ? null : estimate({ ...inputs, battery: true }, live);

  function go(n: number) {
    setDirn(n < step ? 'back' : 'fwd');
    setStep(n);
    track('est_step', { step: n + 1 });
    toTop();
  }
  /** Back to the top of the page, where the question (or the results) now starts: nothing is left hidden under the header. */
  function toTop() {
    setTimeout(() => window.scrollTo({ top: 0, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }), 20);
  }
  /** A single-choice answer: show it picked, then move on by itself. */
  function pickThen(set: () => void) {
    set();
    setTimeout(() => go(step + 1), 280);
  }
  /** The last question answered: a short build-up, then the results. Quick enough not to feel slow, long enough to land. */
  function showEstimate() {
    track('est_step', { step: STEPS.length + 1 });
    setBuilding(true);
    const quick = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    setTimeout(() => {
      setDone(true);
      setBuilding(false);
      window.scrollTo({ top: 0 });
    }, quick ? 600 : 2300);
  }
  const view = done ? 'result' : step === 0 ? 'start' : 'quiz';
  const needHouse = roofLookup && !skipLookup;
  const canNext = step === 0 ? (picker ? !!pickedId && !looking : pcOk && !looking && (!needHouse || house.trim().length > 0)) : true;

  /** Next from the first question: if they gave a house number, try to find the roof from satellite data first. */
  async function nextFromWhere() {
    setLookNote('');
    setRoofHit(null);
    setRoofChoice('no');
    if (!picker && (!needHouse || !house.trim())) return go(1);
    setLookDone(false);
    setKnownAddress('');
    setLooking(true);
    try {
      // A short minimum, so a quick answer is a smooth change of screen and not a flash.
      const wait = new Promise((r) => setTimeout(r, 1600));
      const debugOn = new URLSearchParams(window.location.search).has('debug');
      const res = await fetch((picker ? `/api/solar/roof?id=${encodeURIComponent(pickedId)}` : `/api/solar/roof?pc=${encodeURIComponent(postcode.trim())}&line=${encodeURIComponent(house.trim())}`) + (debugOn ? '&debug=1' : ''));
      const d = await res.json();
      if (debugOn) setDebugText(JSON.stringify(d));
      await wait;
      const full = String(d?.address ?? '').match(/[A-Z]{1,2}\d[A-Z\d]?\s?\d[A-Z]{2}/i);
      if (full) setPostcode(full[0].toUpperCase());
      if (d?.address) setKnownAddress(String(d.address));
      if (d?.found) {
        setRoofHit({ address: d.address, roof: d.roof, kwhPerKwp: d.kwhPerKwp, monthly: d.monthly, imageryDate: d.imageryDate, map: d.map ?? null });
        setRoofChoice('ask');
      } else if (d?.reason && d.reason !== 'not_configured') {
        const dbg = typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('debug');
        setLookNote(`We could not match your roof from satellite pictures, so a few quick questions instead.${dbg ? ` [${d.reason}: ${d.detail ?? 'no detail'}]` : ''}`);
      }
    } catch {
      // The estimator carries on with the questions.
    }
    // Let the last sparks turn gold before the screen changes.
    setLookDone(true);
    await new Promise((r) => setTimeout(r, 900));
    setLooking(false);
    go(1);
  }

  return (
    <>
      {debugText && <textarea readOnly value={debugText} onFocus={(e) => e.currentTarget.select()} aria-label="Roof lookup debug" style={{ position: 'fixed', left: 8, right: 8, bottom: 8, height: 90, zIndex: 9999, fontSize: 11 }} />}
      {view === 'start' && <section className="est-hero">
        <div className="glow" />
        <div className="wrap">
          <span className="eyebrow">South Wales · Free instant estimate</span>
          <h1>{who === 'business' ? 'See what solar could do for your business.' : 'See what solar could do for your home.'}</h1>
          <p>Answer six quick questions. You’ll get a system size, a price range and your savings, and we’ll send you a full quote as a PDF.</p>
          {who === 'home' && settings.smartOffPeakHours > 0 && (
            <button type="button" className="est-hero__ai" onClick={() => document.getElementById('est-ai-h')?.scrollIntoView({ behavior: 'smooth', block: 'center' })}>
              <i>AI</i> New: see what AI battery technology could save you
            </button>
          )}
          <TrustBar award={settings.award} />
        </div>
      </section>}

      <div className={done ? 'est-v5 est-v5--in' : `wrap est-wrap est-wrap--${view}`} id="estimator" ref={head} data-phase={view}>
        {view === 'quiz' && (
          <p className="est-quizhead">
            <b>Your free solar estimate · {STEPS.length - step === 1 ? 'last question' : `${STEPS.length - step} quick questions left`}</b>
            {knownAddress && <span>{knownAddress}</span>}
          </p>
        )}
        {!done ? (
          <div className="est-card est-wiz">
            {looking && <Finding address={picker ? query : [house, postcode].filter(Boolean).join(', ')} done={lookDone} />}
            {building && <Finding lines={BUILDING} pace={480} address={knownAddress || 'Your estimate is nearly ready.'} done={false} />}
            <div className="est-prog" role="progressbar" aria-valuemin={1} aria-valuemax={STEPS.length} aria-valuenow={step + 1} aria-label={`Question ${step + 1} of ${STEPS.length}`}>
              {STEPS.map((s, i) => (
                <span key={s} className={i < step ? 'done' : i === step ? 'now' : ''}>
                  <i />
                  <em>{s}</em>
                </span>
              ))}
            </div>
            <p className="est-stepof" aria-hidden="true">
              Step {step + 1} of {STEPS.length}
            </p>

            <div className={`est-q est-q--${dirn}`} key={`${step}-${roofChoice}`}>
              {step === 0 && (
                <>
                  <h2>Where is the property?</h2>
                  <p className="est-sub">Your postcode gives us the sunshine for your area.</p>
                  <div className="est-opts two">
                    <Opt on={who === 'home'} onClick={() => { setWho('home'); setDaytime((d) => (['out', 'some', 'home'].includes(d) ? d : 'some')); }} title="A home" sub="House, bungalow, flat with its own roof" />
                    <Opt on={who === 'business'} onClick={() => { setWho('business'); setDaytime((d) => (['office', 'long', 'always', 'evening'].includes(d) ? d : 'office')); }} title="A business" sub="Shop, farm, warehouse, office" />
                  </div>
                  {picker ? (
                    <div className="est-pick">
                      <label className="est-lab" htmlFor="est-find">
                        Your address
                      </label>
                      <input
                        id="est-find"
                        className="est-input"
                        value={query}
                        onChange={(e) => {
                          setQuery(e.target.value);
                          setPickedId('');
                          setSugs([]);
                        }}
                        placeholder="Start typing your house number and postcode"
                        autoComplete="off"
                        data-lpignore="true"
                        data-1p-ignore="true"
                        data-form-type="other"
                        role="combobox"
                        aria-expanded={sugs.length > 0 && !pickedId}
                        aria-controls="est-sugs"
                        onKeyDown={(e) => e.key === 'Enter' && canNext && void nextFromWhere()}
                      />
                      {query.trim().length >= 6 && sugs.length === 0 && !pickedId && (
                        <p className="est-hint">
                          Cannot see it?{' '}
                          <button type="button" className="est-link" onClick={() => setTyped(true)}>
                            Enter your postcode and house number instead
                          </button>
                        </p>
                      )}
                      {sugs.length > 0 && !pickedId && (
                        <ul id="est-sugs" className="est-sugs" role="listbox">
                          {sugs.map((sg) => (
                            <li key={sg.id} role="option" aria-selected="false">
                              <button
                                type="button"
                                onClick={() => {
                                  setPickedId(sg.id);
                                  setQuery(sg.address);
                                  setSugs([]);
                                  const m = sg.address.match(/[A-Z]{1,2}\d[A-Z\d]?\s?\d[A-Z]{2}/i);
                                  if (m) setPostcode(m[0].toUpperCase());
                                }}
                              >
                                {sg.address}
                              </button>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  ) : (
                  <div className={`est-addr${roofLookup && !skipLookup ? '' : ' one'}`}>
                  <div>
                  <label className="est-lab" htmlFor="est-pc">
                    Postcode
                  </label>
                  <input id="est-pc" className="est-input" value={postcode} onChange={(e) => setPostcode(e.target.value.toUpperCase())} placeholder="e.g. NP15 1DG" autoComplete="postal-code" inputMode="text" onKeyDown={(e) => e.key === 'Enter' && canNext && void nextFromWhere()} />
                  </div>
                  {roofLookup && !skipLookup && (
                    <div>
                      <label className="est-lab" htmlFor="est-house">
                        House number or name
                      </label>
                      <input id="est-house" className="est-input" value={house} onChange={(e) => setHouse(e.target.value)} placeholder="e.g. 2 Marine Terrace" autoComplete="address-line1" onKeyDown={(e) => e.key === 'Enter' && canNext && void nextFromWhere()} />
                    </div>
                  )}
                  </div>
                  )}
                  {roofLookup && !skipLookup && <p className="est-hint">We find your roof from satellite pictures, so there is nothing to measure or guess.{' '}<button type="button" className="est-link" onClick={() => setSkipLookup(true)}>I would rather answer a few roof questions</button></p>}
                  {!picker && postcode && !pcOk && <p className="est-hint">Enter a full UK postcode, such as CF10 1AA.</p>}
                </>
              )}
              {step === 1 && roofChoice === 'ask' && roofHit && (
                <>
                  <h2>Is this your home?</h2>
                  <p className="est-sub">{roofHit.address}. We worked out the roof from this picture: nothing to answer.</p>
                  <div className="est-confirm">
                    {roofHit.map && <div className="est-confirm__map"><SolarMap map={roofHit.map} panels={0} address={roofHit.address} plain /></div>}
                  <div className="est-found">
                    <div>
                      <b>Main roof face</b>
                      <span>
                        Faces {compassWord(roofHit.roof.bearing)} · {roofHit.roof.angle}° pitch · about {roofHit.roof.areaM2} m²
                      </span>
                    </div>
                    <div>
                      <b>Room for about {roofHit.roof.maxPanels} panels</b>
                      <span>{roofHit.roof.shade === 'none' ? 'Little shading' : roofHit.roof.shade === 'some' ? 'Some shading' : 'Quite a lot of shading'}{roofHit.imageryDate ? ` · satellite picture from ${roofHit.imageryDate}` : ''}</span>
                    </div>
                  </div>
                  <div className="est-opts two">
                    <Opt on={false} onClick={() => { const r = roofHit.roof; setDir(r.direction); setShade(r.shade); setRoofChoice('yes'); go(3); }} title="Yes, that's my home" sub="Use this roof" />
                    <Opt on={false} onClick={() => setRoofChoice('no')} title="No, wrong building" sub="Answer a few roof questions instead" />
                  </div>
                  </div>
                  <p className="est-hint">Includes solar data from Google. It is a model from aerial pictures, so the survey confirms it.</p>
                </>
              )}
              {step === 1 && roofChoice !== 'ask' && (
                <>
                  {lookNote && <p className="est-hint">{lookNote}</p>}
                  <h2>Which way does your main roof face?</h2>
                  <p className="est-sub">Look at the roof with the most space. Not sure? Pick “Not sure” and we assume a typical house.</p>
                  <div className="est-opts six">
                    {DIRECTIONS.map((d) => (
                      <Opt key={d.key} on={dir === d.key} onClick={() => setDir(d.key)} title={SHORT_DIR[d.key]} icon={<Compass deg={d.aspect} />} />
                    ))}
                    <Opt on={false} onClick={() => { setDir('se_sw'); setPitch('typical'); go(2); }} title="Not sure" icon={<span className="est-q-mark">?</span>} />
                  </div>
                  <h2 className="est-h2">How steep is it?</h2>
                  <div className="est-opts four">
                    {PITCHES.map((p) => (
                      <Opt key={p.key} on={pitch === p.key} onClick={() => setPitch(p.key)} title={p.label} sub={`about ${p.angle}°`} icon={<RoofIcon angle={p.angle} />} />
                    ))}
                  </div>
                </>
              )}
              {step === 2 && (
                <>
                  <h2>Does anything shade the roof?</h2>
                  <p className="est-sub">Trees, a tall building next door, a chimney. Shade cuts how much the panels make.</p>
                  <div className="est-opts three">
                    <Opt on={shade === 'none'} onClick={() => pickThen(() => setShade('none'))} title="Hardly any" sub="Open roof, sun most of the day" />
                    <Opt on={shade === 'some'} onClick={() => pickThen(() => setShade('some'))} title="Some" sub="Shaded for part of the day" />
                    <Opt on={shade === 'lots'} onClick={() => pickThen(() => setShade('lots'))} title="A lot" sub="Shaded for much of the day" />
                  </div>
                </>
              )}
              {step === 3 && (
                <>
                  <h2>How much electricity do you use?</h2>
                  <p className="est-sub">Check a bill. A typical home spends about £90 to £150 a month; if you have it, your yearly kWh is more exact.</p>
                  <div className="est-seg" role="group" aria-label="How to enter usage">
                    <button type="button" className={kind === 'bill' ? 'on' : ''} aria-pressed={kind === 'bill'} onClick={() => setKind('bill')}>
                      Monthly bill
                    </button>
                    <button type="button" className={kind === 'kwh' ? 'on' : ''} aria-pressed={kind === 'kwh'} onClick={() => setKind('kwh')}>
                      Yearly kWh
                    </button>
                  </div>
                  {kind === 'bill' ? (
                    <div className="est-slide">
                      <div className="est-big">
                        {gbp(bill)}
                        <small>/month</small>
                      </div>
                      <input type="range" min={30} max={who === 'home' ? 400 : 3000} step={who === 'home' ? 5 : 25} value={bill} onChange={(e) => setBill(Number(e.target.value))} aria-label="Monthly electricity bill in pounds" />
                    </div>
                  ) : (
                    <div className="est-slide">
                      <div className="est-big">
                        {num(kwh)}
                        <small>kWh/year</small>
                      </div>
                      <input type="range" min={1000} max={who === 'home' ? 15000 : 150000} step={who === 'home' ? 100 : 1000} value={kwh} onChange={(e) => setKwh(Number(e.target.value))} aria-label="Yearly electricity use in kilowatt hours" />
                    </div>
                  )}
                </>
              )}
              {step === 4 && (
                <>
                  {who === 'business' ? (
                    <>
                      <h2>When is your business open?</h2>
                      <p className="est-sub">Solar makes power in daylight, so the more of your electricity you use while the sun is up, the more you save.</p>
                      <div className="est-opts two">
                        {BUSINESS_HOURS.map((h) => (
                          <Opt key={h.key} on={daytime === h.key} onClick={() => pickThen(() => setDaytime(h.key))} title={h.label} sub={h.sub} />
                        ))}
                      </div>
                    </>
                  ) : (
                    <>
                      <h2>Who is in during the day?</h2>
                      <p className="est-sub">Solar makes power in daylight. The more you use then, the more you save.</p>
                      <div className="est-opts three">
                        <Opt on={daytime === 'out'} onClick={() => pickThen(() => setDaytime('out'))} title="Out at work" sub="Mostly empty 9 to 5" />
                        <Opt on={daytime === 'some'} onClick={() => pickThen(() => setDaytime('some'))} title="Some of the time" sub="Part-time or shifts" />
                        <Opt on={daytime === 'home'} onClick={() => pickThen(() => setDaytime('home'))} title="Home most days" sub="Retired, working from home" />
                      </div>
                    </>
                  )}
                </>
              )}
              {step === 5 && (
                <>
                  <h2>Any of these, now or soon?</h2>
                  <p className="est-sub">They change the size we suggest and how much of the solar you use. Tick any that apply.</p>
                  <div className="est-opts three">
                    <Opt on={battery} onClick={() => setBattery(!battery)} title="Battery storage" sub="Keep daytime solar for the evening" />
                    <Opt on={ev} onClick={() => setEv(!ev)} title="Electric car" sub="Charge at home" />
                    <Opt on={heatpump} onClick={() => setHeatpump(!heatpump)} title="Heat pump" sub="Or planning one" />
                  </div>
                </>
              )}
            </div>

            <div className="est-nav">
              {step > 0 ? (
                <button type="button" className="est-back" onClick={() => { if (step === 3 && roofChoice === 'yes') { setRoofChoice('ask'); go(1); } else go(step - 1); }}>
                  ← Back
                </button>
              ) : (
                <span />
              )}
              {step === 1 && roofChoice === 'ask' ? (
                <span />
              ) : step < STEPS.length - 1 ? (
                <button type="button" className="btn btn-solar" disabled={!canNext} onClick={() => (step === 0 ? void nextFromWhere() : go(step + 1))}>
                  {looking ? 'Finding your roof…' : 'Next'}
                </button>
              ) : (
                <button type="button" className="btn btn-solar" disabled={building} onClick={showEstimate}>
                  {building ? 'Working it out…' : 'Show my estimate'}
                </button>
              )}
            </div>
            <TalkLine />
          </div>
        ) : (
          <Result knownAddress={knownAddress} rates={rates} setRates={setRates} roofHit={roofChoice === 'yes' ? roofHit : null} r={r} withBattery={withBattery} inputs={inputs} settings={live} postcode={postcode} town={roofChoice === 'yes' && roofHit ? (roofHit.address.split(',').at(-2)?.trim() ?? '') : (yieldData?.town ?? '')} source={roofChoice === 'yes' && roofHit ? (roofHit.monthly ? 'pvgis' : 'fallback') : (yieldData?.source ?? 'fallback')} note={yieldNote} controls={{ offPeak, setOffPeak, standing: standing ?? settings.standingPence, setStanding, panelsOwn, setPanelsOwn, sizeMode, setSizeMode, shade, setShade, daytime, setDaytime, battery, setBattery, batteryKwh, setBatteryKwh, phase, setPhase, ev, setEv, heatpump, setHeatpump }} onRestart={() => { setDone(false); setStep(0); setPanelsOwn(0); setDirn('fwd'); toTop(); }} />
        )}
      </div>
    </>
  );
}

/** The lookup as one big spark: its top arm lights first, then the right, the bottom and the left. */
const FINDING = ['Finding your property', 'Reading your roof from above', 'Measuring each face and its shade', 'Laying out your panels'];
const BUILDING = ['Sizing your system', 'Pricing three options', 'Working out your savings', 'Putting your results together'];
function Finding({ address, done, lines = FINDING, pace = 2200 }: { address: string; done: boolean; lines?: string[]; pace?: number }) {
  // The arm that is lighting now. It moves on every couple of seconds while we wait, and runs to the end when the answer is in.
  const [now, setNow] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setNow((n) => (done ? Math.min(n + 1, lines.length) : Math.min(n + 1, lines.length - 1))), done ? 200 : pace);
    return () => clearInterval(t);
  }, [done, lines, pace]);
  return (
    <div className="est-finding" role="status" aria-live="polite">
      <svg className="est-bigspark" viewBox="0 0 24 24" aria-hidden="true">
        {[0, 90, 180, 270].map((a, i) => (
          <g key={a} transform={`rotate(${a} 12 12)`} className={i < now ? 'is-done' : i === now ? 'is-now' : ''}>
            <path d="M11 9.6 L13 9.6 L13 0.8 L11 3 Z" />
          </g>
        ))}
      </svg>
      <h2 key={Math.min(now, lines.length - 1)}>{lines[Math.min(now, lines.length - 1)]}…</h2>
      <p>{address || 'This takes a few seconds.'}</p>
    </div>
  );
}
