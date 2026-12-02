import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { AdminShell } from '@/components/admin/AdminShell';
import { requireFinance } from '@/lib/finance/access';
import { loadSettings } from '@/lib/finance/settings';
import { accountsReady, buildOverview, listTerms } from '@/lib/suppliers/server';
import { SuppliersOverview } from './SuppliersOverview';
import '../../../crm/crm.css';
import '../../projects.css';
import './suppliers.css';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Supplier accounts · Heliaxis', robots: { index: false, follow: false } };

/** Purchase orders → Supplier accounts: every supplier and subcontractor's balance, ageing, credit and statements. Finance users. */
export default async function SupplierAccountsPage() {
  const s = await requireFinance();
  if (!s) redirect('/admin?denied=1');
  const ready = await accountsReady();
  const [data, terms, settings] = ready ? await Promise.all([buildOverview().catch(() => null), listTerms(), loadSettings()]) : [null, [], null];
  return (
    <AdminShell active="orders" fluid>
      <SuppliersOverview ready={ready} data={data} terms={terms} isAdmin={s.profile.role === 'admin'} staleAfterHours={settings?.freshness_hours ?? 24} />
    </AdminShell>
  );
}
