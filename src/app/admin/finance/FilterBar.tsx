'use client';

import { usePathname, useRouter } from 'next/navigation';
import { COMPARES, PERIODS, TECHS, filtersQuery, type FinanceFilters } from '@/lib/finance/filters';

/** Period, comparison and technology: they live in the URL, so a view can be bookmarked and shared. */
export function FilterBar({ filters }: { filters: FinanceFilters }) {
  const router = useRouter();
  const path = usePathname();
  const go = (patch: Partial<FinanceFilters>) => router.push(`${path}${filtersQuery({ ...filters, ...patch })}`);
  return (
    <form className="fn-filters" aria-label="Filters" onSubmit={(e) => e.preventDefault()}>
      <label>
        <span>Period</span>
        <select className="crm-input" value={filters.period} onChange={(e) => go({ period: e.target.value as FinanceFilters['period'] })}>
          {PERIODS.filter((p) => p.key !== 'custom').map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}
        </select>
      </label>
      <label>
        <span>Compare to</span>
        <select className="crm-input" value={filters.compare} onChange={(e) => go({ compare: e.target.value as FinanceFilters['compare'] })}>
          {COMPARES.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
        </select>
      </label>
      <label>
        <span>Technology</span>
        <select className="crm-input" value={filters.tech ?? ''} onChange={(e) => go({ tech: e.target.value || null })}>
          <option value="">All</option>
          {TECHS.map((t) => <option key={t} value={t}>{t}</option>)}
        </select>
      </label>
    </form>
  );
}
