'use client';

import { useCallback, useEffect, useState } from 'react';
import { gbp2, longDay, shortDay } from '@/lib/finance/format';
import { parsePoundsInput, type PanelInvoice, type ProjectFinanceData } from '@/lib/finance/project-finance';
import type { InvoiceKind } from '@/lib/invoices/types';
import { BrandIcon, Sheet } from '../../CrmUi';
import { finApi, type ApiResult } from './api';
import { InvoiceSheet } from './InvoiceSheet';
import { MismatchNote, StatusBadge } from './parts';
import './finance-panel.css';

/**
 * The project's Finance tab (finance users only; the API checks it): invoiced, paid, outstanding and overdue days, every invoice
 * with its status in words, its QuickBooks number and a link to it there, and the actions that make drafts. A draft opens in the
 * review sheet, where an admin pushes it to QuickBooks and, separately, sends it. Nothing here writes to QuickBooks by itself.
 */
export function FinancePanel({ projectId, initial = null }: { projectId: string; initial?: ProjectFinanceData | null }) {
  const [data, setData] = useState<ProjectFinanceData | null>(initial);
  const [error, setError] = useState<string | null>(null);
  const [hidden, setHidden] = useState(false);
  const [busy, setBusy] = useState<InvoiceKind | null>(null);
  const [form, setForm] = useState<'stage' | 'credit_note' | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);

  const url = `/api/admin/finance/projects/${projectId}/finance`;
  const apply = useCallback((r: ApiResult<ProjectFinanceData>) => {
    if (r.status === 403) {
      setHidden(true);
      return;
    }
    if (r.data.code === 'lead') {
      setError(r.data.error ?? 'This is a lead: invoices start once the job is won.');
      return;
    }
    if (!r.ok) {
      setError(r.data.error ?? 'Could not load the finance.');
      return;
    }
    setError(null);
    setData(r.data);
  }, []);
  const load = useCallback(async () => apply(await finApi<ProjectFinanceData>(url)), [apply, url]);

  useEffect(() => {
    if (initial) return;
    let live = true;
    void finApi<ProjectFinanceData>(url).then((r) => live && apply(r));
    return () => {
      live = false;
    };
  }, [initial, url, apply]);

  async function create(kind: InvoiceKind, extra: Record<string, unknown> = {}) {
    setBusy(kind);
    setError(null);
    const r = await finApi<{ invoice?: { id: string } }>('/api/admin/finance/invoices', 'POST', { project_id: projectId, kind, ...extra });
    setBusy(null);
    if (!r.ok || !r.data.invoice) {
      setError(r.data.error ?? 'The draft could not be made.');
      return false;
    }
    setForm(null);
    await load();
    setOpenId(r.data.invoice.id);
    return true;
  }

  if (hidden) return null;
  if (!data) {
    return (
      <div className="fp">
        {error ? (
          <p className="crm-banner crm-banner--err" role="alert">
            {error}
          </p>
        ) : (
          <p className="fp-note">Loading the finance…</p>
        )}
      </div>
    );
  }
  const open = openId ? data.invoices.find((i) => i.id === openId) ?? null : null;
  return (
    <>
      <FinancePanelView data={data} busy={busy} error={error} onNew={(k) => (k === 'stage' || k === 'credit_note' ? setForm(k) : void create(k))} onOpen={(i) => setOpenId(i.id)} />
      {form && <NewInvoiceSheet kind={form} invoices={data.invoices} busy={busy === form} error={error} onClose={() => setForm(null)} onCreate={(extra) => create(form, extra)} />}
      {open && (
        <InvoiceSheet
          inv={open}
          data={data}
          onClose={() => setOpenId(null)}
          onChanged={async (closeAfter) => {
            await load();
            if (closeAfter) setOpenId(null);
          }}
        />
      )}
    </>
  );
}

/** The panel itself, from its data (no fetching), so every state can be rendered and tested. */
export function FinancePanelView({ data, busy = null, error = null, onNew, onOpen }: { data: ProjectFinanceData; busy?: InvoiceKind | null; error?: string | null; onNew: (k: InvoiceKind) => void; onOpen: (i: PanelInvoice) => void }) {
  const s = data.summary;
  const creditable = data.invoices.some((i) => i.can_credit);
  // Both net of unapplied credit notes: QuickBooks' open invoices less open credit memos, HAP's outstanding less what is in credit.
  const hapNet = s.outstanding_pence - s.in_credit_pence;
  const qboDiffers = data.qbo.openPence !== null && data.qbo.openPence !== hapNet;
  return (
    <div className="fp">
      {error && (
        <p className="crm-banner crm-banner--err" role="alert">
          {error}
        </p>
      )}
      {!data.qbo.connected && <p className="fp-warn">QuickBooks is not connected. Drafts can still be made here; pushing waits until an admin reconnects it.</p>}

      <div className="fp-tiles" aria-label="Project finance">
        <div className="fp-tile">
          <span>Invoiced</span>
          <b>{gbp2(s.invoiced_pence)}</b>
          <small>in QuickBooks, less credit notes</small>
        </div>
        <div className="fp-tile">
          <span>Paid</span>
          <b>{gbp2(s.paid_pence)}</b>
        </div>
        <div className="fp-tile">
          <span>Outstanding</span>
          <b>{gbp2(s.outstanding_pence)}</b>
          {s.in_credit_pence > 0 && <small>In credit by {gbp2(s.in_credit_pence)}</small>}
        </div>
        <div className={`fp-tile${s.overdue_days > 0 ? ' is-late' : ''}`}>
          <span>Overdue</span>
          <b>{s.overdue_days > 0 ? `${s.overdue_days} day${s.overdue_days === 1 ? '' : 's'}` : 'None'}</b>
          {s.overdue_days > 0 && <small>{gbp2(s.overdue_pence)} past its due date</small>}
        </div>
      </div>
      {s.drafts.count > 0 && (
        <p className="fp-note">
          {s.drafts.count} draft{s.drafts.count === 1 ? '' : 's'} ({gbp2(s.drafts.gross_pence)}) not yet in QuickBooks, so not counted above.
        </p>
      )}
      {qboDiffers && <p className="fp-warn">QuickBooks shows {gbp2(data.qbo.openPence)} open on this project (after unused credit notes), against {gbp2(hapNet)} here. The next sync usually settles it; if not, check the invoices in QuickBooks.</p>}

      <div className="fp-actions">
        <button type="button" className="crm-btn crm-btn--solar crm-btn--small" disabled={!!busy} onClick={() => onNew('deposit')}>
          {busy === 'deposit' ? 'Making the draft…' : 'New deposit invoice'}
        </button>
        <button type="button" className="crm-btn crm-btn--ghost crm-btn--small" disabled={!!busy} onClick={() => onNew('stage')}>
          New stage invoice
        </button>
        <button type="button" className="crm-btn crm-btn--ghost crm-btn--small" disabled={!!busy} onClick={() => onNew('final')}>
          {busy === 'final' ? 'Making the draft…' : 'New final invoice'}
        </button>
        <button type="button" className="crm-btn crm-btn--ghost crm-btn--small" disabled={!!busy || !creditable} title={creditable ? undefined : 'A credit note corrects an invoice that has been sent.'} onClick={() => onNew('credit_note')}>
          Credit note
        </button>
        {data.qbo.projectUrl && (
          <a className="crm-btn crm-btn--ghost crm-btn--small" href={data.qbo.projectUrl} target="_blank" rel="noopener noreferrer">
            <BrandIcon k="coin" size={14} /> Project in QuickBooks
          </a>
        )}
      </div>
      {!data.canPush && <p className="fp-note">You can make and check drafts. Only an admin can push them to QuickBooks or send them.</p>}

      {!data.invoices.length ? (
        <p className="fp-note">No invoices yet. Start with the deposit invoice once the quote is accepted.</p>
      ) : (
        <ul className="fp-list">
          {data.invoices.map((i) => (
            <li key={i.id} className="fp-inv">
              <div className="fp-inv__top">
                <span className="fp-badge fp-badge--kind">{i.kind_label}</span>
                <b>{i.number ? `Invoice ${i.number}` : i.status === 'draft' ? 'Not numbered yet' : 'No number'}</b>
                <StatusBadge inv={i} />
                <span className="fp-inv__money">{gbp2(i.gross_pence)}</span>
              </div>
              {(i.stage_label || i.title) && <span className="fp-note">{i.stage_label ?? i.title}</span>}
              <div className="fp-inv__meta">
                <span>Net {gbp2(i.net_pence)}</span>
                <span>VAT {gbp2(i.vat_pence)}</span>
                {i.kind !== 'credit_note' && i.status !== 'draft' && i.status !== 'void' && <span>Paid {gbp2(i.paid_pence)}</span>}
                {i.kind !== 'credit_note' && i.owed_pence > 0 && <span>Owed {gbp2(i.owed_pence)}</span>}
                <span>Due {i.due_date ? longDay(i.due_date) : '–'}</span>
                {i.sent_at && i.status !== 'pushed' && <span>Sent {shortDay(i.sent_at)}</span>}
              </div>
              <MismatchNote inv={i} />
              {i.status === 'draft' && i.blocks.length > 0 && <p className="fp-warn fp-warn--block">Can’t be pushed yet: {i.blocks.join(' ')}</p>}
              <div className="fp-inv__btns">
                <button type="button" className="crm-btn crm-btn--ghost crm-btn--small" onClick={() => onOpen(i)}>
                  {i.status === 'draft' ? 'Review draft' : 'Open'}
                </button>
                {i.qbo_url && (
                  <a className="crm-link" href={i.qbo_url} target="_blank" rel="noopener noreferrer">
                    Open in QuickBooks
                  </a>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** The two drafts that need a few words first: a stage (label and an amount or a percentage) and a credit note (which invoice, why, how much). */
export function NewInvoiceSheet({ kind, invoices, busy, error, onClose, onCreate }: { kind: 'stage' | 'credit_note'; invoices: PanelInvoice[]; busy: boolean; error: string | null; onClose: () => void; onCreate: (extra: Record<string, unknown>) => Promise<boolean> }) {
  const creditable = invoices.filter((i) => i.can_credit);
  const [label, setLabel] = useState('');
  const [mode, setMode] = useState<'amount' | 'percent'>('percent');
  const [value, setValue] = useState('');
  const [creditFor, setCreditFor] = useState(creditable[0]?.id ?? '');
  const [reason, setReason] = useState('');
  const [local, setLocal] = useState<string | null>(null);

  function submit() {
    setLocal(null);
    if (kind === 'stage') {
      if (!label.trim()) return setLocal('Name the stage, e.g. “Scaffold up”.');
      if (mode === 'percent') {
        const pct = Number(value);
        if (!(pct > 0 && pct <= 100)) return setLocal('The percentage must be more than 0 and at most 100.');
        return void onCreate({ stage: { label: label.trim(), percent: pct } });
      }
      const pence = parsePoundsInput(value);
      if (!pence) return setLocal('Type the amount in pounds, e.g. 2,500.00.');
      return void onCreate({ stage: { label: label.trim(), amount_pence: pence } });
    }
    if (!creditFor) return setLocal('Choose the invoice to credit.');
    if (!reason.trim()) return setLocal('Say why the credit note is being raised.');
    let amount: number | undefined;
    if (value.trim()) {
      const pence = parsePoundsInput(value);
      if (!pence) return setLocal('Type the amount in pounds, or leave it empty to credit what is left on the invoice.');
      amount = pence;
    }
    return void onCreate({ credit_for: creditFor, reason: reason.trim(), ...(amount ? { amount_pence: amount } : {}) });
  }

  return (
    <Sheet title={kind === 'stage' ? 'New stage invoice' : 'New credit note'} onClose={onClose}>
      <div className="fp-sheet">
        {kind === 'stage' ? (
          <>
            <label>
              <span className="crm-label">Stage</span>
              <input className="crm-input" value={label} maxLength={120} placeholder="e.g. Scaffold up" onChange={(e) => setLabel(e.target.value)} />
            </label>
            <div className="fp-actions" role="radiogroup" aria-label="Amount or percentage">
              <button type="button" role="radio" aria-checked={mode === 'percent'} className={`crm-btn crm-btn--small ${mode === 'percent' ? 'crm-btn--solar' : 'crm-btn--ghost'}`} onClick={() => setMode('percent')}>
                % of the quote
              </button>
              <button type="button" role="radio" aria-checked={mode === 'amount'} className={`crm-btn crm-btn--small ${mode === 'amount' ? 'crm-btn--solar' : 'crm-btn--ghost'}`} onClick={() => setMode('amount')}>
                Amount (£, incl. VAT)
              </button>
            </div>
            <label>
              <span className="crm-label">{mode === 'percent' ? 'Percentage of the quote total, incl. VAT' : 'Amount including VAT, £'}</span>
              <input className="crm-input" inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} />
            </label>
          </>
        ) : (
          <>
            <label>
              <span className="crm-label">Invoice to credit</span>
              <select className="crm-input" value={creditFor} onChange={(e) => setCreditFor(e.target.value)}>
                {creditable.map((i) => (
                  <option key={i.id} value={i.id}>
                    {i.kind_label} {i.number ?? ''} · {gbp2(i.gross_pence)}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span className="crm-label">Why</span>
              <input className="crm-input" value={reason} maxLength={300} placeholder="e.g. Battery removed from the order" onChange={(e) => setReason(e.target.value)} />
            </label>
            <label>
              <span className="crm-label">Amount including VAT, £ (empty: what is left to credit)</span>
              <input className="crm-input" inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} />
            </label>
          </>
        )}
        {(local || error) && (
          <p className="crm-banner crm-banner--err" role="alert">
            {local ?? error}
          </p>
        )}
        <p className="fp-note">This makes a draft in HAP only. Nothing goes to QuickBooks or the customer until you review it and push.</p>
        <div className="fp-actions">
          <button type="button" className="crm-btn crm-btn--solar" disabled={busy} onClick={submit}>
            {busy ? 'Making the draft…' : 'Make the draft'}
          </button>
          <button type="button" className="crm-btn crm-btn--ghost" disabled={busy} onClick={onClose}>
            Cancel
          </button>
        </div>
      </div>
    </Sheet>
  );
}
