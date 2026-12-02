import '../home.css';
import Link from 'next/link';
import { CtaBand, FaqAccordion, ScrollReveal, SiteFooter } from '@/components/home';
import { Eyebrow } from '@/components/home/Eyebrow';
import type { Faq } from '@/components/home/FaqAccordion';
import { whatsappHref } from '@/components/site/WhatsAppButton';
import type { EstimatorSettings, Inputs } from '@/lib/estimator/calc';
import { displayOrder, recommendedBattery, systemChoices } from '@/lib/estimator/choices';
import { brandAlt, type BrandLogo } from '@/lib/brand-logos';
import { TIMELINE } from '@/lib/estimator/copy';
import { homePrice, monthlyPayment } from '@/lib/estimator/pricing';
import { AddToQuote, ToEstimator } from './AddToQuote';
import { AiWorkings } from './AiWorkings';

const PHONE = '01633 965205';

/** The notices that are still in date: each hides itself after its expiry (YYYY-MM-DD, the end of that day). */
export function liveNotices(n: EstimatorSettings['notices'], now = new Date()): string[] {
  const live = (line: string, expires: string) => !!line.trim() && (!expires || now.getTime() <= new Date(`${expires}T23:59:59Z`).getTime());
  return [live(n.vatLine, n.vatExpires) ? n.vatLine.trim() : '', live(n.priceRiseLine, n.priceRiseExpires) ? n.priceRiseLine.trim() : ''].filter(Boolean);
}

const faqs = (s: EstimatorSettings): Faq[] => [
  { id: 'Q/01', q: 'How accurate is this?', a: 'It is a good guide, not a quote. We use satellite weather data for your postcode and, where we can find your house, the shape, direction and shading of your actual roof. The price is a range, and your free survey gives the fixed figure.' },
  { id: 'Q/02', q: 'Do I need planning permission?', a: 'For most homes solar is permitted development, so no. Listed buildings, conservation areas and some commercial sites are exceptions, and we confirm this at survey.' },
  { id: 'Q/03', q: 'What is G99, and will you handle it?', a: 'G98 and G99 are the rules for connecting solar to the grid. A single-phase system with an inverter up to 3.68 kW just needs your network operator told after the install (G98). Anything bigger needs their approval before we install (G99). Either way, we handle the application for you.' },
  { id: 'Q/04', q: 'What happens on the survey?', a: 'We visit, look at your roof, shading, electrics and meter, talk through your options and give you a fixed price in writing. It is free, with no obligation and no pushy sales.' },
  { id: 'Q/05', q: 'Can I add a battery later?', a: 'Yes. We fit a GoodWe hybrid inverter on home systems, so it is ready for a battery whether or not you fit one now. If you already have solar, we can add a battery on its own.' },
  { id: 'Q/06', q: 'What warranties come with GoodWe kit?', a: `GoodWe’s own manufacturer warranty covers the inverter and battery. The length depends on the model, and we put the exact terms in your quote.${s.workmanshipYears > 0 ? ` Our workmanship is covered for ${s.workmanshipYears} years.` : ''}` },
  { id: 'Q/07', q: 'How long does the install take?', a: 'Usually one to two days for a home system. The grid application, which we handle, runs alongside the planning of your install.' },
  { id: 'Q/08', q: 'What happens to my details?', a: 'Only what you choose to send us. We use your details to send you your quote and reply to your enquiry. We only message you on WhatsApp if you say that is OK. See our privacy policy.' },
];

const MORE = [
  { key: 'battery', title: 'Battery storage', text: 'Keep the daytime solar you do not use and spend it in the evening.', add: 'battery' as const },
  { key: 'heatpump', title: 'Heat pumps', text: 'Warm your home with electricity. A £7,500 Boiler Upgrade Scheme grant is available in England and Wales.', add: 'heatpump' as const },
  { key: 'ev', title: 'EV chargers', text: 'Charge your car at home, from your own solar when the sun is out.', add: 'ev' as const },
  { key: 'retrofit', title: 'Battery for existing solar', text: 'Already have panels? A battery on its own makes more of what you already generate.', add: 'battery' as const },
];

function Brands({ logos }: { logos: BrandLogo[] }) {
  if (!logos.length) return null;
  // The same scrolling band as the home page: the logos run round twice so the loop never shows a gap.
  // Enough logos in one round to fill a wide screen, however few there are.
  const round = Array.from({ length: Math.max(1, Math.ceil(8 / logos.length)) }, () => logos).flat();
  const one = round.map((b, i) => (
    <span className="brand est-brand" key={`${b.name}-${i}`}>
      {b.img ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={b.img} alt={brandAlt(b)} height={34} loading="lazy" decoding="async" />
      ) : (
        b.name
      )}
    </span>
  ));
  return (
    <section className="brandstrip" aria-label="Brands we install">
      <div className="bstrip-head">Trusted brands &amp; technology we install</div>
      <div className="marquee">
        <div className="track">
          {one}
          <span className="est-brand-copy" aria-hidden="true">
            {one}
          </span>
        </div>
      </div>
    </section>
  );
}

/**
 * AI battery technology, up front: what smart battery control does, and what it is worth on a typical home, worked out by the same
 * hour-by-hour model as the estimate (solar alone, with the battery we would recommend, and with AI control on a smart tariff).
 */
function AiBattery({ settings }: { settings: EstimatorSettings }) {
  const typical: Inputs = { who: 'home', yieldKwhPerKwp: 950, shade: 'none', usage: { kind: 'bill', value: 120 }, daytime: 'some', battery: false, ev: false, heatpump: false, maxPanels: 10, sizeMode: 'roof' };
  const list = systemChoices(typical, settings);
  const solar = list.find((c) => !c.battery);
  const bat = recommendedBattery(list, settings);
  const smart = bat?.e.smart;
  if (!solar || !bat || !smart) return null;
  const gbp = (n: number) => `£${(Math.round(n / 10) * 10).toLocaleString('en-GB')}`;
  return (
    <section className="sec est-ai" aria-labelledby="est-ai-h">
      <div className="wrap">
        <div className="est-ai__grid">
          <div className="reveal">
            <span className="est-ai__badge">AI</span>
            <Eyebrow>AI battery technology</Eyebrow>
            <h2 id="est-ai-h">A battery that thinks ahead saves you more.</h2>
            <p className="est-ai__lead">Today’s batteries come with smart control. It reads tomorrow’s weather forecast and your tariff’s prices, then decides when to store, when to use and when to sell. Your estimate shows what that could be worth to you.</p>
            <ul className="est-ai__how">
              <li>
                <b>Reads the forecast</b>
                <span>A sunny day ahead? It leaves room for your own solar. A dull one? It tops up overnight instead.</span>
              </li>
              <li>
                <b>Buys cheap</b>
                <span>It charges in your tariff’s cheapest hours, so the evening runs on cheap electricity, not peak price.</span>
              </li>
              <li>
                <b>Sells when it pays</b>
                <span>What your home will not need, it exports when export prices are highest.</span>
              </li>
            </ul>
            <div className="est-cta-row est-ai__cta">
              <ToEstimator from="ai">See what AI could save me</ToEstimator>
            </div>
          </div>
          <div className="est-ai__card reveal d1" aria-label="What a typical home saves">
            <p className="est-ai__k">A typical home, a year</p>
            <ol className="est-ai__rows">
              <li>
                <span>Solar panels</span>
                <b>{gbp(solar.e.saving)}</b>
              </li>
              <li>
                <span>Plus a {bat.kwh} kWh battery</span>
                <b>{gbp(bat.e.saving)}</b>
              </li>
              <li className="ai">
                <span>
                  Plus AI battery control <i>AI</i>
                </span>
                <b>{gbp(smart.saving)}</b>
              </li>
            </ol>
            <p className="est-ai__more">
              That is <b>{gbp(smart.saving - bat.e.saving)} more a year</b> from the same battery.
            </p>
            <p className="est-ai__fine">
              Our estimate for a South Wales home with a £120 monthly bill and {solar.e.panels} panels, worked out hour by hour, with AI control on a smart tariff (cheap electricity at {settings.smartOffPeakPence}p overnight{settings.smartExportHours > 0 ? `, ${settings.smartExportPence}p for exports at the evening peak` : ''}). What you save depends on your roof, your use and your tariff.
            </p>
          </div>
        </div>
        <div className="est-ai__calc reveal">
          <AiWorkings without={smart.workings.without} withAi={smart.workings.with} billNow={bat.e.billNow} labels={[`${bat.kwh} kWh battery, no AI`, 'The same battery with AI']} dark />
        </div>
      </div>
    </section>
  );
}

/**
 * Three example systems with prices, before anyone gives an address: solar on its own and with the batteries on offer, for a typical
 * home, priced from the admin's own costs and margins by the same model as the estimate. The recommended one sits in the middle.
 */
function Packages({ settings }: { settings: EstimatorSettings }) {
  const typical: Inputs = { who: 'home', yieldKwhPerKwp: 950, shade: 'none', usage: { kind: 'bill', value: 120 }, daytime: 'some', battery: false, ev: false, heatpump: false, maxPanels: 10, sizeMode: 'roof' };
  const cards = displayOrder(systemChoices(typical, settings));
  if (cards.length < 2) return null;
  const f = settings.finance;
  const gbp = (n: number) => `£${Math.round(n).toLocaleString('en-GB')}`;
  const round = (n: number) => Math.round(n / 50) * 50;
  const kit = settings.panelModel ? `${settings.panelWatts} W ${settings.panelModel} panels` : `${settings.panelWatts} W panels`;
  return (
    <section className="sec est-pkgs" aria-labelledby="est-pkgs-h">
      <div className="wrap">
        <div className="sec-head center reveal">
          <Eyebrow>Example prices</Eyebrow>
          <h2 id="est-pkgs-h">What solar costs for a typical home</h2>
          <p>Fitted prices including VAT for {cards[0].e.panels} panels on a typical South Wales home. Your estimate prices your own roof.</p>
        </div>
        <div className="est-pkgs__grid">
          {cards.map((c, i) => {
            const pay = f.figuresOn ? monthlyPayment(round(c.e.cost), f.aprPct, f.termYears) : 0;
            return (
              <article key={c.key} className={`est-pkg reveal${i ? ` d${i}` : ''}${c.pick ? ' is-pick' : ''}`}>
                {c.pick && <span className="est-pkg__flag">Our pick</span>}
                {c.imageUrl && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img className="est-pkg__img" src={c.imageUrl} alt="" width={160} height={120} loading="lazy" />
                )}
                <h3>{c.title}</h3>
                <p className="est-pkg__sub">{c.battery ? c.batteryName : 'Panels and a battery-ready inverter'}</p>
                <ul className="est-pkg__kit">
                  <li>{c.e.panels} × {kit}</li>
                  {c.e.inverter && <li>{c.e.inverter}</li>}
                  {c.battery && <li>{c.kwh} kWh of storage</li>}
                </ul>
                <div className="est-pkg__price">
                  <div>
                    <span>Fitted, from</span>
                    <b>{gbp(round(c.e.costLow))}</b>
                  </div>
                  {pay > 0 ? (
                    <div>
                      <span>Or monthly from</span>
                      <b>{gbp(pay)}</b>
                    </div>
                  ) : (
                    <div>
                      <span>Saves about</span>
                      <b>{gbp(Math.round(c.e.saving / 10) * 10)} a year</b>
                    </div>
                  )}
                </div>
                {pay > 0 && <p className="est-pkg__save">Saves about {gbp(Math.round(c.e.saving / 10) * 10)} a year</p>}
                <ToEstimator from={`package-${c.key}`}>Price my roof</ToEstimator>
              </article>
            );
          })}
        </div>
        {f.figuresOn && (
          <p className="est-pkgs__fine">
            Monthly figures are at {f.aprPct}% APR representative over {f.termYears} years, on the lowest price shown. Subject to status. Prices are a guide until your free survey gives a fixed price.
          </p>
        )}
      </div>
    </section>
  );
}

/** The rest of the page under the estimator: what we handle, the award, the brands, more than solar, why now, finance, questions, the last call to action. */
export function EstimatorExtras({ settings, logos }: { settings: EstimatorSettings; logos: BrandLogo[] }) {
  const notices = liveNotices(settings.notices);
  const f = settings.finance;
  // The representative example (only when the admin has switched figures on and given a rate): a typical home system, at the middle price.
  const eg = f.figuresOn ? homePrice(settings, 10, { batteryKwh: settings.batteries.find((b) => b.active)?.kwh ?? 0 }) : null;
  const loan = eg ? Math.round(eg.mid / 50) * 50 : 0;
  const monthly = eg ? monthlyPayment(loan, f.aprPct, f.termYears) : 0;
  const gbp = (n: number) => `£${Math.round(n).toLocaleString('en-GB')}`;
  const questions = faqs(settings);
  const faqSchema = {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: questions.map((q) => ({ '@type': 'Question', name: q.q, acceptedAnswer: { '@type': 'Answer', text: q.a } })),
  };
  return (
    <>
      {/* Everything that sells: shown on the landing step and under the results, put away while the visitor answers the questions. */}
      <div className="est-extras">
      {notices.length > 0 && (
        <section className="est-why" aria-label="Why now">
          <div className="wrap est-why__in">
            {notices.map((n) => (
              <p key={n}>{n}</p>
            ))}
          </div>
        </section>
      )}
      <Packages settings={settings} />
      <section className="sec">
        <div className="wrap">
          <div className="sec-head center reveal">
            <Eyebrow>How the estimator works</Eyebrow>
            <h2>Real data about your roof, not a rule of thumb</h2>
            <p>Most online calculators guess from a postcode. We look at your building.</p>
          </div>
          <div className="vgrid est-three">
            <div className="vcard reveal">
              <h3>1. We find your roof</h3>
              <p>Pick your address and we study aerial imagery and height data to find each face of your roof, its direction, its pitch and its shade.</p>
            </div>
            <div className="vcard reveal d1">
              <h3>2. We measure the sunshine</h3>
              <p>Europe’s PVGIS satellite data gives the yearly output for your exact location, roof direction and pitch.</p>
            </div>
            <div className="vcard reveal d2">
              <h3>3. We work out your numbers</h3>
              <p>We work through every hour of the year: what your panels make, what you use and when, and what a battery and AI control add, at your tariff’s prices.</p>
            </div>
          </div>
        </div>
      </section>
      <AiBattery settings={settings} />
      <section className="sec est-handle" aria-labelledby="est-handle-h">
        <div className="wrap">
          <div className="sec-head center reveal">
            <Eyebrow>What we handle for you</Eyebrow>
            <h2 id="est-handle-h">From the first visit to your first bill</h2>
            <p>One team does all of it, so there is nothing for you to chase.</p>
          </div>
          <ol className="est-tl">
            {TIMELINE.map((s, i) => (
              <li key={s.title} className="reveal">
                <span className="est-tl__n">{i + 1}</span>
                <h3>{s.title}</h3>
                <p>{s.text}</p>
              </li>
            ))}
          </ol>
          <div className="est-cta-row">
            <ToEstimator from="timeline">Get my estimate</ToEstimator>
            <Link className="btn est-btn-line" href="/book-a-survey?type=solar">
              Book my free survey
            </Link>
          </div>
        </div>
      </section>

      {settings.award.on && (
        <section className="sec est-award" aria-label="GoodWe award">
          <div className="wrap est-award__in">
            {settings.award.imageUrl && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={settings.award.imageUrl} alt={settings.award.title || 'GoodWe award'} width={140} height={140} loading="lazy" />
            )}
            <div>
              {settings.award.title && <h2>{settings.award.title}</h2>}
              <p>{settings.award.wording}</p>
              {settings.award.link && (
                <a className="est-link" href={settings.award.link} target="_blank" rel="noopener noreferrer">
                  Read more from GoodWe
                </a>
              )}
            </div>
          </div>
        </section>
      )}

      <Brands logos={logos} />

      <section className="sec est-more" aria-labelledby="est-more-h">
        <div className="wrap">
          <div className="sec-head center reveal">
            <Eyebrow>More than solar</Eyebrow>
            <h2 id="est-more-h">Add it to your quote</h2>
          </div>
          <div className="est-more__grid">
            {MORE.map((m) => (
              <div key={m.key} className="vcard reveal">
                <h3>{m.title}</h3>
                <p>{m.text}</p>
                <div className="est-more__acts">
                  <AddToQuote what={m.add}>Add to my quote</AddToQuote>
                  <Link className="est-link" href="/#services">
                    Learn more
                  </Link>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>


      {(f.askOn || eg) && (
        <section className="sec est-finance" aria-labelledby="est-fin-h">
          <div className="wrap">
            <div className="sec-head center">
              <Eyebrow>Paying monthly</Eyebrow>
              <h2 id="est-fin-h">{eg ? `From ${gbp(monthly)} a month` : 'Ask us about paying monthly'}</h2>
              {f.askOn && <p>Ask us about paying monthly, including the Government&rsquo;s Warm Homes Loan.</p>}
            </div>
            {eg && (
              <p className="est-finance__eg">
                Representative example: borrowing {gbp(loan)} over {f.termYears} years at {f.aprPct}% APR representative, you would pay {gbp(monthly)} a month and {gbp(monthly * f.termYears * 12)} in total. Subject to status.
              </p>
            )}
            <div className="est-cta-row">
              <Link className="btn btn-solar" href="/book-a-call">
                Ask us about it
              </Link>
              {f.link && (
                <a className="btn est-btn-line" href={f.link} target="_blank" rel="noopener noreferrer">
                  The official scheme page
                </a>
              )}
            </div>
          </div>
        </section>
      )}


      <FaqAccordion items={questions} eyebrow="About the estimator" title="Questions people ask" />
      <p className="est-talk est-talk--page">
        Still unsure? Call <a href="tel:01633965205">{PHONE}</a> or{' '}
        <a href={whatsappHref('Hi Heliaxis, I have a question about solar.')} target="_blank" rel="noopener noreferrer">
          WhatsApp us
        </a>
        .
      </p>
      <CtaBand
        variant="solar"
        eyebrow="Step one is free"
        title="Ready for exact figures?"
        text="Book a free survey. We come to you, look at your roof and give a fixed price. No obligation."
        primary={{ label: 'Book a free survey', href: '/book-a-survey?type=solar' }}
        secondary={{ label: 'Get a quote in a minute', href: '/get-a-quote' }}
      />
      </div>
      <SiteFooter />
      <ScrollReveal />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(faqSchema) }} />
    </>
  );
}
