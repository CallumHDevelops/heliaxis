import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { AdminShell } from '@/components/admin/AdminShell';
import { requireFinance } from '@/lib/finance/access';
import { loadSettings } from '@/lib/finance/settings';
import { qboEnv } from '@/lib/qbo/config';
import { accountsReady, loadAccountPage } from '@/lib/suppliers/server';
import { parsePartyKey } from '@/lib/suppliers/types';
import { SupplierAccount } from './SupplierAccount';
import '../../../../crm/crm.css';
import '../../../projects.css';
import '../suppliers.css';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Supplier account · Heliaxis', robots: { index: false, follow: false } };

/** /admin/projects/orders/suppliers/<supplier-uuid | subcontractor-uuid> : one supplier's account and live report. Finance users. */
export default async function SupplierAccountPage({ params }: { params: Promise<{ party: string }> }) {
  const s = await requireFinance();
  if (!s) redirect('/admin?denied=1');
  const { party } = await params;
  if (!parsePartyKey(party)) notFound();
  if (!(await accountsReady())) {
    return (
      <AdminShell active="orders" fluid>
        <div className="crm">
          <div className="crm-emptystate">
            <b>Supplier accounts appear here once supplier-accounts.sql has been run</b>
            <p>It’s on your <Link href="/admin/setup">to-do list</Link>.</p>
          </div>
        </div>
      </AdminShell>
    );
  }
  const [page, settings] = await Promise.all([loadAccountPage(party, { id: s.user.id, admin: s.profile.role === 'admin' }), loadSettings()]);
  if (!page) notFound();
  return (
    <AdminShell active="orders" fluid>
      <SupplierAccount initial={page} qboEnv={qboEnv()} staleAfterHours={settings.freshness_hours} />
    </AdminShell>
  );
}
