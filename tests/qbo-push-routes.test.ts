import { beforeEach, describe, expect, it, vi } from 'vitest';

let admin: { user: { id: string } } | null = null;
const pushInvoice = vi.fn();
const sendInvoice = vi.fn();
const customerMatchFor = vi.fn();
const resolveCustomerChoice = vi.fn();

vi.mock('@/lib/qbo/admin-guard', () => ({ requireAdmin: async () => admin }));
vi.mock('@/lib/qbo/push', () => ({ pushInvoice: (...a: unknown[]) => pushInvoice(...a), sendInvoice: (...a: unknown[]) => sendInvoice(...a) }));
vi.mock('@/lib/qbo/customers', () => ({
  CustomerConflictError: class extends Error {},
  customerMatchFor: (...a: unknown[]) => customerMatchFor(...a),
  resolveCustomerChoice: (...a: unknown[]) => resolveCustomerChoice(...a),
}));
vi.mock('@/lib/qbo/client', () => ({ QboApiError: class extends Error {} }));

const push = await import('@/app/api/admin/finance/invoices/[id]/push/route');
const send = await import('@/app/api/admin/finance/invoices/[id]/send/route');
const match = await import('@/app/api/admin/finance/qbo/customer-match/route');

const ID = '33333333-3333-4333-8333-333333333333';
const PID = '22222222-2222-4222-8222-222222222222';
const ctx = (id = ID) => ({ params: Promise.resolve({ id }) });
const post = (body?: unknown) => new Request('http://x/api', { method: 'POST', body: body === undefined ? undefined : JSON.stringify(body) });

beforeEach(() => {
  admin = null;
  pushInvoice.mockReset();
  sendInvoice.mockReset();
  customerMatchFor.mockReset();
  resolveCustomerChoice.mockReset();
});

describe('push, send and customer-match routes', () => {
  it('are admin only: 403 for anyone else, and nothing runs', async () => {
    expect((await push.POST(post(), ctx())).status).toBe(403);
    expect((await send.POST(post({}), ctx())).status).toBe(403);
    expect((await match.GET(new Request(`http://x/api?projectId=${PID}`))).status).toBe(403);
    expect((await match.POST(post({ projectId: PID, action: 'create' }))).status).toBe(403);
    expect(pushInvoice).not.toHaveBeenCalled();
    expect(sendInvoice).not.toHaveBeenCalled();
    expect(customerMatchFor).not.toHaveBeenCalled();
    expect(resolveCustomerChoice).not.toHaveBeenCalled();
  });

  it('push: passes the admin as the actor and maps each outcome to a status', async () => {
    admin = { user: { id: 'admin-1' } };
    pushInvoice.mockResolvedValueOnce({ status: 'pushed', invoice: { id: ID }, warnings: [] });
    const ok = await push.POST(post(), ctx());
    expect(ok.status).toBe(200);
    expect(pushInvoice).toHaveBeenCalledWith(ID, 'admin-1');

    pushInvoice.mockResolvedValueOnce({ status: 'choose', message: 'Pick one', customer: {}, candidates: [{ id: '5' }] });
    const choose = await push.POST(post(), ctx());
    expect(choose.status).toBe(409);
    expect((await choose.json()).candidates).toEqual([{ id: '5' }]);

    pushInvoice.mockResolvedValueOnce({ status: 'blocked', reasons: ['VAT rate 5% has no QuickBooks tax code.'] });
    const blocked = await push.POST(post(), ctx());
    expect(blocked.status).toBe(422);
    expect((await blocked.json()).reasons[0]).toContain('VAT rate 5%');

    pushInvoice.mockResolvedValueOnce({ status: 'refused', http: 409, code: 'not_draft', message: 'Only a draft can be pushed.' });
    expect((await push.POST(post(), ctx())).status).toBe(409);

    expect((await push.POST(post(), ctx('not-a-uuid'))).status).toBe(404);
  });

  it('send: confirmations are only taken as explicit true', async () => {
    admin = { user: { id: 'admin-1' } };
    sendInvoice.mockResolvedValue({ status: 'sent', to: 'a@b.c', sent_at: 'x' });
    await send.POST(post({ confirmMismatch: 'yes' }), ctx());
    expect(sendInvoice).toHaveBeenLastCalledWith(ID, 'admin-1', { confirmMismatch: false, confirmChanged: false, confirmResend: false });
    await send.POST(post({ confirmMismatch: true, confirmChanged: true, confirmResend: 1 }), ctx());
    expect(sendInvoice).toHaveBeenLastCalledWith(ID, 'admin-1', { confirmMismatch: true, confirmChanged: true, confirmResend: false });
    await send.POST(post({ confirmResend: true }), ctx());
    expect(sendInvoice).toHaveBeenLastCalledWith(ID, 'admin-1', { confirmMismatch: false, confirmChanged: false, confirmResend: true });
  });

  it('customer-match: validates the choice', async () => {
    admin = { user: { id: 'admin-1' } };
    expect((await match.POST(post({ projectId: PID, action: 'use' }))).status).toBe(400);
    expect((await match.POST(post({ projectId: PID, action: 'use', qboCustomerId: "1' or 1=1" }))).status).toBe(400);
    resolveCustomerChoice.mockResolvedValue({ ok: true, qboId: '58', created: false });
    const r = await match.POST(post({ projectId: PID, action: 'use', qboCustomerId: '58' }));
    expect(r.status).toBe(200);
    expect(resolveCustomerChoice).toHaveBeenCalledWith(PID, { action: 'use', qboCustomerId: '58' }, { actor: 'admin-1' });
  });
});
