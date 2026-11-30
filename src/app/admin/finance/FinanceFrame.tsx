import Link from 'next/link';
import { redirect } from 'next/navigation';
import { AdminShell } from '@/components/admin/AdminShell';
import { requireFinance } from '@/lib/finance/access';
import { filtersQuery, type FinanceFilters } from '@/lib/finance/filters';
import { qboEnv } from '@/lib/qbo/config';
import { getConnection } from '@/lib/qbo/store';
import { FilterBar } from './FilterBar';
import './finance.css';

export const FINANCE_TABS = [
  { key: 'overview', label: 'Overview' },
  { key: 'cash', label: 'Cash' },
  { key: 'projects', label: 'Projects' },
  { key: 'customers', label: 'Customers' },
  { key: 'suppliers', label: 'Suppliers' },
  { key: 'reports', label: 'Reports' },
] as const;
export type FinanceTab = (typeof FINANCE_TABS)[number]['key'];

/**
 * The frame every Finance page sits in: access check on the server, the six sub-tabs, the filters, and honest banners:
 * Beta, sandbox data, and QuickBooks disconnected (figures that need it are shown as unavailable, never as zero).
 */
export async function FinanceFrame({ tab, filters, children }: { tab: FinanceTab; filters: FinanceFilters; children: React.ReactNode }) {
  const session = await requireFinance();
  if (!session) redirect('/admin?denied=1');
  const c = await getConnection().catch(() => null);
  const connected = c?.status === 'connected';
  const isAdmin = session.profile.role === 'admin';

  return (
    <AdminShell active="finance">
      <div className="fn">
        <header className="fn-head">
          <h1>Finance <span className="fn-beta">Beta</span></h1>
          <p className="fn-sub">How the business is doing, in one place. This is an early preview: figures that need QuickBooks appear as they are connected.</p>
        </header>

        <nav className="fn-tabs" aria-label="Finance sections">
          {FINANCE_TABS.map((t) => (
            <Link key={t.key} href={`/admin/finance/${t.key}${filtersQuery(filters)}`} className={t.key === tab ? 'is-on' : ''} aria-current={t.key === tab ? 'page' : undefined}>
              {t.label}
            </Link>
          ))}
        </nav>

        {!connected && (
          <p className="fn-note is-warn" role="status">
            QuickBooks is not connected, so bank balance, profit and loss and balances are unavailable. Figures from the CRM (pipeline, quotes) are shown.{' '}
            {isAdmin && <Link href="/admin/finance/quickbooks">Connect QuickBooks</Link>}
          </p>
        )}
        {connected && qboEnv() === 'sandbox' && <p className="fn-note is-warn" role="status">Connected to the QuickBooks <b>sandbox</b>: these are test figures, not Heliaxis’s real accounts.</p>}

        <FilterBar filters={filters} />
        {children}
      </div>
    </AdminShell>
  );
}

export function Unavailable({ what, needs }: { what: string; needs: string }) {
  return (
    <section className="fn-card" aria-label={what}>
      <h2>{what}</h2>
      <p className="fn-empty"><b>Not available yet.</b> {needs}</p>
    </section>
  );
}
