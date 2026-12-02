import { beforeEach, describe, expect, it, vi } from 'vitest';

const st = {
  session: null as null | { user: { id: string }; profile: { role: string } },
  verified: null as null | { id: string; name: string | null },
  verifyThrows: null as Error | null,
  saved: [] as unknown[],
  verifyCalls: 0,
};

vi.mock('@/lib/qbo/admin-guard', () => ({ requireAdmin: async () => (st.session?.profile.role === 'admin' ? st.session : null) }));
vi.mock('@/lib/qbo/client', () => {
  class QboApiError extends Error {
    constructor(m: string, public status: number, public intuitTid: string | null) {
      super(m);
    }
  }
  return { QboApiError };
});
vi.mock('@/lib/qbo/mappings', async () => {
  const real = await vi.importActual<Record<string, unknown>>('@/lib/qbo/mappings');
  return {
    parseMappingRequest: real.parseMappingRequest,
    verifyChoice: async () => {
      st.verifyCalls++;
      if (st.verifyThrows) throw st.verifyThrows;
      return st.verified;
    },
    saveMapping: async (req: unknown, ref: unknown, by: string) => { st.saved.push({ req, ref, by }); },
    loadMappings: async () => ({ tax: {}, item: {}, cls: {} }),
  };
});
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({}) }));

const post = async (body: unknown) => {
  const { POST } = await import('@/app/api/qbo/mappings/route');
  const r = await POST(new Request('http://x/api/qbo/mappings', { method: 'POST', body: JSON.stringify(body) }));
  return { status: r.status, body: (await r.json()) as Record<string, unknown> };
};

describe('POST /api/qbo/mappings', () => {
  beforeEach(() => {
    st.session = { user: { id: 'admin-1' }, profile: { role: 'admin' } };
    st.verified = { id: '7', name: '20.0% S' };
    st.verifyThrows = null;
    st.saved = [];
    st.verifyCalls = 0;
  });

  it('403 for anyone but an admin', async () => {
    st.session = { user: { id: 'f-1' }, profile: { role: 'member' } };
    expect((await post({ kind: 'tax', key: '20', qboId: '7' })).status).toBe(403);
    expect(st.saved).toHaveLength(0);
  });

  it('400 for a bad request, before QuickBooks is asked', async () => {
    expect((await post({ kind: 'tax', key: '17.5', qboId: '7' })).status).toBe(400);
    expect(st.verifyCalls).toBe(0);
  });

  it('checks the id in QuickBooks and stores QuickBooks’ name under the admin', async () => {
    const r = await post({ kind: 'tax', key: '20', qboId: '7' });
    expect(r.status).toBe(200);
    expect(st.saved).toEqual([{ req: { kind: 'tax', key: '20', qboId: '7' }, ref: { id: '7', name: '20.0% S' }, by: 'admin-1' }]);
    expect(r.body.mappings).toEqual({ tax: {}, item: {}, cls: {} });
  });

  it('an id QuickBooks does not have is refused and nothing saved', async () => {
    st.verified = null;
    expect((await post({ kind: 'item', key: 'panels', qboId: '999' })).status).toBe(400);
    expect(st.saved).toHaveLength(0);
  });

  it('clearing does not call QuickBooks', async () => {
    expect((await post({ kind: 'cls', key: 'PV', qboId: null })).status).toBe(200);
    expect(st.verifyCalls).toBe(0);
    expect(st.saved).toEqual([{ req: { kind: 'cls', key: 'PV', qboId: null }, ref: null, by: 'admin-1' }]);
  });

  it('not connected → 409; a QuickBooks error → 502 with its reference, no payload', async () => {
    const { NotConnectedError } = await import('@/lib/qbo/token-manager');
    st.verifyThrows = new NotConnectedError();
    expect((await post({ kind: 'tax', key: '0', qboId: '9' })).status).toBe(409);
    const { QboApiError } = await import('@/lib/qbo/client');
    st.verifyThrows = new QboApiError('Throttled', 429, 'tid-9');
    const r = await post({ kind: 'tax', key: '0', qboId: '9' });
    expect(r.status).toBe(502);
    expect(r.body).toEqual({ error: 'Throttled', intuit_tid: 'tid-9' });
  });
});
