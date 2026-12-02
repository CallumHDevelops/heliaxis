import type { Metadata } from 'next';
import { withSeoOverride } from '@/lib/seo/overrides';
import './solar-estimator.css';
import './estimator-v3.css';
import './estimator-sections.css';
import './estimator-v5.css';
import { publicSettings } from '@/lib/estimator/calc';
import { readEstimatorSettings } from '@/lib/estimator/settings';
import { SolarEstimatorApp } from './SolarEstimatorApp';
import { EstimatorExtras } from './EstimatorExtras';
import { getPublishedLogos } from '@/lib/cms';
import { schemaReady } from '@/lib/schema-ready';
import { getBookingSettings } from '@/lib/booking/settings-server';
import { OFFICE_PHONE } from '@/lib/booking/book';
import { turnstileOn } from '@/lib/booking/rate-limit';
import type { BookingSetup } from './BookStep';
import '@/components/booking/booking.css';

/** The online booking form's settings for the estimator's last step: null when they cannot be read (the step falls back to the enquiry form). */
async function bookingSetup(): Promise<BookingSetup | null> {
  try {
    const [ready, s] = await Promise.all([schemaReady(), getBookingSettings()]);
    return {
      enabled: ready.booking && s.enabled && s.surveyors.length > 0,
      durations: s.durations,
      intro: s.advanced.intro,
      turnstileSiteKey: turnstileOn() ? process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY || null : null,
      whatsapp: (process.env.NEXT_PUBLIC_WHATSAPP_NUMBER || '441633965439').replace(/\D/g, ''),
      phone: OFFICE_PHONE,
      year: new Date().getFullYear(),
    };
  } catch {
    return null;
  }
}

export const revalidate = 300;

const META: Metadata = {
  title: 'Solar Panel Calculator for South Wales',
  description: 'Free solar estimator: six quick questions for the system size, yearly saving, cost and payback for your home or business in South Wales, using satellite weather data for your postcode.',
  alternates: { canonical: '/solar-estimator' },
};

/** The page's title and description, with any change approved in the SEO report on top. */
export async function generateMetadata(): Promise<Metadata> {
  return withSeoOverride('/solar-estimator', META);
}

export default async function SolarEstimatorPage() {
  const [settings, logos, setup] = await Promise.all([readEstimatorSettings(), getPublishedLogos(), bookingSetup()]);
  return (
    <>
      <SolarEstimatorApp settings={publicSettings(settings)} roofLookup={!!process.env.GOOGLE_SOLAR_API_KEY} addressPicker={!!process.env.IDEAL_POSTCODES_API_KEY} bookingSetup={setup} />
      <EstimatorExtras settings={settings} logos={logos} />
    </>
  );
}
