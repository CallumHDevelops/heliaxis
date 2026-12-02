import { beforeEach, describe, expect, it, vi } from 'vitest';

// ─── Fakes: the database and the QuickBooks client ───────────────────────────────────────────────────────
type Call = { table: string; op: string; arg?: unknown; opts?: unknown; eq?: [string, unknown] };
const db = {
  rows: {} as Record<string, unknown[]>,
  errors: {} as Record<string, boolean>,
  throwOnFrom: false,
  calls: [] as Call[],
  writeError: false,
};
vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      if (db.throwOnFrom) throw new Error('no db');
      return {
        select: async () => (db.errors[table] ? { data: null, error: { message: 'relation does not exist' } } : { data: db.rows[table] ?? [], error: null }),
        upsert: async (arg: unknown, opts: unknown) => {
          db.calls.push({ table, op: 'upsert', arg, opts });
          return { error: db.writeError ? { message: 'x' } : null };
        },
        delete: () => ({
          eq: async (k: string, v: unknown) => {
            db.calls.push({ table, op: 'delete', eq: [k, v] });
            return { error: null };
          },
        }),
      };
    },
  }),
}));

const qbo = { queries: [] as { sql: string; opts: Record<string, unknown> }[], answer: ((): unknown => ({})) as (sql: string) => unknown };
vi.mock('@/lib/qbo/client', () => ({
  qboQuery: async (sql: string, opts: Record<string, unknown>) => {
    qbo.queries.push({ sql, opts });
    return { QueryResponse: qbo.answer(sql) };
  },
}));

import {
  emptyMappings, loadMappings, loadQboChoices, MAP_KEYS, parseChoices, parseMappingRequest, rowsToMappings, saveClassMapping, saveItemMapping, saveMapping, saveTaxMapping, unmapped, unmappedRates, verifyChoice,
} from '@/lib/qbo/mappings';

beforeEach(() => {
  db.rows = {};
  db.errors = {};
  db.throwOnFrom = false;
  db.calls = [];
  db.writeError = false;
  qbo.queries = [];
  qbo.answer = () => ({});
});

describe('the keys each map covers', () => {
  it('VAT rates come from the quote builder; categories and class codes are the agreed lists', () => {
    expect(MAP_KEYS.tax).toEqual(['0', '5', '20']);
    expect(MAP_KEYS.item).toEqual(['default', 'deposit', 'panels', 'inverter', 'battery', 'ev_charger', 'heat_pump', 'labour', 'scaffolding', 'electrical', 'other']);
    expect(MAP_KEYS.cls).toEqual(['PV', 'BS', 'EV', 'AC', 'HP', 'IR', 'OH']);
  });
});

describe('loadMappings', () => {
  it('reads the three tables into QboMappings, VAT rates as string keys whatever Postgres returns', async () => {
    db.rows = {
      qbo_tax_code_map: [{ vat_rate: '20.0', qbo_tax_code_id: '7', qbo_tax_code_name: '20.0% S' }, { vat_rate: 0, qbo_tax_code_id: '9', qbo_tax_code_name: null }],
      qbo_item_map: [{ category: 'panels', qbo_item_id: '31', qbo_item_name: 'Solar panels' }, { category: 'unknown', qbo_item_id: '1', qbo_item_name: 'x' }],
      qbo_class_map: [{ tech_code: 'OH', qbo_class_id: '400', qbo_class_name: 'Overheads' }],
    };
    expect(await loadMappings()).toEqual({
      tax: { '20': { id: '7', name: '20.0% S' }, '0': { id: '9', name: null } },
      item: { panels: { id: '31', name: 'Solar panels' } },
      cls: { OH: { id: '400', name: 'Overheads' } },
    });
  });

  it('before supabase/invoices.sql has run the maps are empty, and it never throws', async () => {
    db.errors = { qbo_tax_code_map: true, qbo_item_map: true, qbo_class_map: true };
    expect(await loadMappings()).toEqual(emptyMappings());
    db.throwOnFrom = true;
    expect(await loadMappings()).toEqual(emptyMappings());
  });

  it('one missing table does not hide the others', async () => {
    db.errors = { qbo_class_map: true };
    db.rows = { qbo_tax_code_map: [{ vat_rate: 5, qbo_tax_code_id: '3', qbo_tax_code_name: '5.0% R' }] };
    expect((await loadMappings()).tax['5']).toEqual({ id: '3', name: '5.0% R' });
  });

  it('rows with a missing or malformed VAT rate are ignored, not read as 0%', () => {
    const m = rowsToMappings({ tax: [{ vat_rate: null, qbo_tax_code_id: '9' }, { vat_rate: '', qbo_tax_code_id: '9' }, { vat_rate: '0x14', qbo_tax_code_id: '9' }], item: [], cls: [] });
    expect(m.tax).toEqual({});
  });

  it('rows with an empty or non-string id are ignored', () => {
    const m = rowsToMappings({ tax: [{ vat_rate: 20, qbo_tax_code_id: '' }, { vat_rate: 5, qbo_tax_code_id: 3 }], item: [], cls: [] });
    expect(m.tax).toEqual({});
  });
});

describe('unmapped', () => {
  it('lists the rates that would block a push, never falling back', () => {
    const m = emptyMappings();
    expect(unmappedRates(m)).toEqual([0, 5, 20]);
    m.tax['20'] = { id: '7', name: '20.0% S' };
    expect(unmappedRates(m)).toEqual([0, 5]);
    expect(unmapped(m, 'cls')).toHaveLength(7);
  });
});

describe('parseMappingRequest', () => {
  it('accepts a known key and a QuickBooks id, or null to clear', () => {
    expect(parseMappingRequest({ kind: 'tax', key: '20', qboId: '7' })).toEqual({ ok: true, req: { kind: 'tax', key: '20', qboId: '7' } });
    expect(parseMappingRequest({ kind: 'tax', key: 5, qboId: null })).toEqual({ ok: true, req: { kind: 'tax', key: '5', qboId: null } });
    expect(parseMappingRequest({ kind: 'tax', key: '20.0', qboId: '' })).toEqual({ ok: true, req: { kind: 'tax', key: '20', qboId: null } });
    expect(parseMappingRequest({ kind: 'item', key: 'ev_charger', qboId: '12' })).toMatchObject({ ok: true });
    expect(parseMappingRequest({ kind: 'cls', key: 'OH', qboId: '5000000000000123' })).toMatchObject({ ok: true });
  });

  it('refuses unknown maps, keys outside the lists and ids that are not QuickBooks ids', () => {
    expect(parseMappingRequest(null)).toMatchObject({ ok: false });
    expect(parseMappingRequest({ kind: 'account', key: 'x', qboId: '1' })).toMatchObject({ ok: false });
    expect(parseMappingRequest({ kind: 'tax', key: '17.5', qboId: '1' })).toMatchObject({ ok: false, error: expect.stringMatching(/VAT rate/) });
    expect(parseMappingRequest({ kind: 'item', key: 'PANELS', qboId: '1' })).toMatchObject({ ok: false });
    expect(parseMappingRequest({ kind: 'cls', key: 'XX', qboId: '1' })).toMatchObject({ ok: false });
    expect(parseMappingRequest({ kind: 'tax', key: '20', qboId: "7' or Id > '0" })).toMatchObject({ ok: false });
    expect(parseMappingRequest({ kind: 'tax', key: '20', qboId: 7 })).toMatchObject({ ok: false });
    expect(parseMappingRequest({ kind: 'tax', key: '20' })).toMatchObject({ ok: false });
  });

  it('refuses a malformed VAT rate instead of guessing a real rate from it', () => {
    for (const key of ['', ' ', '0x14', '2e1', '-0', '-5', '20%', 'Infinity', null, true, [], NaN, -0.0001, Infinity]) {
      expect(parseMappingRequest({ kind: 'tax', key, qboId: '7' })).toMatchObject({ ok: false, error: expect.stringMatching(/VAT rate/) });
      expect(parseMappingRequest({ kind: 'tax', key, qboId: null })).toMatchObject({ ok: false });
    }
    expect(parseMappingRequest({ kind: 'tax', key: ' 20.00 ', qboId: '7' })).toEqual({ ok: true, req: { kind: 'tax', key: '20', qboId: '7' } });
    expect(parseMappingRequest({ kind: 'tax', key: 0, qboId: '7' })).toEqual({ ok: true, req: { kind: 'tax', key: '0', qboId: '7' } });
  });
});

describe('saving a mapping', () => {
  it('upserts by key with the admin user id and QuickBooks name', async () => {
    await saveTaxMapping(20, { id: '7', name: '20.0% S' }, 'admin-1');
    await saveItemMapping('labour', { id: '44', name: 'Labour' }, 'admin-1');
    await saveClassMapping('PV', { id: '100', name: 'PV Solar' }, 'admin-1');
    expect(db.calls.map((c) => [c.table, c.op, c.opts])).toEqual([
      ['qbo_tax_code_map', 'upsert', { onConflict: 'vat_rate' }],
      ['qbo_item_map', 'upsert', { onConflict: 'category' }],
      ['qbo_class_map', 'upsert', { onConflict: 'tech_code' }],
    ]);
    expect(db.calls[0].arg).toMatchObject({ vat_rate: 20, qbo_tax_code_id: '7', qbo_tax_code_name: '20.0% S', updated_by: 'admin-1' });
    expect(db.calls[1].arg).toMatchObject({ category: 'labour', qbo_item_id: '44', updated_by: 'admin-1' });
    expect(db.calls[2].arg).toMatchObject({ tech_code: 'PV', qbo_class_id: '100', updated_by: 'admin-1' });
  });

  it('clearing removes HAP’s row only', async () => {
    await saveMapping({ kind: 'tax', key: '5', qboId: null }, null, 'admin-1');
    expect(db.calls).toEqual([{ table: 'qbo_tax_code_map', op: 'delete', eq: ['vat_rate', 5] }]);
    expect(qbo.queries).toHaveLength(0); // nothing is sent to QuickBooks
  });

  it('refuses keys outside the lists and reports a failed write', async () => {
    await expect(saveTaxMapping(17.5, { id: '1', name: null }, 'a')).rejects.toThrow();
    for (const bad of ['', ' ', '0x14', '2e1']) await expect(saveTaxMapping(bad, null, 'a')).rejects.toThrow(/Unknown mapping key/);
    expect(db.calls).toHaveLength(0); // nothing written, so the 0% and 20% mappings are untouched
    await expect(saveItemMapping('nope', { id: '1', name: null }, 'a')).rejects.toThrow();
    await expect(saveClassMapping('ZZ', { id: '1', name: null }, 'a')).rejects.toThrow();
    db.writeError = true;
    await expect(saveClassMapping('PV', { id: '1', name: null }, 'a')).rejects.toThrow(/Could not save/);
  });
});

const TAXCODES = {
  TaxCode: [
    { Id: '7', Name: '20.0% S', Description: 'Standard', Active: true, SalesTaxRateList: { TaxRateDetail: [{}] }, PurchaseTaxRateList: { TaxRateDetail: [{}] } },
    { Id: '3', Name: '5.0% R', Active: true, SalesTaxRateList: { TaxRateDetail: [{}] } },
    { Id: '2', Name: 'Old', Active: false },
  ],
};
const ITEMS = {
  Item: [
    { Id: '31', Name: 'Panels', FullyQualifiedName: 'Materials:Panels', Type: 'NonInventory', IncomeAccountRef: { value: '1', name: 'Sales - materials' } },
    { Id: '44', Name: 'Labour', Type: 'Service', Active: true },
    { Id: '50', Name: 'Stock', Type: 'Inventory' },
    { Id: '51', Name: 'Bundle', Type: 'Group' },
  ],
};
const CLASSES = { Class: [{ Id: '200', Name: 'PV Solar', FullyQualifiedName: 'PV Solar' }, { Id: '100', Name: 'BS Battery' }] };

describe('parseChoices', () => {
  it('keeps active records only, Service and NonInventory items only, sorted by name', () => {
    const c = parseChoices({ tax: TAXCODES, item: ITEMS, cls: CLASSES });
    expect(c.tax).toEqual([
      { id: '3', name: '5.0% R', detail: 'sales' }, // numeric-aware: 5 before 20
      { id: '7', name: '20.0% S', detail: 'Standard · sales and purchases' },
    ]);
    expect(c.item).toEqual([
      { id: '44', name: 'Labour', detail: 'Service' },
      { id: '31', name: 'Materials:Panels', detail: 'Non-inventory · Sales - materials' },
    ]);
    expect(c.cls.map((x) => x.id)).toEqual(['100', '200']);
  });

  it('copes with empty or missing responses', () => {
    expect(parseChoices({})).toEqual({ tax: [], item: [], cls: [] });
    expect(parseChoices({ tax: { TaxCode: [{ Name: 'no id' }] } }).tax).toEqual([]);
  });
});

describe('loadQboChoices', () => {
  it('makes three CorePlus queries through qboQuery, with the admin as actor', async () => {
    qbo.answer = (sql) => (sql.includes('TaxCode') ? TAXCODES : sql.includes('Item') ? ITEMS : CLASSES);
    const c = await loadQboChoices('admin-1');
    expect(qbo.queries.map((q) => q.sql)).toEqual([
      'select * from TaxCode maxresults 1000',
      "select * from Item where Type in ('Service', 'NonInventory') maxresults 1000",
      'select * from Class maxresults 1000',
    ]);
    expect(qbo.queries.every((q) => q.opts.actor === 'admin-1')).toBe(true);
    expect(c.tax).toHaveLength(2);
    expect(c.item).toHaveLength(2);
  });

  it('passes QuickBooks errors up (the page shows them) rather than inventing choices', async () => {
    qbo.answer = () => {
      throw new Error('QuickBooks is not connected');
    };
    await expect(loadQboChoices()).rejects.toThrow(/not connected/);
  });
});

describe('verifyChoice', () => {
  it('returns QuickBooks’ own name for a live record', async () => {
    qbo.answer = () => ({ TaxCode: [TAXCODES.TaxCode[0]] });
    expect(await verifyChoice('tax', '7')).toEqual({ id: '7', name: '20.0% S' });
    expect(qbo.queries[0].sql).toBe("select * from TaxCode where Id = '7'");
  });

  it('null for a missing, inactive or wrong-type record, and no query for a bad id', async () => {
    qbo.answer = () => ({});
    expect(await verifyChoice('cls', '999')).toBeNull();
    qbo.answer = () => ({ TaxCode: [TAXCODES.TaxCode[2]] });
    expect(await verifyChoice('tax', '2')).toBeNull();
    qbo.answer = () => ({ Item: [ITEMS.Item[2]] });
    expect(await verifyChoice('item', '50')).toBeNull();
    qbo.queries = [];
    expect(await verifyChoice('item', "1' or '1'='1")).toBeNull();
    expect(qbo.queries).toHaveLength(0);
  });
});
