import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => { throw new Error('tests pass their own db'); } }));

import { createDraftInvoice, deleteDraft, listProjectInvoices, runDryRun, updateDraft } from '@/lib/invoices/server';
import { content, line } from './invoices-fixtures';

/** A tiny in-memory stand-in for the Supabase query builder: eq / in / is filters, insert, update, delete, single. */
type Row = Record<string, unknown>;
function fakeDb(tables: Record<string, Row[]>) {
  let seq = 0;
  const writes: { table: string; op: string; value?: unknown }[] = [];
  const from = (table: string) => {
    const filters: ((r: Row) => boolean)[] = [];
    let op: 'select' | 'insert' | 'update' | 'delete' = 'select';
    let payload: Row | null = null;
    let limit = Infinity;
    const rows = () => (tables[table] ??= []);
    const run = () => {
      if (op === 'insert') {
        const r = { id: `00000000-0000-4000-8000-${String(++seq).padStart(12, '0')}`, status: 'draft', paid_pence: 0, version: 1, qbo_invoice_id: null, push_request_id: null, created_at: '2026-12-02T10:00:00Z', ...payload };
        rows().push(r);
        writes.push({ table, op, value: r });
        return [r];
      }
      const hit = rows().filter((r) => filters.every((f) => f(r)));
      if (op === 'update') {
        for (const r of hit) Object.assign(r, payload);
        writes.push({ table, op, value: payload });
      }
      if (op === 'delete') {
        tables[table] = rows().filter((r) => !hit.includes(r));
        writes.push({ table, op });
      }
      return hit.slice(0, limit);
    };
    const q = {
      select: () => q,
      insert: (v: Row) => ((op = 'insert'), (payload = v), q),
      update: (v: Row) => ((op = 'update'), (payload = v), q),
      delete: () => ((op = 'delete'), q),
      eq: (k: string, v: unknown) => (filters.push((r) => r[k] === v), q),
      in: (k: string, v: unknown[]) => (filters.push((r) => v.includes(r[k])), q),
      is: (k: string, v: unknown) => (filters.push((r) => (r[k] ?? null) === v), q),
      order: () => q,
      limit: (n: number) => ((limit = n), q),
      maybeSingle: async () => ({ data: run()[0] ?? null, error: null }),
      single: async () => {
        const d = run()[0];
        return d ? { data: d, error: null } : { data: null, error: { message: 'no row' } };
      },
      then: (res: (v: { data: Row[]; error: null }) => unknown, rej?: (e: unknown) => unknown) => Promise.resolve({ data: run(), error: null }).then(res, rej),
    };
    return q;
  };
  return { db: { from } as never, tables, writes };
}

const P = '11111111-1111-4111-8111-111111111111';
const quoteRow = (over: Row = {}) => ({ id: 'q1', number: 'Q-1004', title: 'Solar', status: 'accepted', project_id: P, deposit_pence: 60000, updated_at: '2026-11-01', content: content(line('a', 'Solar panels', 1, 200000, 0), line('b', 'EV charger', 1, 50000, 20)), ...over });
const projectRow = { id: P, project_ref: 'HX-0198PVEV', tech_codes: ['PV', 'EV'], install_at: '2026-11-20T09:00:00Z' };

let env: ReturnType<typeof fakeDb>;
beforeEach(() => {
  env = fakeDb({ crm_projects: [{ ...projectRow }], crm_quotes: [quoteRow(), quoteRow({ id: 'q0', status: 'sent', number: 'Q-1003' })], crm_invoices: [] });
});

describe('invoice drafts on the server', () => {
  it('creates a deposit draft from the accepted quote, saved as draft with its totals and who made it', async () => {
    const r = await createDraftInvoice(P, 'deposit', { issue_date: '2026-12-02' }, 'user-1', env.db);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value).toMatchObject({ kind: 'deposit', status: 'draft', quote_id: 'q1', gross_pence: 60000, created_by: 'user-1', issue_date: '2026-12-02', due_date: '2026-12-02' });
    expect(env.writes.filter((w) => w.op === 'insert')).toHaveLength(1);
  });

  it('a final with no accepted quote is not saved: the warning comes back', async () => {
    env.tables.crm_quotes = [quoteRow({ status: 'sent' })];
    const r = await createDraftInvoice(P, 'final', {}, 'user-1', env.db);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.status).toBe(409);
    expect(r.warnings?.map((w) => w.code)).toContain('no_accepted_quote');
    expect(env.writes).toHaveLength(0);
  });

  it('the final deducts the raised deposit but not a draft one', async () => {
    const dep = await createDraftInvoice(P, 'deposit', { issue_date: '2026-12-02' }, 'u', env.db);
    expect(dep.ok).toBe(true);
    const f1 = await createDraftInvoice(P, 'final', { issue_date: '2026-12-02' }, 'u', env.db);
    expect(f1.ok && f1.value.gross_pence).toBe(260000);
    env.tables.crm_invoices[0].status = 'pushed';
    env.tables.crm_invoices[0].qbo_invoice_id = '77';
    const f2 = await createDraftInvoice(P, 'final', { issue_date: '2026-12-02' }, 'u', env.db);
    expect(f2.ok && f2.value.gross_pence).toBe(200000);
    expect((await listProjectInvoices(P, env.db)).map((i) => i.kind)).toEqual(['deposit', 'final', 'final']);
  });

  it('edits only unpushed drafts, recomputing the totals', async () => {
    const dep = await createDraftInvoice(P, 'deposit', { issue_date: '2026-12-02' }, 'u', env.db);
    if (!dep.ok) throw new Error('setup');
    const u = await updateDraft(dep.value.id, { lines: [{ description: 'Deposit', qty: 1, unit_pence: 1000, vat_rate: 20 }] }, env.db);
    expect(u.ok && u.value.gross_pence).toBe(1200);
    env.tables.crm_invoices[0].status = 'pushed';
    const blocked = await updateDraft(dep.value.id, { title: 'x' }, env.db);
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) expect(blocked.status).toBe(409);
  });

  it('deletes only drafts never pushed', async () => {
    const dep = await createDraftInvoice(P, 'deposit', {}, 'u', env.db);
    if (!dep.ok) throw new Error('setup');
    env.tables.crm_invoices[0].push_request_id = 'hap-inv-x-v1';
    expect((await deleteDraft(dep.value.id, env.db)).ok).toBe(false);
    env.tables.crm_invoices[0].push_request_id = null;
    expect((await deleteDraft(dep.value.id, env.db)).ok).toBe(true);
    expect(env.tables.crm_invoices).toHaveLength(0);
  });

  it('a credit note needs an invoice on the same project', async () => {
    const r = await createDraftInvoice(P, 'credit_note', { credit_for: '99999999-9999-4999-8999-999999999999', reason: 'x' }, 'u', env.db);
    expect(r.ok).toBe(false);
  });

  it('the dry run only reads', async () => {
    const r = await runDryRun(env.db, new Date('2026-12-02T12:00:00Z'));
    expect(r.quotes).toBe(1);
    expect(r.issue_date).toBe('2026-12-02');
    expect(env.writes).toHaveLength(0);
  });
});
