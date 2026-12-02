import { beforeEach, describe, expect, it, vi } from 'vitest';

/** A chainable stand-in for the Supabase client: each finished query resolves through `answer(table, op)`. */
type Op = { table: string; kind: 'select' | 'insert' | 'update' | 'delete'; payload?: unknown };
const calls: Op[] = [];
let answer: (op: Op) => { data?: unknown; error?: unknown } = () => ({ data: null, error: null });
function from(table: string) {
  const op: Op = { table, kind: 'select' };
  const q: Record<string, unknown> = {};
  const done = () => { calls.push(op); return Promise.resolve({ data: null, error: null, ...answer(op) }); };
  for (const m of ['select', 'eq', 'in', 'order', 'range', 'neq']) q[m] = () => q;
  q.insert = (p: unknown) => { op.kind = 'insert'; op.payload = p; return q; };
  q.update = (p: unknown) => { op.kind = 'update'; op.payload = p; return q; };
  q.delete = () => { op.kind = 'delete'; return q; };
  q.maybeSingle = done;
  q.single = done;
  q.then = (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) => done().then(res, rej);
  return q;
}

vi.mock('server-only', () => ({}));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({ from }) }));
vi.mock('@/lib/finance/settings', () => ({ loadSettings: async () => ({}) }));
vi.mock('@/lib/qbo/store', () => ({ getConnection: async () => null }));

const S = await import('@/lib/suppliers/server');
const SUP = '11111111-1111-1111-1111-111111111111';
const KEY = `supplier-${SUP}`;
const CONTACT = '22222222-2222-2222-2222-222222222222';

function world(deleteError: unknown) {
  answer = (op) => {
    if (op.table === 'suppliers') return { data: [{ id: SUP, name: 'CEF', email: null, phone: null, address: null, account_number: null, archived_at: null }] };
    if (op.table === 'supplier_accounts') return { data: [{ id: 'acc-1', party_key: KEY }] };
    if (op.table === 'qbo_entity_map') return { data: [] };
    if (op.table === 'supplier_contacts' && op.kind === 'select') return { data: { id: CONTACT } };
    if (op.table === 'supplier_contacts' && op.kind === 'delete') return { error: deleteError };
    return { data: null };
  };
}

beforeEach(() => {
  calls.length = 0;
});

describe('deleteContact', () => {
  it('removes the contact and logs it', async () => {
    world(null);
    await S.deleteContact(KEY, CONTACT, 'u1');
    expect(calls.some((c) => c.table === 'supplier_contacts' && c.kind === 'delete')).toBe(true);
    expect(calls.find((c) => c.table === 'supplier_account_events')?.payload).toMatchObject({ action: 'contact_removed' });
  });

  it('a failed delete is an error and nothing is logged', async () => {
    world({ code: '42501', message: 'denied' });
    await expect(S.deleteContact(KEY, CONTACT, 'u1')).rejects.toMatchObject({ message: 'Could not remove the contact.', status: 500 });
    expect(calls.some((c) => c.table === 'supplier_account_events')).toBe(false);
  });
});
