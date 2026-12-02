import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { AdminShell } from '@/components/admin/AdminShell';
import { requireFinance } from '@/lib/finance/access';
import { loadSettings } from '@/lib/finance/settings';
import { loadLatestWeeklyReport } from '@/lib/finance/weekly-delivery';
import { createAdminClient } from '@/lib/supabase/admin';
import { FINANCE_TABS } from '../FinanceFrame';
import { WeeklyView } from './WeeklyView';
import '../finance.css';
import './weekly.css';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Weekly payments report · Heliaxis', robots: { index: false, follow: false } };

/** Finance › Weekly report: the latest stored report (built Monday 07:00 or by Run now). Finance users; the email switch is admin only. */
export default async function WeeklyReportPage() {
  const session = await requireFinance();
  if (!session) redirect('/admin?denied=1');
  const isAdmin = session.profile.role === 'admin';
  const [stored, settings, probe] = await Promise.all([loadLatestWeeklyReport(), loadSettings(), createAdminClient().from('weekly_reports').select('week_start', { head: true, count: 'exact' })]);

  return (
    <AdminShell active="finance">
      <div className="fn">
        <header className="fn-head">
          <h1>Weekly payments report</h1>
          <p className="fn-sub">What we have to pay this week, what is overdue, and what is due to come in. Built every Monday at 07:00 from QuickBooks, refreshed just before.</p>
        </header>

        <nav className="fn-tabs" aria-label="Finance sections">
          {FINANCE_TABS.map((t) => <Link key={t.key} href={`/admin/finance/${t.key}`}>{t.label}</Link>)}
          <Link href="/admin/finance/weekly" className="is-on" aria-current="page">Weekly report</Link>
        </nav>

        <WeeklyView report={stored?.payload ?? null} builtAt={stored?.built_at ?? null} emailedAt={stored?.emailed_at ?? null} emailOn={settings.weekly_report_email} isAdmin={isAdmin} setUp={!probe.error} />
      </div>
    </AdminShell>
  );
}
