import { toPence, toPounds } from '@/lib/qbo/money';
import { TECHS } from './filters';
import { gbp2 } from './format';
import type { FinanceSettings } from './settings';

/**
 * Finance settings: the form's values in, checked settings out. Pure (no database, no clock), so every rule is tested.
 * Money is typed in pounds on the form and stored in integer pence; the conversion is toPence, nowhere else.
 * The form sends only the keys it changed; an unknown key, a wrong type or a value out of range is an error, never a guess.
 */

export type SettingKey = keyof FinanceSettings;
export type Frequency = FinanceSettings['recurring'][number]['frequency'];

export const FREQUENCIES: readonly Frequency[] = ['weekly', 'monthly', 'quarterly', 'yearly'];
/** Pipeline stages that carry a value, so a win probability (dashboard spec §4.3). Leads and surveys carry none. */
export const PROBABILITY_STAGES = ['quote_sent', 'accepted', 'scheduled', 'installing', 'handed_over', 'invoiced', 'paid'] as const;
export const MAX_RECURRING = 100;
export const MAX_VAT_PAYMENTS = 40;
/** £100m: far above anything Heliaxis would type, but stops a slipped key making a nonsense forecast. */
export const MAX_POUNDS = 100_000_000;

/** Form shapes: as the settings, but amounts in pounds (a string as typed, or a number). */
export type RecurringForm = { name: string; amount_pounds: string | number; frequency: string; next_date: string; category?: string };
export type VatForm = { name: string; amount_pounds: string | number; date: string };
export type SettingsForm = {
  fy_start_month: number | string;
  minimum_balance_pounds: number | string;
  overrun_pct: number | string;
  amber_points: number | string;
  target_margin_pct: Record<string, number | string>;
  win_probability: Record<string, number | string>;
  default_days_late: number | string;
  overdue_in: string;
  concentration_pct: number | string;
  freshness_hours: number | string;
  recurring: RecurringForm[];
  vat_payments: VatForm[];
  cis_payment_day: number | string;
  weekly_report_email: boolean;
};
type FormKey = keyof SettingsForm;

/** Which setting each form field writes. */
export const FORM_TO_SETTING: Record<FormKey, SettingKey> = {
  fy_start_month: 'fy_start_month',
  minimum_balance_pounds: 'minimum_balance_pence',
  overrun_pct: 'overrun_pct',
  amber_points: 'amber_points',
  target_margin_pct: 'target_margin_pct',
  win_probability: 'win_probability',
  default_days_late: 'default_days_late',
  overdue_in: 'overdue_in',
  concentration_pct: 'concentration_pct',
  freshness_hours: 'freshness_hours',
  recurring: 'recurring',
  vat_payments: 'vat_payments',
  cis_payment_day: 'cis_payment_day',
  weekly_report_email: 'weekly_report_email',
};

export type ValidationResult = { ok: true; values: Partial<FinanceSettings> } | { ok: false; errors: Record<string, string> };

class Bad extends Error {}
const fail = (msg: string): never => {
  throw new Bad(msg);
};

/** A number as typed: a finite number, or a string of digits with an optional sign and decimals. No blanks, no "1e3". */
function num(v: unknown, label: string): number {
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) fail(`${label} must be a number.`);
    return v;
  }
  if (typeof v === 'string') {
    const s = v.trim();
    if (/^-?\d+(\.\d+)?$/.test(s)) return Number(s);
  }
  return fail(`${label} must be a number.`);
}

const decimals = (n: number) => {
  const s = String(n);
  const i = s.indexOf('.');
  return i < 0 ? 0 : s.length - i - 1;
};

function int(v: unknown, label: string, min: number, max: number): number {
  const n = num(v, label);
  if (!Number.isInteger(n)) fail(`${label} must be a whole number.`);
  if (n < min || n > max) fail(`${label} must be between ${min} and ${max}.`);
  return n;
}

/** A percentage or points figure: up to 2 decimal places, within the range. */
function pct(v: unknown, label: string, min: number, max: number): number {
  const n = num(v, label);
  if (decimals(n) > 2) fail(`${label} can have at most 2 decimal places.`);
  if (n < min || n > max) fail(`${label} must be between ${min} and ${max}.`);
  return n;
}

/**
 * Pounds as typed ("1,250.50", "£1250.5", 1250.5) → integer pence via toPence. At most 2 decimal places: a third would be
 * rounded silently, so it is refused instead.
 */
export function parsePounds(v: unknown, label: string, opts: { min?: number; max?: number } = {}): number {
  let n: number;
  if (typeof v === 'string') {
    const s = v.trim().replace(/^£/, '').replace(/,(?=\d{3}(\D|$))/g, '');
    if (!/^-?\d+(\.\d{1,2})?$/.test(s)) return fail(`${label} must be an amount in pounds, like 1250.00.`);
    n = Number(s);
  } else if (typeof v === 'number' && Number.isFinite(v)) {
    if (decimals(v) > 2) return fail(`${label} can have at most 2 decimal places (pence).`);
    n = v;
  } else return fail(`${label} must be an amount in pounds, like 1250.00.`);
  const min = opts.min ?? 0;
  const max = opts.max ?? MAX_POUNDS;
  if (n < min || n > max) fail(`${label} must be between £${min.toLocaleString('en-GB')} and £${max.toLocaleString('en-GB')}.`);
  return toPence(n);
}

/** A real calendar date written YYYY-MM-DD (2026-02-30 is refused). */
export function isIsoDate(v: unknown): v is string {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const [y, m, d] = v.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return y >= 2000 && y <= 2100 && dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function date(v: unknown, label: string): string {
  if (!isIsoDate(v)) fail(`${label} must be a date written YYYY-MM-DD.`);
  return v as string;
}

function text(v: unknown, label: string, max: number, required = true): string {
  if (v === undefined || v === null) {
    if (required) fail(`${label} is required.`);
    return '';
  }
  if (typeof v !== 'string') return fail(`${label} must be text.`);
  const s = v.trim().replace(/\s+/g, ' ');
  if (required && !s) fail(`${label} is required.`);
  if (s.length > max) fail(`${label} can be at most ${max} characters.`);
  return s;
}

function record(v: unknown, label: string): Record<string, unknown> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) fail(`${label} must be a list of values.`);
  return v as Record<string, unknown>;
}

function list(v: unknown, label: string, max: number): unknown[] {
  if (!Array.isArray(v)) fail(`${label} must be a list.`);
  const a = v as unknown[];
  if (a.length > max) fail(`${label} can have at most ${max} rows.`);
  return a;
}

/** One validator per form field. Each returns the stored value, or throws Bad with a message for the person. */
const FIELDS: { [K in FormKey]: (v: unknown) => FinanceSettings[(typeof FORM_TO_SETTING)[K]] } = {
  fy_start_month: (v) => int(v, 'Financial year start month', 1, 12),
  minimum_balance_pounds: (v) => parsePounds(v, 'Minimum cash balance'),
  overrun_pct: (v) => pct(v, 'Overrun threshold', 0, 100),
  amber_points: (v) => pct(v, 'Amber band', 0, 50),
  target_margin_pct: (v) => {
    const r = record(v, 'Target gross margin');
    const out: Record<string, number> = {};
    for (const k of Object.keys(r)) if (!(TECHS as readonly string[]).includes(k)) fail(`Target gross margin: ${k} is not a technology code.`);
    for (const t of TECHS) if (t in r) out[t] = pct(r[t], `Target gross margin for ${t}`, 0, 100);
    return out;
  },
  win_probability: (v) => {
    const r = record(v, 'Win probability');
    const out: Record<string, number> = {};
    for (const k of Object.keys(r)) if (!(PROBABILITY_STAGES as readonly string[]).includes(k)) fail(`Win probability: ${k} is not a pipeline stage with a value.`);
    if (!('quote_sent' in r)) fail('Win probability for “quote sent” is required.');
    for (const s of PROBABILITY_STAGES) if (s in r) out[s] = int(r[s], `Win probability (${s.replace('_', ' ')})`, 0, 100);
    return out;
  },
  default_days_late: (v) => int(v, 'Default days late', 0, 60),
  overdue_in: (v) => (v === 'week1' || v === 'week2' ? v : fail('Overdue invoices must go in week 1 or week 2.')),
  concentration_pct: (v) => pct(v, 'Concentration warning', 1, 100),
  freshness_hours: (v) => int(v, 'Data freshness warning', 1, 720),
  recurring: (v) =>
    list(v, 'Recurring costs', MAX_RECURRING).map((row, i) => {
      const n = `Recurring cost ${i + 1}`;
      const r = record(row, n);
      const frequency = r.frequency;
      if (!(FREQUENCIES as readonly unknown[]).includes(frequency)) fail(`${n}: how often must be weekly, monthly, quarterly or yearly.`);
      const category = text(r.category, `${n}: category`, 40, false);
      return {
        name: text(r.name, `${n}: name`, 80),
        amount_pence: parsePounds(r.amount_pounds, `${n}: amount`, { min: 0.01 }),
        frequency: frequency as Frequency,
        next_date: date(r.next_date, `${n}: next date`),
        ...(category ? { category } : {}),
      };
    }),
  vat_payments: (v) =>
    list(v, 'VAT payments', MAX_VAT_PAYMENTS).map((row, i) => {
      const n = `VAT payment ${i + 1}`;
      const r = record(row, n);
      return { name: text(r.name, `${n}: name`, 80), amount_pence: parsePounds(r.amount_pounds, `${n}: amount`), date: date(r.date, `${n}: date`) };
    }),
  // 1 to 28 so the day exists in every month.
  cis_payment_day: (v) => int(v, 'CIS payment day', 1, 28),
  weekly_report_email: (v) => (typeof v === 'boolean' ? v : fail('The weekly report email must be on or off.')),
};

/**
 * Checks the fields the form sent. All or nothing: if any field is wrong, nothing is saved and every error is returned,
 * keyed by form field. An empty change set is an error too (nothing to save).
 */
export function validateSettings(input: unknown): ValidationResult {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return { ok: false, errors: { _: 'Nothing to save.' } };
  const errors: Record<string, string> = {};
  const values: Record<string, unknown> = {};
  const keys = Object.keys(input);
  if (keys.length === 0) return { ok: false, errors: { _: 'Nothing to save.' } };
  for (const k of keys) {
    if (!(k in FIELDS)) {
      errors[k] = 'This is not a Finance setting.';
      continue;
    }
    try {
      const key = k as FormKey;
      values[FORM_TO_SETTING[key]] = FIELDS[key]((input as Record<string, unknown>)[k]);
    } catch (e) {
      if (e instanceof Bad) errors[k] = e.message;
      else throw e;
    }
  }
  if (Object.keys(errors).length) return { ok: false, errors };
  return { ok: true, values: values as Partial<FinanceSettings> };
}

/** Same value, whatever order the object keys were stored in. */
export function stableJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stableJson).join(',')}]`;
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o)
      .filter((k) => o[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stableJson(o[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(v);
}

/** The settings that really changed, so the audit log is not filled with "20 → 20". */
export function changedSettings(current: FinanceSettings, next: Partial<FinanceSettings>): Partial<FinanceSettings> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(next)) if (stableJson(current[k as SettingKey]) !== stableJson(v)) out[k] = v;
  return out as Partial<FinanceSettings>;
}

/** The stored settings as the form shows them (pence → pounds with toPounds, two decimal places). */
export function settingsToForm(s: FinanceSettings): SettingsForm {
  const pounds = (p: number) => toPounds(p).toFixed(2);
  return {
    fy_start_month: s.fy_start_month,
    minimum_balance_pounds: pounds(s.minimum_balance_pence),
    overrun_pct: s.overrun_pct,
    amber_points: s.amber_points,
    target_margin_pct: { ...s.target_margin_pct },
    win_probability: { ...s.win_probability },
    default_days_late: s.default_days_late,
    overdue_in: s.overdue_in,
    concentration_pct: s.concentration_pct,
    freshness_hours: s.freshness_hours,
    recurring: s.recurring.map((r) => ({ name: r.name, amount_pounds: pounds(r.amount_pence), frequency: r.frequency, next_date: r.next_date, category: r.category ?? '' })),
    vat_payments: s.vat_payments.map((v) => ({ name: v.name, amount_pounds: pounds(v.amount_pence), date: v.date })),
    cis_payment_day: s.cis_payment_day,
    weekly_report_email: s.weekly_report_email,
  };
}

export const SETTING_LABEL: Record<SettingKey, string> = {
  fy_start_month: 'Financial year start',
  minimum_balance_pence: 'Minimum cash balance',
  overrun_pct: 'Overrun threshold',
  amber_points: 'Amber band',
  target_margin_pct: 'Target gross margin',
  win_probability: 'Win probability',
  default_days_late: 'Default days late',
  overdue_in: 'Overdue invoices in',
  concentration_pct: 'Concentration warning',
  freshness_hours: 'Data freshness warning',
  recurring: 'Recurring costs',
  vat_payments: 'VAT payments (estimates)',
  cis_payment_day: 'CIS payment day',
  weekly_report_email: 'Weekly report email',
};

export const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** A logged value (old or new) in words for the change log. Unknown shapes are shown briefly, never as raw JSON dumps. */
export function describeSetting(key: string, v: unknown): string {
  if (v === null || v === undefined) return 'not set';
  switch (key) {
    case 'fy_start_month':
      return typeof v === 'number' && v >= 1 && v <= 12 ? MONTH_NAMES[v - 1] : String(v);
    case 'minimum_balance_pence':
      return typeof v === 'number' ? gbp2(v) : String(v);
    case 'overrun_pct':
    case 'concentration_pct':
      return `${v}%`;
    case 'amber_points':
      return `${v} points`;
    case 'default_days_late':
      return `${v} days`;
    case 'freshness_hours':
      return `${v} hours`;
    case 'cis_payment_day':
      return `day ${v}`;
    case 'overdue_in':
      return v === 'week2' ? 'week 2' : v === 'week1' ? 'week 1' : String(v);
    case 'target_margin_pct':
    case 'win_probability':
      if (typeof v !== 'object' || Array.isArray(v)) return String(v);
      return Object.entries(v as Record<string, unknown>).map(([k, n]) => `${k.replace('_', ' ')} ${n}%`).join(', ') || 'none';
    case 'recurring':
    case 'vat_payments': {
      if (!Array.isArray(v)) return String(v);
      if (v.length === 0) return 'none';
      const rows = v as { name?: unknown; amount_pence?: unknown }[];
      const shown = rows.slice(0, 3).map((r) => `${String(r.name ?? '?')} ${typeof r.amount_pence === 'number' ? gbp2(r.amount_pence) : ''}`.trim());
      return `${v.length} row${v.length === 1 ? '' : 's'}: ${shown.join('; ')}${v.length > 3 ? '; …' : ''}`;
    }
    default:
      return typeof v === 'object' ? 'changed' : String(v);
  }
}
