import { describe, expect, it, vi } from 'vitest';

/* qbo_docs in memory, with just enough of the query builder (eq, gte, gt, or, range) to run the read model's queries. */
type Row = Record<string, unknown>;
const docs: Row[] = [];
const cmp = (r: Row, col: string, op: string, v: string) => {
  const x = r[col];
  if (x === null || x === undefined) return false;
  const n = typeof x === 'number' ? Number(v) : v;
  return op === 'gte' ? x >= n : op === 'gt' ? x > n : op === 'eq' ? x === n : false;
};
function builder() {
  const f: ((r: Row) => boolean)[] = [];
  const b = {
    select: () => b,
    eq: (k: string, v: unknown) => (f.push((r) => r[k] === v), b),
    gte: (k: string, v: string) => (f.push((r) => cmp(r, k, 'gte', v)), b),
    gt: (k: string, v: string) => (f.push((r) => cmp(r, k, 'gt', String(v))), b),
    or: (expr: string) => {
      const parts = expr.split(',').map((p) => { const [col, op, ...v] = p.split('.'); return { col, op, v: v.join('.') }; });
      f.push((r) => parts.some((p) => cmp(r, p.col, p.op, p.v)));
      return b;
    },
    range: () => Promise.resolve({ data: docs.filter((r) => f.every((x) => x(r))), error: null }),
  };
  return b;
}
vi.mock('server-only', () => ({}));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({ from: () => builder() }) }));
vi.mock('@/lib/qbo/store', () => ({ getConnection: async () => ({ status: 'connected' }) }));
vi.mock('@/lib/qbo/snapshots', () => ({ latestSnapshot: async () => ({ payload: null, fetchedAt: null, lastError: null }) }));
vi.mock('@/lib/finance/settings', async (orig) => {
  const o = await orig<typeof import('@/lib/finance/settings')>();
  return { ...o, loadSettings: async () => o.DEFAULT_SETTINGS };
});

const { loadFinanceModel } = await import('@/lib/finance/read-model');
const { DEFAULT_FILTERS } = await import('@/lib/finance/filters');

const d = (o: Row): Row => ({ doc_number: null, due_date: null, total_pence: 100, party_id: 'p', party_name: 'P', active: true, doc: {}, fetched_at: '2026-12-01T07:00:00Z', ...o });

describe('the read model loads every open bill and invoice, however old', () => {
  it('an open bill or invoice dated more than 400 days ago is included (and overdue); old paid ones are not loaded', async () => {
    docs.push(
      d({ entity: 'Bill', qbo_id: 'old-open', txn_date: '2024-01-10', due_date: '2024-02-10', balance_pence: 5_000 }),
      d({ entity: 'Bill', qbo_id: 'old-paid', txn_date: '2024-01-10', due_date: '2024-02-10', balance_pence: 0 }),
      d({ entity: 'Bill', qbo_id: 'recent', txn_date: '2026-11-20', due_date: '2026-12-02', balance_pence: 2_000 }),
      d({ entity: 'Invoice', qbo_id: 'old-inv', txn_date: '2023-06-01', due_date: '2023-07-01', balance_pence: 9_000 }),
    );
    const m = await loadFinanceModel(DEFAULT_FILTERS);
    expect(m.openBills.map((b) => b.qbo_id).sort()).toEqual(['old-open', 'recent']);
    expect(m.openInvoices.map((i) => i.qbo_id)).toEqual(['old-inv']);
    expect(m.suppliers.week.overdue.map((b) => b.qbo_id)).toContain('old-open');
    expect(m.customers.ageing.overdue).toBe(9_000);
  });
});
