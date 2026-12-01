import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { fixtureModel, fixturePipeline } from './fixtures/finance-model';
import { DEFAULT_FILTERS } from '@/lib/finance/filters';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: () => undefined, push: () => undefined }), usePathname: () => '/admin/finance/overview' }));

const props = () => ({ m: fixtureModel(), f: DEFAULT_FILTERS, range: { from: '2026-11-01', to: '2026-11-30' }, cmp: null, q: '' });

describe('Finance tabs render with real-shaped data', () => {
  it('Overview: the six tiles, the forecast, this week and the ageing bar', async () => {
    const { Overview } = await import('@/app/admin/finance/views');
    const html = renderToStaticMarkup(<Overview {...props()} pipeline={fixturePipeline()} />);
    expect(html).toContain('£54,458'); // bank: the Current account, not the credit card
    expect(html).not.toContain('£51,248'); // …and not net of the Visa
    expect(html).toContain('Owed to us');
    expect(html).toContain('We owe this week');
    expect(html).toContain('Cash low point');
    expect(html).toContain('Gross margin');
    expect(html).toContain('Weighted pipeline');
    expect(html).toContain('£3,000'); // 30% of the £10,000 quote
    expect(html).toContain('Pentland Solar'); // due this week
    expect(html).toContain('overdue'); // an overdue invoice is labelled in words
    expect(html).toContain('View as table');
    expect(html).toContain('Updated 13:05');
    expect(html).toContain('role="img"');
  });

  it('Cash: the chart, a week-by-week breakdown, the scenario form and the export', async () => {
    const { Cash } = await import('@/app/admin/finance/views');
    const html = renderToStaticMarkup(<Cash {...props()} scenario={{ late: 14 }} />);
    expect(html).toContain('13 weeks, Monday to Sunday');
    expect((html.match(/<details class="fn-week"/g) ?? []).length).toBe(13);
    expect(html).toContain('Scenario low point');
    expect(html).toContain('below minimum');
    expect(html).toContain('export?table=forecast');
  });

  it('Customers: ageing per customer, open invoices with QuickBooks links, the report check', async () => {
    const { Customers } = await import('@/app/admin/finance/views');
    const html = renderToStaticMarkup(<Customers {...props()} />);
    expect(html).toContain('HX-0183 · Henry Price');
    expect(html).toContain('Overdue');
    expect(html).toContain('app.sandbox.qbo.intuit.com/app/invoice?txnId=i1');
    expect(html).toContain('Agrees with QuickBooks');
    expect(html).toContain('Part paid'); // £800 of £1,200
    expect(html).toContain('Debtor days');
  });

  it('Suppliers: balances, due this week, the payment run, and a mismatch warning', async () => {
    const { Suppliers } = await import('@/app/admin/finance/views');
    const html = renderToStaticMarkup(<Suppliers {...props()} />);
    expect(html).toContain('Pentland Solar');
    expect(html).toContain('Payment run');
    expect(html).toContain('HAP never pays anything');
    expect(html).toContain('differs from QuickBooks');
    expect(html).toContain('export?table=payment-run');
  });

  it('Reports: a P&L table with a change column', async () => {
    const { Reports } = await import('@/app/admin/finance/views');
    const html = renderToStaticMarkup(<Reports {...props()} range={{ from: '2026-09-01', to: '2026-10-31' }} />);
    expect(html).toContain('Profit and loss');
    expect(html).toContain('Gross profit');
    expect(html).toContain('Sep 2026');
    expect(html).toContain('Oct 2026');
  });

  it('with no QuickBooks data, tabs say so and never show a zero as if it were real', async () => {
    const { Overview, Customers, Cash } = await import('@/app/admin/finance/views');
    const none = { parties: [], ageing: { total: 0, overdue: 0, credits: 0, buckets: { current: 0, d1_30: 0, d31_60: 0, d61_90: 0, d90plus: 0 } } };
    const empty = { ...props(), m: { ...fixtureModel(), hasData: false, forecast: null, openInvoices: [], openBills: [], bank: { total: 0, accounts: [] }, customers: { ...fixtureModel().customers, ...none, concentration: null }, suppliers: { ...fixtureModel().suppliers, ...none, week: { week: [], overdue: [], weekTotal: 0, overdueTotal: 0, from: '2026-11-30', to: '2026-12-06' } }, pnl: { now: null, prev: null, byClass: null, monthly: null, fetchedAt: null, error: null } } };
    const o = renderToStaticMarkup(<Overview {...empty} pipeline={fixturePipeline()} />);
    expect(o).toContain('Needs QuickBooks');
    expect(o).not.toContain('£0</b>'); // no tile shows £0 as if it were a real figure
    expect(renderToStaticMarkup(<Customers {...empty} />)).toContain('Not available yet');
    expect(renderToStaticMarkup(<Cash {...empty} scenario={{ late: 0 }} />)).toContain('Not available yet');
  });
});
