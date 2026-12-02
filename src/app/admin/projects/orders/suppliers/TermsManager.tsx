'use client';

import { useState } from 'react';
import { EOM_RULE_LABEL, KIND_LABEL, TERMS_KINDS, termsLabel, type EomRule, type TermsBasis, type TermsKind } from '@/lib/suppliers/terms';
import type { TermsRow } from '@/lib/suppliers/types';
import { api } from '../OrdersUi';

type Draft = { id: string | null; name: string; kind: TermsKind; days: string; basis: TermsBasis; eom_rule: EomRule };
const blank: Draft = { id: null, name: '', kind: 'days_from_invoice', days: '30', basis: 'invoice_date', eom_rule: 'days_after_month_end' };

/** The payment terms list (proforma, on delivery, N days, N days end of month, custom). Everyone with Finance sees it; admins change it. */
export function TermsManager({ initial, canEdit }: { initial: TermsRow[]; canEdit: boolean }) {
  const [terms, setTerms] = useState(initial);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState('');

  const needsDays = (k: TermsKind) => k !== 'proforma' && k !== 'on_delivery';
  const fromMonthEnd = (d: Draft) => d.kind === 'days_end_of_month' || (d.kind === 'custom' && d.basis === 'month_end');

  async function save() {
    if (!draft) return;
    setBusy('save');
    setErr('');
    try {
      const body = { id: draft.id ?? undefined, name: draft.name, kind: draft.kind, days: draft.days, basis: draft.basis, eom_rule: draft.eom_rule };
      const d = await api<{ terms: TermsRow[] }>('/api/admin/suppliers/terms', { method: draft.id ? 'PATCH' : 'POST', body }, 'Not saved. Try again.');
      setTerms(d.terms);
      setDraft(null);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Not saved. Try again.');
    }
    setBusy(null);
  }

  async function toggle(t: TermsRow) {
    setBusy(t.id);
    setErr('');
    try {
      const d = await api<{ terms: TermsRow[] }>('/api/admin/suppliers/terms', { method: 'PATCH', body: { id: t.id, active: !t.active } });
      setTerms(d.terms);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Not saved. Try again.');
    }
    setBusy(null);
  }

  return (
    <section className="crm-card sa-section" aria-label="Payment terms list">
      <h2 className="crm-h3">Payment terms list</h2>
      <p className="crm-muted crm-small">
        Pick one of these on each supplier’s account. “End of month” terms are read as set on each one: by default, N days after the last day of the invoice month (30 days end of month on a 15 January invoice is due 2 March).
        {canEdit ? '' : ' Only an admin can change this list.'}
      </p>
      <div className="crm-tablebox">
        <table className="crm-table">
          <thead><tr><th>Name</th><th>Means</th><th>QuickBooks</th>{canEdit && <th />}</tr></thead>
          <tbody>
            {terms.map((t) => (
              <tr key={t.id} className={t.active ? '' : 'crm-muted'}>
                <td>{t.name}{t.active ? '' : ' (hidden)'}</td>
                <td>{termsLabel(t)}{fromMonthEnd({ ...blank, kind: t.kind, basis: t.basis ?? 'invoice_date' }) ? `: ${EOM_RULE_LABEL[t.eom_rule].toLowerCase()}` : ''}</td>
                <td>{t.qbo_term_id ? 'Linked' : 'Not yet'}</td>
                {canEdit && (
                  <td>
                    <span className="crm-actions" style={{ marginTop: 0 }}>
                      <button type="button" className="crm-link" onClick={() => setDraft({ id: t.id, name: t.name, kind: t.kind, days: t.days === null ? '' : String(t.days), basis: t.basis ?? 'invoice_date', eom_rule: t.eom_rule })}>Edit</button>
                      <button type="button" className="crm-link" disabled={busy === t.id} onClick={() => void toggle(t)}>{busy === t.id ? 'Saving…' : t.active ? 'Hide' : 'Show'}</button>
                    </span>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {err && <p className="crm-banner crm-banner--err">{err}</p>}
      {canEdit && !draft && (
        <div className="crm-actions">
          <button type="button" className="crm-btn crm-btn--ghost crm-btn--small" onClick={() => setDraft(blank)}>Add terms</button>
        </div>
      )}
      {canEdit && draft && (
        <div role="group" aria-label={draft.id ? 'Edit terms' : 'Add terms'}>
          <div className="crm-grid2">
            <div>
              <label className="crm-label" htmlFor="terms-name">Name</label>
              <input id="terms-name" className="crm-input" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} placeholder="e.g. 45 days end of month" />
            </div>
            <div>
              <label className="crm-label" htmlFor="terms-kind">Kind</label>
              <select id="terms-kind" className="crm-input" value={draft.kind} onChange={(e) => setDraft({ ...draft, kind: e.target.value as TermsKind })}>
                {TERMS_KINDS.map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
              </select>
            </div>
            {needsDays(draft.kind) && (
              <div>
                <label className="crm-label" htmlFor="terms-days">Days</label>
                <input id="terms-days" className="crm-input" inputMode="numeric" value={draft.days} onChange={(e) => setDraft({ ...draft, days: e.target.value })} />
              </div>
            )}
            {draft.kind === 'custom' && (
              <div>
                <label className="crm-label" htmlFor="terms-basis">Counted from</label>
                <select id="terms-basis" className="crm-input" value={draft.basis} onChange={(e) => setDraft({ ...draft, basis: e.target.value as TermsBasis })}>
                  <option value="invoice_date">The invoice date</option>
                  <option value="month_end">The end of the invoice month</option>
                </select>
              </div>
            )}
            {fromMonthEnd(draft) && (
              <div>
                <label className="crm-label" htmlFor="terms-eom">End of month means</label>
                <select id="terms-eom" className="crm-input" value={draft.eom_rule} onChange={(e) => setDraft({ ...draft, eom_rule: e.target.value as EomRule })}>
                  {(Object.keys(EOM_RULE_LABEL) as EomRule[]).map((r) => <option key={r} value={r}>{EOM_RULE_LABEL[r]}</option>)}
                </select>
              </div>
            )}
          </div>
          <div className="crm-actions">
            <button type="button" className="crm-btn crm-btn--solar" disabled={busy === 'save' || !draft.name.trim()} onClick={() => void save()}>{busy === 'save' ? 'Saving…' : 'Save terms'}</button>
            <button type="button" className="crm-btn crm-btn--ghost" onClick={() => setDraft(null)}>Cancel</button>
          </div>
        </div>
      )}
    </section>
  );
}
