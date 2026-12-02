import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { AdminShell } from '@/components/admin/AdminShell';
import { getSessionProfile } from '@/lib/auth';
import { QboApiError } from '@/lib/qbo/client';
import { qboEnv } from '@/lib/qbo/config';
import { CLASS_CODES, CLASS_LABEL, ITEM_CATEGORIES, ITEM_CATEGORY_LABEL, loadMappings, loadQboChoices, type QboChoices } from '@/lib/qbo/mappings';
import { getConnection } from '@/lib/qbo/store';
import { NotConnectedError } from '@/lib/qbo/token-manager';
import { VAT_RATES } from '@/lib/quotes/types';
import { MappingTables, type MapSection } from './MappingTables';
import '../quickbooks.css';
import './mappings.css';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'VAT and item mappings · Heliaxis', robots: { index: false, follow: false } };

/**
 * Finance › QuickBooks › VAT and item mappings. Admins only. This is the one page that reads tax codes, items and classes
 * from QuickBooks (three CorePlus queries, on opening it); nothing else reads them on page load.
 */
export default async function QboMappingsPage() {
  const { user, profile } = await getSessionProfile();
  if (!user || profile?.status !== 'approved') redirect('/login');
  if (profile.role !== 'admin') redirect('/admin?denied=1');

  const [c, mappings] = await Promise.all([getConnection(), loadMappings()]);
  const connected = c.status === 'connected';
  let choices: QboChoices | null = null;
  let readError: string | null = null;
  if (connected) {
    try {
      choices = await loadQboChoices(user.id);
    } catch (e) {
      readError =
        e instanceof NotConnectedError ? 'QuickBooks is not connected.' : e instanceof QboApiError ? `QuickBooks did not answer: ${e.message}${e.intuitTid ? ` (reference ${e.intuitTid})` : ''}` : 'Could not read the choices from QuickBooks.';
    }
  }

  const sections: MapSection[] = [
    {
      kind: 'tax',
      title: 'VAT rate → QuickBooks tax code',
      intro: 'Each quote and invoice line carries a VAT rate. Pick the QuickBooks tax code it should use. Check the right codes with your accountant: HAP does not decide VAT treatment.',
      keyHeading: 'VAT rate',
      choiceHeading: 'QuickBooks tax code',
      rows: VAT_RATES.map((r) => ({ key: String(r), label: `${r}%` })),
      required: true,
    },
    {
      kind: 'item',
      title: 'Line category → QuickBooks item',
      intro: 'The item decides which income account a line lands in. Only Service and Non-inventory items are listed. Lines with no category use Default.',
      keyHeading: 'Line category',
      choiceHeading: 'QuickBooks item',
      rows: ITEM_CATEGORIES.map((k) => ({ key: k, label: ITEM_CATEGORY_LABEL[k] })),
      required: false,
    },
    {
      kind: 'cls',
      title: 'Technology → QuickBooks class',
      intro: 'One class per technology, plus Overheads, set on every invoice and bill line so profit and loss can be split by technology. Class tracking must be on (per line) in QuickBooks.',
      keyHeading: 'Technology',
      choiceHeading: 'QuickBooks class',
      rows: CLASS_CODES.map((k) => ({ key: k, label: CLASS_LABEL[k] })),
      required: false,
    },
  ];

  return (
    <AdminShell active="qbo">
      <div className="qb">
        <div className="qb-head">
          <div>
            <h1>VAT and item mappings</h1>
            <p className="qb-sub">How HAP’s VAT rates, line categories and technologies match QuickBooks’ tax codes, items and classes. Set by an admin; never guessed.</p>
          </div>
          <Link href="/admin/finance/quickbooks" className="crm-btn crm-btn--ghost crm-btn--small">Back to QuickBooks</Link>
        </div>

        {qboEnv() === 'sandbox' && connected && <p className="qb-note is-warn">These choices come from the QuickBooks <b>sandbox</b> (test data).</p>}
        {!connected && (
          <p className="qb-note is-bad" role="alert">
            QuickBooks is not connected, so there is nothing to choose from. <Link href="/admin/finance/quickbooks">Connect QuickBooks</Link> first, then come back here.
          </p>
        )}
        {readError && <p className="qb-note is-bad" role="alert">{readError} Reload the page to try again.</p>}
        <MappingTables sections={sections} initial={mappings} choices={choices} />
      </div>
    </AdminShell>
  );
}
