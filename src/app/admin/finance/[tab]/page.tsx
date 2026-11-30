import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { parseFilters, currentRange, compareRange } from '@/lib/finance/filters';
import { loadPipeline } from '@/lib/finance/pipeline-data';
import { weightedPipeline } from '@/lib/finance/pipeline';
import { FINANCE_TABS, FinanceFrame, Unavailable, type FinanceTab } from '../FinanceFrame';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Finance · Heliaxis', robots: { index: false, follow: false } };

const gbp = (pence: number) => `£${Math.round(pence / 100).toLocaleString('en-GB')}`;
const day = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

export default async function FinanceTabPage({ params, searchParams }: { params: Promise<{ tab: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { tab } = await params;
  if (!FINANCE_TABS.some((t) => t.key === tab)) notFound();
  const filters = parseFilters(await searchParams);
  const range = currentRange(filters);
  const cmp = compareRange(range, filters.compare);
  const t = tab as FinanceTab;

  return (
    <FinanceFrame tab={t} filters={filters}>
      <p className="fn-range">{day(range.from)} to {day(range.to)}{cmp ? `, compared with ${day(cmp.from)} to ${day(cmp.to)}` : ''}</p>
      {(t === 'overview' || t === 'projects') && <Pipeline tech={filters.tech} showTiles={t === 'overview'} />}
      {t === 'overview' && (
        <div className="fn-grid">
          <Unavailable what="Bank balance" needs="Comes from QuickBooks once it is connected." />
          <Unavailable what="Owed to us" needs="Customer balances come from QuickBooks invoices." />
          <Unavailable what="We owe this week" needs="Supplier bills come from the finance inbox and QuickBooks." />
          <Unavailable what="Cash low point" needs="The 13-week forecast needs the bank balance, invoices and bills." />
          <Unavailable what="Gross margin" needs="Comes from the QuickBooks profit and loss report." />
        </div>
      )}
      {t === 'projects' && <Unavailable what="Project margins" needs="Needs purchase orders and supplier bills assigned to projects, which come with the finance inbox." />}
      {t === 'cash' && <Unavailable what="13-week cash forecast" needs="Needs the QuickBooks bank balance, customer invoices and supplier bills." />}
      {t === 'customers' && <Unavailable what="Money owed to us" needs="Needs invoices pushed to QuickBooks, so balances and ageing can be read back." />}
      {t === 'suppliers' && <Unavailable what="Money we owe" needs="Needs supplier accounts and bills from the finance inbox and QuickBooks." />}
      {t === 'reports' && <Unavailable what="Profit and loss, balance sheet and Iris’s reports" needs="Come from QuickBooks report snapshots once connected." />}
    </FinanceFrame>
  );
}

async function Pipeline({ tech, showTiles }: { tech: string | null; showTiles: boolean }) {
  const { rows, asOf } = await loadPipeline(tech);
  const max = Math.max(1, ...rows.map((r) => r.count));
  return (
    <>
      {showTiles && (
        <div className="fn-tiles">
          <div className="fn-tile">
            <span>Weighted pipeline</span>
            <b>{gbp(weightedPipeline(rows))}</b>
            <small>Open quotes × win probability, ex VAT</small>
          </div>
          <div className="fn-tile">
            <span>Quotes out</span>
            <b>{rows.find((r) => r.stage === 'quote_sent')?.count ?? 0}</b>
            <small>{gbp(rows.find((r) => r.stage === 'quote_sent')?.value ?? 0)} ex VAT in total</small>
          </div>
        </div>
      )}
      <section className="fn-card" aria-label="Pipeline by stage">
        <h2>Pipeline by stage</h2>
        <table className="fn-table">
          <thead><tr><th>Stage</th><th></th><th>Count</th><th>Value (ex VAT)</th><th>Chance</th><th>Weighted</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.stage}>
                <td>{r.label}</td>
                <td className="fn-bar" aria-hidden="true"><i style={{ width: `${(r.count / max) * 100}%` }} /></td>
                <td>{r.needsQuickBooks ? 'Needs QuickBooks' : r.count}</td>
                <td>{r.value === null ? 'count only' : r.needsQuickBooks ? '–' : gbp(r.value)}</td>
                <td>{r.probability === null ? '–' : `${r.probability}%`}</td>
                <td>{r.weighted === null || r.needsQuickBooks ? '–' : gbp(r.weighted)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="fn-small">From the CRM, updated {new Date(asOf).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/London' })}. A project with several technologies (such as PVBS) shows under each code when filtered, and counts once in the total.</p>
      </section>
    </>
  );
}
