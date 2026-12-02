'use client';

import Link from 'next/link';
import { useState } from 'react';
import { gbp, gbp2, shortDay, updatedLabel } from '@/lib/finance/format';
import { sortOverview, type OverviewRow, type SortKey } from '@/lib/suppliers/report';
import type { Overview } from '@/lib/suppliers/server';
import { accountHref } from '@/lib/suppliers/types';
import { BrandIcon } from '../../../crm/CrmUi';
import { TermsManager } from './TermsManager';
import type { TermsRow } from '@/lib/suppliers/types';

const STATEMENT_WORDS: Record<OverviewRow['statement'], string> = { agreed: 'Agreed', differences: 'Differences', none: 'None received' };

export function CreditFlag({ level, pct }: { level: OverviewRow['credit_level']; pct: number | null }) {
  if (level === 'no_limit') return <span className="sa-flag">No limit</span>;
  if (level === 'over') return <span className="sa-flag sa-flag--bad">Over limit{pct !== null ? ` (${pct}%)` : ''}</span>;
  if (level === 'warn') return <span className="sa-flag sa-flag--warn">{pct !== null ? `${pct}% used` : 'Near limit'}</span>;
  return <span className="sa-flag">{pct !== null ? `${pct}% used` : 'Within limit'}</span>;
}

const COLS: { key: SortKey; label: string }[] = [
  { key: 'name', label: 'Supplier' },
  { key: 'balance', label: 'Balance' },
  { key: 'overdue', label: 'Overdue' },
  { key: 'credit', label: 'Credit used' },
  { key: 'next', label: 'Next payment' },
];

/**
 * Supplier accounts overview: every supplier and subcontractor with balance, ageing, credit used and next payment date, sortable,
 * with the total owed at the top. From synced QuickBooks bills and HAP's purchase orders; nothing is fetched from QuickBooks here.
 */
export function SuppliersOverview({ ready, data, terms, isAdmin, staleAfterHours = 24 }: { ready: boolean; data: Overview | null; terms: TermsRow[]; isAdmin: boolean; staleAfterHours?: number }) {
  const [sort, setSort] = useState<SortKey>('balance');
  const [kind, setKind] = useState<'all' | 'supplier' | 'subcontractor'>('all');
  const [showTerms, setShowTerms] = useState(false);

  if (!ready) {
    return (
      <div className="crm sa-page">
        <Link href="/admin/projects/orders?view=suppliers" className="crm-back">← Purchase orders</Link>
        <div className="crm-emptystate">
          <b>Supplier accounts appear here once supplier-accounts.sql has been run</b>
          <p>It’s on your <Link href="/admin/setup">to-do list</Link>.</p>
        </div>
      </div>
    );
  }
  if (!data) {
    return (
      <div className="crm sa-page">
        <Link href="/admin/projects/orders?view=suppliers" className="crm-back">← Purchase orders</Link>
        <p className="crm-banner crm-banner--err">Couldn’t load the supplier accounts. Refresh the page to try again.</p>
      </div>
    );
  }
  const rows = sortOverview(data.rows.filter((r) => kind === 'all' || r.kind === kind), sort);
  const t = data.totals;
  const fresh = updatedLabel(data.freshness.syncedAt, staleAfterHours);
  return (
    <div className="crm sa-page">
      <Link href="/admin/projects/orders?view=suppliers" className="crm-back">← Purchase orders</Link>
      <div className="sa-head">
        <div>
          <h1 className="crmh-h1">Supplier accounts</h1>
          <p className="sa-sub">
            Money we owe, inc VAT, from bills synced from QuickBooks.{' '}
            <span className={fresh.stale ? 'is-warn' : ''}>{data.freshness.connected ? fresh.text : 'QuickBooks is not connected: balances are from the last sync.'}</span>
          </p>
        </div>
        <span className="crm-actions" style={{ marginTop: 0 }}>
          <button type="button" className="crm-btn crm-btn--ghost" onClick={() => setShowTerms((v) => !v)} aria-expanded={showTerms}>
            <BrandIcon k="cog" size={16} /> Payment terms list
          </button>
          <a className="crm-btn crm-btn--ghost" href="/api/admin/suppliers/export" download>
            <BrandIcon k="download" size={16} /> Export CSV
          </a>
        </span>
      </div>

      {showTerms && <TermsManager initial={terms} canEdit={isAdmin} />}

      <div className="crm-kpis" role="group" aria-label="Totals">
        <div><span>Total owed (inc VAT)</span><b>{gbp(t.owed)}</b></div>
        <div><span>Due this week</span><b>{gbp(t.due_this_week)}</b></div>
        <div><span>Overdue</span><b className={t.overdue > 0 ? 'is-bad' : ''}>{gbp(t.overdue)}</b>{t.overdue > 0 && <span>Needs paying</span>}</div>
        <div><span>Early-payment discounts this week</span><b>{gbp(t.discounts_this_week)}</b>{t.discounts_this_week > 0 && <span>Lost if we miss the date</span>}</div>
        <div><span>Creditor days</span><b>{t.creditor_days === null ? '–' : t.creditor_days}</b></div>
      </div>
      {(t.over_limit > 0 || t.near_limit > 0) && (
        <p className="crm-banner crm-banner--err" role="status">
          {t.over_limit > 0 ? `${t.over_limit} over their credit limit. ` : ''}
          {t.near_limit > 0 ? `${t.near_limit} at 80% or more of their limit.` : ''}
        </p>
      )}
      {data.unlinkedWithBills > 0 && (
        <p className="crm-muted crm-small">
          {data.unlinkedWithBills} supplier{data.unlinkedWithBills === 1 ? '' : 's'} in QuickBooks with open bills {data.unlinkedWithBills === 1 ? 'is' : 'are'} not linked to a HAP supplier yet, so {data.unlinkedWithBills === 1 ? 'it is' : 'they are'} not in this list. Open the HAP supplier and press Sync to QuickBooks to link it.
        </p>
      )}

      <div className="crm-stages crmh-chips" role="group" aria-label="Show">
        {(['all', 'supplier', 'subcontractor'] as const).map((k) => (
          <button key={k} type="button" className={kind === k ? 'on' : ''} aria-pressed={kind === k} onClick={() => setKind(k)}>
            {k === 'all' ? 'Everyone' : k === 'supplier' ? 'Suppliers' : 'Subcontractors'}
            <span>{k === 'all' ? data.rows.length : data.rows.filter((r) => r.kind === k).length}</span>
          </button>
        ))}
      </div>

      {!rows.length ? (
        <div className="crm-emptystate">
          <b>No suppliers yet</b>
          <p>Add suppliers on the Purchase orders page. Subcontractors come from Subcontractors. Their balances appear once they are linked to QuickBooks.</p>
        </div>
      ) : (
        <div className="crm-tablebox">
          <table className="crm-table">
            <thead>
              <tr>
                {COLS.map((c) => (
                  <th key={c.key} className={c.key === 'name' || c.key === 'next' ? '' : 'sa-num'} aria-sort={sort === c.key ? (c.key === 'name' || c.key === 'next' ? 'ascending' : 'descending') : undefined}>
                    <button type="button" className="sa-sortbtn" aria-pressed={sort === c.key} onClick={() => setSort(c.key)}>{c.label}</button>
                  </th>
                ))}
                <th>Terms</th>
                <th className="sa-num">Not due</th>
                <th className="sa-num">This week</th>
                <th className="sa-num">1–30</th>
                <th className="sa-num">31–60</th>
                <th className="sa-num">60+</th>
                <th>Statement</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.key}>
                  <td>
                    <Link className="crm-link" href={accountHref(r.key)}>{r.name}</Link>
                    <div className="crm-muted crm-small">
                      {r.kind === 'subcontractor' ? 'Subcontractor' : 'Supplier'}
                      {r.status === 'on_stop' ? ' · On stop' : r.status === 'closed' ? ' · Closed' : ''}
                      {!r.linked ? ' · Not linked to QuickBooks' : ''}
                    </div>
                  </td>
                  <td className="sa-num"><b>{gbp2(r.balance)}</b></td>
                  <td className={`sa-num${r.overdue > 0 ? ' is-bad' : ''}`}>{r.overdue > 0 ? gbp2(r.overdue) : '–'}</td>
                  <td className="sa-num">
                    {r.credit_limit !== null && <div className="crm-small">{gbp(r.credit_limit)}</div>}
                    <CreditFlag level={r.credit_level} pct={r.credit_pct} />
                  </td>
                  <td>{r.next_payment ? shortDay(r.next_payment) : '–'}</td>
                  <td>{r.terms}</td>
                  <td className="sa-num">{r.not_due ? gbp2(r.not_due) : '–'}</td>
                  <td className="sa-num">{r.due_this_week ? gbp2(r.due_this_week) : '–'}</td>
                  <td className="sa-num">{r.d1_30 ? gbp2(r.d1_30) : '–'}</td>
                  <td className="sa-num">{r.d31_60 ? gbp2(r.d31_60) : '–'}</td>
                  <td className="sa-num">{r.d60plus ? gbp2(r.d60plus) : '–'}</td>
                  <td>
                    {STATEMENT_WORDS[r.statement]}
                    <div className="crm-muted crm-small">Requests {r.statement_requests_on ? 'on' : 'off'}</div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="crm-muted crm-small">A list for you to manage from. HAP never pays anything; payments are made from your bank and matched in QuickBooks.</p>
    </div>
  );
}
