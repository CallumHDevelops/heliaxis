import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { compareRange, currentRange, filtersQuery, parseFilters } from '@/lib/finance/filters';
import { longDay } from '@/lib/finance/format';
import { loadPipeline } from '@/lib/finance/pipeline-data';
import { loadFinanceModel } from '@/lib/finance/read-model';
import { vendorLinks } from '@/lib/suppliers/server';
import { FINANCE_TABS, FinanceFrame, type FinanceTab } from '../FinanceFrame';
import { Cash, Customers, Overview, Projects, Reports, Suppliers } from '../views';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Finance · Heliaxis', robots: { index: false, follow: false } };

export default async function FinanceTabPage({ params, searchParams }: { params: Promise<{ tab: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { tab } = await params;
  if (!FINANCE_TABS.some((t) => t.key === tab)) notFound();
  const sp = await searchParams;
  const filters = parseFilters(sp);
  const t = tab as FinanceTab;
  const m = await loadFinanceModel(filters);
  const range = currentRange(filters, m.settings.fy_start_month);
  const cmp = compareRange(range, filters.compare);
  const q = filtersQuery(filters);
  const { rows: pipeline } = await loadPipeline(filters.tech);
  const p = { m, f: filters, range, cmp, q };
  const late = Math.min(60, Math.max(0, Number(Array.isArray(sp.late) ? sp.late[0] : sp.late) || 0));

  return (
    <FinanceFrame tab={t} filters={filters}>
      <p className="fn-range">{longDay(range.from)} to {longDay(range.to)}{cmp ? `, compared with ${longDay(cmp.from)} to ${longDay(cmp.to)}` : ''}</p>
      {t === 'overview' && <Overview {...p} pipeline={pipeline} />}
      {t === 'cash' && <Cash {...p} scenario={{ late }} />}
      {t === 'projects' && <Projects {...p} pipeline={pipeline} />}
      {t === 'customers' && <Customers {...p} />}
      {t === 'suppliers' && <Suppliers {...p} hapLinks={await vendorLinks()} />}
      {t === 'reports' && <Reports {...p} />}
    </FinanceFrame>
  );
}
