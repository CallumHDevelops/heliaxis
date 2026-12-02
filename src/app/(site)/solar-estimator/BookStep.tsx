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
import { shownPrice } from './SystemExplained';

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
 * The last step: book a free consultation for the system they chose. Their estimate across the top like a ticket; a word from Callum,
 * who founded Heliaxis, beside the booking form (in person, phone or video, at a time that genuinely fits); then what happens next and
 * the usual questions. What they chose goes to the team with the booking.
 */
export function BookStep({
  c,
  art,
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
  onExplain,
  onSent,
}: {
  c: SystemChoice;
  art: ReactNode;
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
  onExplain: () => void;
  onSent: () => void;
}) {
  const f = settings.finance;
  const [whls, setWhls] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const price = shownPrice(c.e.cost);
  const main = financeTerms(f).find((t) => t.main);
  const monthly = f.figuresOn && main ? financePlan(price, 0, main.months, main.aprPct).monthly : 0;
  const faqs = estimatorFaqs(settings).filter((q) => ['Q/04', 'Q/02', 'Q/07', 'Q/03'].includes(q.id));
  const phone = setup?.phone ?? '01633 965205';
  const note = [`Chosen in the solar estimator: ${c.title}${c.batteryName ? ` (${c.batteryName})` : ''}, ${c.e.panels} panels, ${c.e.kwp.toFixed(2)} kWp, about ${gbp(price, 50)} fitted, saving about ${gbp(c.e.saving)} a year.`, address ? `Address: ${address}.` : '', whls ? 'Interested in the Warm Homes Loan.' : ''].filter(Boolean).join(' ');
  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, []);

  return (
    <div className="bx">
      <div className="bx-top v5-dark">
        <div className="wrap">
          <div className="bx-top__row">
            <button type="button" className="bx-back" onClick={onBack}>
              ← Back to your options
            </button>
            <JourneyBar at={3} />
          </div>
          <h1>Let’s talk it through.</h1>
          <p className="bx-lead">A free consultation at home, on the phone or by video. We check your roof and your figures with you and give you a fixed price in writing. No obligation.</p>

          <div className="bx-ticket" aria-label="Your estimate">
            <div className="bx-ticket__roof">{roofHit?.map ? <SolarMap map={roofHit.map} panels={c.e.panels} address={roofHit.address} plain /> : <div className="bx-ticket__art">{art}</div>}</div>
            <div className="bx-ticket__main">
              <span className="bx-ticket__k">Your estimate</span>
              <b className="bx-ticket__t">{c.title}</b>
              <span className="bx-ticket__s">
                {c.e.panels} panels · {c.e.kwp.toFixed(2)} kWp{c.battery ? ` · ${c.kwh} kWh battery` : ''}
                {address ? ` · ${address}` : ''}
              </span>
              <div className="bx-ticket__links">
                <button type="button" className="est-link" onClick={onExplain}>
                  How we worked it out
                </button>
                <button type="button" className="est-link" onClick={onBack}>
                  Change system
                </button>
              </div>
            </div>
            <div className="bx-ticket__stub">
              <div>
                <span>Saves about</span>
                <b>{gbp(c.e.saving)}</b>
                <em>a year</em>
              </div>
              <div>
                <span>Fitted for</span>
                <b>{gbp(price, 50)}</b>
                <em>{monthly > 0 ? `or ${gbp2(monthly)} a month` : scaffold ? 'scaffolding included' : 'confirmed at survey'}</em>
              </div>
            </div>
          </div>
        </div>
      </div>

      <div className="wrap bx-main">
        <aside className="bx-note">
          <figure>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/assets/heliaxis-about-callum.jpg" alt="Callum Hiscott, Managing Director of Heliaxis" width={700} height={875} loading="lazy" />
          </figure>
          <blockquote>
            <p>“We are not a sales-led business. We work with customers who want to hear the truth about their installation: what will work, what will not, and figures they can believe.”</p>
            <div className="bx-note__who">
              <b>Callum Hiscott</b>
              <span>Managing Director, Heliaxis</span>
            </div>
          </blockquote>
          <p className="bx-note__fam">Heliaxis is a family-owned company with more than 30 years’ combined experience in renewables.</p>
          <p className="bx-note__talk">
            Rather talk now? Call <a href={`tel:${phone.replace(/[^\d+]/g, '')}`}>{phone}</a> or{' '}
            <a href={whatsappHref('Hi Heliaxis, I have a question about my solar estimate.')} target="_blank" rel="noopener noreferrer">
              WhatsApp us
            </a>
            .
          </p>
        </aside>

        <div className="bx-form">
          <h2>Book your free consultation</h2>
          {f.askOn && (
            <label className="bx-whls">
              <input type="checkbox" checked={whls} onChange={(e) => setWhls(e.target.checked)} />
              <span>
                <b>I’d like to hear about the Warm Homes Loan</b>
                Government-backed finance for home energy upgrades. We check your eligibility on the consultation; nothing to apply for now.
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
      </div>

      <div className="wrap bx-after">
        <section className="bx-next" aria-labelledby="bx-next-h">
          <h2 id="bx-next-h">After you book</h2>
          <ol>
            <li>
              <b>We talk it through</b>
              <span>At home, on the phone or by video. We go through your roof, your figures and how you use power.</span>
            </li>
            <li>
              <b>You get a fixed price</b>
              <span>Your final design and a fixed price in writing. Take your time; there is no pressure.</span>
            </li>
            <li>
              <b>We fit it</b>
              <span>If you go ahead, we book it in and handle the grid paperwork. Most homes take one to two days.</span>
            </li>
          </ol>
        </section>
        <section className="bx-faq" aria-label="Questions">
          <h2>Good to know</h2>
          {faqs.map((q) => (
            <div key={q.id} className={open === q.id ? 'on' : ''}>
              <button type="button" aria-expanded={open === q.id} onClick={() => setOpen(open === q.id ? null : q.id)}>
                {q.q}
                <span aria-hidden="true">{open === q.id ? '−' : '+'}</span>
              </button>
              {open === q.id && <p>{q.a}</p>}
            </div>
          ))}
        </section>
      </div>
    </div>
  );
}
