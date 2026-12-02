import { beforeEach, describe, expect, it, vi } from 'vitest';

const access = vi.hoisted(() => ({ finance: null as null | { user: { id: string }; profile: { role: string } } }));
const calls = vi.hoisted(() => ({ panel: [] as unknown[][], card: [] as unknown[][], panelResult: null as unknown, cardResult: null as unknown }));

vi.mock('server-only', () => ({}));
vi.mock('@/lib/finance/access', () => ({ requireFinance: async () => access.finance, FORBIDDEN: { error: 'You do not have access to Finance.' } }));
vi.mock('@/lib/finance/project-finance-server', () => ({
  loadProjectFinance: async (...a: unknown[]) => (calls.panel.push(a), calls.panelResult),
  loadCustomerCard: async (...a: unknown[]) => (calls.card.push(a), calls.cardResult),
}));

import { GET as panel } from '@/app/api/admin/finance/projects/[id]/finance/route';
import { GET as card } from '@/app/api/admin/finance/customers/[kind]/[id]/route';

const P = '11111111-1111-4111-8111-111111111111';
const req = new Request('http://x');
const pctx = (id: string) => ({ params: Promise.resolve({ id }) });
const cctx = (kind: string, id: string) => ({ params: Promise.resolve({ kind, id }) });

beforeEach(() => {
  access.finance = null;
  calls.panel = [];
  calls.card = [];
  calls.panelResult = { summary: {}, invoices: [] };
  calls.cardResult = { linked: false, open: [] };
});

describe('GET /api/admin/finance/projects/<id>/finance', () => {
  it('403 without finance access, and nothing is read', async () => {
    const r = await panel(req, pctx(P));
    expect(r.status).toBe(403);
    expect(calls.panel).toHaveLength(0);
  });

  it('finance members see it and cannot push; admins can', async () => {
    access.finance = { user: { id: 'f' }, profile: { role: 'member' } };
    const r = await panel(req, pctx(P));
    expect(r.status).toBe(200);
    expect(r.headers.get('Cache-Control')).toContain('no-store');
    expect(calls.panel[0]).toEqual([P, false]);
    access.finance = { user: { id: 'a' }, profile: { role: 'admin' } };
    await panel(req, pctx(P));
    expect(calls.panel[1]).toEqual([P, true]);
  });

  it('404 for a bad id or a missing project; 409 for a lead', async () => {
    access.finance = { user: { id: 'f' }, profile: { role: 'member' } };
    expect((await panel(req, pctx('nope'))).status).toBe(404);
    calls.panelResult = null;
    expect((await panel(req, pctx(P))).status).toBe(404);
    calls.panelResult = { lead: true };
    const r = await panel(req, pctx(P));
    expect(r.status).toBe(409);
    expect((await r.json()).code).toBe('lead');
  });

  it('a failure is a message, never a stack or payload', async () => {
    access.finance = { user: { id: 'f' }, profile: { role: 'member' } };
    calls.panelResult = Promise.reject(new Error('secret token abc'));
    const r = await panel(req, pctx(P));
    expect(r.status).toBe(500);
    expect(JSON.stringify(await r.json())).not.toContain('secret');
  });
});

describe('GET /api/admin/finance/customers/<kind>/<id>', () => {
  it('403 without finance access', async () => {
    expect((await card(req, cctx('contact', P))).status).toBe(403);
    expect(calls.card).toHaveLength(0);
  });

  it('contacts and organisations only', async () => {
    access.finance = { user: { id: 'f' }, profile: { role: 'member' } };
    expect((await card(req, cctx('supplier', P))).status).toBe(404);
    expect((await card(req, cctx('contact', 'x'))).status).toBe(404);
    const r = await card(req, cctx('organisation', P));
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ card: { linked: false, open: [] } });
    expect(calls.card[0]).toEqual(['organisation', P]);
    calls.cardResult = null;
    expect((await card(req, cctx('contact', P))).status).toBe(404);
  });
});
