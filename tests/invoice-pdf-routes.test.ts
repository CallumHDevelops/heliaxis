import { beforeEach, describe, expect, it, vi } from 'vitest';

let admin: { user: { id: string } } | null = null;
const publishInvoice = vi.fn();
const publishReceipt = vi.fn();
const pushInvoice = vi.fn();
const publishAfterPush = vi.fn();

vi.mock('@/lib/qbo/admin-guard', () => ({ requireAdmin: async () => admin }));
vi.mock('@/lib/invoices/publish', () => ({ publishInvoice: (...a: unknown[]) => publishInvoice(...a), publishAfterPush: (...a: unknown[]) => publishAfterPush(...a) }));
vi.mock('@/lib/invoices/receipt', () => ({ publishReceipt: (...a: unknown[]) => publishReceipt(...a) }));
vi.mock('@/lib/qbo/push', () => ({ pushInvoice: (...a: unknown[]) => pushInvoice(...a) }));

const publish = await import('@/app/api/admin/finance/invoices/[id]/publish/route');
const push = await import('@/app/api/admin/finance/invoices/[id]/push/route');

const ID = '33333333-3333-4333-8333-333333333333';
const ctx = (id = ID) => ({ params: Promise.resolve({ id }) });
const post = () => new Request('http://x/api', { method: 'POST' });

beforeEach(() => {
  admin = null;
  for (const f of [publishInvoice, publishReceipt, pushInvoice, publishAfterPush]) f.mockReset();
});

describe('publish route and the push hook', () => {
  it('publishing is admin only: 403 and nothing runs', async () => {
    expect((await publish.POST(post(), ctx())).status).toBe(403);
    expect(publishInvoice).not.toHaveBeenCalled();
  });

  it('publishes the invoice and, if paid, its receipt', async () => {
    admin = { user: { id: 'admin-1' } };
    publishInvoice.mockResolvedValueOnce({ status: 'published', documentId: 'd1', sha256: 'abc', version: 1, attached: true, warnings: [] });
    publishReceipt.mockResolvedValueOnce({ status: 'published', documentId: 'r1' });
    const r = await publish.POST(post(), ctx());
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ ok: true, document_id: 'd1', sha256: 'abc', attached: true, receipt: 'r1' });
    expect(publishInvoice).toHaveBeenCalledWith(ID, 'admin-1');
  });

  it('a refused or held publish is a 409 with the reason', async () => {
    admin = { user: { id: 'admin-1' } };
    publishInvoice.mockResolvedValueOnce({ status: 'held', message: 'Totals differ.' });
    const r = await publish.POST(post(), ctx());
    expect(r.status).toBe(409);
    expect(await r.json()).toMatchObject({ error: 'Totals differ.' });
  });

  it('a successful push publishes straight away and passes on what staff should know', async () => {
    admin = { user: { id: 'admin-1' } };
    pushInvoice.mockResolvedValueOnce({ status: 'pushed', invoice: { id: ID }, warnings: ['note'] });
    publishAfterPush.mockResolvedValueOnce(['attachment failed']);
    const r = await push.POST(post(), ctx());
    expect(await r.json()).toMatchObject({ ok: true, warnings: ['note', 'attachment failed'] });
    const before = Date.now();
    expect(publishAfterPush).toHaveBeenCalledWith(ID, 'admin-1', undefined, { deadline: expect.any(Number) });
    // Publishing must answer well inside the route's own time limit, so the push's answer always reaches staff.
    const { deadline } = publishAfterPush.mock.calls[0][3] as { deadline: number };
    expect(deadline - before).toBeLessThanOrEqual((push.maxDuration - 10) * 1000);
    expect(deadline - before).toBeGreaterThan(20000);
  });

  it('a push that did not happen publishes nothing', async () => {
    admin = { user: { id: 'admin-1' } };
    pushInvoice.mockResolvedValueOnce({ status: 'blocked', reasons: ['VAT 5% is not mapped.'] });
    expect((await push.POST(post(), ctx())).status).toBe(422);
    expect(publishAfterPush).not.toHaveBeenCalled();
  });
});
