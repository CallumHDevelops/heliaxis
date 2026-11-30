/**
 * Technology codes and project references: HX-0198 is the customer, a project is the customer ref plus
 * a code for every technology in it, always in the same order (HX-0198PV, HX-0198PVBS, HX-0198PVBSEV).
 * A repeat for the same customer takes a number (HX-0198PV2).
 *
 * The codes live in the database (hx_tech_codes, supabase/project-refs.sql) so they can be changed;
 * DEFAULT_TECH_CODES is the same list for screens that need it before it has loaded, and for tests.
 * The database builds the real reference (hx_next_project_ref); projectRef() here is the same rule, so a
 * screen can show "this will be HX-0198PVBS" before the project exists. Pure (no imports).
 */

export type TechCode = { code: string; label: string; sort: number; product_key: string | null };

export const DEFAULT_TECH_CODES: TechCode[] = [
  { code: 'PV', label: 'Solar PV', sort: 1, product_key: 'solar' },
  { code: 'BS', label: 'Battery storage', sort: 2, product_key: 'battery' },
  { code: 'EV', label: 'EV charger', sort: 3, product_key: 'ev' },
  { code: 'AC', label: 'General electrics', sort: 4, product_key: 'electrics' },
  { code: 'HP', label: 'Heat pump', sort: 5, product_key: 'heatpump' },
  { code: 'IR', label: 'Infrared heating', sort: 6, product_key: 'infrared' },
];

/** The codes for a list of products ("solar", "battery"…), in the fixed order. Products with no code (LED, other) are ignored. */
export function codesFromProducts(products: readonly string[] | null | undefined, codes: readonly TechCode[] = DEFAULT_TECH_CODES): string[] {
  const have = new Set(products ?? []);
  return [...codes].filter((c) => c.product_key && have.has(c.product_key)).sort((a, b) => a.sort - b.sort).map((c) => c.code);
}

/** Any list of codes, de-duplicated, unknown ones dropped, in the fixed order (whatever order the quote listed them in). */
export function orderCodes(input: readonly string[] | null | undefined, codes: readonly TechCode[] = DEFAULT_TECH_CODES): string[] {
  const have = new Set((input ?? []).map((c) => c.trim().toUpperCase()));
  return [...codes].filter((c) => have.has(c.code)).sort((a, b) => a.sort - b.sort).map((c) => c.code);
}

/**
 * The reference a new project would get: customer ref + codes, then 2, 3… if that ref has been used.
 * `taken` is every reference ever issued (live projects and retired ones). Null when no technology is known.
 */
export function projectRef(customerRef: string, input: readonly string[], taken: Iterable<string> = [], codes: readonly TechCode[] = DEFAULT_TECH_CODES): string | null {
  const joined = orderCodes(input, codes).join('');
  if (!customerRef || !joined) return null;
  const used = new Set([...taken].map((r) => r.toUpperCase()));
  const base = `${customerRef}${joined}`;
  let n = 1;
  let cand = base;
  while (used.has(cand.toUpperCase())) cand = `${base}${++n}`;
  return cand;
}

/** The pieces of a project reference: customer, technology codes, repeat number. Null for anything else (a customer ref, an old HX-0042-2). */
export function parseProjectRef(ref: string | null | undefined): { customer: string; codes: string[]; repeat: number } | null {
  const m = /^(HX-\d{4,})((?:[A-Z]{2})+?)(\d*)$/.exec((ref ?? '').trim().toUpperCase());
  if (!m) return null;
  return { customer: m[1], codes: m[2].match(/.{2}/g) ?? [], repeat: m[3] ? Number(m[3]) : 1 };
}

/** HX-0198PVBS looks like a project ref, HX-0198 is a customer ref. */
export const isProjectRef = (ref: string | null | undefined) => parseProjectRef(ref) !== null;

/** A project ref anywhere in free text (a supplier invoice header, an order reference): HX-0198PVBS, hx0198 pv bs, HX 0198PV2. Only real codes count, so "HX-0198PV on site" is HX-0198PV. */
export function findProjectRefs(text: string, codes: readonly TechCode[] = DEFAULT_TECH_CODES): string[] {
  const one = codes.map((c) => c.code).join('|');
  const re = new RegExp(`\\bHX[\\s-]?(\\d{4,6})((?:\\s?(?:${one}))+)\\s?(\\d{0,2})(?![A-Za-z0-9])`, 'gi');
  const out = new Set<string>();
  for (const m of text.matchAll(re)) out.add(`HX-${m[1]}${m[2].replace(/\s/g, '').toUpperCase()}${m[3] || ''}`);
  return [...out];
}
