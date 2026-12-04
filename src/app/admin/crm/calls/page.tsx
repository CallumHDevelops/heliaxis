import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { AdminShell } from '@/components/admin/AdminShell';
import { requirePortal } from '@/lib/auth';
import { CallsPage } from './CallsPage';
import '../crm.css';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Calls · Heliaxis', robots: { index: false, follow: false } };

/** CRM › Calls: every recorded Rinkel call, with filters for the ones that need someone. */
export default async function Calls() {
  const s = await requirePortal('crm');
  if (!s) redirect('/admin?denied=1');
  return (
    <AdminShell active="crm">
      <div className="crm-calls">
        <p className="crm-calls__back">
          <Link href="/admin/crm">← CRM</Link>
        </p>
        <h1>Calls</h1>
        <CallsPage isAdmin={s.profile.role === 'admin'} />
      </div>
    </AdminShell>
  );
}
