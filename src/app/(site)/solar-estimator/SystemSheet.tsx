'use client';

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { EstimatorSettings } from '@/lib/estimator/calc';
import type { SystemChoice } from '@/lib/estimator/choices';
import { financePlan, financeTerms } from '@/lib/estimator/pricing';
import { explainIncluded } from '@/lib/estimator/included';

export type SheetTab = 'savings' | 'included' | 'payments';

const gbp = (n: number, to = 1) => `£${(Math.round(n / to) * to).toLocaleString('en-GB')}`;
const gbp2 = (n: number) => `£${n.toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const kwh = (n: number) => `${Math.round(n).toLocaleString('en-GB')} kWh`;
const yrs = (n: number) => (Math.round(n * 2) / 2).toLocaleString('en-GB');
const term = (m: number) => (m % 12 === 0 ? `${m / 12} years` : `${m} months`);

/** The figures behind one system's saving, ready to show: what it makes, where it goes, what it is worth, when it pays back. */
export function savingsParts(c: SystemChoice, exportPence: number, ai: boolean) {
  const e = c.e;
  const smart = ai && e.smart ? e.smart : null;
  const w = smart ? smart.workings.with : e.smart?.workings.without ?? null;
  const saving = smart ? smart.saving : e.saving;
  const exported = w ? w.exported : e.exported;
  const exportIncome = w ? w.exportIncome : (e.exported * exportPence) / 100;
  const savedOnBill = Math.max(0, saving - exportIncome);
  return {
    kwp: e.kwp,
    panels: e.panels,
    generation: e.generation,
    usedAtHome: e.selfUsed,
    exported,
    exportedPeak: w?.exportedPeak ?? 0,
    fromBattery: w?.batteryOut ?? 0,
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

/**
 * One system in full, in a panel from the side: its savings worked through (with and without AI battery control), everything that is
 * included with a line on each, and the ways to pay. Every figure is the estimate's own; the payments use only the finance terms set in
 * the admin, and show only when they are switched on.
 */
export function SystemSheet({
  c,
  art,
  tab,
  setTab,
  included,
  scaffold,
  home,
  settings,
  assumptions,
  onClose,
  onBook,
  onEmail,
  onAdjust,
}: {
  c: SystemChoice;
  art: ReactNode;
  tab: SheetTab;
  setTab: (t: SheetTab) => void;
  included: string[];
  scaffold: boolean;
  home: boolean;
  settings: EstimatorSettings;
  assumptions: string[];
  onClose: () => void;
  onBook: () => void;
  onEmail: () => void;
  onAdjust: () => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [ai, setAi] = useState(false);
  const f = settings.finance;
  const payments = home && (f.figuresOn || f.askOn);
  const s = savingsParts(c, settings.exportPence, ai);
  const plain = savingsParts(c, settings.exportPence, false);

  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    box.current?.focus({ preventScroll: true });
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = overflow;
      prev?.focus?.();
    };
  }, [onClose]);

  if (typeof document === 'undefined') return null;
  return createPortal(
    <div className="est-sheet" role="presentation" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="est-sheet__box" role="dialog" aria-modal="true" aria-label={c.title} tabIndex={-1} ref={box}>
        <div className="est-sheet__bar">
          <span className="est-sheet__lab">{c.pick ? 'Our recommended system' : 'System details'}</span>
          <button type="button" className="est-modal__x" aria-label="Close" onClick={onClose}>
            <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
            <span>Close</span>
          </button>
        </div>
        <div className="est-sheet__body">
          <div className="est-sheet__top">
            <div className="est-sheet__art">{art}</div>
            <div>
              <h2>{c.title}</h2>
              <p className="est-sheet__sub">{c.battery ? c.batteryName : 'Panels and a battery-ready inverter'} · {c.e.panels} panels ({c.e.kwp.toFixed(2)} kWp)</p>
            </div>
          </div>
          <div className="est-sheet__keys">
            <div className="k save">
              <span>Saves a year</span>
              <b>about {gbp(s.saving, 10)}</b>
              <em>{s.payback > 0 ? `Pays for itself in about ${yrs(s.payback)} years` : 'Worked out hour by hour'}</em>
            </div>
            <div className="k">
              <span>Fitted price</span>
              <b>{gbp(c.e.cost, 50)}</b>
              <em>{scaffold ? 'Scaffolding included' : 'Fitted'}{home ? ' · 0% VAT' : ' · plus VAT'}</em>
            </div>
          </div>
          <div className="est-sheet__acts">
            <button type="button" className="btn btn-solar" onClick={onBook}>
              Next: book your free consultation
            </button>
            <button type="button" className="btn est-btn-line" onClick={onEmail}>
              Email me this quote
            </button>
          </div>

          <div className="est-sheet__tabs" role="tablist" aria-label="About this system">
            {(
              [
                ['savings', 'Your savings'],
                ['included', 'What’s included'],
                ...(payments ? [['payments', 'Payments']] : []),
              ] as [SheetTab, string][]
            ).map(([k, label]) => (
              <button key={k} type="button" role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>
                {label}
              </button>
            ))}
          </div>

          {tab === 'savings' && (
            <div className="est-sheet__pane" role="tabpanel">
              {c.e.smart && (
                <div className="est-sheet__ai" role="group" aria-label="Battery control">
                  <button type="button" className={!ai ? 'on' : ''} onClick={() => setAi(false)}>
                    Standard battery
                  </button>
                  <button type="button" className={ai ? 'on' : ''} onClick={() => setAi(true)}>
                    <i className="v5-ai">AI</i> With AI control
                  </button>
                </div>
              )}
              {ai && c.e.smart && (
                <p className="est-sheet__note est-sheet__note--ai">
                  On a smart tariff the battery buys cheap overnight electricity when the forecast says your solar will not fill it, and sells to the grid at the evening peak. That adds about <b>{gbp(s.saving - plain.saving, 10)}</b> a year to the same system.
                </p>
              )}
              <h3>What it makes</h3>
              <div className="est-sheet__pair">
                <div>
                  <span>System size</span>
                  <b>{s.kwp.toFixed(2)} kWp</b>
                  <em>{s.panels} × {settings.panelWatts} W panels</em>
                </div>
                <div>
                  <span>Electricity a year</span>
                  <b>{kwh(s.generation)}</b>
                  <em>For your roof’s direction, pitch and shade</em>
                </div>
              </div>
              <h3>Where it goes</h3>
              <div className="est-sheet__pair">
                <div>
                  <span>Used in your home</span>
                  <b>{kwh(s.usedAtHome)}</b>
                  <em>{c.battery && s.fromBattery > 0 ? `${kwh(s.fromBattery)} of it through the battery` : 'Straight from the panels'}</em>
                </div>
                <div>
                  <span>Sold to the grid</span>
                  <b>{kwh(s.exported)}</b>
                  <em>{ai && s.exportedPeak > 0 ? `${kwh(s.exportedPeak)} at the evening peak` : 'What your home cannot use'}</em>
                </div>
              </div>
              <h3>What it is worth</h3>
              <div className="est-sheet__pair">
                <div>
                  <span>Saved on your bill</span>
                  <b>{gbp(s.savedOnBill, 10)}</b>
                  <em>
                    Bill {gbp(s.billNow, 10)} a year → {gbp(s.billAfter, 10)}
                    {ai && s.boughtCheap > 0 ? `, with ${kwh(s.boughtCheap)} bought at the cheap rate` : ''}
                  </em>
                </div>
                <div>
                  <span>Paid for exports</span>
                  <b>{gbp(s.exportIncome, 10)}</b>
                  <em>{ai && c.e.smart ? 'At your smart tariff’s export prices' : `${kwh(s.exported)} at ${settings.exportPence}p a kWh`}</em>
                </div>
              </div>
              <h3>When it pays back</h3>
              <div className="est-sheet__pair">
                <div>
                  <span>Pays for itself in</span>
                  <b>{s.payback > 0 ? `about ${yrs(s.payback)} years` : '-'}</b>
                  <em>{settings.priceRisePct > 0 ? `Prices rising ${settings.priceRisePct}% a year` : 'At today’s prices'} · panels losing {settings.degradationPct}% a year</em>
                </div>
                <div>
                  <span>Ahead after 25 years</span>
                  <b>{s.net25 > 0 ? gbp(s.net25, 100) : '-'}</b>
                  <em>Saved over 25 years, less the price</em>
                </div>
              </div>
              <div className="est-sheet__assume">
                <h3>What we assumed</h3>
                <ul>
                  {assumptions.map((a) => (
                    <li key={a}>{a}</li>
                  ))}
                </ul>
                <button type="button" className="est-link" onClick={onAdjust}>
                  Change these
                </button>
              </div>
              <p className="est-sheet__fine">Estimates, worked out hour by hour over a typical year. Your free survey confirms the figures.</p>
            </div>
          )}

          {tab === 'included' && (
            <div className="est-sheet__pane" role="tabpanel">
              <ul className="est-sheet__inc">
                {included.map((x) => (
                  <li key={x}>
                    <b>{x}</b>
                    {explainIncluded(x) && <span>{explainIncluded(x)}</span>}
                  </li>
                ))}
              </ul>
              <div className="est-sheet__final">
                <h3>Anything still to add?</h3>
                <p>{scaffold ? 'No. Scaffolding is in the price shown. Your free survey confirms the price in writing before anything is booked.' : 'Your free survey confirms the price in writing, including any access equipment your roof needs, before anything is booked.'}</p>
              </div>
            </div>
          )}

          {tab === 'payments' && payments && <Payments price={Math.round(c.e.cost / 50) * 50} title={c.title} settings={settings} onBook={onBook} />}
        </div>
      </div>
    </div>,
    document.querySelector('.site') ?? document.body,
  );
}

/** The ways to pay monthly: each term on offer at its APR, a deposit to choose, and the plan in full as a lender shows it. */
function Payments({ price, title, settings, onBook }: { price: number; title: string; settings: EstimatorSettings; onBook: () => void }) {
  const f = settings.finance;
  const terms = useMemo(() => financeTerms(f), [f]);
  const [months, setMonths] = useState(terms.find((t) => t.main)?.months ?? terms[0]?.months ?? 120);
  const maxDeposit = Math.floor((price * f.maxDepositPct) / 100 / 50) * 50;
  const [deposit, setDeposit] = useState(0);
  const t = terms.find((x) => x.months === months) ?? terms[0];
  if (!f.figuresOn || !t) {
    return (
      <div className="est-sheet__pane" role="tabpanel">
        <h3>Paying monthly</h3>
        <p>Ask us about paying monthly, including the Government’s Warm Homes Loan. We go through the options with you on your free consultation and check what you are eligible for.</p>
        <div className="est-sheet__acts">
          <button type="button" className="btn btn-solar" onClick={onBook}>
            Book my free consultation
          </button>
          {f.link && (
            <a className="btn est-btn-line" href={f.link} target="_blank" rel="noopener noreferrer">
              The official scheme page
            </a>
          )}
        </div>
      </div>
    );
  }
  const plan = financePlan(price, deposit, t.months, t.aprPct);
  return (
    <div className="est-sheet__pane" role="tabpanel">
      <p className="est-sheet__for">
        {title}, {gbp(price, 10)} fitted
      </p>
      {f.askOn && <p className="est-sheet__note">Ask us about the Government’s Warm Homes Loan too. We check your eligibility on your free consultation.</p>}
      <h3>Choose a term</h3>
      <div className="est-sheet__terms" role="radiogroup" aria-label="Term">
        {terms.map((x) => {
          const p = financePlan(price, deposit, x.months, x.aprPct);
          return (
            <button key={x.months} type="button" role="radio" aria-checked={x.months === t.months} className={x.months === t.months ? 'on' : ''} onClick={() => setMonths(x.months)}>
              <span>
                <b>{gbp2(p.monthly)}</b> a month for {term(x.months)}
              </span>
              <i>{x.aprPct === 0 ? '0% APR' : `${x.aprPct}% APR`}</i>
            </button>
          );
        })}
      </div>
      {maxDeposit > 0 && (
        <div className="est-sheet__dep">
          <label htmlFor="est-dep">
            Deposit <b>{gbp(deposit)}</b>
          </label>
          <input id="est-dep" type="range" min={0} max={maxDeposit} step={50} value={deposit} onChange={(e) => setDeposit(Number(e.target.value))} />
          <div className="est-sheet__ends">
            <span>None</span>
            <span>Up to {f.maxDepositPct}%</span>
          </div>
        </div>
      )}
      <dl className="est-sheet__plan">
        <div>
          <dt>Monthly payment</dt>
          <dd>{gbp2(plan.monthly)}</dd>
        </div>
        <div>
          <dt>Deposit</dt>
          <dd>{gbp2(plan.deposit)}</dd>
        </div>
        <div>
          <dt>Amount borrowed</dt>
          <dd>{gbp2(plan.loan)}</dd>
        </div>
        <div>
          <dt>Term</dt>
          <dd>{plan.months} months</dd>
        </div>
        <div>
          <dt>APR representative</dt>
          <dd>{plan.aprPct}%</dd>
        </div>
        <div>
          <dt>Interest</dt>
          <dd>{gbp2(plan.interest)}</dd>
        </div>
        <div>
          <dt>Total payable</dt>
          <dd>{gbp2(plan.totalPayable)}</dd>
        </div>
      </dl>
      <p className="est-sheet__fine">Representative example on the fitted price above. Credit is subject to status and affordability. Your free consultation confirms the price before you apply.</p>
    </div>
  );
}
