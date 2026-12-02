import { beforeEach, describe, expect, it, vi } from 'vitest';

const access = vi.hoisted(() => ({ finance: null as null | { user: { id: string } }, admin: null as null | { user: { id: string } } }));
const calls = vi.hoisted(() => ({ create: [] as unknown[][], dry: 0 }));

vi.mock('server-only', () => ({}));
vi.mock('@/lib/finance/access', () => ({ requireFinance: async () => access.finance, FORBIDDEN: { error: 'You do not have access to Finance.' } }));
vi.mock('@/lib/qbo/admin-guard', () => ({ requireAdmin: async () => access.admin }));
vi.mock('@/lib/invoices/server', () => ({
  createDraftInvoice: async (...a: unknown[]) => (calls.create.push(a), { ok: true, value: { id: 'new' } }),
  listProjectInvoices: async () => [],
  getInvoice: async () => null,
  updateDraft: async () => ({ ok: false, status: 409, error: 'Only a draft that has not been pushed can be changed.' }),
  deleteDraft: async () => ({ ok: true, value: { id: 'x' } }),
  runDryRun: async () => (calls.dry++, { quotes: 0, differing: [], all: [] }),
}));

import { GET as list, POST as create } from '@/app/api/admin/finance/invoices/route';
import { DELETE as del, GET as getOne, PATCH as patch } from '@/app/api/admin/finance/invoices/[id]/route';
import { GET as dryRun } from '@/app/api/admin/finance/invoices/dry-run/route';

const P = '11111111-1111-4111-8111-111111111111';
const ctx = { params: Promise.resolve({ id: P }) };
const post = (b: unknown) => new Request('http://x/api/admin/finance/invoices', { method: 'POST', body: JSON.stringify(b) });

beforeEach(() => {
  access.finance = null;
  access.admin = null;
  calls.create = [];
  calls.dry = 0;
});

describe('invoice API: who may use it', () => {
  it('403 for everything without finance access', async () => {
    expect((await list(new Request(`http://x/?project=${P}`))).status).toBe(403);
    expect((await create(post({ project_id: P, kind: 'deposit' }))).status).toBe(403);
    expect((await getOne(new Request('http://x'), ctx)).status).toBe(403);
    expect((await patch(new Request('http://x', { method: 'PATCH', body: '{}' }), ctx)).status).toBe(403);
    expect((await del(new Request('http://x', { method: 'DELETE' }), ctx)).status).toBe(403);
    expect(calls.create).toHaveLength(0);
  });

  it('finance users can create drafts, as themselves', async () => {
    access.finance = { user: { id: 'fin-1' } };
    const r = await create(post({ project_id: P, kind: 'stage', stage: { label: 'Scaffold up', percent: 25 } }));
    expect(r.status).toBe(201);
    expect(calls.create[0][0]).toBe(P);
    expect(calls.create[0][1]).toBe('stage');
    expect(calls.create[0][2]).toMatchObject({ stage: { label: 'Scaffold up', percent: 25, amount_pence: null } });
    expect(calls.create[0][3]).toBe('fin-1');
  });

  it('rejects an unknown kind or project', async () => {
    access.finance = { user: { id: 'fin-1' } };
    expect((await create(post({ project_id: P, kind: 'refund' }))).status).toBe(400);
    expect((await create(post({ project_id: 'nope', kind: 'deposit' }))).status).toBe(400);
  });

  it('passes the edit refusal through', async () => {
    access.finance = { user: { id: 'fin-1' } };
    expect((await patch(new Request('http://x', { method: 'PATCH', body: JSON.stringify({ title: 'x' }) }), ctx)).status).toBe(409);
  });

  it('the dry run is for admins only, not every finance user', async () => {
    access.finance = { user: { id: 'fin-1' } };
    expect((await dryRun()).status).toBe(403);
    expect(calls.dry).toBe(0);
    access.admin = { user: { id: 'adm' } };
    expect((await dryRun()).status).toBe(200);
    expect(calls.dry).toBe(1);
  });
});
