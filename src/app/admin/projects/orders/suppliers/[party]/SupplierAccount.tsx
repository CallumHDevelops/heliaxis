'use client';

import Link from 'next/link';
import { useState } from 'react';
import { gbp, gbp2, longDay, qboLink, shortDay, updatedLabel } from '@/lib/finance/format';
import { newPoCheck, type DueRow } from '@/lib/suppliers/report';
import type { AccountPage } from '@/lib/suppliers/server';
import {
  ACCOUNT_STATUSES,
  CONTACT_ROLES,
  OVERVIEW_HREF,
  ROLE_LABEL,
  STATUS_LABEL,
  approveBlocker,
  formatSortCode,
  ourAccountNumber,
  poundsTextToPence,
  type BankRequest,
  type Contact,
  type ContactRole,
} from '@/lib/suppliers/types';
import { BrandIcon } from '../../../../crm/CrmUi';
import { api } from '../../OrdersUi';
import { CreditFlag } from '../SuppliersOverview';

/**
 * One supplier's or subcontractor's account: the live report (balance, ageing, what's due, credit, committed and actual spend,
 * payment performance, statements), the account (terms, limit, status, discount, statement day and the statement requests
 * switch), contacts with roles, bank details with the two-admin, phone-checked change, and the account log.
 * Figures are from synced QuickBooks bills and HAP's purchase orders. HAP never pays anything.
 */
export function SupplierAccount({ initial, qboEnv, staleAfterHours = 24 }: { initial: AccountPage; qboEnv: 'sandbox' | 'production'; staleAfterHours?: number }) {
  const [page, setPage] = useState(initial);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [syncing, setSyncing] = useState(false);
  const p = page.party;
  const r = page.report;
  const admin = page.me.admin;
  const fresh = updatedLabel(page.freshness.syncedAt, staleAfterHours);

  async function reload() {
    try {
      setPage(await api<AccountPage>(`/api/admin/suppliers/${p.key}`));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Couldn’t reload. Refresh the page.');
    }
  }
  const said = (msg: string) => {
    setError('');
    setNotice(msg);
  };
  const failed = (e: unknown) => {
    setNotice('');
    setError(e instanceof Error ? e.message : 'That didn’t work. Try again.');
  };

  async function sync() {
    setSyncing(true);
    try {
      const d = await api<{ message: string }>(`/api/admin/suppliers/${p.key}/qbo`, { method: 'POST' }, 'The sync did not finish. Try again.');
      said(d.message);
      await reload();
    } catch (e) {
      failed(e);
    }
    setSyncing(false);
  }

  return (
    <div className="crm sa-page">
      <Link href={OVERVIEW_HREF} className="crm-back">← Supplier accounts</Link>
      <div className="sa-head">
        <div>
          <h1 className="crmh-h1">{p.name}</h1>
          <p className="sa-sub">
            {p.kind === 'subcontractor' ? `Subcontractor${p.ref ? ` ${p.ref}` : ''}` : 'Supplier'} · {r.terms} · <StatusFlag status={p.account_status} />
            {p.archived ? ' · Archived' : ''}
            {ourAccountNumber(p) ? ` · Our account ${ourAccountNumber(p)}` : ''}
          </p>
        </div>
        <span className="crm-actions" style={{ marginTop: 0 }}>
          {p.qbo_vendor_id ? (
            <a className="crm-btn crm-btn--ghost" href={qboLink('Vendor', p.qbo_vendor_id, qboEnv)} target="_blank" rel="noreferrer">
              <BrandIcon k="arrow" size={16} /> Open in QuickBooks
            </a>
          ) : (
            <span className="sa-flag">Not linked to QuickBooks</span>
          )}
          {admin && (
            <button type="button" className="crm-btn crm-btn--solar" disabled={syncing || p.archived} onClick={() => void sync()}>
              {syncing ? 'Syncing…' : 'Sync to QuickBooks'}
            </button>
          )}
          <a className="crm-btn crm-btn--ghost" href={`/api/admin/suppliers/export?party=${encodeURIComponent(p.key)}`} download>
            <BrandIcon k="download" size={16} /> Export CSV
          </a>
        </span>
      </div>
      {notice && <p className="crm-banner" role="status">{notice}</p>}
      {error && <p className="crm-banner crm-banner--err" role="alert">{error}</p>}

      <Report page={page} fresh={fresh} />
      <div className="sa-grid sa-section">
        <AccountForm page={page} onSaved={(m) => { said(m); void reload(); }} onError={failed} />
        <Contacts page={page} onSaved={(m) => { said(m); void reload(); }} onError={failed} />
      </div>
      <Bank page={page} onSaved={(m) => { said(m); void reload(); }} onError={failed} />
      <section className="sa-section" aria-label="Account log">
        <h2 className="crm-h2">Account log</h2>
        {!page.events.length ? (
          <p className="crm-muted crm-small">Nothing changed yet.</p>
        ) : (
          <ul className="sa-log">
            {page.events.map((e, i) => (
              <li key={i}>
                {longDay(e.at)} · {EVENT_WORDS[e.action] ?? e.action}
                {e.by ? ` by ${e.by}` : ''}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

const EVENT_WORDS: Record<string, string> = {
  account_updated: 'Account details changed',
  contact_added: 'Contact added',
  contact_updated: 'Contact changed',
  contact_removed: 'Contact removed',
  bank_change_requested: 'Bank details change requested',
  bank_phone_check: 'Phone check recorded',
  bank_change_approved: 'Bank details change approved',
  bank_change_rejected: 'Bank details change rejected',
  bank_change_cancelled: 'Bank details change cancelled',
  qbo_synced: 'Synced to QuickBooks',
};

function StatusFlag({ status }: { status: AccountPage['party']['account_status'] }) {
  return <span className={`sa-flag${status === 'on_stop' ? ' sa-flag--bad' : status === 'closed' ? '' : ' sa-flag--ok'}`}>{STATUS_LABEL[status]}</span>;
}

/* ── The live report ──────────────────────────────────────────────────────────────────────────────────────────────── */

function DueTable({ rows, label }: { rows: DueRow[]; label: string }) {
  if (!rows.length) return <p className="crm-muted crm-small">Nothing {label.toLowerCase()}.</p>;
  return (
    <div className="crm-tablebox">
      <table className="crm-table">
        <thead><tr><th>Bill</th><th>Dated</th><th>Due</th><th className="sa-num">Amount</th><th>Early-payment discount</th></tr></thead>
        <tbody>
          {rows.map((b) => (
            <tr key={b.qbo_id}>
              <td>{b.doc_number ?? '–'}</td>
              <td>{shortDay(b.txn_date)}</td>
              <td className={b.overdue ? 'is-bad' : ''}>{shortDay(b.due_date)}{b.overdue ? ' (overdue)' : ''}</td>
              <td className="sa-num">{gbp2(b.balance_pence)}</td>
              <td>{b.discount ? (b.discount.available ? `${gbp2(b.discount.pence)} if paid by ${shortDay(b.discount.deadline)}` : 'Missed') : '–'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Report({ page, fresh }: { page: AccountPage; fresh: { text: string; stale: boolean } }) {
  const r = page.report;
  const linked = !!page.party.qbo_vendor_id;
  const [po, setPo] = useState('');
  const poPence = poundsTextToPence(po);
  const check = typeof poPence === 'number' ? newPoCheck(r.credit, poPence) : null;
  const a = r.ageing;
  const statementWords = r.statement.status === 'agreed' ? `Agreed${r.statement.statement_date ? ` (statement of ${longDay(r.statement.statement_date)})` : ''}` : r.statement.status === 'differences' ? `Differences${r.statement.difference_pence !== null ? `: their balance is ${gbp2(r.statement.difference_pence)} ${r.statement.difference_pence >= 0 ? 'more' : 'less'} than ours` : ''}` : 'No statement received';

  return (
    <section aria-label="Live supplier report">
      <p className="crm-muted crm-small">
        {linked ? <span className={fresh.stale ? 'is-warn' : ''}>{fresh.text}</span> : 'Balances appear once this supplier is linked to QuickBooks (an admin presses Sync to QuickBooks).'} Balances are inc VAT; spend is ex VAT.
      </p>
      <div className="crm-kpis" role="group" aria-label="Summary">
        <div><span>Balance owed (inc VAT)</span><b>{linked ? gbp(a.balance) : '–'}</b>{a.credits > 0 && <span>after {gbp2(a.credits)} of credit notes</span>}</div>
        <div><span>Due this week</span><b>{linked ? gbp(r.due.thisWeek.total) : '–'}</b><span>{shortDay(r.due.thisWeek.from)} to {shortDay(r.due.thisWeek.to)}</span></div>
        <div><span>Overdue</span><b className={a.overdue > 0 ? 'is-bad' : ''}>{linked ? gbp(a.overdue) : '–'}</b>{a.overdue > 0 && <span>Needs paying</span>}</div>
        <div>
          <span>Credit used</span>
          <b className={r.credit.level === 'over' ? 'is-bad' : r.credit.level === 'warn' ? 'is-warn' : ''}>{gbp(r.credit.used)}</b>
          <span><CreditFlag level={r.credit.level} pct={r.credit.pct} />{r.credit.limit !== null ? ` of ${gbp(r.credit.limit)}` : ''}</span>
        </div>
        <div><span>Discounts at risk (to next Sunday)</span><b>{linked ? gbp(r.due.discountsAtRisk.total) : '–'}</b>{r.due.discountsAtRisk.total > 0 && <span>Lost if we miss the dates</span>}</div>
      </div>

      {r.credit.level === 'over' && <p className="crm-banner crm-banner--err" role="status">Over the credit limit by {gbp2(r.credit.used - (r.credit.limit ?? 0))}. New orders may be refused.</p>}
      {r.credit.level === 'warn' && <p className="crm-banner" role="status">At {r.credit.pct}% of the credit limit.</p>}
      {page.party.account_status === 'on_stop' && <p className="crm-banner crm-banner--err" role="status">This account is on stop.</p>}

      <div className="sa-grid">
        <div>
          <h2 className="crm-h2">Ageing (inc VAT)</h2>
          <div className="crm-tablebox">
            <table className="crm-table">
              <tbody>
                <tr><td>Not yet due</td><td className="sa-num">{gbp2(a.not_due)}</td></tr>
                <tr><td>Due this week</td><td className="sa-num">{gbp2(a.due_this_week)}</td></tr>
                <tr><td>Overdue 1–30 days</td><td className={`sa-num${a.d1_30 ? ' is-bad' : ''}`}>{gbp2(a.d1_30)}</td></tr>
                <tr><td>Overdue 31–60 days</td><td className={`sa-num${a.d31_60 ? ' is-bad' : ''}`}>{gbp2(a.d31_60)}</td></tr>
                <tr><td>Overdue 60+ days</td><td className={`sa-num${a.d60plus ? ' is-bad' : ''}`}>{gbp2(a.d60plus)}</td></tr>
                <tr><td>Credit notes owed to us</td><td className="sa-num">{a.credits ? `−${gbp2(a.credits)}` : '–'}</td></tr>
                <tr><td><b>Balance</b></td><td className="sa-num"><b>{gbp2(a.balance)}</b></td></tr>
              </tbody>
            </table>
          </div>
          <p className="crm-muted crm-small">Next payment: {r.next_payment ? longDay(r.next_payment) : 'nothing due'}.</p>
        </div>
        <div>
          <h2 className="crm-h2">Credit limit</h2>
          <div className="crm-tablebox">
            <table className="crm-table">
              <tbody>
                <tr><td>Balance owed</td><td className="sa-num">{gbp2(Math.max(0, r.credit.balance))}</td></tr>
                <tr><td>Approved invoices not yet posted</td><td className="sa-num">{gbp2(r.credit.unposted)}</td></tr>
                <tr><td>Open orders not yet invoiced</td><td className="sa-num">{gbp2(r.credit.open_pos)}</td></tr>
                <tr><td><b>Credit used</b></td><td className="sa-num"><b>{gbp2(r.credit.used)}</b></td></tr>
                <tr><td>Limit</td><td className="sa-num">{r.credit.limit === null ? 'None set' : gbp2(r.credit.limit)}</td></tr>
                {r.credit.headroom !== null && <tr><td>Left</td><td className={`sa-num${r.credit.headroom < 0 ? ' is-bad' : ''}`}>{gbp2(r.credit.headroom)}</td></tr>}
              </tbody>
            </table>
          </div>
          {r.credit.limit !== null && (
            <div>
              <label className="crm-label" htmlFor="sa-po-check">Check a new order (£ inc VAT)</label>
              <input id="sa-po-check" className="crm-input" inputMode="decimal" value={po} onChange={(e) => setPo(e.target.value)} placeholder="e.g. 4,800.00" />
              {poPence === 'bad' && <p className="crm-small is-bad">Enter an amount in pounds.</p>}
              {check && <p className={`crm-small ${check.exceeds ? 'is-bad' : check.level === 'warn' ? 'is-warn' : ''}`}>{check.message ?? `Fine: ${check.pct}% of the limit after this order.`}</p>}
            </div>
          )}
          <p className="crm-muted crm-small">Approved invoices not yet posted are counted once the finance inbox is connected.</p>
        </div>
      </div>

      <h2 className="crm-h2">Overdue</h2>
      <DueTable rows={r.due.overdue.rows} label="Overdue" />
      <h2 className="crm-h2">Due this week ({shortDay(r.due.thisWeek.from)} to {shortDay(r.due.thisWeek.to)}): {gbp2(r.due.thisWeek.total)}</h2>
      <DueTable rows={r.due.thisWeek.rows} label="Due this week" />
      <h2 className="crm-h2">Due next week ({shortDay(r.due.nextWeek.from)} to {shortDay(r.due.nextWeek.to)}): {gbp2(r.due.nextWeek.total)}</h2>
      <DueTable rows={r.due.nextWeek.rows} label="Due next week" />
      {r.due.discountsAtRisk.rows.length > 0 && (
        <p className="crm-small">
          Early-payment discounts we’d lose if we miss the date: {r.due.discountsAtRisk.rows.map((b) => `${b.doc_number ?? 'bill'} ${gbp2(b.discount!.pence)} by ${shortDay(b.discount!.deadline)}`).join('; ')}.
        </p>
      )}

      <div className="sa-grid">
        <div>
          <h2 className="crm-h2">Committed: open orders by project (inc VAT)</h2>
          {!r.committed.projects.length ? (
            <p className="crm-muted crm-small">No open orders waiting for an invoice.</p>
          ) : (
            <div className="crm-tablebox">
              <table className="crm-table">
                <thead><tr><th>Project</th><th className="sa-num">Orders</th><th className="sa-num">Amount</th></tr></thead>
                <tbody>
                  {r.committed.projects.map((x) => (
                    <tr key={x.project_id ?? '-'}>
                      <td>{x.project_id ? <Link className="crm-link" href={`/admin/projects/${x.project_id}`}>{x.ref}</Link> : x.ref}</td>
                      <td className="sa-num">{x.count}</td>
                      <td className="sa-num">{gbp2(x.pence)}</td>
                    </tr>
                  ))}
                  <tr><td><b>Total</b></td><td /><td className="sa-num"><b>{gbp2(r.committed.total)}</b></td></tr>
                </tbody>
              </table>
            </div>
          )}
        </div>
        <div>
          <h2 className="crm-h2">Spend (ex VAT)</h2>
          <div className="crm-tablebox">
            <table className="crm-table">
              <thead><tr><th /><th className="sa-num">This month</th><th className="sa-num">Year to date</th></tr></thead>
              <tbody>
                <tr><td><b>Total</b></td><td className="sa-num"><b>{gbp2(r.spend.month.total)}</b></td><td className="sa-num"><b>{gbp2(r.spend.ytd.total)}</b></td></tr>
                {r.spend.ytd.byProject.map((x) => (
                  <tr key={`p-${x.key}`}><td>{x.label}</td><td className="sa-num">{gbp2(r.spend.month.byProject.find((m) => m.key === x.key)?.pence ?? 0)}</td><td className="sa-num">{gbp2(x.pence)}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
          {r.spend.ytd.byTech.length > 0 && (
            <p className="crm-small">By technology, year to date: {r.spend.ytd.byTech.map((t) => `${t.key} ${gbp2(t.pence)}`).join(' · ')}</p>
          )}
          <p className="crm-muted crm-small">Year from {longDay(r.spend.ytdFrom)}. From the bill lines in QuickBooks; each line counts once, by its project and its class.</p>
        </div>
      </div>

      <div className="sa-grid">
        <div>
          <h2 className="crm-h2">Payment performance</h2>
          {!r.performance.paid ? (
            <p className="crm-muted crm-small">No paid bills yet.</p>
          ) : (
            <>
              <p className="crm-small">
                We take {r.performance.avg_days_to_pay} days on average to pay; their terms allow {r.performance.avg_days_allowed ?? '–'} days. {r.performance.late ? `${r.performance.late} of ${r.performance.paid} paid late, ${r.performance.avg_days_late} days late on average.` : `All ${r.performance.paid} paid on time.`}
              </p>
              {r.performance.late_list.length > 0 && (
                <ul className="sa-log">
                  {r.performance.late_list.map((l) => <li key={l.qbo_id}>{l.doc_number ?? 'Bill'}: due {shortDay(l.due_date)}, paid {shortDay(l.paid_on)}, {l.days_late} day{l.days_late === 1 ? '' : 's'} late</li>)}
                </ul>
              )}
            </>
          )}
        </div>
        <div>
          <h2 className="crm-h2">Statement</h2>
          <p className="crm-small">
            <span className={`sa-flag${r.statement.status === 'agreed' ? ' sa-flag--ok' : r.statement.status === 'differences' ? ' sa-flag--bad' : ''}`}>{statementWords}</span>
            {r.statement.received_at ? ` Received ${longDay(r.statement.received_at)}.` : ''}
          </p>
          <p className="crm-muted crm-small">Statement requests are {page.party.statement_requests_on ? 'on' : 'off'}{page.party.statement_day ? `; they send statements around day ${page.party.statement_day} of the month` : ''}.</p>
          <h2 className="crm-h2">Credit notes owed to us</h2>
          {!r.credit_notes.length ? <p className="crm-muted crm-small">None.</p> : (
            <ul className="sa-log">{r.credit_notes.map((c) => <li key={c.qbo_id}>{c.doc_number ?? 'Credit note'} · {shortDay(c.txn_date)} · {gbp2(c.balance_pence)}</li>)}</ul>
          )}
          <p className="crm-muted crm-small">Disputed or on-hold invoices appear here once the finance inbox is connected.</p>
        </div>
      </div>
    </section>
  );
}

/* ── The account ──────────────────────────────────────────────────────────────────────────────────────────────────── */

type Saved = { page: AccountPage; onSaved: (msg: string) => void; onError: (e: unknown) => void };

function AccountForm({ page, onSaved, onError }: Saved) {
  const p = page.party;
  const [f, setF] = useState({
    terms_id: p.terms_id ?? '',
    credit_limit: p.credit_limit_pence === null ? '' : (p.credit_limit_pence / 100).toFixed(2),
    account_status: p.account_status,
    our_account_number: p.our_account_number ?? '',
    early_payment_discount_pct: p.early_payment_discount_pct === null ? '' : String(p.early_payment_discount_pct),
    early_payment_days: p.early_payment_days === null ? '' : String(p.early_payment_days),
    statement_day: p.statement_day === null ? '' : String(p.statement_day),
    statement_requests_on: p.statement_requests_on,
    notes: p.notes ?? '',
  });
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const terms = page.terms.filter((t) => t.active || t.id === p.terms_id);

  async function save() {
    setBusy(true);
    try {
      await api(`/api/admin/suppliers/${p.key}`, {
        method: 'PATCH',
        body: { ...f, terms_id: f.terms_id || null, early_payment_days: f.early_payment_days === '' ? '' : Number(f.early_payment_days), early_payment_discount_pct: f.early_payment_discount_pct === '' ? '' : Number(f.early_payment_discount_pct) },
      }, 'Not saved. Try again.');
      onSaved('Account saved.');
    } catch (e) {
      onError(e);
    }
    setBusy(false);
  }

  return (
    <section className="crm-card" aria-label="Account">
      <h2 className="crm-h3">Account</h2>
      <div className="crm-grid2">
        <div>
          <label className="crm-label" htmlFor="sa-terms">Payment terms</label>
          <select id="sa-terms" className="crm-input" value={f.terms_id} onChange={set('terms_id')}>
            <option value="">Not set</option>
            {terms.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        </div>
        <div>
          <label className="crm-label" htmlFor="sa-status">Account status</label>
          <select id="sa-status" className="crm-input" value={f.account_status} onChange={set('account_status')}>
            {ACCOUNT_STATUSES.map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
          </select>
        </div>
        <div>
          <label className="crm-label" htmlFor="sa-limit">Credit limit (£)</label>
          <input id="sa-limit" className="crm-input" inputMode="decimal" value={f.credit_limit} onChange={set('credit_limit')} placeholder="None" />
        </div>
        <div>
          <label className="crm-label" htmlFor="sa-acct">Our account number with them</label>
          <input id="sa-acct" className="crm-input" value={f.our_account_number} onChange={set('our_account_number')} placeholder={p.supplier_account_number ?? ''} />
        </div>
        <div>
          <label className="crm-label" htmlFor="sa-disc">Early-payment discount (%)</label>
          <input id="sa-disc" className="crm-input" inputMode="decimal" value={f.early_payment_discount_pct} onChange={set('early_payment_discount_pct')} placeholder="e.g. 2.5" />
        </div>
        <div>
          <label className="crm-label" htmlFor="sa-disc-days">If paid within (days)</label>
          <input id="sa-disc-days" className="crm-input" inputMode="numeric" value={f.early_payment_days} onChange={set('early_payment_days')} placeholder="e.g. 10" />
        </div>
        <div>
          <label className="crm-label" htmlFor="sa-stday">Statement day (of the month)</label>
          <input id="sa-stday" className="crm-input" inputMode="numeric" value={f.statement_day} onChange={set('statement_day')} placeholder="e.g. 1" />
        </div>
      </div>
      <label className="crm-check">
        <input type="checkbox" checked={f.statement_requests_on} onChange={(e) => setF({ ...f, statement_requests_on: e.target.checked })} /> Ask them for statements (the VFD emails their accounts contact after each statement day)
      </label>
      <label className="crm-label" htmlFor="sa-notes">Notes</label>
      <textarea id="sa-notes" className="crm-input" rows={2} value={f.notes} onChange={set('notes')} />
      <div className="crm-actions">
        <button type="button" className="crm-btn crm-btn--solar" disabled={busy} onClick={() => void save()}>{busy ? 'Saving…' : 'Save account'}</button>
      </div>
    </section>
  );
}

/* ── Contacts ─────────────────────────────────────────────────────────────────────────────────────────────────────── */

type ContactDraft = { id: string | null; name: string; email: string; phone: string; roles: ContactRole[]; notes: string };

function Contacts({ page, onSaved, onError }: Saved) {
  const [draft, setDraft] = useState<ContactDraft | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const url = `/api/admin/suppliers/${page.party.key}/contacts`;

  async function save() {
    if (!draft) return;
    setBusy('save');
    try {
      await api(url, { method: draft.id ? 'PATCH' : 'POST', body: { ...draft, id: draft.id ?? undefined } }, 'Not saved. Try again.');
      setDraft(null);
      onSaved('Contact saved.');
    } catch (e) {
      onError(e);
    }
    setBusy(null);
  }
  async function remove(c: Contact) {
    if (!window.confirm(`Remove ${c.name}?`)) return;
    setBusy(c.id);
    try {
      await api(`${url}?id=${c.id}`, { method: 'DELETE' });
      onSaved(`${c.name} removed.`);
    } catch (e) {
      onError(e);
    }
    setBusy(null);
  }
  const accounts = page.contacts.filter((c) => c.roles.includes('accounts') && c.email);

  return (
    <section className="crm-card" aria-label="Contacts">
      <h2 className="crm-h3">Contacts</h2>
      {!page.contacts.length ? (
        <p className="crm-muted crm-small">No contacts yet. Add their accounts / credit control contact: statement and balance requests only ever go to a stored accounts contact.</p>
      ) : (
        <ul className="sa-log">
          {page.contacts.map((c) => (
            <li key={c.id}>
              <b>{c.name}</b> {c.roles.length ? `· ${c.roles.map((r) => ROLE_LABEL[r]).join(', ')}` : ''}
              <div className="crm-muted crm-small">{[c.email, c.phone].filter(Boolean).join(' · ') || 'No email or phone'}</div>
              <span className="crm-actions" style={{ marginTop: 0 }}>
                <button type="button" className="crm-link" onClick={() => setDraft({ id: c.id, name: c.name, email: c.email ?? '', phone: c.phone ?? '', roles: c.roles, notes: c.notes ?? '' })}>Edit</button>
                <button type="button" className="crm-link" disabled={busy === c.id} onClick={() => void remove(c)}>{busy === c.id ? 'Removing…' : 'Remove'}</button>
              </span>
            </li>
          ))}
        </ul>
      )}
      {page.contacts.length > 0 && !accounts.length && <p className="crm-small is-warn">No accounts contact with an email: statement requests can’t be sent.</p>}
      {!draft ? (
        <div className="crm-actions">
          <button type="button" className="crm-btn crm-btn--ghost crm-btn--small" onClick={() => setDraft({ id: null, name: '', email: '', phone: '', roles: [], notes: '' })}>Add a contact</button>
        </div>
      ) : (
        <div role="group" aria-label={draft.id ? 'Edit contact' : 'Add a contact'}>
          <div className="crm-grid2">
            <div>
              <label className="crm-label" htmlFor="sc-name">Name</label>
              <input id="sc-name" className="crm-input" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
            </div>
            <div>
              <label className="crm-label" htmlFor="sc-email">Email</label>
              <input id="sc-email" className="crm-input" type="email" inputMode="email" value={draft.email} onChange={(e) => setDraft({ ...draft, email: e.target.value })} />
            </div>
            <div>
              <label className="crm-label" htmlFor="sc-phone">Phone</label>
              <input id="sc-phone" className="crm-input" type="tel" value={draft.phone} onChange={(e) => setDraft({ ...draft, phone: e.target.value })} />
            </div>
          </div>
          <fieldset className="crm-fieldset">
            <legend className="crm-label">Roles</legend>
            <div className="sa-roles">
              {CONTACT_ROLES.map((r) => (
                <label key={r} className="crm-check">
                  <input type="checkbox" checked={draft.roles.includes(r)} onChange={(e) => setDraft({ ...draft, roles: e.target.checked ? [...draft.roles, r] : draft.roles.filter((x) => x !== r) })} /> {ROLE_LABEL[r]}
                </label>
              ))}
            </div>
          </fieldset>
          <div className="crm-actions">
            <button type="button" className="crm-btn crm-btn--solar" disabled={busy === 'save' || !draft.name.trim()} onClick={() => void save()}>{busy === 'save' ? 'Saving…' : 'Save contact'}</button>
            <button type="button" className="crm-btn crm-btn--ghost" onClick={() => setDraft(null)}>Cancel</button>
          </div>
        </div>
      )}
    </section>
  );
}

/* ── Bank details ─────────────────────────────────────────────────────────────────────────────────────────────────── */

function Bank({ page, onSaved, onError }: Saved) {
  const admin = page.me.admin;
  const b = page.bank;
  const url = `/api/admin/suppliers/${page.party.key}/bank`;
  const [busy, setBusy] = useState<string | null>(null);
  const [form, setForm] = useState<{ account_name: string; sort_code: string; account_number: string; reason: string } | null>(null);
  const [phone, setPhone] = useState<{ id: string; phone_number_called: string; phone_spoke_to: string; phone_check_note: string } | null>(null);
  const pending = b.requests.find((r) => r.status === 'pending') ?? null;
  const show = (s: string) => (b.masked ? s : formatSortCode(s));

  async function act(key: string, body: Record<string, unknown>, after?: () => void) {
    setBusy(key);
    try {
      const d = await api<{ message: string }>(url, { method: 'POST', body });
      after?.();
      onSaved(d.message);
    } catch (e) {
      onError(e);
    }
    setBusy(null);
  }

  return (
    <section className="crm-card sa-section" aria-label="Bank details">
      <h2 className="crm-h3">Bank details</h2>
      <p className="sa-warnbox">
        Never change bank details because of an email, a letter or an invoice. Phone the supplier on the number we already hold (not one in the message), check the details, record the call, then a second admin approves. HAP never pays anything: this is what you check against when you pay from the bank.
      </p>
      {b.held ? (
        <div className="crm-small">
          <p>
            <b>{b.held.account_name}</b> · Sort code <span className="sa-bank">{show(b.held.sort_code)}</span> · Account <span className="sa-bank">{b.held.account_number}</span>
          </p>
          <p className="crm-muted">
            On file since {longDay(b.held.effective_at)}{b.held.requested_by_name ? `, requested by ${b.held.requested_by_name}` : ''}{b.held.approved_by_name ? `, approved by ${b.held.approved_by_name}` : ''}{b.held.phone_checked_at ? `, phone-checked ${longDay(b.held.phone_checked_at)} on ${b.held.phone_number_called}` : ''}.
          </p>
          {b.masked && <p className="crm-muted">Only admins see the full numbers.</p>}
        </div>
      ) : (
        <p className="crm-muted crm-small">No bank details on file.</p>
      )}

      {pending && <PendingRequest r={pending} me={page.me} show={show} busy={busy} phone={phone} setPhone={setPhone} act={act} />}

      {admin && !pending && !form && (
        <div className="crm-actions">
          <button type="button" className="crm-btn crm-btn--ghost crm-btn--small" onClick={() => setForm({ account_name: '', sort_code: '', account_number: '', reason: '' })}>{b.held ? 'Request a change' : 'Add bank details'}</button>
        </div>
      )}
      {admin && form && (
        <div role="group" aria-label="New bank details">
          <div className="crm-grid2">
            <div>
              <label className="crm-label" htmlFor="bk-name">Name on the account</label>
              <input id="bk-name" className="crm-input" autoComplete="off" value={form.account_name} onChange={(e) => setForm({ ...form, account_name: e.target.value })} />
            </div>
            <div>
              <label className="crm-label" htmlFor="bk-sort">Sort code</label>
              <input id="bk-sort" className="crm-input sa-bank" autoComplete="off" inputMode="numeric" value={form.sort_code} onChange={(e) => setForm({ ...form, sort_code: e.target.value })} placeholder="12-34-56" />
            </div>
            <div>
              <label className="crm-label" htmlFor="bk-acct">Account number</label>
              <input id="bk-acct" className="crm-input sa-bank" autoComplete="off" inputMode="numeric" value={form.account_number} onChange={(e) => setForm({ ...form, account_number: e.target.value })} placeholder="8 digits" />
            </div>
            <div>
              <label className="crm-label" htmlFor="bk-why">Why (where the details came from)</label>
              <input id="bk-why" className="crm-input" value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} placeholder="e.g. new account form signed by their director" />
            </div>
          </div>
          <div className="crm-actions">
            <button type="button" className="crm-btn crm-btn--solar" disabled={busy === 'request'} onClick={() => void act('request', { action: 'request', ...form }, () => setForm(null))}>{busy === 'request' ? 'Saving…' : 'Save as a request'}</button>
            <button type="button" className="crm-btn crm-btn--ghost" onClick={() => setForm(null)}>Cancel</button>
          </div>
        </div>
      )}
      {!admin && <p className="crm-muted crm-small">Only an admin can request or approve a change.</p>}

      {b.requests.some((r) => r.status !== 'pending') && (
        <details>
          <summary className="crm-small">Earlier requests</summary>
          <ul className="sa-log">
            {b.requests.filter((r) => r.status !== 'pending').map((r) => (
              <li key={r.id}>
                {longDay(r.requested_at)} · {r.account_name} · {show(r.sort_code)} · {r.account_number} · {r.status === 'approved' ? `Approved by ${r.decided_by_name ?? 'an admin'}` : r.status === 'rejected' ? `Rejected by ${r.decided_by_name ?? 'an admin'}` : 'Cancelled'}
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

function PendingRequest({
  r,
  me,
  show,
  busy,
  phone,
  setPhone,
  act,
}: {
  r: BankRequest;
  me: AccountPage['me'];
  show: (s: string) => string;
  busy: string | null;
  phone: { id: string; phone_number_called: string; phone_spoke_to: string; phone_check_note: string } | null;
  setPhone: (v: { id: string; phone_number_called: string; phone_spoke_to: string; phone_check_note: string } | null) => void;
  act: (key: string, body: Record<string, unknown>, after?: () => void) => Promise<void>;
}) {
  const blocker = approveBlocker(r, me.id, me.admin);
  return (
    <div className="crm-card" role="group" aria-label="Waiting for approval">
      <p className="crm-small">
        <span className="sa-flag sa-flag--warn">Waiting for approval</span> New details: <b>{r.account_name}</b> · <span className="sa-bank">{show(r.sort_code)}</span> · <span className="sa-bank">{r.account_number}</span>
      </p>
      <p className="crm-muted crm-small">
        Requested by {r.requested_by_name ?? 'an admin'} on {longDay(r.requested_at)}{r.reason ? `: ${r.reason}` : ''}.{' '}
        {r.phone_checked_at ? `Phone check by ${r.phone_checked_by_name ?? 'an admin'} on ${longDay(r.phone_checked_at)}, called ${r.phone_number_called}${r.phone_spoke_to ? `, spoke to ${r.phone_spoke_to}` : ''}.` : 'No phone check recorded yet.'}
      </p>
      {me.admin && !r.phone_checked_at && phone?.id !== r.id && (
        <div className="crm-actions">
          <button type="button" className="crm-btn crm-btn--ghost crm-btn--small" onClick={() => setPhone({ id: r.id, phone_number_called: '', phone_spoke_to: '', phone_check_note: '' })}>Record the phone check</button>
        </div>
      )}
      {me.admin && phone?.id === r.id && (
        <div role="group" aria-label="Phone check">
          <div className="crm-grid2">
            <div>
              <label className="crm-label" htmlFor="pc-num">Number you called (the one we already hold)</label>
              <input id="pc-num" className="crm-input" type="tel" value={phone.phone_number_called} onChange={(e) => setPhone({ ...phone, phone_number_called: e.target.value })} />
            </div>
            <div>
              <label className="crm-label" htmlFor="pc-who">Who you spoke to</label>
              <input id="pc-who" className="crm-input" value={phone.phone_spoke_to} onChange={(e) => setPhone({ ...phone, phone_spoke_to: e.target.value })} />
            </div>
          </div>
          <div className="crm-actions">
            <button type="button" className="crm-btn crm-btn--solar" disabled={busy === 'phone'} onClick={() => void act('phone', { action: 'phone_check', request_id: r.id, ...phone }, () => setPhone(null))}>{busy === 'phone' ? 'Saving…' : 'Save the phone check'}</button>
            <button type="button" className="crm-btn crm-btn--ghost" onClick={() => setPhone(null)}>Cancel</button>
          </div>
        </div>
      )}
      {me.admin && (
        <div className="crm-actions">
          <button type="button" className="crm-btn crm-btn--solar" disabled={!!blocker || busy === 'approve'} title={blocker ?? undefined} onClick={() => void act('approve', { action: 'approve', request_id: r.id })}>{busy === 'approve' ? 'Approving…' : 'Approve'}</button>
          <button type="button" className="crm-btn crm-btn--ghost" disabled={busy === 'reject'} onClick={() => void act('reject', { action: r.requested_by === me.id ? 'cancel' : 'reject', request_id: r.id })}>{busy === 'reject' ? 'Saving…' : r.requested_by === me.id ? 'Cancel request' : 'Reject'}</button>
        </div>
      )}
      {me.admin && blocker && <p className="crm-muted crm-small">{blocker}</p>}
    </div>
  );
}
