import 'server-only';
import { createAdminClient } from '@/lib/supabase/admin';
import { VAT_RATES } from '@/lib/quotes/types';
import { qboQuery } from './client';
import type { QboMappings, QboRef } from './mapping-types';

/**
 * HAP → QuickBooks mappings, set by an admin on Finance › QuickBooks › VAT and item mappings (supabase/invoices.sql):
 *  - VAT rate (0, 5, 20) → TaxCode. A rate with no mapping BLOCKS a push; there is never a default tax code.
 *  - line category (default, deposit, panels, …) → Item (and so its income account).
 *  - technology code (PV … IR, OH for overheads) → Class, set per line.
 * Nothing here is hardcoded to a QuickBooks id: the ids come from the admin's choice, checked against QuickBooks on save.
 * QuickBooks is read only when the admin opens the mapping page or saves a mapping (CorePlus reads), never on other pages.
 */

export type MapKind = 'tax' | 'item' | 'cls';

export const ITEM_CATEGORIES = ['default', 'deposit', 'panels', 'inverter', 'battery', 'ev_charger', 'heat_pump', 'labour', 'scaffolding', 'electrical', 'other'] as const;
export const CLASS_CODES = ['PV', 'BS', 'EV', 'AC', 'HP', 'IR', 'OH'] as const;

export const ITEM_CATEGORY_LABEL: Record<(typeof ITEM_CATEGORIES)[number], string> = {
  default: 'Default (lines with no category)',
  deposit: 'Deposit',
  panels: 'Panels',
  inverter: 'Inverter',
  battery: 'Battery',
  ev_charger: 'EV charger',
  heat_pump: 'Heat pump',
  labour: 'Labour',
  scaffolding: 'Scaffolding',
  electrical: 'Electrical',
  other: 'Other',
};
export const CLASS_LABEL: Record<(typeof CLASS_CODES)[number], string> = {
  PV: 'PV · Solar PV',
  BS: 'BS · Battery storage',
  EV: 'EV · EV chargers',
  AC: 'AC · General electrics',
  HP: 'HP · Heat pumps',
  IR: 'IR · Infrared heating',
  OH: 'OH · Overheads',
};

/** The keys each map must cover. Tax keys are the VAT rates as strings ('0', '5', '20'), as in QboMappings. */
export const MAP_KEYS: Record<MapKind, readonly string[]> = {
  tax: VAT_RATES.map(String),
  item: ITEM_CATEGORIES,
  cls: CLASS_CODES,
};

const TABLES = {
  tax: { table: 'qbo_tax_code_map', key: 'vat_rate', id: 'qbo_tax_code_id', name: 'qbo_tax_code_name', entity: 'TaxCode' },
  item: { table: 'qbo_item_map', key: 'category', id: 'qbo_item_id', name: 'qbo_item_name', entity: 'Item' },
  cls: { table: 'qbo_class_map', key: 'tech_code', id: 'qbo_class_id', name: 'qbo_class_name', entity: 'Class' },
} as const;

export const emptyMappings = (): QboMappings => ({ tax: {}, item: {}, cls: {} });

/**
 * A VAT rate as the map key: 20, '20', '20.0' and ' 20.00 ' all become '20'. Anything that is not plainly a
 * non-negative decimal (blank, '0x14', '2e1', '-5', NaN, null, …) is null, never guessed onto a real rate. Pure.
 */
export function rateKey(v: unknown): string | null {
  if (typeof v === 'number') return Number.isFinite(v) && v >= 0 ? String(v === 0 ? 0 : v) : null;
  if (typeof v !== 'string') return null;
  const t = v.trim();
  return /^\d+(\.\d+)?$/.test(t) ? String(Number(t)) : null;
}

/** Rows from the three tables → QboMappings. Rows with a key outside the known list are ignored. Pure. */
export function rowsToMappings(rows: Record<MapKind, Record<string, unknown>[]>): QboMappings {
  const out = emptyMappings();
  for (const kind of ['tax', 'item', 'cls'] as const) {
    const t = TABLES[kind];
    for (const r of rows[kind] ?? []) {
      const key = kind === 'tax' ? rateKey(r[t.key]) : String(r[t.key] ?? '');
      const id = r[t.id];
      if (key === null || !MAP_KEYS[kind].includes(key) || typeof id !== 'string' || !id) continue;
      out[kind][key] = { id, name: typeof r[t.name] === 'string' ? (r[t.name] as string) : null };
    }
  }
  return out;
}

/** Reads all three maps. Before supabase/invoices.sql has run (or on any read error) the maps are empty: never throws. */
export async function loadMappings(): Promise<QboMappings> {
  try {
    const db = createAdminClient();
    const read = async (kind: MapKind) => {
      const t = TABLES[kind];
      const { data, error } = await db.from(t.table).select(`${t.key}, ${t.id}, ${t.name}`);
      return error ? [] : ((data ?? []) as unknown as Record<string, unknown>[]);
    };
    const [tax, item, cls] = await Promise.all([read('tax'), read('item'), read('cls')]);
    return rowsToMappings({ tax, item, cls });
  } catch {
    return emptyMappings();
  }
}

/** The keys of a map that have no QuickBooks choice yet. For tax, each of these blocks pushing an invoice. Pure. */
export function unmapped(m: QboMappings, kind: MapKind): string[] {
  return MAP_KEYS[kind].filter((k) => !m[kind][k]);
}

/** VAT rates with no TaxCode, as numbers. A push with a line at one of these rates is blocked (brief: never fall back). */
export const unmappedRates = (m: QboMappings): number[] => unmapped(m, 'tax').map(Number);

// ─── Saving ───────────────────────────────────────────────────────────────────────────────────────────────

/** QuickBooks ids are short strings of letters, digits and a few symbols. Anything else is refused before it reaches a query. */
const QBO_ID = /^[A-Za-z0-9_-]{1,40}$/;

export type MappingRequest = { kind: MapKind; key: string; qboId: string | null };

/** Checks what the mapping page sent: which map, which key, and the chosen QuickBooks id (or null to clear). Pure. */
export function parseMappingRequest(body: unknown): { ok: true; req: MappingRequest } | { ok: false; error: string } {
  if (!body || typeof body !== 'object') return { ok: false, error: 'Nothing to save.' };
  const b = body as Record<string, unknown>;
  const kind = b.kind;
  if (kind !== 'tax' && kind !== 'item' && kind !== 'cls') return { ok: false, error: 'Unknown mapping.' };
  // A malformed VAT rate ('', ' ', '0x14', '2e1') is refused, never read as a real rate.
  const key = kind === 'tax' ? rateKey(b.key) : typeof b.key === 'string' ? b.key : null;
  if (key === null || !MAP_KEYS[kind].includes(key)) {
    const what = kind === 'tax' ? 'VAT rate' : kind === 'item' ? 'line category' : 'technology code';
    return { ok: false, error: `That ${what} is not one HAP uses.` };
  }
  if (b.qboId === null || b.qboId === '') return { ok: true, req: { kind, key, qboId: null } };
  if (typeof b.qboId !== 'string' || !QBO_ID.test(b.qboId)) return { ok: false, error: 'That is not a QuickBooks id.' };
  return { ok: true, req: { kind, key, qboId: b.qboId } };
}

async function save(kind: MapKind, key: string, ref: QboRef | null, by: string) {
  const t = TABLES[kind];
  const db = createAdminClient();
  const keyValue = kind === 'tax' ? Number(key) : key;
  // Clearing a mapping removes HAP's row only. Nothing is ever deleted in QuickBooks.
  const { error } = ref
    ? await db.from(t.table).upsert({ [t.key]: keyValue, [t.id]: ref.id, [t.name]: ref.name, updated_by: by, updated_at: new Date().toISOString() }, { onConflict: t.key })
    : await db.from(t.table).delete().eq(t.key, keyValue);
  if (error) throw new Error('Could not save that mapping. Has supabase/invoices.sql been run?');
}

function check(kind: MapKind, key: string | null): asserts key is string {
  if (key === null || !MAP_KEYS[kind].includes(key)) throw new Error('Unknown mapping key');
}

/** VAT rate → TaxCode (null clears it, which blocks pushes at that rate). A malformed rate is refused. `by` is the admin's user id. */
export async function saveTaxMapping(rate: number | string, ref: QboRef | null, by: string) {
  const key = rateKey(rate);
  check('tax', key);
  await save('tax', key, ref, by);
}
/** Line category → Item. */
export async function saveItemMapping(category: string, ref: QboRef | null, by: string) {
  check('item', category);
  await save('item', category, ref, by);
}
/** Technology code (or OH) → Class. */
export async function saveClassMapping(code: string, ref: QboRef | null, by: string) {
  check('cls', code);
  await save('cls', code, ref, by);
}

// ─── Choices from QuickBooks ──────────────────────────────────────────────────────────────────────────────

export type QboChoice = { id: string; name: string; detail: string | null };
export type QboChoices = { tax: QboChoice[]; item: QboChoice[]; cls: QboChoice[] };

type Raw = Record<string, unknown>;
const str = (v: unknown) => (typeof v === 'string' && v ? v : null);
const byName = (a: QboChoice, b: QboChoice) => a.name.localeCompare(b.name, 'en-GB', { numeric: true });

/** What a tax code applies to, from whether it has sales and purchase rates. */
function taxUse(r: Raw): string | null {
  const has = (k: string) => (((r[k] as Raw | undefined)?.TaxRateDetail as unknown[] | undefined) ?? []).length > 0;
  const s = has('SalesTaxRateList');
  const p = has('PurchaseTaxRateList');
  return s && p ? 'sales and purchases' : s ? 'sales' : p ? 'purchases' : null;
}

/** Turns the three query responses into dropdown choices: active only, items of type Service or NonInventory only. Pure. */
export function parseChoices(r: { tax?: Raw; item?: Raw; cls?: Raw }): QboChoices {
  const rows = (resp: Raw | undefined, entity: string) => (((resp?.[entity] as Raw[] | undefined) ?? []) as Raw[]).filter((x) => x && x.Active !== false && str(x.Id));
  const tax = rows(r.tax, 'TaxCode').map((x) => ({ id: String(x.Id), name: str(x.Name) ?? `Tax code ${x.Id}`, detail: [str(x.Description), taxUse(x)].filter(Boolean).join(' · ') || null }));
  const item = rows(r.item, 'Item')
    .filter((x) => x.Type === 'Service' || x.Type === 'NonInventory')
    .map((x) => ({ id: String(x.Id), name: str(x.FullyQualifiedName) ?? str(x.Name) ?? `Item ${x.Id}`, detail: [x.Type === 'NonInventory' ? 'Non-inventory' : 'Service', str((x.IncomeAccountRef as Raw | undefined)?.name)].filter(Boolean).join(' · ') }));
  const cls = rows(r.cls, 'Class').map((x) => ({ id: String(x.Id), name: str(x.FullyQualifiedName) ?? str(x.Name) ?? `Class ${x.Id}`, detail: null }));
  return { tax: tax.sort(byName), item: item.sort(byName), cls: cls.sort(byName) };
}

/**
 * Reads the tax codes, items and classes from QuickBooks for the mapping dropdowns: three CorePlus queries, made only
 * when an admin opens the mapping page. 1000 is QuickBooks' largest page, far more than this company has.
 * Throws NotConnectedError / QboApiError like any other QuickBooks call.
 */
export async function loadQboChoices(actor?: string | null): Promise<QboChoices> {
  const [tax, item, cls] = await Promise.all([
    qboQuery<Raw>('select * from TaxCode maxresults 1000', { entity: 'TaxCode', actor }),
    qboQuery<Raw>("select * from Item where Type in ('Service', 'NonInventory') maxresults 1000", { entity: 'Item', actor }),
    qboQuery<Raw>('select * from Class maxresults 1000', { entity: 'Class', actor }),
  ]);
  return parseChoices({ tax: tax.QueryResponse, item: item.QueryResponse, cls: cls.QueryResponse });
}

/**
 * Checks that the chosen id is a live choice in QuickBooks (one CorePlus query) and returns it with QuickBooks' own name,
 * so HAP never stores an id or a name the browser made up. Null if QuickBooks has no such active record.
 */
export async function verifyChoice(kind: MapKind, id: string, actor?: string | null): Promise<QboRef | null> {
  if (!QBO_ID.test(id)) return null;
  const entity = TABLES[kind].entity;
  const r = await qboQuery<Raw>(`select * from ${entity} where Id = '${id}'`, { entity, actor });
  const c = parseChoices({ [kind]: r.QueryResponse })[kind][0];
  return c && c.id === id ? { id: c.id, name: c.name } : null;
}

/** Saves one mapping for the API route: the verified ref (or null to clear) under the admin's id. */
export async function saveMapping(req: MappingRequest, ref: QboRef | null, by: string) {
  if (req.kind === 'tax') return saveTaxMapping(req.key, ref, by);
  if (req.kind === 'item') return saveItemMapping(req.key, ref, by);
  return saveClassMapping(req.key, ref, by);
}
