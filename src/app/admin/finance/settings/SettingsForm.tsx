'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { TECHS } from '@/lib/finance/filters';
import { STAGE_LABEL } from '@/lib/finance/pipeline';
import { FREQUENCIES, MAX_RECURRING, MAX_VAT_PAYMENTS, MONTH_NAMES, PROBABILITY_STAGES, stableJson, validateSettings, type RecurringForm, type SettingsForm as Form, type VatForm } from '@/lib/finance/settings-validate';
import '../../crm/crm.css';

type Errors = Record<string, string>;

const CATEGORY_SUGGESTIONS = ['Payroll', 'Rent', 'Finance repayments', 'Subscriptions', 'Insurance', 'Vehicles', 'Overheads', ...TECHS];
const FREQ_LABEL: Record<string, string> = { weekly: 'Weekly', monthly: 'Monthly', quarterly: 'Quarterly', yearly: 'Yearly' };

/** The fields that differ from what was loaded: only these are sent, so the log only records real changes. */
function changes(initial: Form, form: Form): Partial<Form> {
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(form) as (keyof Form)[]) if (stableJson(form[k]) !== stableJson(initial[k])) out[k] = form[k];
  return out as Partial<Form>;
}

function Field({ label, hint, error, children }: { label: string; hint?: string; error?: string; children: React.ReactNode }) {
  return (
    <label className={`fs-field${error ? ' is-bad' : ''}`}>
      <span className="crm-label">{label}</span>
      {children}
      {hint && <small>{hint}</small>}
      {error && <small className="fs-err" role="alert">{error}</small>}
    </label>
  );
}

export function SettingsForm({ initial, canEdit }: { initial: Form; canEdit: boolean }) {
  const router = useRouter();
  const [saved, setSaved] = useState<Form>(initial);
  const [form, setForm] = useState<Form>(initial);
  const [errors, setErrors] = useState<Errors>({});
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'good' | 'bad'; text: string } | null>(null);
  const diff = useMemo(() => changes(saved, form), [saved, form]);
  const dirty = Object.keys(diff).length > 0;
  const ro = !canEdit || busy;

  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm((f) => ({ ...f, [k]: v }));
  const setIn = (k: 'target_margin_pct' | 'win_probability', sub: string, v: string) => setForm((f) => ({ ...f, [k]: { ...f[k], [sub]: v } }));
  const setRow = <K extends 'recurring' | 'vat_payments'>(k: K, i: number, patch: Partial<Form[K][number]>) =>
    setForm((f) => ({ ...f, [k]: (f[k] as Form[K][number][]).map((r, j) => (j === i ? { ...r, ...patch } : r)) }));
  const removeRow = (k: 'recurring' | 'vat_payments', i: number) => setForm((f) => ({ ...f, [k]: (f[k] as unknown[]).filter((_, j) => j !== i) }));
  const err = (k: string) => errors[k];

  async function save() {
    setMsg(null);
    // The same checks the server makes, so mistakes show at once. The server checks again.
    const v = validateSettings(diff);
    if (!v.ok) {
      setErrors(v.errors);
      setMsg({ tone: 'bad', text: 'Some settings need fixing (marked below). Nothing was saved.' });
      return;
    }
    setBusy(true);
    setErrors({});
    try {
      const r = await fetch('/api/admin/finance/settings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ settings: diff }) });
      const d = (await r.json().catch(() => ({}))) as { error?: string; errors?: Errors; saved?: string[] };
      if (!r.ok) {
        setErrors(d.errors ?? {});
        setMsg({ tone: 'bad', text: d.error || 'The settings were not saved. Try again.' });
      } else {
        setSaved(form);
        setMsg({ tone: 'good', text: d.saved && d.saved.length ? 'Saved. The dashboard uses the new settings from now on.' : 'Nothing had changed.' });
        router.refresh();
      }
    } catch {
      setMsg({ tone: 'bad', text: 'Could not reach the server. Nothing was saved.' });
    }
    setBusy(false);
  }

  return (
    <form className="fs" onSubmit={(e) => e.preventDefault()} aria-label="Finance settings">
      <section className="fn-card" aria-labelledby="fs-year">
        <h2 id="fs-year">Year and cash</h2>
        <div className="fs-grid">
          <Field label="Financial year starts in" hint="QuickBooks › Settings › Advanced › Accounting should say the same." error={err('fy_start_month')}>
            <select className="crm-input" disabled={ro} value={String(form.fy_start_month)} onChange={(e) => set('fy_start_month', Number(e.target.value))}>
              {MONTH_NAMES.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
            </select>
          </Field>
          <Field label="Minimum cash balance (£)" hint="Forecast weeks below this are shown in red." error={err('minimum_balance_pounds')}>
            <input className="crm-input" inputMode="decimal" disabled={ro} value={String(form.minimum_balance_pounds)} onChange={(e) => set('minimum_balance_pounds', e.target.value)} />
          </Field>
          <Field label="Customers pay late by (days)" hint="Default for customers with no payment history, 0 to 60." error={err('default_days_late')}>
            <input className="crm-input" inputMode="numeric" disabled={ro} value={String(form.default_days_late)} onChange={(e) => set('default_days_late', e.target.value)} />
          </Field>
          <Field label="Overdue invoices are expected in" error={err('overdue_in')}>
            <select className="crm-input" disabled={ro} value={form.overdue_in} onChange={(e) => set('overdue_in', e.target.value)}>
              <option value="week1">Week 1 of the forecast</option>
              <option value="week2">Week 2 of the forecast</option>
            </select>
          </Field>
          <Field label="Data counts as out of date after (hours)" hint="Tiles older than this turn amber." error={err('freshness_hours')}>
            <input className="crm-input" inputMode="numeric" disabled={ro} value={String(form.freshness_hours)} onChange={(e) => set('freshness_hours', e.target.value)} />
          </Field>
          <Field label="CIS payment day (each month)" hint="Day of the month CIS is paid to HMRC, 1 to 28." error={err('cis_payment_day')}>
            <input className="crm-input" inputMode="numeric" disabled={ro} value={String(form.cis_payment_day)} onChange={(e) => set('cis_payment_day', e.target.value)} />
          </Field>
        </div>
      </section>

      <section className="fn-card" aria-labelledby="fs-warn">
        <h2 id="fs-warn">Warnings</h2>
        <div className="fs-grid">
          <Field label="Cost overrun threshold (%)" hint="Red when actual + committed cost is over the quoted cost by more than this." error={err('overrun_pct')}>
            <input className="crm-input" inputMode="decimal" disabled={ro} value={String(form.overrun_pct)} onChange={(e) => set('overrun_pct', e.target.value)} />
          </Field>
          <Field label="Amber band (percentage points)" hint="Amber when within this many points of a threshold." error={err('amber_points')}>
            <input className="crm-input" inputMode="decimal" disabled={ro} value={String(form.amber_points)} onChange={(e) => set('amber_points', e.target.value)} />
          </Field>
          <Field label="One customer’s share of debtors (%)" hint="Warn when one customer owes more than this share." error={err('concentration_pct')}>
            <input className="crm-input" inputMode="decimal" disabled={ro} value={String(form.concentration_pct)} onChange={(e) => set('concentration_pct', e.target.value)} />
          </Field>
        </div>
        <h3 className="fs-h3">Target gross margin by technology (%)</h3>
        {err('target_margin_pct') && <p className="fs-err" role="alert">{err('target_margin_pct')}</p>}
        <div className="fs-grid fs-grid--tight">
          {TECHS.map((t) => (
            <Field key={t} label={t}>
              <input className="crm-input" inputMode="decimal" disabled={ro} value={String(form.target_margin_pct[t] ?? '')} onChange={(e) => setIn('target_margin_pct', t, e.target.value)} />
            </Field>
          ))}
        </div>
      </section>

      <section className="fn-card" aria-labelledby="fs-pipe">
        <h2 id="fs-pipe">Win probability by pipeline stage (%)</h2>
        {err('win_probability') && <p className="fs-err" role="alert">{err('win_probability')}</p>}
        <div className="fs-grid fs-grid--tight">
          {PROBABILITY_STAGES.map((s) => (
            <Field key={s} label={STAGE_LABEL[s]}>
              <input className="crm-input" inputMode="numeric" disabled={ro} value={String(form.win_probability[s] ?? '')} onChange={(e) => setIn('win_probability', s, e.target.value)} />
            </Field>
          ))}
        </div>
        <p className="fn-small">Weighted pipeline = quote value × this chance. Leads and survey bookings carry no value.</p>
      </section>

      <section className="fn-card" aria-labelledby="fs-rec">
        <h2 id="fs-rec">Recurring costs</h2>
        <p className="fn-small fs-intro">Costs the cash forecast cannot see as QuickBooks bills yet: payroll, rent, finance repayments, subscriptions, insurance.</p>
        {err('recurring') && <p className="fs-err" role="alert">{err('recurring')}</p>}
        {form.recurring.length === 0 ? (
          <p className="fn-empty">None yet.</p>
        ) : (
          <div className="fs-rows">
            {form.recurring.map((r: RecurringForm, i) => (
              <fieldset key={i} className="fs-row" disabled={ro}>
                <legend className="fs-sr">Recurring cost {i + 1}</legend>
                <Field label="Name"><input className="crm-input" value={r.name} onChange={(e) => setRow('recurring', i, { name: e.target.value })} /></Field>
                <Field label="Amount (£)"><input className="crm-input" inputMode="decimal" value={String(r.amount_pounds)} onChange={(e) => setRow('recurring', i, { amount_pounds: e.target.value })} /></Field>
                <Field label="How often">
                  <select className="crm-input" value={r.frequency} onChange={(e) => setRow('recurring', i, { frequency: e.target.value })}>
                    {FREQUENCIES.map((f) => <option key={f} value={f}>{FREQ_LABEL[f]}</option>)}
                  </select>
                </Field>
                <Field label="Next date"><input className="crm-input" type="date" value={r.next_date} onChange={(e) => setRow('recurring', i, { next_date: e.target.value })} /></Field>
                <Field label="Category"><input className="crm-input" list="fs-cats" value={r.category ?? ''} onChange={(e) => setRow('recurring', i, { category: e.target.value })} /></Field>
                {canEdit && <button type="button" className="crm-btn crm-btn--ghost crm-btn--small fs-remove" onClick={() => removeRow('recurring', i)}>Remove</button>}
              </fieldset>
            ))}
          </div>
        )}
        <datalist id="fs-cats">{CATEGORY_SUGGESTIONS.map((c) => <option key={c} value={c} />)}</datalist>
        {canEdit && (
          <button type="button" className="crm-btn crm-btn--ghost crm-btn--small" disabled={ro || form.recurring.length >= MAX_RECURRING} onClick={() => set('recurring', [...form.recurring, { name: '', amount_pounds: '', frequency: 'monthly', next_date: '', category: '' }])}>
            Add a recurring cost
          </button>
        )}
      </section>

      <section className="fn-card" aria-labelledby="fs-vat">
        <h2 id="fs-vat">VAT payments <span className="fs-tag">Estimates</span></h2>
        <p className="fn-small fs-intro">Expected VAT payments to HMRC for the cash forecast. These are estimates typed in here, not figures from QuickBooks: check them with your accountant.</p>
        {err('vat_payments') && <p className="fs-err" role="alert">{err('vat_payments')}</p>}
        {form.vat_payments.length === 0 ? (
          <p className="fn-empty">None yet.</p>
        ) : (
          <div className="fs-rows">
            {form.vat_payments.map((v: VatForm, i) => (
              <fieldset key={i} className="fs-row fs-row--vat" disabled={ro}>
                <legend className="fs-sr">VAT payment {i + 1}</legend>
                <Field label="Name"><input className="crm-input" placeholder="e.g. VAT quarter to 30 Nov" value={v.name} onChange={(e) => setRow('vat_payments', i, { name: e.target.value })} /></Field>
                <Field label="Estimated amount (£)"><input className="crm-input" inputMode="decimal" value={String(v.amount_pounds)} onChange={(e) => setRow('vat_payments', i, { amount_pounds: e.target.value })} /></Field>
                <Field label="Payment date"><input className="crm-input" type="date" value={v.date} onChange={(e) => setRow('vat_payments', i, { date: e.target.value })} /></Field>
                {canEdit && <button type="button" className="crm-btn crm-btn--ghost crm-btn--small fs-remove" onClick={() => removeRow('vat_payments', i)}>Remove</button>}
              </fieldset>
            ))}
          </div>
        )}
        {canEdit && (
          <button type="button" className="crm-btn crm-btn--ghost crm-btn--small" disabled={ro || form.vat_payments.length >= MAX_VAT_PAYMENTS} onClick={() => set('vat_payments', [...form.vat_payments, { name: '', amount_pounds: '', date: '' }])}>
            Add a VAT payment
          </button>
        )}
      </section>

      {canEdit && (
        <div className="fs-bar" role="group" aria-label="Save">
          <button type="button" className="crm-btn crm-btn--solar" disabled={busy || !dirty} onClick={save}>
            {busy ? 'Saving…' : 'Save settings'}
          </button>
          <button type="button" className="crm-btn crm-btn--ghost" disabled={busy || !dirty} onClick={() => { setForm(saved); setErrors({}); setMsg(null); }}>
            Undo changes
          </button>
          {dirty && !busy && <span className="fs-dirty">Unsaved changes</span>}
          {msg && <span className={`fs-msg is-${msg.tone}`} role={msg.tone === 'bad' ? 'alert' : 'status'}>{msg.text}</span>}
        </div>
      )}
    </form>
  );
}
