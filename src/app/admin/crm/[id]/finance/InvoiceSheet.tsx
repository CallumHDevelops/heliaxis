'use client';

import { useState } from 'react';
import { gbp2, longDay } from '@/lib/finance/format';
import { parsePoundsInput, pushPlan, type PanelInvoice, type ProjectFinanceData } from '@/lib/finance/project-finance';
import type { InvoiceLine } from '@/lib/invoices/types';
import { toPounds } from '@/lib/qbo/money';
import { Sheet } from '../../CrmUi';
import { finApi } from './api';
import { MismatchNote, StatusBadge } from './parts';

/** A QuickBooks customer an admin can pick when the match is not certain (what the push route returns with 409 choose_customer). */
export type Candidate = { id: string; displayName: string; companyName: string | null; email: string | null; postcode: string | null; balancePence: number | null; linkedTo: string | null };
type SendFlags = { confirmMismatch?: true; confirmChanged?: true; confirmResend?: true };

export type Step =
  | { kind: 'view' }
  | { kind: 'confirmPush' }
  | { kind: 'choose'; message: string; customer: { ref: string; name: string; email: string | null; postcode: string | null } | null; candidates: Candidate[] }
  | { kind: 'confirmSend'; flags: SendFlags; warning: string | null };

type EditLine = { id: string; description: string; detail?: string; qty: string; unit: string; vat_rate: number; category: string; tech_code: string | null; quote_line_id: string | null };

const toEdit = (l: InvoiceLine): EditLine => ({
  id: l.id,
  description: l.description,
  detail: l.detail,
  qty: String(l.qty),
  unit: toPounds(l.unit_pence).toFixed(2),
  vat_rate: l.vat_rate,
  category: l.category,
  tech_code: l.tech_code,
  quote_line_id: l.quote_line_id ?? null,
});

/** Which confirmation the send route asks for (409 code) → the flag that answers it after the admin has read the warning. */
const SEND_CONFIRM: Record<string, keyof SendFlags> = { totals_mismatch: 'confirmMismatch', changed_in_quickbooks: 'confirmChanged', already_emailed: 'confirmResend' };

/**
 * One invoice: the review of a draft (customer, lines, deductions, VAT by rate, total, due date, warnings; edit, delete, push) or
 * a pushed invoice (send, open in QuickBooks). Push and Send are separate clicks, admins only, each behind a confirmation that
 * says exactly what will happen.
 */
export function InvoiceSheet({ inv, data, onClose, onChanged, initialStep = { kind: 'view' } }: { inv: PanelInvoice; data: ProjectFinanceData; onClose: () => void; onChanged: (closeAfter?: boolean) => Promise<void>; initialStep?: Step }) {
  const [step, setStep] = useState<Step>(initialStep);
  const [busy, setBusy] = useState<null | 'saving' | 'deleting' | 'pushing' | 'linking' | 'sending'>(null);
  const [err, setErr] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [lines, setLines] = useState<EditLine[]>(() => inv.lines.filter((l) => l.kind === 'item').map(toEdit));
  const [due, setDue] = useState(inv.due_date ?? '');

  const items = inv.lines.filter((l) => l.kind === 'item');
  const deductions = inv.lines.filter((l) => l.kind === 'deduction');
  const c = data.customer;
  const what = inv.kind === 'credit_note' ? 'credit note' : 'invoice';
  const pushBlocked = !data.qbo.connected ? 'QuickBooks is not connected.' : inv.blocks.length ? inv.blocks.join(' ') : null;

  async function save() {
    setErr(null);
    const out = [];
    for (const [n, l] of lines.entries()) {
      const unit = parsePoundsInput(l.unit, true);
      const qty = Number(l.qty);
      if (unit === null) return setErr(`Line ${n + 1}: type the price in pounds, e.g. 1,250.00.`);
      if (!Number.isFinite(qty) || qty < 0) return setErr(`Line ${n + 1}: the quantity must be a number.`);
      out.push({ id: l.id, kind: 'item', description: l.description, detail: l.detail, qty, unit_pence: unit, vat_rate: l.vat_rate, category: l.category, tech_code: l.tech_code, quote_line_id: l.quote_line_id });
    }
    setBusy('saving');
    const r = await finApi(`/api/admin/finance/invoices/${inv.id}`, 'PATCH', { lines: out, ...(due && due !== inv.due_date ? { due_date: due } : {}) });
    setBusy(null);
    if (!r.ok) return setErr(r.data.error ?? 'The draft could not be saved.');
    setEditing(false);
    setNotice('Saved. The totals and warnings have been worked out again.');
    await onChanged();
  }

  async function saveDue() {
    if (!due || due === inv.due_date) return;
    setErr(null);
    setBusy('saving');
    const r = await finApi(`/api/admin/finance/invoices/${inv.id}`, 'PATCH', { due_date: due });
    setBusy(null);
    if (!r.ok) return setErr(r.data.error ?? 'The due date could not be saved.');
    setNotice('Due date saved.');
    await onChanged();
  }

  async function remove() {
    if (!window.confirm('Delete this draft? It has never been in QuickBooks, so it is removed from HAP only.')) return;
    setBusy('deleting');
    const r = await finApi(`/api/admin/finance/invoices/${inv.id}`, 'DELETE');
    setBusy(null);
    if (!r.ok) return setErr(r.data.error ?? 'The draft could not be deleted.');
    await onChanged(true);
  }

  async function push() {
    setErr(null);
    setBusy('pushing');
    const r = await finApi<{ invoice?: { qbo_doc_number: string | null; totals_mismatch: boolean }; warnings?: string[]; candidates?: Candidate[]; customer?: Extract<Step, { kind: 'choose' }>['customer']; reasons?: string[] }>(`/api/admin/finance/invoices/${inv.id}/push`, 'POST');
    setBusy(null);
    if (r.ok && r.data.invoice) {
      setStep({ kind: 'view' });
      const no = r.data.invoice.qbo_doc_number;
      setNotice(
        [
          `Pushed to QuickBooks${no ? ` as ${what} ${no}` : ''}. It is now in the customer’s portal; it has not been emailed.`,
          r.data.invoice.totals_mismatch ? 'QuickBooks’ totals differ from HAP’s: check before sending.' : '',
          ...(r.data.warnings ?? []),
        ]
          .filter(Boolean)
          .join(' '),
      );
      await onChanged();
      return;
    }
    if (r.status === 409 && r.data.code === 'choose_customer') {
      setStep({ kind: 'choose', message: r.data.error ?? 'Choose the QuickBooks customer.', customer: r.data.customer ?? null, candidates: r.data.candidates ?? [] });
      return;
    }
    setStep({ kind: 'view' });
    setErr(r.data.error ?? 'The push did not finish.');
  }

  async function choose(choice: { action: 'use'; qboCustomerId: string } | { action: 'create' }) {
    setErr(null);
    setBusy('linking');
    const r = await finApi('/api/admin/finance/qbo/customer-match', 'POST', { projectId: data.project.id, ...choice });
    setBusy(null);
    if (!r.ok) return setErr(r.data.error ?? 'The customer could not be linked.');
    // The admin already confirmed the push; with the customer settled it carries on.
    await push();
  }

  async function send(flags: SendFlags) {
    setErr(null);
    setBusy('sending');
    const r = await finApi<{ to?: string }>(`/api/admin/finance/invoices/${inv.id}/send`, 'POST', flags);
    setBusy(null);
    if (r.ok) {
      setStep({ kind: 'view' });
      setNotice(`Sent to ${r.data.to ?? c?.email ?? 'the customer'} through QuickBooks.`);
      await onChanged();
      return;
    }
    const flag = r.status === 409 && r.data.code ? SEND_CONFIRM[r.data.code] : undefined;
    if (flag) return setStep({ kind: 'confirmSend', flags: { ...flags, [flag]: true }, warning: r.data.error ?? null });
    setStep({ kind: 'view' });
    setErr(r.data.error ?? 'The invoice could not be sent.');
  }

  const title = inv.number ? `${inv.kind_label} ${what} ${inv.number}` : `${inv.kind_label} ${what}${inv.status === 'draft' ? ' (draft)' : ''}`;
  return (
    <Sheet title={title} onClose={onClose} wide>
      <div className="fp-sheet">
        <div className="fp-inv__top">
          <StatusBadge inv={inv} />
          {inv.qbo_url && (
            <a className="crm-link" href={inv.qbo_url} target="_blank" rel="noopener noreferrer">
              Open in QuickBooks
            </a>
          )}
        </div>
        {notice && (
          <p className="crm-banner" role="status">
            {notice}
          </p>
        )}
        {err && (
          <p className="crm-banner crm-banner--err" role="alert">
            {err}
          </p>
        )}

        <dl className="fp-kv">
          <dt>Customer</dt>
          <dd>{c ? `${c.ref ? `${c.ref} · ` : ''}${c.name ?? ''}${c.kind === 'business' ? ' (business)' : ''}` : 'No customer with an HX reference yet'}</dd>
          <dt>Email</dt>
          <dd>{c?.email ?? 'None in HAP'}</dd>
          <dt>Project</dt>
          <dd>{[data.project.ref, data.project.title].filter(Boolean).join(' · ')}</dd>
          {inv.stage_label && (
            <>
              <dt>Stage</dt>
              <dd>{inv.stage_label}</dd>
            </>
          )}
          <dt>Issue date</dt>
          <dd>{longDay(inv.issue_date)}</dd>
          <dt>Due date</dt>
          <dd>
            {inv.can_edit ? (
              <span className="fp-row">
                <input className="crm-input" type="date" value={due} aria-label="Due date" style={{ maxWidth: '11rem' }} onChange={(e) => setDue(e.target.value)} />
                {!editing && due !== (inv.due_date ?? '') && (
                  <button type="button" className="crm-btn crm-btn--ghost crm-btn--small" disabled={!!busy} onClick={() => void saveDue()}>
                    {busy === 'saving' ? 'Saving…' : 'Save date'}
                  </button>
                )}
              </span>
            ) : (
              longDay(inv.due_date)
            )}
          </dd>
        </dl>

        {inv.warnings.length > 0 && (
          <div className="fp-list" aria-label="Warnings">
            {inv.warnings.map((w) => (
              <p key={w.code + w.message} className={`fp-warn${w.level === 'block' ? ' fp-warn--block' : ''}`}>
                {w.level === 'block' ? 'Stops the push: ' : w.level === 'warn' ? 'Check: ' : ''}
                {w.message}
              </p>
            ))}
          </div>
        )}
        <MismatchNote inv={inv} />

        <div className="fp-table-wrap">
          <table className="fp-table">
            <thead>
              <tr>
                <th>Description</th>
                <th className="num">Qty</th>
                <th className="num">Unit (ex VAT)</th>
                <th className="num">VAT</th>
                <th className="num">Net</th>
                {editing && <th aria-label="Remove" />}
              </tr>
            </thead>
            <tbody>
              {editing
                ? lines.map((l, n) => (
                    <tr key={l.id}>
                      <td>
                        <input className="crm-input" aria-label={`Line ${n + 1} description`} value={l.description} onChange={(e) => setLines((ls) => ls.map((x, i) => (i === n ? { ...x, description: e.target.value } : x)))} />
                      </td>
                      <td className="num">
                        <input className="crm-input" aria-label={`Line ${n + 1} quantity`} inputMode="decimal" value={l.qty} style={{ width: '4.5rem' }} onChange={(e) => setLines((ls) => ls.map((x, i) => (i === n ? { ...x, qty: e.target.value } : x)))} />
                      </td>
                      <td className="num">
                        <input className="crm-input" aria-label={`Line ${n + 1} unit price in pounds`} inputMode="decimal" value={l.unit} style={{ width: '7rem' }} onChange={(e) => setLines((ls) => ls.map((x, i) => (i === n ? { ...x, unit: e.target.value } : x)))} />
                      </td>
                      <td className="num">
                        <select className="crm-input" aria-label={`Line ${n + 1} VAT rate`} value={l.vat_rate} onChange={(e) => setLines((ls) => ls.map((x, i) => (i === n ? { ...x, vat_rate: Number(e.target.value) } : x)))}>
                          <option value={20}>20%</option>
                          <option value={5}>5%</option>
                          <option value={0}>0%</option>
                        </select>
                      </td>
                      <td className="num fp-note">on save</td>
                      <td>
                        <button type="button" className="crm-link" onClick={() => setLines((ls) => ls.filter((_, i) => i !== n))}>
                          Remove
                        </button>
                      </td>
                    </tr>
                  ))
                : items.map((l) => (
                    <tr key={l.id}>
                      <td>
                        {l.description}
                        {l.detail && <div className="fp-note">{l.detail}</div>}
                      </td>
                      <td className="num">{l.qty}</td>
                      <td className="num">{gbp2(l.unit_pence)}</td>
                      <td className="num">{l.vat_rate}%</td>
                      <td className="num">{gbp2(l.net_pence)}</td>
                    </tr>
                  ))}
              {deductions.map((l) => (
                <tr key={l.id} className="is-deduction">
                  <td>Less: {l.description}</td>
                  <td className="num">{l.qty}</td>
                  <td className="num">{gbp2(l.unit_pence)}</td>
                  <td className="num">{l.vat_rate}%</td>
                  <td className="num">{gbp2(l.net_pence)}</td>
                  {editing && <td />}
                </tr>
              ))}
            </tbody>
            {!editing && (
              <tfoot>
                <tr>
                  <td colSpan={4}>Net</td>
                  <td className="num">{gbp2(inv.totals.net_pence)}</td>
                </tr>
                {inv.totals.by_rate.map((r) => (
                  <tr key={r.rate}>
                    <td colSpan={4}>
                      VAT at {r.rate}% on {gbp2(r.net_pence)}
                    </td>
                    <td className="num">{gbp2(r.vat_pence)}</td>
                  </tr>
                ))}
                <tr>
                  <td colSpan={4}>Total</td>
                  <td className="num">{gbp2(inv.totals.gross_pence)}</td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>

        {editing && (
          <div className="fp-actions">
            <button
              type="button"
              className="crm-btn crm-btn--ghost crm-btn--small"
              onClick={() => setLines((ls) => [...ls, { id: `e-${Date.now()}`, description: '', qty: '1', unit: '0.00', vat_rate: ls[0]?.vat_rate ?? 20, category: 'default', tech_code: null, quote_line_id: null }])}
            >
              Add a line
            </button>
            <button type="button" className="crm-btn crm-btn--solar crm-btn--small" disabled={!!busy} onClick={() => void save()}>
              {busy === 'saving' ? 'Saving…' : 'Save changes'}
            </button>
            <button
              type="button"
              className="crm-btn crm-btn--ghost crm-btn--small"
              disabled={!!busy}
              onClick={() => {
                setEditing(false);
                setLines(items.map(toEdit));
              }}
            >
              Cancel
            </button>
          </div>
        )}

        {/* Draft: edit, delete, push */}
        {inv.status === 'draft' && !editing && step.kind === 'view' && (
          <div className="fp-actions">
            {inv.can_edit && (
              <>
                <button type="button" className="crm-btn crm-btn--ghost crm-btn--small" disabled={!!busy} onClick={() => setEditing(true)}>
                  Edit lines
                </button>
                <button type="button" className="crm-btn crm-btn--ghost crm-btn--small" disabled={!!busy} onClick={() => void remove()}>
                  {busy === 'deleting' ? 'Deleting…' : 'Delete draft'}
                </button>
              </>
            )}
            {data.canPush && (
              <button type="button" className="crm-btn crm-btn--solar crm-btn--small" disabled={!!busy || !!pushBlocked} title={pushBlocked ?? undefined} onClick={() => setStep({ kind: 'confirmPush' })}>
                Push to QuickBooks
              </button>
            )}
          </div>
        )}
        {inv.status === 'draft' && data.canPush && pushBlocked && step.kind === 'view' && <p className="fp-note">Push is off: {pushBlocked}</p>}
        {inv.status === 'draft' && !data.canPush && <p className="fp-note">An admin pushes this to QuickBooks once it has been checked.</p>}

        {step.kind === 'confirmPush' && (
          <div className="fp-confirm" role="group" aria-label="Confirm the push">
            <h3>Push to QuickBooks?</h3>
            <p className="fp-note">This will create in QuickBooks:</p>
            <ul>
              {pushPlan(inv, c, data.project.ref, data.qbo).map((t) => (
                <li key={t}>{t}</li>
              ))}
            </ul>
            <p className="fp-note">QuickBooks numbers it. It then appears in the customer’s portal; nobody is emailed until you press Send.</p>
            <div className="fp-actions">
              <button type="button" className="crm-btn crm-btn--solar" disabled={!!busy} onClick={() => void push()}>
                {busy === 'pushing' ? 'Pushing…' : `Push ${what} for ${gbp2(inv.gross_pence)}`}
              </button>
              <button type="button" className="crm-btn crm-btn--ghost" disabled={!!busy} onClick={() => setStep({ kind: 'view' })}>
                Cancel
              </button>
            </div>
          </div>
        )}

        {step.kind === 'choose' && (
          <div className="fp-confirm" role="group" aria-label="Choose the QuickBooks customer">
            <h3>Which QuickBooks customer is this?</h3>
            <p className="fp-note">
              {step.message} {step.customer ? `HAP has ${step.customer.ref} · ${step.customer.name}${step.customer.email ? `, ${step.customer.email}` : ''}${step.customer.postcode ? `, ${step.customer.postcode}` : ''}.` : ''} Nothing is merged.
            </p>
            <ul className="fp-cands">
              {step.candidates.map((k) => (
                <li key={k.id}>
                  <span>
                    <b>{k.displayName}</b>
                    <br />
                    <small>{[k.companyName, k.email, k.postcode, k.balancePence !== null ? `balance ${gbp2(k.balancePence)}` : null].filter(Boolean).join(' · ')}</small>
                    {k.linkedTo && (
                      <>
                        <br />
                        <small>Already linked to another HAP customer: it can’t be used for this one.</small>
                      </>
                    )}
                  </span>
                  <button type="button" className="crm-btn crm-btn--ghost crm-btn--small crmh-ml" disabled={!!busy || !!k.linkedTo} onClick={() => void choose({ action: 'use', qboCustomerId: k.id })}>
                    {busy === 'linking' || busy === 'pushing' ? 'Linking…' : 'Use this customer'}
                  </button>
                </li>
              ))}
            </ul>
            <div className="fp-actions">
              <button type="button" className="crm-btn crm-btn--ghost" disabled={!!busy} onClick={() => void choose({ action: 'create' })}>
                {busy ? 'Working…' : 'Create new customer'}
              </button>
              <button type="button" className="crm-btn crm-btn--ghost" disabled={!!busy} onClick={() => setStep({ kind: 'view' })}>
                Cancel
              </button>
            </div>
          </div>
        )}

        {/* Pushed: a separate Send click, naming the address */}
        {inv.can_send && data.canPush && step.kind === 'view' && (
          <div className="fp-actions">
            <button type="button" className="crm-btn crm-btn--solar crm-btn--small" disabled={!!busy || !c?.email} title={c?.email ? undefined : 'The customer has no email address in HAP.'} onClick={() => setStep({ kind: 'confirmSend', flags: {}, warning: null })}>
              Send to customer
            </button>
            {!c?.email && <span className="fp-note">Add the customer’s email address in HAP to send it.</span>}
          </div>
        )}
        {step.kind === 'confirmSend' && (
          <div className="fp-confirm" role="group" aria-label="Confirm the send">
            <h3>Send this {what}?</h3>
            {step.warning && <p className="fp-warn fp-warn--block">{step.warning}</p>}
            <p>
              QuickBooks will email {what} {inv.number ?? ''} for {gbp2(inv.qbo_total_pence ?? inv.gross_pence)} to <b>{c?.email ?? 'the customer’s stored address'}</b>.
            </p>
            <div className="fp-actions">
              <button type="button" className="crm-btn crm-btn--solar" disabled={!!busy} onClick={() => void send(step.flags)}>
                {busy === 'sending' ? 'Sending…' : step.warning ? 'Send anyway' : `Send to ${c?.email ?? 'the customer'}`}
              </button>
              <button type="button" className="crm-btn crm-btn--ghost" disabled={!!busy} onClick={() => setStep({ kind: 'view' })}>
                Cancel
              </button>
            </div>
          </div>
        )}
      </div>
    </Sheet>
  );
}
