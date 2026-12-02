import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { AdminShell } from '@/components/admin/AdminShell';
import { requireFinance } from '@/lib/finance/access';
import { DEFAULT_PROBABILITY } from '@/lib/finance/pipeline';
import { loadSettings } from '@/lib/finance/settings';
import { describeSetting, PROBABILITY_STAGES, SETTING_LABEL, settingsToForm, type SettingKey } from '@/lib/finance/settings-validate';
import { createAdminClient } from '@/lib/supabase/admin';
import { FINANCE_TABS } from '../FinanceFrame';
import { SettingsForm } from './SettingsForm';
import '../finance.css';
import './settings.css';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Finance settings · Heliaxis', robots: { index: false, follow: false } };

const when = (iso: string) => new Date(iso).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/London' });

type LogRow = { id: number; at: string; key: string; old_value: unknown; new_value: unknown; by_user: string | null };

/** The last 100 settings changes, newest first, with the person's name. Empty (not an error) before qbo-data.sql has run. */
async function loadLog() {
  const db = createAdminClient();
  const { data, error } = await db.from('fin_settings_log').select('id, at, key, old_value, new_value, by_user').order('at', { ascending: false }).order('id', { ascending: false }).limit(100);
  if (error) return [];
  const rows = (data ?? []) as LogRow[];
  const ids = [...new Set(rows.map((r) => r.by_user).filter((x): x is string => !!x))];
  const { data: people } = ids.length ? await db.from('profiles').select('id, full_name, email').in('id', ids) : { data: [] };
  const name = new Map(((people ?? []) as { id: string; full_name: string | null; email: string | null }[]).map((p) => [p.id, p.full_name || p.email || 'Someone']));
  return rows.map((r) => ({
    id: r.id,
    at: when(r.at),
    who: r.by_user ? (name.get(r.by_user) ?? 'A former user') : 'System',
    what: SETTING_LABEL[r.key as SettingKey] ?? r.key,
    from: r.old_value === null || r.old_value === undefined ? 'default' : describeSetting(r.key, r.old_value),
    to: describeSetting(r.key, r.new_value),
  }));
}

/** Finance › Settings: finance users can look; only admins can change anything (the API checks this too). */
export default async function FinanceSettingsPage() {
  const session = await requireFinance();
  if (!session) redirect('/admin?denied=1');
  const isAdmin = session.profile.role === 'admin';
  const [settings, log] = await Promise.all([loadSettings(), loadLog()]);
  const form = settingsToForm(settings);
  // Show every valued stage; stages not set yet show the dashboard's default.
  for (const s of PROBABILITY_STAGES) if (form.win_probability[s] === undefined) form.win_probability[s] = DEFAULT_PROBABILITY[s] ?? 100;

  return (
    <AdminShell active="finance">
      <div className="fn">
        <header className="fn-head">
          <h1>Finance settings</h1>
          <p className="fn-sub">The figures the dashboard and Iris work from: targets, warnings, and the costs the cash forecast cannot see in QuickBooks. Every change is logged.</p>
        </header>

        <nav className="fn-tabs" aria-label="Finance sections">
          {FINANCE_TABS.map((t) => <Link key={t.key} href={`/admin/finance/${t.key}`}>{t.label}</Link>)}
          <Link href="/admin/finance/settings" className="is-on" aria-current="page">Settings</Link>
        </nav>

        {!isAdmin && <p className="fn-note is-warn" role="status">You can see these settings. Only an admin can change them.</p>}

        <SettingsForm initial={form} canEdit={isAdmin} />

        <section className="fn-card" aria-labelledby="fs-log">
          <h2 id="fs-log">Change log</h2>
          {log.length === 0 ? (
            <p className="fn-empty">No changes yet. Until a setting is changed, the dashboard uses the defaults shown above.</p>
          ) : (
            <table className="fn-table fs-log is-cards">
              <thead><tr><th>When</th><th>Who</th><th>Setting</th><th>Was</th><th>Now</th></tr></thead>
              <tbody>
                {log.map((l) => (
                  <tr key={l.id}>
                    <td data-label="When">{l.at}</td>
                    <td data-label="Who">{l.who}</td>
                    <td data-label="Setting">{l.what}</td>
                    <td data-label="Was">{l.from}</td>
                    <td data-label="Now">{l.to}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <p className="fn-small">The last 100 changes, newest first.</p>
        </section>
      </div>
    </AdminShell>
  );
}
