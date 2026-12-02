import { describe, expect, it } from 'vitest';
import { appliedCredit, byRate, childCustomerIds, customerCard, daysBetween, overdueDaysOf, owedOn, parsePoundsInput, pushPlan, qboDocUrl, summarise, toPanelInvoice, type CardDoc } from '@/lib/finance/project-finance';
import { qboLink } from '@/lib/finance/format';
import { iline, row } from './invoices-fixtures';

const TODAY = '2026-12-02';
const link = (id: string) => qboLink('Invoice', id, 'sandbox');

// £1,000 net at 20%: £1,200 gross.
const deposit = row({ id: 'd', kind: 'deposit', status: 'paid', paid_pence: 120000, due_date: '2026-11-01', lines: [iline('a', 100000, 20)] });
// £5,000 net at 5% (£5,250), £2,000 paid, due 10 days ago.
const stage = row({ id: 's', kind: 'stage', status: 'part_paid', paid_pence: 200000, due_date: '2026-11-22', lines: [iline('b', 500000, 5)] });
// £1,000 + VAT, sent, due in the future.
const final = row({ id: 'f', kind: 'final', status: 'sent', due_date: '2026-12-20', lines: [iline('c', 100000, 20)] });

describe('summarise: the project panel headline', () => {
  it('counts invoices in QuickBooks only, and works out invoiced, paid, outstanding and overdue', () => {
    const draft = row({ id: 'x', kind: 'final', status: 'draft', lines: [iline('z', 10000, 20)] });
    const voided = row({ id: 'v', kind: 'stage', status: 'void', due_date: '2026-10-01', lines: [iline('y', 99900, 20)] });
    const s = summarise([deposit, stage, final, draft, voided], TODAY);
    expect(s.invoiced_pence).toBe(120000 + 525000 + 120000);
    expect(s.paid_pence).toBe(320000);
    expect(s.outstanding_pence).toBe(765000 - 320000);
    expect(s.overdue_days).toBe(10);
    expect(s.overdue_pence).toBe(325000);
    expect(s.drafts).toEqual({ count: 1, gross_pence: 12000 });
    expect(s.in_credit_pence).toBe(0);
  });

  it('an unapplied credit note reduces what was invoiced; overpaid shows as in credit, never a negative balance', () => {
    const credit = row({ id: 'cn', kind: 'credit_note', status: 'pushed', credit_for: 'd', lines: [iline('k', 50000, 20)] });
    const s = summarise([deposit, credit], TODAY);
    expect(s.invoiced_pence).toBe(120000 - 60000);
    expect(s.outstanding_pence).toBe(0);
    expect(s.in_credit_pence).toBe(60000);
    expect(s.overdue_days).toBe(0);
  });

  it('a credit note applied in QuickBooks to an unpaid invoice is not also counted as money received', () => {
    // £1,000 final (£1,200 gross), unpaid; a £200 (£240 gross) credit note applied in QuickBooks. The sync sets paid_pence to
    // total − balance = 24000 on the invoice; the CreditMemo's open balance is 0.
    const inv = row({ id: 'f2', kind: 'final', status: 'part_paid', paid_pence: 24000, qbo_invoice_id: 'I1', due_date: '2026-12-20', lines: [iline('c', 100000, 20)] });
    const cn = row({ id: 'cn2', kind: 'credit_note', status: 'pushed', credit_for: 'f2', qbo_invoice_id: 'CM1', lines: [iline('k', 20000, 20)] });
    const applied = new Map([['CM1', 0]]);
    expect(summarise([inv, cn], TODAY, applied)).toMatchObject({ invoiced_pence: 96000, paid_pence: 0, outstanding_pence: 96000, in_credit_pence: 0 });
    // The customer then pays the rest (£960): the invoice's balance is 0 and paid_pence is its whole total. Square, not in credit.
    expect(summarise([{ ...inv, status: 'paid', paid_pence: 120000 }, cn], TODAY, applied)).toMatchObject({ invoiced_pence: 96000, paid_pence: 96000, outstanding_pence: 0, in_credit_pence: 0 });
    // Half applied (CreditMemo balance £120): only the applied half comes off what was received.
    expect(summarise([{ ...inv, paid_pence: 12000 }, cn], TODAY, new Map([['CM1', 12000]]))).toMatchObject({ paid_pence: 0, outstanding_pence: 96000, in_credit_pence: 0 });
    // Not synced yet: nothing applied.
    expect(summarise([{ ...inv, paid_pence: 0, status: 'sent' }, cn], TODAY)).toMatchObject({ paid_pence: 0, outstanding_pence: 96000 });
    expect(appliedCredit(cn, new Map([['CM1', 99999999]]))).toBe(0);
    expect(appliedCredit(cn, new Map([['CM1', -5]]))).toBe(24000);
  });

  it('counts totals mismatches, and nothing at all for an empty project', () => {
    expect(summarise([{ ...final, totals_mismatch: true }], TODAY).mismatches).toBe(1);
    expect(summarise([], TODAY)).toMatchObject({ invoiced_pence: 0, paid_pence: 0, outstanding_pence: 0, overdue_days: 0, drafts: { count: 0, gross_pence: 0 } });
  });
});

describe('one invoice', () => {
  it('owed and overdue days: only live charges with money owing', () => {
    expect(owedOn(stage)).toBe(325000);
    expect(owedOn(deposit)).toBe(0);
    expect(owedOn({ ...stage, status: 'draft' })).toBe(0);
    expect(owedOn({ ...stage, kind: 'credit_note' })).toBe(0);
    expect(overdueDaysOf(stage, TODAY)).toBe(10);
    expect(overdueDaysOf(final, TODAY)).toBe(0);
    expect(overdueDaysOf({ ...stage, due_date: null }, TODAY)).toBe(0);
    expect(daysBetween('2026-10-25', '2026-10-26')).toBe(1); // across the clocks going back
  });

  it('status and kind in words, the QuickBooks number and link, and the HAP / QuickBooks figures side by side', () => {
    const p = toPanelInvoice({ ...stage, qbo_invoice_id: '145', qbo_doc_number: '1042', totals_mismatch: true, qbo_total_pence: 525001, qbo_tax_pence: 25001 }, TODAY, link);
    expect(p).toMatchObject({ status_label: 'Part paid', kind_label: 'Stage', number: '1042', owed_pence: 325000, overdue_days: 10, totals_mismatch: true, qbo_total_pence: 525001 });
    expect(p.qbo_url).toBe('https://app.sandbox.qbo.intuit.com/app/invoice?txnId=145');
    expect(p.can_credit).toBe(true);
    expect(p.can_push).toBe(false);
    expect(p.can_edit).toBe(false);
  });

  it('a credit note opens on QuickBooks’ credit memo page', () => {
    expect(qboDocUrl('credit_note', link('9'))).toBe('https://app.sandbox.qbo.intuit.com/app/creditmemo?txnId=9');
    expect(toPanelInvoice({ ...final, kind: 'credit_note', qbo_invoice_id: '9' }, TODAY, link).qbo_url).toContain('/app/creditmemo?txnId=9');
  });

  it('a draft with a block cannot be pushed and says why; without one it can', () => {
    const blocked = row({ kind: 'final', status: 'draft', lines: [iline('a', 100, 20)], warnings: [{ level: 'block', code: 'unmapped', message: 'VAT 5% has no QuickBooks tax code.' }, { level: 'warn', code: 'w', message: 'Check the install date.' }] });
    const p = toPanelInvoice(blocked, TODAY, link);
    expect(p.blocks).toEqual(['VAT 5% has no QuickBooks tax code.']);
    expect(p.can_push).toBe(false);
    expect(p.can_edit).toBe(true);
    expect(toPanelInvoice({ ...blocked, warnings: [] }, TODAY, link).can_push).toBe(true);
    // A push was started (requestid saved) but not confirmed: a retry is allowed, an edit is not.
    const started = toPanelInvoice({ ...blocked, warnings: [], push_request_id: 'hap-inv-i1-v1' }, TODAY, link);
    expect(started.can_push).toBe(true);
    expect(started.can_edit).toBe(false);
  });

  it('only a pushed invoice can be sent, and drafts, voids and credit notes cannot be credited', () => {
    expect(toPanelInvoice({ ...final, status: 'pushed', qbo_invoice_id: '1' }, TODAY, link).can_send).toBe(true);
    expect(toPanelInvoice({ ...final, status: 'sent', qbo_invoice_id: '1' }, TODAY, link).can_send).toBe(false);
    expect(toPanelInvoice({ ...final, status: 'pushed' }, TODAY, link).can_credit).toBe(false);
    expect(toPanelInvoice({ ...final, status: 'void' }, TODAY, link).can_credit).toBe(false);
    expect(toPanelInvoice({ ...final, kind: 'credit_note' }, TODAY, link).can_credit).toBe(false);
  });

  it('VAT by rate adds deductions at their own rate', () => {
    const lines = [iline('a', 100000, 20), iline('b', 20000, 5), iline('d', -50000, 20, { kind: 'deduction' })];
    expect(byRate(lines)).toEqual([
      { rate: 20, net_pence: 50000, vat_pence: 10000 },
      { rate: 5, net_pence: 20000, vat_pence: 1000 },
    ]);
  });
});

describe('pushPlan: what the confirmation says will be created', () => {
  const inv = { kind: 'deposit' as const, lines: [iline('a', 100000, 20)], gross_pence: 120000 };
  it('a new customer and project, then the invoice', () => {
    const plan = pushPlan(inv, { ref: 'HX-0198', name: 'Henry Price' }, 'HX-0198PVBS', { customerLinked: false, projectLinked: false });
    expect(plan).toHaveLength(3);
    expect(plan[0]).toContain('HX-0198 · Henry Price');
    expect(plan[1]).toContain('HX-0198PVBS · Henry Price');
    expect(plan[2]).toBe('One invoice against the project with the 1 line below, total £1,200.00 including VAT.');
  });
  it('only the invoice when both are already in QuickBooks; a credit note says so', () => {
    expect(pushPlan(inv, { ref: 'HX-0198', name: 'Henry Price' }, 'HX-0198PV', { customerLinked: true, projectLinked: true })).toHaveLength(1);
    expect(pushPlan({ ...inv, kind: 'credit_note' }, null, 'HX-0198PV', { customerLinked: true, projectLinked: true })[0]).toMatch(/^One credit note/);
  });
});

describe('parsePoundsInput: typed pounds → pence through toPence', () => {
  it('accepts pounds with £, commas and up to 2 decimals', () => {
    expect(parsePoundsInput('1,250.50')).toBe(125050);
    expect(parsePoundsInput('£300')).toBe(30000);
    expect(parsePoundsInput('0.1')).toBe(10);
    expect(parsePoundsInput('1.005')).toBeNull();
    expect(parsePoundsInput('abc')).toBeNull();
    expect(parsePoundsInput('')).toBeNull();
    expect(parsePoundsInput('-5')).toBeNull();
    expect(parsePoundsInput('-5', true)).toBe(-500);
  });
});

describe('customerCard: the contact / organisation QuickBooks card', () => {
  const qlink = (e: 'Invoice' | 'Customer', id: string) => qboLink(e, id, 'sandbox');
  const doc = (over: Partial<CardDoc>): CardDoc => ({ qbo_id: '1', doc_number: null, txn_date: '2026-11-01', due_date: null, total_pence: 0, balance_pence: 0, party_id: null, party_name: null, ...over });
  const customers = [doc({ qbo_id: 'C1', party_id: 'C1', party_name: 'HX-0198 · Henry Price', balance_pence: 0, doc: { BalanceWithJobs: 4200.5 } })];
  const invoices = [
    doc({ qbo_id: 'I2', doc_number: '1043', party_id: 'P1', party_name: 'HX-0198PV · Henry Price', due_date: '2026-12-10', total_pence: 300000, balance_pence: 300000 }),
    doc({ qbo_id: 'I1', doc_number: '1042', party_id: 'P1', party_name: 'HX-0198PV · Henry Price', due_date: '2026-11-20', total_pence: 150000, balance_pence: 120050 }),
    doc({ qbo_id: 'I9', doc_number: '2000', party_id: 'OTHER', due_date: '2026-11-01', balance_pence: 99999 }),
    doc({ qbo_id: 'I3', doc_number: '1001', party_id: 'C1', due_date: '2026-10-01', balance_pence: 0 }),
  ];
  const credits = [doc({ qbo_id: 'CM1', party_id: 'C1', balance_pence: 5000 }), doc({ qbo_id: 'CM2', party_id: 'OTHER', balance_pence: 7000 })];

  it('QuickBooks’ balance with jobs, the open invoices for the customer and its projects only, oldest due first', () => {
    const c = customerCard(customers, invoices, credits, new Set(['C1', 'P1']), TODAY, qlink);
    expect(c.balance_pence).toBe(420050);
    expect(c.open.map((i) => i.number)).toEqual(['1042', '1043']);
    expect(c.open[0]).toMatchObject({ overdue_days: 12, balance_pence: 120050, url: 'https://app.sandbox.qbo.intuit.com/app/invoice?txnId=I1' });
    expect(c.overdue_pence).toBe(120050);
    expect(c.credit_pence).toBe(5000);
    expect(c.customers[0].url).toBe('https://app.sandbox.qbo.intuit.com/app/customerdetail?nameId=C1');
    expect(c.linked).toBe(true);
  });

  it('without a synced customer row, the balance is what the open documents add up to', () => {
    const c = customerCard([], invoices, credits, new Set(['P1']), TODAY, qlink);
    expect(c.balance_pence).toBe(420050 - 0);
    expect(c.customers).toEqual([]);
    expect(c.linked).toBe(true);
  });

  it('not linked at all: nothing to show', () => {
    expect(customerCard([], [], [], new Set(), TODAY, qlink)).toMatchObject({ linked: false, open: [], balance_pence: 0 });
  });

  it('finds project sub-customers by their parent', () => {
    const rows = [doc({ qbo_id: 'P1', doc: { ParentRef: { value: 'C1' } } }), doc({ qbo_id: 'P2', doc: { ParentRef: { value: 'C9' } } }), doc({ qbo_id: 'C1', doc: {} })];
    expect(childCustomerIds(rows, new Set(['C1']))).toEqual(['P1']);
  });
});
