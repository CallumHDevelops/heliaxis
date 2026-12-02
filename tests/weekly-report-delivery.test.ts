import { beforeEach, describe, expect, it, vi } from 'vitest';

/* An in-memory stand-in for the few Supabase calls the delivery module makes. */
type Row = Record<string, unknown>;
const tables: Record<string, Row[]> = {};
function builder(table: string) {
  const st: { op: 'select' | 'upsert' | 'update'; values?: Row; ignore?: boolean; filters: ((r: Row) => boolean)[]; single?: boolean } = { op: 'select', filters: [] };
  const rows = () => (tables[table] ??= []);
  const b = {
    select: () => b,
    upsert: (v: Row, o?: { ignoreDuplicates?: boolean }) => Object.assign(st, { op: 'upsert', values: v, ignore: !!o?.ignoreDuplicates }) && b,
    update: (v: Row) => Object.assign(st, { op: 'update', values: v }) && b,
    eq: (k: string, v: unknown) => (st.filters.push((r) => r[k] === v), b),
    neq: (k: string, v: unknown) => (st.filters.push((r) => r[k] !== v), b),
    is: (k: string, v: unknown) => (st.filters.push((r) => (r[k] ?? null) === v), b),
    not: (k: string) => (st.filters.push((r) => r[k] !== null && r[k] !== undefined), b),
    order: () => b,
    limit: () => b,
    maybeSingle: () => ((st.single = true), b),
    then: (res: (v: unknown) => unknown) => res(run()),
  };
  function run() {
    if (table === 'fin_settings' && failSettings.on) return { data: null, error: { message: 'connection reset' } };
    if (st.op === 'upsert') {
      const existing = rows().find((r) => r.week_start === st.values!.week_start);
      if (existing) {
        if (!st.ignore) Object.assign(existing, st.values);
      } else rows().push({ scheduled_at: null, emailed_at: null, ...st.values });
      return { data: null, error: null };
    }
    const hit = rows().filter((r) => st.filters.every((f) => f(r)));
    if (st.op === 'update') {
      hit.forEach((r) => Object.assign(r, st.values));
      return { data: hit, error: null };
    }
    return { data: st.single ? (hit[0] ?? null) : hit, error: null };
  }
  return b;
}
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({ from: (t: string) => builder(t) }) }));

const notify = vi.fn(async () => undefined);
const sendEmail = vi.fn(async () => ({ ok: true as const, id: 'e' }));
const refreshAll = vi.fn(async () => ({}));
const failSettings = { on: false };
vi.mock('@/lib/notify', () => ({ notify: (...a: unknown[]) => (notify as (...x: unknown[]) => Promise<undefined>)(...a) }));
vi.mock('@/lib/subcontractors/server', () => ({
  sendEmail: (...a: unknown[]) => (sendEmail as (...x: unknown[]) => Promise<unknown>)(...a),
  emailShell: (t: string, b: string) => `<h1>${t}</h1>${b}`,
  esc: (s: unknown) => String(s ?? ''),
  siteBaseUrl: () => 'https://heliaxis.co.uk',
}));
vi.mock('@/lib/qbo/store', () => ({ logSync: async () => undefined }));
vi.mock('@/lib/finance/refresh', () => ({ refreshAll: (...a: unknown[]) => (refreshAll as (...x: unknown[]) => Promise<unknown>)(...a) }));
vi.mock('@/lib/finance/read-model', async () => {
  const { fixtureModel } = await import('./fixtures/finance-model');
  return { loadFinanceModel: async () => fixtureModel() };
});

const { runScheduledWeeklyReport, runWeeklyReport, getLatestWeeklySummary } = await import('@/lib/finance/weekly-delivery');

const MON_0700_GMT = Date.parse('2026-11-30T07:00:00Z');

beforeEach(() => {
  for (const k of Object.keys(tables)) delete tables[k];
  tables.profiles = [
    { id: 'u-admin', email: 'admin@heliaxis.test', role: 'admin', status: 'approved', portals: null },
    { id: 'u-fin', email: 'finance@heliaxis.test', role: 'member', status: 'approved', portals: ['finance'] },
    { id: 'u-crm', email: 'crm@heliaxis.test', role: 'member', status: 'approved', portals: ['crm'] },
  ];
  tables.crm_invoices = [];
  notify.mockClear();
  sendEmail.mockClear();
  refreshAll.mockClear();
  failSettings.on = false;
});

describe('the Monday 07:00 run', () => {
  it('does nothing outside 07:xx London on a Monday (the other UTC cron entry)', async () => {
    expect(await runScheduledWeeklyReport(Date.parse('2026-11-30T06:00:00Z'))).toEqual({ ran: false, reason: 'not_report_hour' });
    expect(refreshAll).not.toHaveBeenCalled();
  });

  it('refreshes first, stores the week, notifies and emails finance staff only, once per week', async () => {
    const r = await runScheduledWeeklyReport(MON_0700_GMT);
    expect(r).toEqual({ ran: true, week_start: '2026-11-30', notified: 2, emailed: 2 });
    expect(refreshAll).toHaveBeenCalledTimes(1);
    expect(notify.mock.calls.map((c) => (c as unknown as [{ userId: string }])[0].userId)).toEqual(['u-admin', 'u-fin']);
    expect(sendEmail.mock.calls.map((c) => (c as unknown as [{ to: string }])[0].to)).toEqual(['admin@heliaxis.test', 'finance@heliaxis.test']);
    const row = tables.weekly_reports[0];
    expect(row.week_start).toBe('2026-11-30');
    expect(row.summary).toMatch(/to pay this week across/);
    expect(row.emailed_at).toBeTruthy();

    // A retry, or the second cron entry in the same hour: already claimed.
    expect(await runScheduledWeeklyReport(MON_0700_GMT + 20 * 60_000)).toEqual({ ran: false, reason: 'already_ran' });
    expect(sendEmail).toHaveBeenCalledTimes(2);
  });

  it('a "Run now" earlier in the week does not stop the Monday delivery, and never emails', async () => {
    await runWeeklyReport({ actor: 'u-fin', now: Date.parse('2026-11-30T06:30:00Z') });
    expect(sendEmail).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
    expect((await runScheduledWeeklyReport(MON_0700_GMT)).ran).toBe(true);
  });

  it('the admin switch turns the email off; the notification still goes', async () => {
    tables.fin_settings = [{ key: 'weekly_report_email', value: false }];
    const r = await runScheduledWeeklyReport(MON_0700_GMT);
    expect(r).toMatchObject({ ran: true, emailed: 0, notified: 2 });
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it('the email switch fails closed: if it cannot be read, no email goes and the error is recorded', async () => {
    failSettings.on = true;
    const r = await runScheduledWeeklyReport(MON_0700_GMT);
    expect(r).toMatchObject({ ran: true, emailed: 0, notified: 2 });
    expect(sendEmail).not.toHaveBeenCalled();
    expect(tables.weekly_reports[0].last_error).toMatch(/email switch could not be read/);
    expect(tables.weekly_reports[0].emailed_at).toBeFalsy();
  });

  it('with no saved setting the default (on) applies', async () => {
    tables.fin_settings = [];
    expect(await runScheduledWeeklyReport(MON_0700_GMT)).toMatchObject({ ran: true, emailed: 2 });
  });

  it('a failed QuickBooks refresh still builds, marked out of date', async () => {
    refreshAll.mockRejectedValueOnce(new Error('boom'));
    const { report } = await runWeeklyReport({ actor: null, now: MON_0700_GMT });
    expect(report.stale).toBe(true);
    expect(report.freshness.refresh_error).toBe('The refresh did not finish.');
  });

  it('Metis reads the latest summary line', async () => {
    expect(await getLatestWeeklySummary()).toBeNull();
    await runWeeklyReport({ actor: null, now: MON_0700_GMT });
    const s = await getLatestWeeklySummary();
    expect(s?.summary).toMatch(/^£[\d,.]+ to pay this week across \d+ bills?; £[\d,.]+ overdue from customers$/);
    expect(s?.week_start).toBe('2026-11-30');
  });
});
