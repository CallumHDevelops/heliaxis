import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getSessionProfile } from '@/lib/auth';
import { AdminShell } from '@/components/admin/AdminShell';
import { createAdminClient } from '@/lib/supabase/admin';
import { daysUntil, missingEnv, qboEnv } from '@/lib/qbo/config';
import { getConnection } from '@/lib/qbo/store';
import { QboActions } from './QboActions';
import './quickbooks.css';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'QuickBooks · Heliaxis', robots: { index: false, follow: false } };

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/London' }) : '–');
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const yn = (v: boolean | null) => (v === null ? 'Not reported' : v ? 'Yes' : 'No');

const MESSAGES: Record<string, string> = {
  not_configured: 'The QuickBooks keys are not all set in Vercel yet (see the list below).',
  denied: 'QuickBooks was not connected: the request was declined at Intuit.',
  state: 'The connection could not be confirmed (the security check failed). Start again from the Connect button.',
  missing: 'Intuit did not send back everything needed. Start again from the Connect button.',
  exchange: 'Intuit refused the connection. Check the Client ID, secret and redirect address, then try again.',
};

/** Finance › QuickBooks: connect, disconnect, status and what the company check found. Admins only. */
export default async function QuickBooksPage({ searchParams }: { searchParams: Promise<{ connected?: string; disconnected?: string; error?: string; check?: string }> }) {
  const { user, profile } = await getSessionProfile();
  if (!user || profile?.status !== 'approved') redirect('/login');
  if (profile.role !== 'admin') redirect('/admin?denied=1');

  const sp = await searchParams;
  const c = await getConnection();
  const missing = missingEnv();
  const { data: logRows } = await createAdminClient().from('qbo_sync_log').select('at, direction, entity, call_class, status, http_status, error, intuit_tid').order('at', { ascending: false }).limit(20);
  const log = (logRows ?? []) as { at: string; direction: string; entity: string | null; call_class: string | null; status: string; http_status: number | null; error: string | null; intuit_tid: string | null }[];
  const daysLeft = daysUntil(c.refreshExpiresAt);
  const chk = c.companyCheck;
  const fyMonth = chk?.fiscalYearStartMonth ? chk.fiscalYearStartMonth : null;

  return (
    <AdminShell active="qbo">
      <div className="qb">
        <div className="qb-head">
          <div>
            <h1>QuickBooks <span className="qb-beta">Beta</span></h1>
            <p className="qb-sub">The one connection between HAP and Heliaxis’s QuickBooks Online company. Only admins can change it. Tokens are encrypted and never shown.</p>
          </div>
          <QboActions connected={c.status === 'connected'} configured={missing.length === 0} />
        </div>

        {sp.connected && <p className="qb-note is-good" role="status">QuickBooks is connected.{sp.check === 'failed' ? ' The company check did not finish: press “Check company settings”.' : ''}</p>}
        {sp.error && <p className="qb-note is-bad" role="alert">{MESSAGES[sp.error] ?? 'Something went wrong connecting to QuickBooks.'}</p>}
        {sp.disconnected && c.status !== 'connected' && <p className="qb-note" role="status">QuickBooks is disconnected. Nothing in QuickBooks was deleted.</p>}
        {qboEnv() === 'sandbox' && <p className="qb-note is-warn">This is the QuickBooks <b>sandbox</b> (test data). No real accounts are connected.</p>}
        {c.status === 'disconnected' && c.lastError && !sp.disconnected && <p className="qb-note is-bad" role="alert">Disconnected: {c.lastError}</p>}
        {daysLeft !== null && daysLeft <= 30 && c.status === 'connected' && <p className="qb-note is-bad" role="alert">The connection’s refresh token runs out in {Math.max(daysLeft, 0)} day{daysLeft === 1 ? '' : 's'}. Press Reconnect before then.</p>}

        <section className="qb-card" aria-label="Connection">
          <h2>Connection</h2>
          <dl>
            <div><dt>Status</dt><dd><span className={`qb-pill is-${c.status}`}>{c.status === 'connected' ? 'Connected' : c.status === 'error' ? 'Error' : 'Not connected'}</span></dd></div>
            <div><dt>Company</dt><dd>{c.companyName ?? '–'}</dd></div>
            <div><dt>Realm ID</dt><dd>{c.realmId ?? '–'}</dd></div>
            <div><dt>Environment</dt><dd>{c.environment ?? qboEnv()}</dd></div>
            <div><dt>Connected</dt><dd>{when(c.connectedAt)}</dd></div>
            <div><dt>Access token expires</dt><dd>{when(c.accessExpiresAt)} <small>(renewed automatically before then)</small></dd></div>
            <div><dt>Refresh token expires</dt><dd>{when(c.refreshExpiresAt)}{daysLeft !== null ? ` (${daysLeft} days)` : ''}</dd></div>
            <div><dt>Last sync</dt><dd>{when(c.lastSyncAt)}</dd></div>
            <div><dt>Last error</dt><dd>{c.lastError ?? 'None'}</dd></div>
          </dl>
        </section>

        <p className="qb-small"><Link href="/admin/finance/quickbooks/mappings">VAT and item mappings</Link>: which QuickBooks tax code, item and class each HAP VAT rate, line category and technology uses.</p>
        <section className="qb-card" aria-label="Settings in Vercel">
          <h2>Keys</h2>
          {missing.length === 0 ? <p>All the QuickBooks keys are set in Vercel.</p> : <p>Not set in Vercel yet: <b>{missing.join(', ')}</b>. Add them under the project’s Environment Variables.</p>}
          <p className="qb-small">Names only: the values are never shown here.</p>
        </section>

        <section className="qb-card" aria-label="Company check">
          <h2>What QuickBooks says about the company</h2>
          {!chk ? (
            <p>Not read yet. Connect, then press “Check company settings”.</p>
          ) : (
            <>
              <dl>
                <div><dt>Company</dt><dd>{chk.companyName ?? '–'}</dd></div>
                <div><dt>Country</dt><dd>{chk.country ?? '–'}</dd></div>
                <div><dt>First month of financial year</dt><dd>{fyMonth && MONTHS.includes(fyMonth) ? fyMonth : (fyMonth ?? 'Not reported')}</dd></div>
                <div><dt>Charges VAT / sales tax</dt><dd>{yn(chk.usingSalesTax)}</dd></div>
                <div><dt>Tax codes found</dt><dd>{chk.taxCodeCount ?? 'Not read'}</dd></div>
                <div><dt>Class tracking</dt><dd>{yn(chk.classTrackingOn)}{chk.classTrackingPerLine !== null ? ` (on each line: ${yn(chk.classTrackingPerLine)})` : ''}</dd></div>
                <div><dt>Home currency</dt><dd>{chk.currency ?? '–'}</dd></div>
                <div><dt>Multicurrency</dt><dd>{yn(chk.multiCurrency)}</dd></div>
                <div><dt>Read</dt><dd>{when(c.companyCheckAt)}</dd></div>
              </dl>
              <p className="qb-small">HAP’s finance year starts on 1 September unless this says otherwise. Check VAT and tax treatment with your accountant: HAP does not decide it.</p>
            </>
          )}
        </section>

        <section className="qb-card" aria-label="Recent activity">
          <h2>Recent activity</h2>
          {log.length === 0 ? (
            <p>Nothing yet.</p>
          ) : (
            <div className="qb-scroll">
              <table>
                <thead><tr><th>When</th><th>What</th><th>Class</th><th>Result</th><th>Intuit reference</th></tr></thead>
                <tbody>
                  {log.map((l, i) => (
                    <tr key={i}>
                      <td>{when(l.at)}</td>
                      <td>{l.direction} {l.entity ?? ''}</td>
                      <td>{l.call_class ?? ''}</td>
                      <td>{l.status === 'ok' ? 'OK' : `Error ${l.http_status ?? ''} ${l.error ?? ''}`}</td>
                      <td><code>{l.intuit_tid ?? ''}</code></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </AdminShell>
  );
}
