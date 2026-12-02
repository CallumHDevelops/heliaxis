'use client';

import { useMemo, useState, type ReactNode } from 'react';
import { BrandIcon } from '@/app/admin/crm/CrmUi';
import type { EstimatorSettings } from '@/lib/estimator/calc';
import type { SystemChoice } from '@/lib/estimator/choices';
import { financePlan, financeTerms } from '@/lib/estimator/pricing';
import { explainIncluded } from '@/lib/estimator/included';

const gbp = (n: number, to = 1) => `£${(Math.round(n / to) * to).toLocaleString('en-GB')}`;
const gbp2 = (n: number) => `£${n.toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const kwh = (n: number) => `${Math.round(n).toLocaleString('en-GB')} kWh`;
const yrs = (n: number) => (Math.round(n * 2) / 2).toLocaleString('en-GB');
const term = (m: number) => (m % 12 === 0 ? `${m / 12} years` : `${m} months`);
/** The price as the cards show it: to the nearest £50. */
export const shownPrice = (cost: number) => Math.round(cost / 50) * 50;

/** The figures behind one system's saving, ready to show: what it makes, where it goes, what it is worth, when it pays back. */
export function savingsParts(c: SystemChoice, exportPence: number, ai: boolean) {
  const e = c.e;
  const smart = ai && e.smart ? e.smart : null;
  const w = smart ? smart.workings.with : (e.smart?.workings.without ?? null);
  const saving = smart ? smart.saving : e.saving;
  const exported = w ? w.exported : e.exported;
  const exportIncome = w ? w.exportIncome : (e.exported * exportPence) / 100;
  const savedOnBill = Math.max(0, saving - exportIncome);
  const fromBattery = w?.batteryOut ?? 0;
  return {
    kwp: e.kwp,
    panels: e.panels,
    generation: e.generation,
    usedAtHome: e.selfUsed,
    direct: Math.max(0, e.selfUsed - (c.battery ? Math.min(fromBattery, e.selfUsed) : 0)),
    exported,
    exportedPeak: w?.exportedPeak ?? 0,
    fromBattery,
    boughtCheap: w?.boughtCheap ?? 0,
    billNow: e.billNow,
    billAfter: Math.max(0, e.billNow - savedOnBill),
    savedOnBill,
    exportIncome,
    saving,
    payback: smart ? smart.paybackYears : e.paybackYears,
    net25: smart ? smart.net25 : e.net25,
  };
}

const ICON_FOR = (x: string): Parameters<typeof BrandIcon>[0]['k'] => {
  const t = x.toLowerCase();
  if (/workmanship/.test(t)) return 'handshake';
  if (/warranty/.test(t)) return 'shield';
  if (/inverter/.test(t)) return 'cog';
  if (/battery/.test(t)) return 'gauge';
  if (/panel/.test(t)) return 'bolt';
  if (/scaffold|mounting/.test(t)) return 'house';
  if (/electrical/.test(t)) return 'bolt';
  if (/dno|grid/.test(t)) return 'document';
  if (/mcs/.test(t)) return 'award';
  if (/monitoring/.test(t)) return 'chart';
  if (/tariff|export/.test(t)) return 'coin';
  return 'check';
};

/** Where the electricity goes, drawn as bands from the panels (and, with AI control, the cheap overnight rate) to where it ends up. */
function EnergyFlow({ s, battery, ai }: { s: ReturnType<typeof savingsParts>; battery: boolean; ai: boolean }) {
  const outs = [
    { key: 'direct', label: 'Used as it is made', v: s.direct, cls: 'home' },
    ...(battery ? [{ key: 'battery', label: 'Used later, from the battery', v: s.fromBattery, cls: 'bat' }] : []),
    { key: 'grid', label: 'Sold to the grid', v: s.exported, cls: 'grid' },
  ];
  const ins = [{ key: 'sun', label: 'Your panels make', v: s.generation, cls: 'sun' }, ...(ai && s.boughtCheap > 0 ? [{ key: 'cheap', label: 'Bought cheap overnight', v: s.boughtCheap, cls: 'cheap' }] : [])];
  const total = Math.max(1, ...[outs.reduce((a, o) => a + o.v, 0), ins.reduce((a, o) => a + o.v, 0)]);
  const H = 250, gap = 14, W = 720, x0 = 190, x1 = 470;
  const scale = (H - gap * 3) / total;
  const stack = <T extends { v: number }>(list: T[]) => {
    const used = list.reduce((a, o) => a + Math.max(o.v * scale, 4), 0) + gap * (list.length - 1);
    let y = (H - used) / 2;
    return list.map((o) => {
      const h = Math.max(o.v * scale, 4);
      const r = { ...o, y, h };
      y += h + gap;
      return r;
    });
  };
  const L = stack(ins);
  const R = stack(outs);
  // The bands: the panels feed home, battery and grid in turn; the cheap rate feeds the battery (and through it the grid).
  const bands: { from: number; fy: number; to: number; ty: number; h: number; cls: string }[] = [];
  const sun = L[0];
  let fy = sun.y;
  const cursor = R.map((o) => o.y);
  const sunShare = outs.map((o) => (o.key === 'grid' && ai ? Math.min(o.v, Math.max(0, s.generation - s.direct - s.fromBattery)) : o.key === 'battery' && ai ? Math.max(0, o.v - s.boughtCheap) : o.v));
  const sunTotal = Math.max(1, sunShare.reduce((a, v) => a + v, 0));
  sunShare.forEach((v, i) => {
    const h = (v / sunTotal) * sun.h;
    if (h < 0.5) return;
    bands.push({ from: 0, fy, to: i, ty: cursor[i], h, cls: R[i].cls });
    fy += h;
    cursor[i] += h;
  });
  if (L[1]) {
    let cy = L[1].y;
    R.forEach((o, i) => {
      const room = o.y + o.h - cursor[i];
      if (room < 0.5 || cy >= L[1].y + L[1].h - 0.5) return;
      const h = Math.min(room, L[1].y + L[1].h - cy);
      bands.push({ from: 1, fy: cy, to: i, ty: cursor[i], h, cls: 'cheap' });
      cy += h;
      cursor[i] += h;
    });
  }
  const path = (b: (typeof bands)[number]) => {
    const a = b.fy, c = b.ty, m = (x0 + x1) / 2;
    return `M${x0},${a} C${m},${a} ${m},${c} ${x1},${c} L${x1},${c + b.h} C${m},${c + b.h} ${m},${a + b.h} ${x0},${a + b.h} Z`;
  };
  return (
    <svg className="sx-flow" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Your panels make ${kwh(s.generation)} a year. ${outs.map((o) => `${o.label}: ${kwh(o.v)}`).join('. ')}.`}>
      {bands.map((b, i) => (
        <path key={i} d={path(b)} className={`sx-band sx-band--${b.cls}`} />
      ))}
      {L.map((o) => (
        <g key={o.key}>
          <rect x={x0 - 8} y={o.y} width="8" height={o.h} rx="2" className={`sx-node sx-node--${o.cls}`} />
          <text x={x0 - 16} y={o.y + o.h / 2 - 6} textAnchor="end" className="sx-lab">
            {o.label}
          </text>
          <text x={x0 - 16} y={o.y + o.h / 2 + 14} textAnchor="end" className="sx-num">
            {kwh(o.v)}
          </text>
        </g>
      ))}
      {R.map((o) => (
        <g key={o.key}>
          <rect x={x1} y={o.y} width="8" height={o.h} rx="2" className={`sx-node sx-node--${o.cls}`} />
          <text x={x1 + 16} y={o.y + o.h / 2 - 6} className="sx-lab">
            {o.label}
          </text>
          <text x={x1 + 16} y={o.y + o.h / 2 + 14} className="sx-num">
            {kwh(o.v)}
          </text>
        </g>
      ))}
    </svg>
  );
}

/**
 * The chosen system, explained on the page under the cards: where its electricity goes, what that does to the bill, how it can be paid
 * for and everything that comes with it, read top to bottom like the rest of the results. Every figure is the estimate's own; payments
 * use only the finance terms set in the admin and show figures only when those are switched on.
 */
export function SystemExplained({
  c,
  art,
  included,
  scaffold,
  home,
  settings,
  assumptions,
  onBook,
  onEmail,
  onAdjust,
  onClose,
}: {
  c: SystemChoice;
  art: ReactNode;
  included: string[];
  scaffold: boolean;
  home: boolean;
  settings: EstimatorSettings;
  assumptions: string[];
  onBook: () => void;
  onEmail: () => void;
  onAdjust: () => void;
  onClose: () => void;
}) {
  const [ai, setAi] = useState(false);
  const s = savingsParts(c, settings.exportPence, ai);
  const plain = savingsParts(c, settings.exportPence, false);
  const f = settings.finance;
  const price = shownPrice(c.e.cost);
  const barMax = Math.max(1, s.billNow);
  return (
    <section className="sx v5-sec" id="v5-explained" aria-labelledby="sx-h">
      <div className="wrap">
        <div className="sx-head">
          <div className="sx-head__art">{art}</div>
          <div className="sx-head__say">
            <span className="v5-eb">Your system, explained</span>
            <h2 id="sx-h">{c.title}</h2>
            <p>
              {c.e.panels} × {settings.panelWatts} W panels ({c.e.kwp.toFixed(2)} kWp){c.battery ? ` with a ${c.batteryName}` : ', ready for a battery later'}. Fitted for <b>{gbp(price)}</b>
              {scaffold ? ', scaffolding included' : ''}.
            </p>
          </div>
          <div className="sx-head__acts">
            <button type="button" className="btn btn-solar" onClick={onBook}>
              Book my free consultation
            </button>
            <button type="button" className="est-link" onClick={onEmail}>
              Email me this quote
            </button>
            <button type="button" className="est-link" onClick={onClose}>
              Compare the others
            </button>
          </div>
        </div>

        {c.e.smart && (
          <div className="sx-switch" role="group" aria-label="How the battery is run">
            <span>Run the battery</span>
            <button type="button" className={!ai ? 'on' : ''} aria-pressed={!ai} onClick={() => setAi(false)}>
              On its own
            </button>
            <button type="button" className={ai ? 'on' : ''} aria-pressed={ai} onClick={() => setAi(true)}>
              With AI control <i className="v5-ai">AI</i>
            </button>
            {ai && <em>About {gbp(s.saving - plain.saving, 10)} a year more, from the same battery.</em>}
          </div>
        )}

        <div className="sx-grid">
          <article className="sx-card sx-card--flow">
            <h3>
              <span>01</span> Where your electricity goes
            </h3>
            <p className="sx-say">
              {ai
                ? 'With AI control the battery reads the forecast: on a dull day it fills overnight at the cheap rate, and it sells what you will not need at the evening peak.'
                : c.battery
                  ? 'Your home uses the sun as it comes in. What is left fills the battery for the evening, and the rest goes to the grid.'
                  : 'Your home uses the sun as it comes in, and what is left goes to the grid, where you are paid for it.'}
            </p>
            <EnergyFlow s={s} battery={c.battery} ai={ai} />
          </article>

          <article className="sx-card sx-card--bill">
            <h3>
              <span>02</span> What it does to your bill
            </h3>
            <div className="sx-bars">
              <div>
                <span>Your bill now</span>
                <i style={{ width: '100%' }} />
                <b>{gbp(s.billNow, 10)} a year</b>
              </div>
              <div className="after">
                <span>With this system</span>
                <i style={{ width: `${Math.max(2, (s.billAfter / barMax) * 100)}%` }} />
                <b>{gbp(s.billAfter, 10)} a year</b>
              </div>
              <div className="paid">
                <span>Paid for your exports</span>
                <i style={{ width: `${Math.max(2, (s.exportIncome / barMax) * 100)}%` }} />
                <b>{gbp(s.exportIncome, 10)} a year</b>
              </div>
            </div>
            <div className="sx-total">
              <div>
                <span>Better off each year</span>
                <b>about {gbp(s.saving, 10)}</b>
              </div>
              <div>
                <span>Pays for itself in</span>
                <b>{s.payback > 0 ? `about ${yrs(s.payback)} years` : '-'}</b>
              </div>
              <div>
                <span>Ahead after 25 years</span>
                <b>{s.net25 > 0 ? gbp(s.net25, 100) : '-'}</b>
              </div>
            </div>
            <div className="sx-assume">
              <span>Based on</span>
              {assumptions.map((a) => (
                <em key={a}>{a}</em>
              ))}
              <button type="button" className="est-link" onClick={onAdjust}>
                Change
              </button>
            </div>
          </article>

          {home && (f.figuresOn || f.askOn) && (
            <article className="sx-card sx-card--pay">
              <h3>
                <span>03</span> Paying for it
              </h3>
              <PayCalc price={price} settings={settings} onBook={onBook} />
            </article>
          )}

          <article className="sx-card sx-card--inc" id="v5-included">
            <h3>
              <span>{home && (f.figuresOn || f.askOn) ? '04' : '03'}</span> Everything that comes with it
            </h3>
            <ul className="sx-inc">
              {included.map((x) => (
                <li key={x}>
                  <i>
                    <BrandIcon k={ICON_FOR(x)} size={20} />
                  </i>
                  <div>
                    <b>{x}</b>
                    {explainIncluded(x) && <span>{explainIncluded(x)}</span>}
                  </div>
                </li>
              ))}
            </ul>
            <p className="sx-nothing">{scaffold ? 'Nothing to add later: scaffolding is in the price. Your free survey confirms it all in writing.' : 'Your free survey confirms the price in writing, including any access your roof needs.'}</p>
          </article>
        </div>
      </div>
    </section>
  );
}

/** Paying monthly: a term (each at its own APR), a deposit, and the plan in full as a lender shows it. Without figures, an offer to talk it through. */
function PayCalc({ price, settings, onBook }: { price: number; settings: EstimatorSettings; onBook: () => void }) {
  const f = settings.finance;
  const terms = useMemo(() => financeTerms(f), [f]);
  const [months, setMonths] = useState(terms.find((t) => t.main)?.months ?? terms[0]?.months ?? 120);
  const [deposit, setDeposit] = useState(0);
  const maxDeposit = Math.floor((price * f.maxDepositPct) / 100 / 50) * 50;
  const t = terms.find((x) => x.months === months) ?? terms[0];
  if (!f.figuresOn || !t) {
    return (
      <div className="sx-pay sx-pay--ask">
        <p>Ask us about paying monthly, including the Government’s Warm Homes Loan. We go through the options on your free consultation and check what you are eligible for.</p>
        <button type="button" className="btn est-btn-line" onClick={onBook}>
          Talk it through with us
        </button>
      </div>
    );
  }
  const plan = financePlan(price, deposit, t.months, t.aprPct);
  return (
    <div className="sx-pay">
      <div className="sx-pay__big">
        <b>{gbp2(plan.monthly)}</b>
        <span>a month for {term(t.months)}</span>
      </div>
      <div className="sx-pay__terms" role="radiogroup" aria-label="How long to pay over">
        {terms.map((x) => (
          <button key={x.months} type="button" role="radio" aria-checked={x.months === t.months} className={x.months === t.months ? 'on' : ''} onClick={() => setMonths(x.months)}>
            {term(x.months)}
            <em>{x.aprPct}% APR</em>
          </button>
        ))}
      </div>
      {maxDeposit > 0 && (
        <label className="sx-pay__dep">
          <span>
            Deposit <b>{gbp(deposit)}</b>
          </span>
          <input type="range" min={0} max={maxDeposit} step={50} value={deposit} onChange={(e) => setDeposit(Number(e.target.value))} aria-label="Deposit" />
        </label>
      )}
      <p className="sx-pay__line">
        Borrowing {gbp2(plan.loan)} over {plan.months} months at {plan.aprPct}% APR representative: {plan.months} payments of {gbp2(plan.monthly)}, {gbp2(plan.interest)} interest, {gbp2(plan.totalPayable)} in total{plan.deposit > 0 ? ' with your deposit' : ''}.
      </p>
      {f.askOn && <p className="sx-pay__whl">Ask us about the Government’s Warm Homes Loan too; we check your eligibility on your consultation.</p>}
      <p className="sx-fine">Credit is subject to status and affordability. Your free consultation confirms the price before you apply.</p>
    </div>
  );
}
