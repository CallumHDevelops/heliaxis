'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { BookingFlow } from '@/components/booking/BookingFlow';
import { StepQuoteForm } from '@/components/quote/StepQuoteForm';
import { whatsappHref } from '@/components/site/WhatsAppButton';
import type { EstimatorSettings } from '@/lib/estimator/calc';
import type { SystemChoice } from '@/lib/estimator/choices';
import { estimatorFaqs } from '@/lib/estimator/copy';
import { financePlan, financeTerms } from '@/lib/estimator/pricing';
import type { SurveyTypeKey } from '@/lib/crm/stages';
import { SolarMap, type RoofHit } from './RoofMap';
import { savingsParts, type SheetTab } from './SystemSheet';

/** What the booking form needs from the server: whether online booking is on, and its settings. */
export type BookingSetup = {
  enabled: boolean;
  durations: Record<SurveyTypeKey, number>;
  intro?: string;
  turnstileSiteKey: string | null;
  whatsapp: string;
  phone: string;
  year: number;
};

const gbp = (n: number, to = 10) => `£${(Math.round(n / to) * to).toLocaleString('en-GB')}`;
const gbp2 = (n: number) => `£${n.toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** Where the customer is: their roof, their options, then booking. */
export function JourneyBar({ at }: { at: 1 | 2 | 3 }) {
  const steps = ['Your roof', 'Your options', 'Book'];
  return (
    <ol className="est-journey" aria-label="Your progress">
      {steps.map((s, i) => (
        <li key={s} className={i + 1 < at ? 'done' : i + 1 === at ? 'now' : ''} aria-current={i + 1 === at ? 'step' : undefined}>
          <i>{i + 1 < at ? '' : i + 1}</i>
          {s}
        </li>
      ))}
    </ol>
  );
}

/**
 * The last step: book a free consultation for the system they chose. The booking form in the middle (in person, phone or video, at a
 * time that genuinely fits); their roof and the usual questions on one side; on the other, what they are booking: the saving, the
 * price, the system and everything included. What they chose goes to the team with the booking.
 */
export function BookStep({
  c,
  art,
  included,
  scaffold,
  settings,
  setup,
  roofHit,
  postcode,
  address,
  type,
  who,
  picks,
  message,
  onBack,
  onOpen,
  onSent,
}: {
  c: SystemChoice;
  art: ReactNode;
  included: string[];
  scaffold: boolean;
  settings: EstimatorSettings;
  setup: BookingSetup | null;
  roofHit: RoofHit | null;
  postcode: string;
  address: string;
  type: SurveyTypeKey;
  who: 'home' | 'business';
  picks: string[];
  message: string;
  onBack: () => void;
  onOpen: (t: SheetTab) => void;
  onSent: () => void;
}) {
  const f = settings.finance;
  const [whls, setWhls] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const ai = !!c.e.smart;
  const s = savingsParts(c, settings.exportPence, false);
  const main = financeTerms(f).find((t) => t.main);
  const price = Math.round(c.e.cost / 50) * 50;
  const monthly = f.figuresOn && main ? financePlan(price, 0, main.months, main.aprPct).monthly : 0;
  const faqs = estimatorFaqs(settings).filter((q) => ['Q/04', 'Q/02', 'Q/07', 'Q/03'].includes(q.id));
  const note = [`Chosen in the solar estimator: ${c.title}${c.batteryName ? ` (${c.batteryName})` : ''}, ${c.e.panels} panels, ${c.e.kwp.toFixed(2)} kWp, about ${gbp(c.e.cost, 100)} fitted, saving about ${gbp(c.e.saving)} a year.`, address ? `Address: ${address}.` : '', whls ? 'Interested in the Warm Homes Loan.' : ''].filter(Boolean).join(' ');
  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, []);

  return (
    <div className="est-book">
      <div className="wrap">
        <div className="est-book__head">
          <button type="button" className="est-back" onClick={onBack}>
            ← Back to your options
          </button>
          <JourneyBar at={3} />
        </div>
        <h1>Book your free consultation</h1>
        <p className="est-book__lead">We go through your roof and your figures with you, answer your questions and give you a fixed price in writing. No obligation, and no pushy sales.</p>
        <div className="est-book__grid">
          <aside className="est-book__side est-book__side--roof">
            {roofHit?.map && <SolarMap map={roofHit.map} panels={c.e.panels} address={roofHit.address} plain />}
            {address && <p className="est-book__addr">{address}</p>}
            <div className="est-book__faq">
              {faqs.map((q) => (
                <div key={q.id} className={open === q.id ? 'on' : ''}>
                  <button type="button" aria-expanded={open === q.id} onClick={() => setOpen(open === q.id ? null : q.id)}>
                    {q.q}
                    <span aria-hidden="true">{open === q.id ? '−' : '+'}</span>
                  </button>
                  {open === q.id && <p>{q.a}</p>}
                </div>
              ))}
            </div>
            <p className="est-book__talk">
              Prefer to talk? Call <a href={`tel:${(setup?.phone ?? '01633 965205').replace(/[^\d+]/g, '')}`}>{setup?.phone ?? '01633 965205'}</a> or{' '}
              <a href={whatsappHref('Hi Heliaxis, I have a question about my solar estimate.')} target="_blank" rel="noopener noreferrer">
                WhatsApp us
              </a>
              .
            </p>
          </aside>

          <div className="est-book__form">
            {f.askOn && (
              <label className="est-book__whls">
                <input type="checkbox" checked={whls} onChange={(e) => setWhls(e.target.checked)} />
                <span>
                  <b>I’m interested in the Warm Homes Loan</b>
                  Government-backed finance for home energy upgrades. We check your eligibility on the call, so there is nothing to apply for now.
                </span>
              </label>
            )}
            {setup?.enabled ? (
              <BookingFlow
                enabled
                initialType={type}
                initialPostcode={postcode}
                initialAddress={address}
                initialReason="quote"
                durations={setup.durations}
                intro={setup.intro}
                turnstileSiteKey={setup.turnstileSiteKey}
                whatsapp={setup.whatsapp}
                phone={setup.phone}
                year={setup.year}
                attachNote={note}
              />
            ) : (
              <StepQuoteForm variant="card" initialWho={who} initialPostcode={postcode} initialPicks={picks} message={`${message}\n\n${note}`} source="solar-estimator" onSent={onSent} />
            )}
          </div>

          <aside className="est-book__side est-book__sum" aria-label="What you are booking">
            <h2>Your summary</h2>
            <div className="est-book__keys">
              <div className="save">
                <span>Saves a year</span>
                <b>about {gbp(c.e.saving)}</b>
                <em>
                  Bill {gbp(s.billNow)} → {gbp(s.billAfter)}
                </em>
                <button type="button" className="est-link" onClick={() => onOpen('savings')}>
                  How we worked it out
                </button>
              </div>
              <div>
                <span>Fitted price</span>
                <b>{gbp(price, 50)}</b>
                <em>{monthly > 0 ? `or ${gbp2(monthly)} a month` : scaffold ? 'Scaffolding included' : 'Confirmed at survey'}</em>
                {(f.figuresOn || f.askOn) && (
                  <button type="button" className="est-link" onClick={() => onOpen('payments')}>
                    Payment options
                  </button>
                )}
              </div>
            </div>
            {ai && c.e.smart && (
              <p className="est-book__ai">
                <i className="v5-ai">AI</i> With AI battery control about <b>{gbp(c.e.smart.saving)}</b> a year
              </p>
            )}
            <div className="est-book__pkg">
              <div className="est-book__pkghead">
                <h3>Your system</h3>
                <button type="button" className="est-link" onClick={onBack}>
                  Change
                </button>
              </div>
              <div className="est-book__pkgrow">
                <div className="est-book__art">{art}</div>
                <div>
                  <b>{c.title}</b>
                  <span>
                    {c.e.panels} panels · {c.e.kwp.toFixed(2)} kWp{c.battery ? ` · ${c.kwh} kWh battery` : ''}
                  </span>
                </div>
              </div>
            </div>
            <h3>Your installation</h3>
            <ul className="est-book__inc">
              {included.map((x) => (
                <li key={x}>{x}</li>
              ))}
            </ul>
            <button type="button" className="est-link" onClick={() => onOpen('included')}>
              What each one means
            </button>
            {scaffold && <p className="est-book__nothing">Nothing to add later: scaffolding is in the price.</p>}
          </aside>
        </div>

        <section className="est-book__how" aria-label="What happens next">
          <h2>What happens next</h2>
          <ol>
            <li>
              <b>Your consultation</b>
              <span>At home, on the phone or by video. We check your roof, your electrics and how you use power.</span>
            </li>
            <li>
              <b>Your fixed price</b>
              <span>Your final design and a fixed price in writing. Take your time; there is no pressure.</span>
            </li>
            <li>
              <b>Your install</b>
              <span>If you go ahead, we book it in and handle the grid paperwork. Most homes take one to two days.</span>
            </li>
          </ol>
        </section>
      </div>
    </div>
  );
}
