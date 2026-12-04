/**
 * Call settings (CRM settings › Calls), kept in cms_kv 'calls-settings'. Types, defaults and the
 * cleaner: safe in the browser.
 */

export type CallSettings = {
  /** Words AssemblyAI should get right (keyterms_prompt). Staff names are added automatically. */
  keyterms: string[];
  /** Write a short summary back to the call in Rinkel as a note. */
  rinkelNotes: boolean;
  /**
   * Retention. A recording on a job is kept until the workmanship warranty (CRM settings › Handover
   * pack) has run out from the job's handover; while a job is open it is always kept. Recordings with
   * no job (unmatched, lost, suppliers) go after `audioMonthsUnlinked`. The transcript and analysis stay.
   */
  followWarranty: boolean;
  audioMonthsUnlinked: number;
  /** Used when followWarranty is on but no warranty term has been set yet. */
  fallbackWarrantyYears: number;
};

export const DEFAULT_KEYTERMS = [
  'Heliaxis',
  'solar PV',
  'kWp',
  'kWh',
  'battery storage',
  'BESS',
  'air source heat pump',
  'ASHP',
  'infrared heating',
  'inverter',
  'hybrid inverter',
  'scaffolding',
  'scaffold',
  'DNO',
  'G98',
  'G99',
  'MCS',
  'SEG',
  'Smart Export Guarantee',
  'Boiler Upgrade Scheme',
  'BUS grant',
  'ECO4',
  'EPC',
  'heat loss',
  'bird mesh',
  'optimisers',
  'deposit',
  'survey',
  'Octopus',
  'Newport',
];

export const DEFAULT_CALL_SETTINGS: CallSettings = {
  keyterms: DEFAULT_KEYTERMS,
  rinkelNotes: false,
  followWarranty: true,
  audioMonthsUnlinked: 24,
  fallbackWarrantyYears: 10,
};

export function cleanCallSettings(v: Partial<CallSettings> | null | undefined): CallSettings {
  const d = DEFAULT_CALL_SETTINGS;
  const num = (x: unknown, min: number, max: number, def: number) => {
    const n = Math.round(Number(x));
    return Number.isFinite(n) && n >= min && n <= max ? n : def;
  };
  const terms = Array.isArray(v?.keyterms)
    ? [...new Set(v!.keyterms.map((t) => String(t).replace(/\s+/g, ' ').trim()).filter((t) => t && t.split(' ').length <= 6))].slice(0, 300)
    : d.keyterms;
  return {
    keyterms: terms,
    rinkelNotes: typeof v?.rinkelNotes === 'boolean' ? v.rinkelNotes : d.rinkelNotes,
    followWarranty: typeof v?.followWarranty === 'boolean' ? v.followWarranty : d.followWarranty,
    audioMonthsUnlinked: num(v?.audioMonthsUnlinked, 1, 240, d.audioMonthsUnlinked),
    fallbackWarrantyYears: num(v?.fallbackWarrantyYears, 1, 50, d.fallbackWarrantyYears),
  };
}
