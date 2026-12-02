import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { FinanceSettings } from '@/lib/finance/settings';

const state = {
  session: null as null | { user: { id: string }; profile: { role: string } },
  current: null as unknown as FinanceSettings,
  saves: [] as { key: string; value: unknown; by: string }[],
  failOn: null as string | null,
};

vi.mock('@/lib/qbo/admin-guard', () => ({ requireAdmin: async () => (state.session?.profile.role === 'admin' ? state.session : null) }));
vi.mock('@/lib/finance/settings', async () => {
  const DEFAULT_SETTINGS = {
    fy_start_month: 9, minimum_balance_pence: 0, overrun_pct: 5, amber_points: 2, target_margin_pct: { PV: 25, BS: 25, EV: 25, AC: 25, HP: 25, IR: 25 },
    win_probability: { quote_sent: 30 }, default_days_late: 0, overdue_in: 'week1', concentration_pct: 25, freshness_hours: 24, recurring: [], vat_payments: [], cis_payment_day: 22,
  };
  return {
    DEFAULT_SETTINGS,
    loadSettings: async () => state.current ?? DEFAULT_SETTINGS,
    saveSetting: async (key: string, value: unknown, by: string) => {
      if (state.failOn === key) throw new Error('Could not save that setting');
      state.saves.push({ key, value, by });
    },
  };
});

const post = async (body: unknown) => {
  const { POST } = await import('@/app/api/admin/finance/settings/route');
  const r = await POST(new Request('http://x/api/admin/finance/settings', { method: 'POST', body: JSON.stringify(body) }));
  return { status: r.status, body: (await r.json()) as Record<string, unknown> };
};

describe('POST /api/admin/finance/settings', () => {
  beforeEach(async () => {
    const { DEFAULT_SETTINGS } = await import('@/lib/finance/settings');
    state.session = { user: { id: 'admin-1' }, profile: { role: 'admin' } };
    state.current = DEFAULT_SETTINGS;
    state.saves = [];
    state.failOn = null;
  });

  it('403 for a finance member who is not an admin, and for nobody signed in; nothing saved', async () => {
    state.session = { user: { id: 'm-1' }, profile: { role: 'member' } };
    expect((await post({ settings: { overrun_pct: 6 } })).status).toBe(403);
    state.session = null;
    expect((await post({ settings: { overrun_pct: 6 } })).status).toBe(403);
    expect(state.saves).toHaveLength(0);
  });

  it('400 with every field error when anything is wrong; nothing saved', async () => {
    const r = await post({ settings: { overrun_pct: 6, fy_start_month: 14, bogus: 1 } });
    expect(r.status).toBe(400);
    expect(Object.keys(r.body.errors as object).sort()).toEqual(['bogus', 'fy_start_month']);
    expect(state.saves).toHaveLength(0);
  });

  it('400 for a body with no settings', async () => {
    expect((await post({})).status).toBe(400);
    expect((await post('nonsense')).status).toBe(400);
  });

  it('saves only what changed, money in pence, with the admin as the actor', async () => {
    const r = await post({ settings: { overrun_pct: 5, minimum_balance_pounds: '2,500.00', win_probability: { quote_sent: 35 } } });
    expect(r.status).toBe(200);
    expect(state.saves).toEqual([
      { key: 'minimum_balance_pence', value: 250000, by: 'admin-1' },
      { key: 'win_probability', value: { quote_sent: 35 }, by: 'admin-1' },
    ]);
    expect(r.body.saved).toEqual(['minimum_balance_pence', 'win_probability']);
  });

  it('a save that fails part way says how many were saved', async () => {
    state.failOn = 'overrun_pct';
    const r = await post({ settings: { fy_start_month: 4, overrun_pct: 9 } });
    expect(r.status).toBe(500);
    expect(r.body.saved).toEqual(['fy_start_month']);
    expect(String(r.body.error)).toMatch(/1 of 2/);
  });
});

// The dashboard's pipeline reads the edited win probabilities.
const dbRows: Record<string, unknown[]> = {};
vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({
    from: (t: string) => {
      const q = { select: () => q, in: () => q, limit: async () => ({ data: dbRows[t] ?? [], error: null }) };
      return q;
    },
  }),
}));

describe('loadPipeline uses Finance settings', () => {
  it('weights quote-sent value by the saved win probability', async () => {
    const { DEFAULT_SETTINGS } = await import('@/lib/finance/settings');
    state.current = { ...DEFAULT_SETTINGS, win_probability: { quote_sent: 50 } };
    dbRows.crm_projects = [{ id: 'p1', stage: 'quote_sent', kind: 'lead', install_at: null, tech_codes: ['PV'] }];
    dbRows.crm_quotes = [{ project_id: 'p1', status: 'sent', sent_at: '2026-11-01', content: { blocks: [{ id: 'b', type: 'items', heading: '', lines: [{ id: 'l', description: 'x', qty: 1, unit_pence: 100000, vat_rate: 0, cost_pence: 0, mode: 'manual', markup: 0 }] }] } }];
    const { loadPipeline } = await import('@/lib/finance/pipeline-data');
    const { rows } = await loadPipeline(null);
    const qs = rows.find((r) => r.stage === 'quote_sent')!;
    expect(qs.probability).toBe(50);
    expect(qs.value).toBe(100000);
    expect(qs.weighted).toBe(50000);
  });
});
