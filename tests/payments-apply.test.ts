import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => { throw new Error('no database in tests'); } }));
vi.mock('@/lib/crm/server', () => ({ logActivity: async () => undefined }));
vi.mock('@/lib/notify', () => ({ notify: async () => undefined }));
vi.mock('@/lib/qbo/store', () => ({ logSync: async () => undefined }));

import { applyQboToInvoices, invoiceScope, manualCandidates, methodFrom, planApplication, readPayment, type ApplyDeps, type ApplyInput, type ApplySummary, type HapInvoice, type HapPayment, type Plan, type QboDoc, type WriteResult } from '@/lib/qbo/payments-apply';
import type { DocRow } from '@/lib/qbo/docs';

// ---- fixtures: money in pence in HAP, decimal pounds in QuickBooks' own JSON ----
const hapInv = (over: Partial<HapInvoice> = {}): HapInvoice => ({ id: 'inv-1', project_id: 'p1', kind: 'final', status: 'sent', gross_pence: 120000, paid_pence: 0, qbo_invoice_id: '130', qbo_doc_number: '1001', paid_at: null, ...over });
const qboInv = (id: string, total: number, balance: number, active = true): QboDoc => ({ qbo_id: id, total_pence: total, balance_pence: balance, active, txn_date: '2026-11-01', doc: { Id: id } });
const pay = (id: string, date: string, lines: { inv: string; amount: number; type?: string }[], over: Record<string, unknown> = {}, active = true): QboDoc => {
  const total = lines.reduce((s, l) => s + l.amount, 0) + Number(over.UnappliedAmt ?? 0);
  return { qbo_id: id, total_pence: Math.round(total * 100), balance_pence: Math.round(Number(over.UnappliedAmt ?? 0) * 100), active, txn_date: date, doc: { Id: id, TxnDate: date, TotalAmt: total, Line: lines.map((l) => ({ Amount: l.amount, LinkedTxn: [{ TxnId: l.inv, TxnType: l.type ?? 'Invoice' }] })), ...over } };
};
const manual = (over: Partial<HapPayment> = {}): HapPayment => ({ id: 'm1', project_id: 'p1', kind: 'final', amount_pence: 120000, paid_on: '2026-11-30', method: 'bank_transfer', reference: null, invoice_id: null, qbo_payment_id: null, source: 'hap', ...over });
const input = (over: Partial<ApplyInput> = {}): ApplyInput => ({
  invoices: [hapInv()],
  qboInvoices: { '130': qboInv('130', 120000, 0) },
  payments: [pay('77', '2026-11-30', [{ inv: '130', amount: 1200 }], { PaymentRefNum: 'HX-0198PV 1001' })],
  hapPayments: [],
  projects: { p1: { id: 'p1', deposit_paid_at: null, deposit_ref: null } },
  now: '2026-12-01T09:00:00.000Z',
  ...over,
});

describe('reading a QuickBooks payment', () => {
  it('sums the amount applied to each invoice and reads method, reference and unapplied money', () => {
    const r = readPayment(pay('77', '2026-11-30', [{ inv: '130', amount: 500.5 }, { inv: '131', amount: 99.99 }, { inv: '130', amount: 0.5 }], { PaymentRefNum: 'ABC', PaymentMethodRef: { value: '3', name: 'Visa' }, UnappliedAmt: 10 }));
    expect(r.allocations).toEqual([{ invoiceQboId: '130', pence: 50100 }, { invoiceQboId: '131', pence: 9999 }]);
    expect(r).toMatchObject({ id: '77', date: '2026-11-30', reference: 'ABC', method: 'card', unapplied: 1000, blocked: null });
  });
  it('payment methods: bank transfer unless QuickBooks says otherwise', () => {
    expect(methodFrom(null)).toBe('bank_transfer');
    expect(methodFrom('Mastercard')).toBe('card');
    expect(methodFrom('BACS')).toBe('bank_transfer');
    expect(methodFrom('Cash')).toBe('other');
    expect(methodFrom('Cheque')).toBe('other');
  });
  it('a payment that also applies a credit note is held for a person, and the credit amount is read', () => {
    const r = readPayment(pay('77', '2026-11-30', [{ inv: '130', amount: 100 }, { inv: '9', amount: 20, type: 'CreditMemo' }]));
    expect(r.blocked).toBe('credit_applied');
    expect(r.credit).toBe(2000);
    expect(readPayment(pay('77', '2026-11-30', [{ inv: '130', amount: 100 }])).credit).toBe(0);
  });
});

describe('applying QuickBooks to HAP invoices', () => {
  it('exact payment: invoice paid (paid = QuickBooks total − balance), paid_at = the payment date, one HAP payment row', () => {
    const p = planApplication(input());
    expect(p.invoiceUpdates).toEqual([{ id: 'inv-1', status: 'paid', paid_pence: 120000, paid_at: '2026-11-30T12:00:00.000Z', was: { status: 'sent', paid_pence: 0 } }]);
    expect(p.inserts).toEqual([{ project_id: 'p1', invoice_id: 'inv-1', qbo_payment_id: '77', kind: 'final', amount_pence: 120000, paid_on: '2026-11-30', method: 'bank_transfer', reference: 'HX-0198PV 1001', source: 'quickbooks' }]);
    expect(p.links).toEqual([]);
    expect(p.review).toEqual([]);
  });

  it('runs again with nothing new: no changes and no second row (never duplicated)', () => {
    const again = planApplication(input({
      invoices: [hapInv({ status: 'paid', paid_pence: 120000, paid_at: '2026-11-30T12:00:00.000Z' })],
      hapPayments: [manual({ id: 'q1', invoice_id: 'inv-1', qbo_payment_id: '77', source: 'quickbooks', reference: 'HX-0198PV 1001' })],
    }));
    expect(again.invoiceUpdates).toEqual([]);
    expect(again.inserts).toEqual([]);
    expect(again.updates).toEqual([]);
  });

  it('part payment: part_paid with the amount QuickBooks shows, no paid_at', () => {
    const p = planApplication(input({ qboInvoices: { '130': qboInv('130', 120000, 70000) }, payments: [pay('77', '2026-11-30', [{ inv: '130', amount: 500 }])] }));
    expect(p.invoiceUpdates[0]).toMatchObject({ status: 'part_paid', paid_pence: 50000, paid_at: null });
    expect(p.inserts[0]).toMatchObject({ amount_pence: 50000, reference: null });
  });

  it('QuickBooks is the source of truth for money: its total and balance are used, not HAP’s gross', () => {
    const p = planApplication(input({ invoices: [hapInv({ gross_pence: 120001 })], qboInvoices: { '130': qboInv('130', 120000, 0) } }));
    expect(p.invoiceUpdates[0]).toMatchObject({ status: 'paid', paid_pence: 120000 });
  });

  it('overpayment: the invoice is paid, the HAP row is what was applied, the extra is reported only', () => {
    const p = planApplication(input({ payments: [pay('77', '2026-11-30', [{ inv: '130', amount: 1200 }], { UnappliedAmt: 50 })] }));
    expect(p.invoiceUpdates[0]).toMatchObject({ status: 'paid', paid_pence: 120000 });
    expect(p.inserts[0].amount_pence).toBe(120000);
    expect(p.unapplied).toEqual([{ qbo_payment_id: '77', pence: 5000 }]);
  });

  it('one payment across several invoices: one row per invoice, each with its own amount and kind', () => {
    const p = planApplication(input({
      invoices: [hapInv({ id: 'dep', kind: 'deposit', qbo_invoice_id: '120', gross_pence: 30000 }), hapInv({ id: 'stg', kind: 'stage', qbo_invoice_id: '121', gross_pence: 60000 })],
      qboInvoices: { '120': qboInv('120', 30000, 0), '121': qboInv('121', 60000, 10000) },
      payments: [pay('80', '2026-11-29', [{ inv: '120', amount: 300 }, { inv: '121', amount: 500 }], { PaymentRefNum: 'HX-0198' })],
      projects: { p1: { id: 'p1', deposit_paid_at: '2026-10-01T10:00:00Z', deposit_ref: 'pi_123' } },
    }));
    expect(p.invoiceUpdates.map((u) => `${u.id}:${u.status}:${u.paid_pence}`)).toEqual(['dep:paid:30000', 'stg:part_paid:50000']);
    expect(p.inserts.map((i) => `${i.invoice_id}:${i.kind}:${i.amount_pence}:${i.qbo_payment_id}`)).toEqual(['dep:deposit:30000:80', 'stg:stage:50000:80']);
    expect(p.deposits).toEqual([]); // already marked paid (by card): never changed
  });

  it('a payment already typed into HAP by hand (same amount, date and reference) is linked, not duplicated', () => {
    const p = planApplication(input({ hapPayments: [manual({ reference: 'hx-0198pv-1001' })] }));
    expect(p.inserts).toEqual([]);
    expect(p.links).toEqual([{ id: 'm1', invoice_id: 'inv-1', qbo_payment_id: '77' }]);
  });

  it('a manual payment with no reference still matches on amount and date; a different reference does not', () => {
    expect(planApplication(input({ hapPayments: [manual({ reference: null })] })).links).toHaveLength(1);
    const p = planApplication(input({ hapPayments: [manual({ reference: 'SOMETHING ELSE' })] }));
    expect(p.links).toEqual([]);
    expect(p.inserts).toHaveLength(1);
  });

  it('a manual payment of a different amount or date, or on another project, is not matched', () => {
    for (const m of [manual({ amount_pence: 119999 }), manual({ paid_on: '2026-11-29' }), manual({ project_id: 'p2' }), manual({ invoice_id: 'other-invoice' })]) {
      const p = planApplication(input({ hapPayments: [m] }));
      expect(p.links).toEqual([]);
      expect(p.inserts).toHaveLength(1);
    }
  });

  it('ambiguous: two manual payments could be it, so nothing is written and a person chooses', () => {
    const p = planApplication(input({ hapPayments: [manual({ id: 'm1' }), manual({ id: 'm2' })] }));
    expect(p.inserts).toEqual([]);
    expect(p.links).toEqual([]);
    expect(p.review).toEqual([expect.objectContaining({ code: 'ambiguous_manual_match', qbo_payment_id: '77', invoice_id: 'inv-1', candidates: ['m1', 'm2'] })]);
    expect(p.invoiceUpdates[0]).toMatchObject({ status: 'paid' }); // the invoice status still follows QuickBooks
  });

  it('two QuickBooks payments never claim the same manual payment', () => {
    const p = planApplication(input({
      invoices: [hapInv({ id: 'a', qbo_invoice_id: '1' }), hapInv({ id: 'b', qbo_invoice_id: '2' })],
      qboInvoices: { '1': qboInv('1', 120000, 0), '2': qboInv('2', 120000, 0) },
      payments: [pay('p1', '2026-11-30', [{ inv: '1', amount: 1200 }]), pay('p2', '2026-11-30', [{ inv: '2', amount: 1200 }])],
      hapPayments: [manual()],
    }));
    expect(p.links).toHaveLength(1);
    expect(p.inserts).toHaveLength(1);
  });

  it('one payment across several invoices recorded by hand as one amount: held for a person', () => {
    const p = planApplication(input({
      invoices: [hapInv({ id: 'a', qbo_invoice_id: '1', kind: 'stage' }), hapInv({ id: 'b', qbo_invoice_id: '2', kind: 'stage' })],
      qboInvoices: { '1': qboInv('1', 30000, 0), '2': qboInv('2', 50000, 0) },
      payments: [pay('80', '2026-11-30', [{ inv: '1', amount: 300 }, { inv: '2', amount: 500 }])],
      hapPayments: [manual({ amount_pence: 80000 })],
    }));
    expect(p.inserts).toEqual([]);
    expect(p.review[0]).toMatchObject({ code: 'manual_covers_several', candidates: ['m1'] });
  });

  it('a payment changed in QuickBooks updates the row it already made', () => {
    const p = planApplication(input({
      qboInvoices: { '130': qboInv('130', 120000, 20000) },
      payments: [pay('77', '2026-12-01', [{ inv: '130', amount: 1000 }])],
      hapPayments: [manual({ id: 'q1', invoice_id: 'inv-1', qbo_payment_id: '77', source: 'quickbooks' })],
    }));
    expect(p.updates).toEqual([{ id: 'q1', amount_pence: 100000, paid_on: '2026-12-01' }]);
    expect(p.inserts).toEqual([]);
  });

  it('a deleted QuickBooks payment: the invoice follows QuickBooks back to sent, the HAP row is kept and reported', () => {
    const p = planApplication(input({
      invoices: [hapInv({ status: 'paid', paid_pence: 120000, paid_at: '2026-11-30T12:00:00.000Z' })],
      qboInvoices: { '130': qboInv('130', 120000, 120000) },
      payments: [pay('77', '2026-11-30', [{ inv: '130', amount: 1200 }], {}, false)],
      hapPayments: [manual({ id: 'q1', invoice_id: 'inv-1', qbo_payment_id: '77', source: 'quickbooks' })],
    }));
    expect(p.invoiceUpdates[0]).toMatchObject({ status: 'sent', paid_pence: 0, paid_at: null });
    expect(p.inserts).toEqual([]);
    expect(p.review).toEqual([expect.objectContaining({ code: 'payment_deleted_in_quickbooks', qbo_payment_id: '77' })]);
  });

  it('a payment moved in QuickBooks to another invoice: the new row is made and the old row is reported, not counted silently', () => {
    const p = planApplication(input({
      invoices: [hapInv({ id: 'A', qbo_invoice_id: '1', status: 'paid', paid_pence: 100000, paid_at: '2026-11-30T12:00:00.000Z', gross_pence: 100000 }), hapInv({ id: 'B', qbo_invoice_id: '2', gross_pence: 100000 })],
      qboInvoices: { '1': qboInv('1', 100000, 100000), '2': qboInv('2', 100000, 0) },
      payments: [pay('77', '2026-11-30', [{ inv: '2', amount: 1000 }])],
      hapPayments: [manual({ id: 'q1', invoice_id: 'A', qbo_payment_id: '77', amount_pence: 100000, source: 'quickbooks' })],
    }));
    expect(p.inserts.map((i) => `${i.invoice_id}:${i.amount_pence}`)).toEqual(['B:100000']);
    expect(p.review).toEqual([expect.objectContaining({ code: 'allocation_removed', qbo_payment_id: '77', invoice_id: 'A', candidates: ['q1'] })]);
    expect(p.invoiceUpdates.find((u) => u.id === 'A')).toMatchObject({ status: 'sent', paid_pence: 0 });
  });
  it('a payment left unapplied in QuickBooks: its old HAP row is reported', () => {
    const p = planApplication(input({
      invoices: [hapInv({ status: 'paid', paid_pence: 120000, paid_at: '2026-11-30T12:00:00.000Z' })],
      qboInvoices: { '130': qboInv('130', 120000, 120000) },
      payments: [pay('77', '2026-11-30', [], { UnappliedAmt: 1200 })],
      hapPayments: [manual({ id: 'q1', invoice_id: 'inv-1', qbo_payment_id: '77', source: 'quickbooks' })],
    }));
    expect(p.review).toEqual([expect.objectContaining({ code: 'allocation_removed', invoice_id: 'inv-1', candidates: ['q1'] })]);
    expect(p.inserts).toEqual([]);
  });
  it('a payment still on the same invoice raises no allocation report', () => {
    const p = planApplication(input({ hapPayments: [manual({ id: 'q1', invoice_id: 'inv-1', qbo_payment_id: '77', source: 'quickbooks' })] }));
    expect(p.review).toEqual([]);
  });

  it('drafts and voids are never touched, and get no payment rows', () => {
    for (const status of ['draft', 'void'] as const) {
      const p = planApplication(input({ invoices: [hapInv({ status })] }));
      expect(p.invoiceUpdates).toEqual([]);
      expect(p.inserts).toEqual([]);
      expect(p.links).toEqual([]);
    }
  });

  it('credit notes and invoices not yet synced are skipped', () => {
    expect(planApplication(input({ invoices: [hapInv({ kind: 'credit_note' })] })).invoiceUpdates).toEqual([]);
    expect(planApplication(input({ qboInvoices: {} })).invoiceUpdates).toEqual([]);
  });

  it('an invoice voided in QuickBooks but not in HAP is reported, not changed', () => {
    const p = planApplication(input({ qboInvoices: { '130': qboInv('130', 0, 0, false) } }));
    expect(p.invoiceUpdates).toEqual([]);
    expect(p.review[0]).toMatchObject({ code: 'voided_in_quickbooks', invoice_id: 'inv-1' });
  });

  it('a payment with a credit note applied: status still follows QuickBooks, but no rows are made', () => {
    const p = planApplication(input({ payments: [pay('77', '2026-11-30', [{ inv: '130', amount: 1200 }, { inv: '9', amount: 100, type: 'CreditMemo' }])] }));
    expect(p.invoiceUpdates[0]).toMatchObject({ status: 'paid' });
    expect(p.inserts).toEqual([]);
    expect(p.review[0]).toMatchObject({ code: 'credit_applied' });
  });
});

describe('deposit paid', () => {
  const deposit = (project: { deposit_paid_at: string | null; deposit_ref: string | null }, balance = 0) =>
    planApplication(input({
      invoices: [hapInv({ kind: 'deposit', gross_pence: 30000 })],
      qboInvoices: { '130': qboInv('130', 30000, balance) },
      payments: [pay('77', '2026-11-30', [{ inv: '130', amount: (30000 - balance) / 100 }], { PaymentRefNum: 'HX-0198 DEP' })],
      projects: { p1: { id: 'p1', ...project } },
    }));

  it('a paid deposit invoice sets the project’s deposit paid date and reference when they are empty', () => {
    expect(deposit({ deposit_paid_at: null, deposit_ref: null }).deposits).toEqual([{ project_id: 'p1', invoice_id: 'inv-1', deposit_paid_at: '2026-11-30T12:00:00.000Z', deposit_ref: 'HX-0198 DEP', amount_pence: 30000 }]);
  });
  it('an existing reference is kept', () => {
    expect(deposit({ deposit_paid_at: null, deposit_ref: 'typed by hand' }).deposits[0].deposit_ref).toBeNull();
  });
  it('a deposit already marked paid is not changed', () => {
    expect(deposit({ deposit_paid_at: '2026-11-01T10:00:00Z', deposit_ref: null }).deposits).toEqual([]);
  });
  it('a part-paid deposit does not mark the deposit paid', () => {
    expect(deposit({ deposit_paid_at: null, deposit_ref: null }, 10000).deposits).toEqual([]);
  });
  it('a deposit cleared by a credit note (zero-amount payment: one line to the invoice, one to the credit note) is not marked paid', () => {
    const p = planApplication(input({
      invoices: [hapInv({ kind: 'deposit', gross_pence: 30000 })],
      qboInvoices: { '130': qboInv('130', 30000, 0) },
      payments: [pay('90', '2026-11-30', [{ inv: '130', amount: 300 }, { inv: 'CM5', amount: 300, type: 'CreditMemo' }], { TotalAmt: 0 })],
    }));
    expect(p.deposits).toEqual([]);
    expect(p.inserts).toEqual([]);
    expect(p.review.map((r) => r.code).sort()).toEqual(['credit_applied', 'deposit_settled_by_credit']);
    expect(p.review.find((r) => r.code === 'deposit_settled_by_credit')).toMatchObject({ invoice_id: 'inv-1', qbo_payment_id: '90' });
  });
  it('a deposit paid in cash after a separate credit-note payment is still held for a person', () => {
    const p = planApplication(input({
      invoices: [hapInv({ kind: 'deposit', gross_pence: 30000 })],
      qboInvoices: { '130': qboInv('130', 30000, 0) },
      payments: [pay('90', '2026-11-29', [{ inv: '130', amount: 100 }, { inv: 'CM5', amount: 100, type: 'CreditMemo' }]), pay('91', '2026-11-30', [{ inv: '130', amount: 200 }])],
    }));
    expect(p.deposits).toEqual([]);
    expect(p.review.some((r) => r.code === 'deposit_settled_by_credit')).toBe(true);
  });
  it('a stage invoice paid does not touch the deposit', () => {
    const p = planApplication(input({ invoices: [hapInv({ kind: 'stage' })] }));
    expect(p.deposits).toEqual([]);
  });
});

describe('manual candidates', () => {
  it('ignores rows already linked to a QuickBooks payment', () => {
    expect(manualCandidates([manual({ qbo_payment_id: 'x' })], 'p1', 'inv-1', 120000, '2026-11-30', null, new Set())).toEqual([]);
  });
});

describe('applyQboToInvoices', () => {
  const docRow = (entity: 'Invoice' | 'Payment' | 'Customer', d: QboDoc): DocRow => ({ entity, doc_number: null, due_date: null, tax_pence: null, party_id: null, party_name: null, sync_token: null, ...d });

  function deps(loaded: Omit<ApplyInput, 'now'>, writeResult?: (plan: Plan) => WriteResult) {
    const scopes: (string[] | null)[] = [];
    const paymentScopes: string[][] = [];
    const logs: ApplySummary[] = [];
    const plans: unknown[] = [];
    const after: string[] = [];
    const d: ApplyDeps = {
      load: async (scope, pays) => { scopes.push(scope); paymentScopes.push(pays); return loaded; },
      write: async (plan) => {
        plans.push(plan);
        return writeResult ? writeResult(plan) : { invoicesUpdated: plan.invoiceUpdates.map((u) => u.id), inserted: plan.inserts.length, linked: plan.links.length, updated: plan.updates.length, depositsMarked: plan.deposits, failed: 0 };
      },
      afterDepositPaid: async (x) => { after.push(x.project_id); },
      log: async (s) => { logs.push(s); },
      now: () => new Date('2026-12-01T09:00:00Z'),
    };
    return { d, scopes, paymentScopes, plans, after, logs };
  }

  it('with changed records: looks only at the invoices they touch, and uses the fresh copies', async () => {
    const { now: _now, ...base } = input({ qboInvoices: { '130': qboInv('130', 120000, 120000) }, payments: [] });
    void _now;
    const f = deps(base);
    const fresh = [docRow('Invoice', qboInv('130', 120000, 0)), docRow('Payment', pay('77', '2026-11-30', [{ inv: '130', amount: 1200 }])), docRow('Customer', qboInv('5', 0, 0))];
    const s = await applyQboToInvoices(fresh, f.d);
    expect(f.scopes).toEqual([['130']]);
    expect(s).toMatchObject({ invoicesUpdated: 1, nowPaid: 1, paymentsInserted: 1, review: [] });
  });

  it('the summary counts what was actually written: failed writes are counted, not reported as done', async () => {
    const { now: _now, ...base } = input({ hapPayments: [manual()] });
    void _now;
    const f = deps(base, () => ({ invoicesUpdated: [], inserted: 0, linked: 0, updated: 0, depositsMarked: [], failed: 2 }));
    const s = await applyQboToInvoices(undefined, f.d);
    expect((f.plans[0] as Plan).links).toHaveLength(1);
    expect(s).toMatchObject({ invoicesUpdated: 0, nowPaid: 0, paymentsLinked: 0, paymentsInserted: 0, writesFailed: 2 });
    expect(f.logs[0].writesFailed).toBe(2);
  });

  it('a changed payment that now pays no HAP invoice is still looked at (its old rows are found by payment id)', async () => {
    const { now: _now, ...base } = input({
      invoices: [hapInv({ status: 'paid', paid_pence: 120000, paid_at: '2026-11-30T12:00:00.000Z' })],
      qboInvoices: { '130': qboInv('130', 120000, 120000) },
      payments: [],
      hapPayments: [manual({ id: 'q1', invoice_id: 'inv-1', qbo_payment_id: '77', source: 'quickbooks' })],
    });
    void _now;
    const f = deps(base);
    const s = await applyQboToInvoices([docRow('Payment', pay('77', '2026-11-30', [{ inv: '999', amount: 1200 }]))], f.d);
    expect(f.scopes).toEqual([['999']]);
    expect(f.paymentScopes).toEqual([['77']]);
    expect(s.review).toEqual([expect.objectContaining({ code: 'allocation_removed', candidates: ['q1'] })]);
  });

  it('only customers changed: nothing is loaded', async () => {
    const { now: _now, ...base } = input();
    void _now;
    const f = deps(base);
    await applyQboToInvoices([docRow('Customer', qboInv('5', 0, 0))], f.d);
    expect(f.scopes).toEqual([]);
  });

  it('without records: every pushed invoice, and the deposit-paid follow-up runs for each deposit marked', async () => {
    const { now: _now, ...base } = input({ invoices: [hapInv({ kind: 'deposit' })] });
    void _now;
    const f = deps(base);
    const s = await applyQboToInvoices(undefined, f.d);
    expect(f.scopes).toEqual([null]);
    expect(s.depositsMarked).toBe(1);
    expect(f.after).toEqual(['p1']);
  });

  it('invoice scope reads payments’ linked invoices', () => {
    expect(invoiceScope([docRow('Payment', pay('1', '2026-11-30', [{ inv: '7', amount: 1 }, { inv: '8', amount: 1 }])), docRow('Invoice', qboInv('9', 1, 0))]).sort()).toEqual(['7', '8', '9']);
  });
});
