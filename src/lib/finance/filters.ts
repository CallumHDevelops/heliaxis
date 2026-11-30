/**
 * The dashboard's filters, held in the URL so a view can be bookmarked and shared:
 *   /admin/finance/projects?tech=PV&period=ytd&compare=prev
 * Periods follow the spec: weeks run Monday to Sunday in London time, the financial year starts on
 * `fyStartMonth` (1 September unless Finance settings say otherwise). Pure: no imports, no clock of its own.
 */

export const PERIODS = [
  { key: 'week', label: 'This week' },
  { key: 'month', label: 'This month' },
  { key: 'lastmonth', label: 'Last month' },
  { key: 'quarter', label: 'This quarter' },
  { key: 'ytd', label: 'Year to date' },
  { key: 'l12m', label: 'Last 12 months' },
  { key: 'custom', label: 'Custom' },
] as const;
export type PeriodKey = (typeof PERIODS)[number]['key'];

export const COMPARES = [
  { key: 'prev', label: 'Previous period' },
  { key: 'yoy', label: 'Same period last year' },
  { key: 'budget', label: 'Budget' },
  { key: 'none', label: 'None' },
] as const;
export type CompareKey = (typeof COMPARES)[number]['key'];

export const TECHS = ['PV', 'BS', 'EV', 'AC', 'HP', 'IR'] as const;

export type FinanceFilters = { period: PeriodKey; compare: CompareKey; tech: string | null; from: string | null; to: string | null };
export const DEFAULT_FILTERS: FinanceFilters = { period: 'month', compare: 'prev', tech: null, from: null, to: null };

const ISO = /^\d{4}-\d{2}-\d{2}$/;

/** Reads the filters from URL parameters, ignoring anything it does not recognise. */
export function parseFilters(sp: Record<string, string | string[] | undefined>, techCodes: readonly string[] = TECHS): FinanceFilters {
  const one = (k: string) => (Array.isArray(sp[k]) ? (sp[k] as string[])[0] : (sp[k] as string | undefined));
  const period = PERIODS.find((p) => p.key === one('period'))?.key ?? DEFAULT_FILTERS.period;
  const compare = COMPARES.find((c) => c.key === one('compare'))?.key ?? DEFAULT_FILTERS.compare;
  const t = (one('tech') ?? '').toUpperCase();
  const from = one('from') && ISO.test(one('from')!) ? one('from')! : null;
  const to = one('to') && ISO.test(one('to')!) ? one('to')! : null;
  return { period: period === 'custom' && !(from && to && from <= to) ? DEFAULT_FILTERS.period : period, compare, tech: techCodes.includes(t) ? t : null, from, to };
}

/** The filters as a query string (only what differs from the defaults), for links that keep the view. */
export function filtersQuery(f: Partial<FinanceFilters>): string {
  const q = new URLSearchParams();
  if (f.period && f.period !== DEFAULT_FILTERS.period) q.set('period', f.period);
  if (f.compare && f.compare !== DEFAULT_FILTERS.compare) q.set('compare', f.compare);
  if (f.tech) q.set('tech', f.tech);
  if (f.period === 'custom' && f.from && f.to) {
    q.set('from', f.from);
    q.set('to', f.to);
  }
  const s = q.toString();
  return s ? `?${s}` : '';
}

/* ── Dates: whole days in London time, as ISO strings (YYYY-MM-DD) ───────────────────────── */

const pad = (n: number) => String(n).padStart(2, '0');
const iso = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;
const utc = (s: string) => Date.parse(`${s}T12:00:00Z`);
const fromUtc = (ms: number) => new Date(ms).toISOString().slice(0, 10);
export const addDays = (s: string, n: number) => fromUtc(utc(s) + n * 86_400_000);
const dow = (s: string) => (new Date(utc(s)).getUTCDay() + 6) % 7; // Monday = 0

/** Today's date in London (the clock changes on the last Sundays of March and October). */
export function londonDay(now: number): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(now));
}

export const mondayOf = (day: string) => addDays(day, -dow(day));

export type Range = { from: string; to: string };

const lastDayOfMonth = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const addMonths = (y: number, m: number, n: number) => {
  const t = y * 12 + (m - 1) + n;
  return { y: Math.floor(t / 12), m: (t % 12) + 1 };
};

/** The first day of the financial year that contains `day`. */
export function fyStart(day: string, fyStartMonth = 9): string {
  const y = Number(day.slice(0, 4));
  const m = Number(day.slice(5, 7));
  return iso(m >= fyStartMonth ? y : y - 1, fyStartMonth, 1);
}

/** The period as inclusive first and last days. */
export function periodRange(f: Pick<FinanceFilters, 'period' | 'from' | 'to'>, now: number, fyStartMonth = 9): Range {
  const today = londonDay(now);
  const y = Number(today.slice(0, 4));
  const m = Number(today.slice(5, 7));
  switch (f.period) {
    case 'week': {
      const mon = mondayOf(today);
      return { from: mon, to: addDays(mon, 6) };
    }
    case 'lastmonth': {
      const p = addMonths(y, m, -1);
      return { from: iso(p.y, p.m, 1), to: iso(p.y, p.m, lastDayOfMonth(p.y, p.m)) };
    }
    case 'quarter': {
      // Quarters run from the financial year's first month, not the calendar's.
      const start = fyStart(today, fyStartMonth);
      const sm = Number(start.slice(5, 7));
      const sy = Number(start.slice(0, 4));
      const elapsed = (y - sy) * 12 + (m - sm);
      const q = Math.floor(elapsed / 3) * 3;
      const a = addMonths(sy, sm, q);
      const b = addMonths(sy, sm, q + 2);
      return { from: iso(a.y, a.m, 1), to: iso(b.y, b.m, lastDayOfMonth(b.y, b.m)) };
    }
    case 'ytd':
      return { from: fyStart(today, fyStartMonth), to: today };
    case 'l12m': {
      const a = addMonths(y, m, -11);
      return { from: iso(a.y, a.m, 1), to: today };
    }
    case 'custom':
      return { from: f.from ?? today, to: f.to ?? today };
    case 'month':
    default:
      return { from: iso(y, m, 1), to: iso(y, m, lastDayOfMonth(y, m)) };
  }
}

const daysBetween = (a: string, b: string) => Math.round((utc(b) - utc(a)) / 86_400_000);

/** The period to compare against: the one just before (same length), or the same dates a year earlier. Null for none or budget. */
export function compareRange(r: Range, compare: CompareKey): Range | null {
  if (compare === 'prev') {
    const len = daysBetween(r.from, r.to) + 1;
    return { from: addDays(r.from, -len), to: addDays(r.from, -1) };
  }
  if (compare === 'yoy') {
    const shift = (s: string) => {
      const y = Number(s.slice(0, 4)) - 1;
      const m = Number(s.slice(5, 7));
      const d = Math.min(Number(s.slice(8, 10)), lastDayOfMonth(y, m));
      return iso(y, m, d);
    };
    return { from: shift(r.from), to: shift(r.to) };
  }
  return null;
}

/** The range for these filters as of right now. Pages call this so they never read the clock themselves. */
export const currentRange = (f: Pick<FinanceFilters, 'period' | 'from' | 'to'>, fyStartMonth = 9): Range => periodRange(f, Date.now(), fyStartMonth);
