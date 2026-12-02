/** Wording the estimator page, the PDF and the emails share, so what we promise is said once. Nothing here claims more than Heliaxis does. */
export const TIMELINE: { title: string; text: string }[] = [
  { title: 'Free survey', text: 'We visit, check your roof, shading and electrics, and give you a fixed price in writing.' },
  { title: 'Design (MCS)', text: 'We design the system to MCS standards so it suits your roof and how you use electricity.' },
  { title: 'Grid application', text: 'G98 or G99 with your network operator. We deal with National Grid or your DNO, so you don’t have to.' },
  { title: 'Installation', text: 'Usually one to two days, with scaffolding, panels, inverter, battery and all the electrical work.' },
  { title: 'Commissioning and MCS certificate', text: 'We test and commission it, then hand over your MCS certificate and handover pack.' },
  { title: 'Tariff set-up', text: 'We help you register for the Smart Export Guarantee and pick a tariff that pays you for what you export and lets your battery charge cheaply overnight.' },
];

export const ESTIMATE_SMALL_PRINT = 'This is an estimate based on the answers you gave and satellite data. A free survey confirms the final design and price. Savings depend on your usage, tariff and future energy prices.';

export const QUOTE_VALID_DAYS = 30;

export const SITE_URL = () => (process.env.NEXT_PUBLIC_SITE_URL || 'https://heliaxis.co.uk').replace(/\/$/, '');

/** The page that books the survey, carrying the quote's reference. */
export const surveyUrl = (reference: string, postcode?: string) => `${SITE_URL()}/book-a-survey?type=solar${postcode ? `&postcode=${encodeURIComponent(postcode)}` : ''}&ref=${encodeURIComponent(reference)}`;

/** The questions people ask about the estimator, answered once: the page's FAQ and the booking step both use them. */
export const estimatorFaqs = (s: { workmanshipYears: number }): { id: string; q: string; a: string }[] => [
  { id: 'Q/01', q: 'How accurate is this?', a: 'It is a good guide, not a quote. We use satellite weather data for your postcode and, where we can find your house, the shape, direction and shading of your actual roof. The price is a range, and your free survey gives the fixed figure.' },
  { id: 'Q/02', q: 'Do I need planning permission?', a: 'For most homes solar is permitted development, so no. Listed buildings, conservation areas and some commercial sites are exceptions, and we confirm this at survey.' },
  { id: 'Q/03', q: 'What is G99, and will you handle it?', a: 'G98 and G99 are the rules for connecting solar to the grid. A single-phase system with an inverter up to 3.68 kW just needs your network operator told after the install (G98). Anything bigger needs their approval before we install (G99). Either way, we handle the application for you.' },
  { id: 'Q/04', q: 'What happens on the survey?', a: 'We visit, look at your roof, shading, electrics and meter, talk through your options and give you a fixed price in writing. It is free, with no obligation and no pushy sales.' },
  { id: 'Q/05', q: 'Can I add a battery later?', a: 'Yes. We fit a GoodWe hybrid inverter on home systems, so it is ready for a battery whether or not you fit one now. If you already have solar, we can add a battery on its own.' },
  { id: 'Q/06', q: 'What warranties come with GoodWe kit?', a: `GoodWe’s own manufacturer warranty covers the inverter and battery. The length depends on the model, and we put the exact terms in your quote.${s.workmanshipYears > 0 ? ` Our workmanship is covered for ${s.workmanshipYears} years.` : ''}` },
  { id: 'Q/07', q: 'How long does the install take?', a: 'Usually one to two days for a home system. The grid application, which we handle, runs alongside the planning of your install.' },
  { id: 'Q/08', q: 'What happens to my details?', a: 'Only what you choose to send us. We use your details to send you your quote and reply to your enquiry. We only message you on WhatsApp if you say that is OK. See our privacy policy.' },
];
