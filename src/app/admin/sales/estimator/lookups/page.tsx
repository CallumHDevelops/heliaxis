import Link from 'next/link';
import { redirect } from 'next/navigation';
import { AdminShell } from '@/components/admin/AdminShell';
import { requirePortal } from '@/lib/auth';
import { createAdminClient } from '@/lib/supabase/admin';
import { LookupActions } from './LookupActions';
import '../../../crm/crm.css';
import '../../quotes/quotes.css';

export const dynamic = 'force-dynamic';

type Row = { id: string; address: string; postcode: string; found: boolean; roof: { maxPanels?: number; reason?: string } | null; lookups: number; first_at: string; last_at: string; enquiry_id: string | null; opted_out: boolean; letter_sent_at: string | null };

/** Sales › Estimator › Addresses: every house run through the estimator, for the follow-up letters. Admins only. */
export default async function EstimatorLookups({ searchParams }: { searchParams: Promise<{ show?: string }> }) {
  const session = await requirePortal('crm');
  if (!session || session.profile.role !== 'admin') redirect('/admin?denied=1');
  const show = (await searchParams).show === 'all' ? 'all' : 'letters';
  let q = createAdminClient().from('estimator_lookups').select('id, address, postcode, found, roof, lookups, first_at, last_at, enquiry_id, opted_out, letter_sent_at').order('last_at', { ascending: false }).limit(500);
  if (show === 'letters') q = q.eq('opted_out', false).is('enquiry_id', null);
  const { data, error } = await q;
  const rows = (data ?? []) as Row[];
  const day = (s: string) => new Date(s).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  return (
    <AdminShell active="sales" fluid>
      <div className="crm crmh qb-page">
        <Link href="/admin/sales/estimator" className="crm-back">
          ← Solar estimator
        </Link>
        <div className="crmh-head">
          <div className="crmh-head__l">
            <h1 className="crmh-h1">Estimator addresses</h1>
            <span className="crmh-sum">Every house run through heliaxis.co.uk/solar-estimator, newest first. {show === 'letters' ? 'Showing the ones to write to: not opted out and not already asking for a quote.' : 'Showing everyone.'}</span>
          </div>
          <div className="crmh-head__r">
            <Link className="crm-btn crm-btn--ghost" href={show === 'letters' ? '?show=all' : '?'}>
              {show === 'letters' ? 'Show everyone' : 'Show only the ones to write to'}
            </Link>
            <a className="crm-btn crm-btn--solar" href={`/api/crm/estimator-lookups?for=${show === 'all' ? 'all' : 'letters'}`}>
              Download for a mail merge
            </a>
          </div>
        </div>
        {error ? (
          <p className="crm-note">The list is not set up yet: run supabase/estimator-lookups.sql in Supabase.</p>
        ) : !rows.length ? (
          <p className="crm-note">No addresses yet. Every address run through the estimator appears here.</p>
        ) : (
          <table className="est-lk">
            <thead>
              <tr>
                <th>Address</th>
                <th>Roof</th>
                <th>Looked up</th>
                <th>Quote</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className={r.opted_out ? 'is-out' : ''}>
                  <td>
                    <b>{r.address}</b>
                  </td>
                  <td>{r.found ? `Room for ${r.roof?.maxPanels ?? '?'} panels` : 'Roof not found'}</td>
                  <td>
                    {day(r.last_at)}
                    {r.lookups > 1 ? ` · ${r.lookups} times` : ''}
                  </td>
                  <td>{r.enquiry_id ? <Link href={`/admin/enquiries?enquiry=${r.enquiry_id}`}>Asked for a quote</Link> : '–'}</td>
                  <td>
                    <LookupActions id={r.id} optedOut={r.opted_out} letterSent={r.letter_sent_at} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </AdminShell>
  );
}
