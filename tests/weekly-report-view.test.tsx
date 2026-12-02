import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { fixtureModel } from './fixtures/finance-model';
import { buildWeeklyReport } from '@/lib/finance/weekly-report';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: () => undefined, push: () => undefined }), usePathname: () => '/admin/finance/weekly' }));

const m = fixtureModel();
const report = (o: { stale?: boolean; mismatch?: boolean } = {}) =>
  buildWeeklyReport(
    {
      openBills: m.openBills,
      openInvoices: m.openInvoices,
      bank: m.bank,
      freshness: { syncedAt: m.freshness.syncedAt, stale: !!o.stale, connected: true },
      mismatches: o.mismatch ? [{ id: 'u', doc_number: '1061', title: null, gross_pence: 120_000, qbo_total_pence: 119_999 }] : [],
    },
    '2026-11-30',
  );
const base = { builtAt: '2026-11-30T07:02:00Z', emailedAt: '2026-11-30T07:03:00Z', emailOn: true, isAdmin: false, setUp: true };

describe('Weekly payments report page', () => {
  it('shows every section, the summary, Run now, Print and the CSV export', async () => {
    const { WeeklyView } = await import('@/app/admin/finance/weekly/WeeklyView');
    const html = renderToStaticMarkup(<WeeklyView report={report()} {...base} />);
    expect(html).toContain('£4,800.00 to pay this week across 1 bill; £10,500.00 overdue from customers');
    for (const s of ['To pay this week: £4,800.00', 'Overdue to pay: £1,500.00', 'Waiting for approval', 'Due to come in', 'Cash view', 'Flags']) expect(html).toContain(s);
    expect(html).toContain('Pentland Solar');
    expect(html).toContain('QuickBooks balance, as of Mon, 30 Nov 2026, 13:05');
    expect(html).toContain('Expected end-of-week position (estimate)');
    expect(html).toContain('once the finance inbox is set up');
    expect(html).toContain('HAP never pays anything');
    expect(html).toContain('<button type="button" class="crm-btn crm-btn--solar crm-btn--small">Run now</button>');
    expect(html).toContain('>Print</button>');
    expect(html).toContain('href="/api/admin/finance/weekly/export"');
    expect(html).not.toContain('Turn email off'); // finance users see no admin switch
    expect(html).not.toContain('<input');
  });

  it('admins get the email switch; stale figures and flags are shown in words', async () => {
    const { WeeklyView } = await import('@/app/admin/finance/weekly/WeeklyView');
    const html = renderToStaticMarkup(<WeeklyView report={report({ stale: true, mismatch: true })} {...base} isAdmin />);
    expect(html).toContain('Turn email off');
    expect(html).toContain('May be out of date.');
    expect(html).toContain('Invoice 1061: HAP says £1,200.00, QuickBooks says £1,199.99.');
  });

  it('before the first run, and before the table exists', async () => {
    const { WeeklyView } = await import('@/app/admin/finance/weekly/WeeklyView');
    const none = renderToStaticMarkup(<WeeklyView report={null} {...base} builtAt={null} emailedAt={null} />);
    expect(none).toContain('No report yet');
    expect(none).toContain('Run now');
    expect(none).not.toContain('Export CSV');
    const notSetUp = renderToStaticMarkup(<WeeklyView report={null} {...base} setUp={false} />);
    expect(notSetUp).toContain('supabase/weekly-report.sql');
  });
});
