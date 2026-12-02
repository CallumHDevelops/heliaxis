import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => { throw new Error('no database in tests'); } }));

import {
  chaserText,
  FINANCE_TOOLS,
  freshnessOf,
  hapInvoiceLine,
  invoiceCard,
  matchParties,
  mayUseFinance,
  NO_FINANCE,
  overdueInvoices,
  pagedRead,
  periodOf,
  pickProject,
  receivedIn,
  runFinanceTool,
  safeExtra,
  unsentDraftsFor,
  type FinanceDeps,
  type QboInvoiceState,
  type ProjectHit,
} from '@/lib/assistant/finance-tools';
import { FINANCE_DRAFT, visibleDrafts } from '@/lib/assistant/finance-drafts';
import type { AssistantAction } from '@/lib/assistant/tools';
import type { FinanceModel } from '@/lib/finance/read-model';
import { DEFAULT_SETTINGS } from '@/lib/finance/settings';
import type { InvoiceRow } from '@/lib/invoices/types';
import { partyBalances, totalAgeing, type Doc } from '@/lib/vfd/metrics';

// ---- fixtures (money in pence) ----
const NOW = Date.parse('2026-12-02T10:00:00Z');
const TODAY = '2026-12-02';
const doc = (over: Partial<Doc>): Doc => ({ qbo_id: '1', doc_number: '1001', txn_date: '2026-11-01', due_date: '2026-11-15', total_pence: 120000, balance_pence: 120000, party_id: 'c1', party_name: 'Henry Price', active: true, ...over });
const invoices = [
  doc({ qbo_id: '1', doc_number: '1001', due_date: '2026-11-15', balance_pence: 120000 }),
  doc({ qbo_id: '2', doc_number: '1002', due_date: '2026-12-20', balance_pence: 50000, total_pence: 50000 }),
  doc({ qbo_id: '3', doc_number: '1003', party_id: 'c2', party_name: 'HX-0198 Sarah Jones', due_date: '2026-10-01', balance_pence: 30050, total_pence: 60050 }),
];
const parties = partyBalances(invoices, [], TODAY);

function model(over: Partial<FinanceModel> = {}): FinanceModel {
  return {
    today: TODAY,
    settings: DEFAULT_SETTINGS,
    freshness: { syncedAt: '2026-12-02T08:00:00Z', reportsAt: '2026-12-02T08:00:00Z', stale: false, connected: true },
    hasData: true,
    bank: { total: 1234567, accounts: [] },
    customers: { parties, ageing: totalAgeing(parties), debtorDays: null, avgDaysToPay: null, concentration: null, reportTotal: null },
    suppliers: { parties: [], ageing: totalAgeing([]), week: { week: [], overdue: [], weekTotal: 40000, overdueTotal: 1000, from: TODAY, to: TODAY }, reportTotal: null },
    openInvoices: invoices,
    openBills: [],
    forecast: null,
    pnl: {
      now: null,
      prev: null,
      byClass: null,
      monthly: { columns: [{ title: 'Nov 2026', start: '2026-11-01', end: '2026-11-30' }], totals: { Income: [900000], COGS: [400000], Expenses: [100000], NetIncome: [400000] } } as unknown as FinanceModel['pnl']['monthly'],
      fetchedAt: '2026-12-02T08:00:00Z',
      error: null,
    },
    ...over,
  };
}

const line = (over: Partial<InvoiceRow['lines'][number]> = {}): InvoiceRow['lines'][number] => ({ id: 'l1', kind: 'item', description: 'Deposit for Solar PV (Q-0007)', qty: 1, unit_pence: 100000, vat_rate: 0, net_pence: 100000, vat_pence: 0, category: 'default', tech_code: 'PV', ...over });
const row = (over: Partial<InvoiceRow> = {}): InvoiceRow => ({
  id: 'inv-1', project_id: 'p1', quote_id: 'q1', kind: 'deposit', status: 'draft', title: 'Deposit', stage_label: null, credit_for: null, lines: [line()],
  net_pence: 100000, vat_pence: 0, gross_pence: 100000, paid_pence: 0, issue_date: TODAY, due_date: TODAY, qbo_invoice_id: null, qbo_doc_number: null, qbo_sync_token: null,
  qbo_total_pence: null, qbo_tax_pence: null, totals_mismatch: false, push_request_id: null, version: 1, document_id: null, pdf_sha256: null, warnings: [],
  created_by: 'u1', approved_by: null, pushed_by: null, pushed_at: null, sent_at: null, paid_at: null, voided_at: null, created_at: '', updated_at: '', ...over,
});
const project: ProjectHit = { id: 'p1', title: 'Henry Price · CF41 7AA', project_ref: 'HX-0170PV', customer_name: 'Henry Price', kind: 'project', stage: 'won' };

const FINANCE_USER = { role: 'member', status: 'approved', portals: ['crm', 'finance'] };
const CRM_ONLY = { role: 'member', status: 'approved', portals: ['crm'] };
const ADMIN = { role: 'admin', status: 'approved', portals: [] };

function deps(over: Partial<FinanceDeps> = {}) {
  const calls: Record<string, unknown[][]> = {};
  const spy = <A extends unknown[], R>(name: string, f: (...a: A) => R) => (...a: A) => ((calls[name] ??= []).push(a), f(...a));
  const d: FinanceDeps = {
    profile: spy('profile', async () => FINANCE_USER),
    model: spy('model', async () => model()),
    refresh: spy('refresh', async () => 'refreshed' as const),
    qboPayments: spy('qboPayments', async () => [doc({ qbo_id: 'p1', txn_date: '2026-11-03', total_pence: 120000 }), doc({ qbo_id: 'p2', txn_date: '2026-11-30', total_pence: 5050 }), doc({ qbo_id: 'p3', txn_date: '2026-12-01', total_pence: 999 })]),
    hapPayments: spy('hapPayments', async () => [{ amount_pence: 120000 }]),
    hapInvoicesFor: spy('hapInvoicesFor', async () => []),
    findProjects: spy('findProjects', async () => [project]),
    createDraft: spy('createDraft', async () => ({ ok: true as const, value: row() })),
    findInvoice: spy('findInvoice', async () => row({ status: 'sent', qbo_invoice_id: '130', qbo_doc_number: '1001', due_date: '2026-11-15', gross_pence: 120000, qbo_total_pence: 120000 })),
    qboInvoiceStates: spy('qboInvoiceStates', async () => states({ '130': 120000 })),
    contactOf: spy('contactOf', async () => ({ name: 'Henry Price', email: 'henry@example.com', phone: '07700900123', enquiry_id: 'e1' })),
    saveDraft: spy('saveDraft', async () => 'd1'),
    log: spy('log', async () => undefined),
    now: () => NOW,
    ...over,
  };
  return { d, calls };
}
/** Synced QuickBooks invoice copies: a number is an open balance, 'void' a voided or deleted copy. */
const states = (m: Record<string, number | 'void'>) => new Map<string, QboInvoiceState>(Object.entries(m).map(([k, v]) => [k, v === 'void' ? { active: false, balance_pence: 0 } : { active: true, balance_pence: v }]));
const me = { id: '00000000-0000-0000-0000-000000000001', name: 'Esther Davies' };

describe('who may use the finance tools', () => {
  it('Finance portal users and admins; nobody else', () => {
    expect(mayUseFinance(FINANCE_USER)).toBe(true);
    expect(mayUseFinance(ADMIN)).toBe(true);
    expect(mayUseFinance(CRM_ONLY)).toBe(false);
    expect(mayUseFinance({ role: 'admin', status: 'pending' })).toBe(false);
    expect(mayUseFinance({ role: 'member', status: 'approved', portals: null })).toBe(false); // legacy members: cms + enquiries only
    expect(mayUseFinance(null)).toBe(false);
  });

  it.each(FINANCE_TOOLS.map((t) => t.name))('%s refuses a user without the Finance portal and reads nothing', async (name) => {
    const { d, calls } = deps({ profile: async () => CRM_ONLY });
    const actions: AssistantAction[] = [];
    const out = await runFinanceTool(name, { question: 'summary', customer: 'Henry', project: 'HX-0170', kind: 'deposit', invoice: '1001', channel: 'email' }, me, actions, d);
    expect(out).toBe(NO_FINANCE);
    expect(actions).toEqual([]);
    for (const k of ['model', 'qboPayments', 'findProjects', 'createDraft', 'findInvoice', 'saveDraft', 'hapInvoicesFor']) expect(calls[k]).toBeUndefined();
  });

  it('an unknown or deleted profile is refused too', async () => {
    const { d } = deps({ profile: async () => null });
    expect(await runFinanceTool('finance_lookup', { question: 'summary' }, me, [], d)).toBe(NO_FINANCE);
  });
});

describe('pure helpers', () => {
  it('periods: a month, from/to, this month so far; nonsense refused', () => {
    expect(periodOf({ month: '2026-11' }, TODAY)).toEqual({ from: '2026-11-01', to: '2026-11-30', label: 'November 2026' });
    expect(periodOf({ month: '2024-02' }, TODAY)).toMatchObject({ from: '2024-02-01', to: '2024-02-29' });
    expect(periodOf({}, TODAY)).toMatchObject({ from: '2026-12-01', to: TODAY });
    expect(periodOf({ from: '2026-10-01', to: '2026-10-15' }, TODAY)).toMatchObject({ from: '2026-10-01', to: '2026-10-15' });
    expect(periodOf({ month: '2026-13' }, TODAY)).toBeNull();
    expect(periodOf({ from: '2026-02-30' }, TODAY)).toBeNull();
    expect(periodOf({ from: '2026-11-10', to: '2026-11-01' }, TODAY)).toBeNull();
  });

  it('received: payments dated inside the period, inactive ones left out', () => {
    const pays = [doc({ txn_date: '2026-10-31', total_pence: 1 }), doc({ txn_date: '2026-11-01', total_pence: 100 }), doc({ txn_date: '2026-11-30', total_pence: 250 }), doc({ txn_date: '2026-11-15', total_pence: 999, active: false })];
    expect(receivedIn(pays, '2026-11-01', '2026-11-30')).toEqual({ total: 350, count: 2 });
  });

  it('overdue: only past due with something owed, most overdue first, using the shared daysOverdue', () => {
    const list = overdueInvoices([...invoices, doc({ qbo_id: '9', balance_pence: 0, due_date: '2026-01-01' })], TODAY);
    expect(list.map((x) => [x.d.doc_number, x.days])).toEqual([['1003', 62], ['1001', 17]]);
  });

  it('customer matching: every word, case aside, or the HX ref in the QuickBooks name', () => {
    expect(matchParties(parties, 'henry price').map((p) => p.party_name)).toEqual(['Henry Price']);
    expect(matchParties(parties, 'Price')).toHaveLength(1);
    expect(matchParties(parties, 'hx198').map((p) => p.party_name)).toEqual(['HX-0198 Sarah Jones']);
    expect(matchParties(parties, 'Nobody')).toEqual([]);
    expect(matchParties(parties, ' ')).toEqual([]);
  });

  it('freshness: says the age when older than the setting', () => {
    expect(freshnessOf(model(), NOW)).toMatchObject({ as_of: '2026-12-02T08:00:00Z', stale: false });
    const old = freshnessOf(model({ freshness: { syncedAt: '2026-11-29T10:00:00Z', reportsAt: null, stale: true, connected: true } }), NOW);
    expect(old.stale).toBe(true);
    expect(old.stale_note).toContain('3 days old');
    expect(old.stale_note).toContain('24-hour');
    expect(freshnessOf(model({ freshness: { syncedAt: null, reportsAt: null, stale: true, connected: false } }), NOW)).toMatchObject({ as_of: null, stale: true, as_of_text: 'never synced' });
  });

  it('picking a project: one job, else a list to ask from; jobs beat leads', () => {
    const lead: ProjectHit = { ...project, id: 'p0', kind: 'lead', project_ref: null };
    expect(pickProject([])).toEqual({ none: true });
    expect(pickProject([project, project])).toEqual({ one: project });
    expect(pickProject([lead, project])).toEqual({ one: project });
    expect(pickProject([lead])).toEqual({ one: lead });
    const other = { ...project, id: 'p2', project_ref: 'HX-0170HP' };
    expect(pickProject([project, other])).toEqual({ choices: [project, other] });
  });

  it('the invoice card shows the saved figures, warnings, Review and a Push link (not an action)', () => {
    const r = row({
      kind: 'final',
      lines: [line({ description: 'Solar PV system', unit_pence: 500000, net_pence: 500000, vat_rate: 0 }), line({ id: 'l2', kind: 'deduction', description: 'Deposit invoiced (1001)', unit_pence: -100000, net_pence: -100000 })],
      net_pence: 400000, gross_pence: 400000,
      warnings: [{ level: 'block', code: 'x', message: 'VAT rate 5% is not mapped' }, { level: 'warn', code: 'y', message: 'Install date missing' }],
    });
    const card = invoiceCard(r, project);
    expect(card.kind).toBe('invoice');
    expect(card.label).toBe('Final invoice (draft): £4,000.00 inc VAT, Henry Price');
    expect(card.detail).toEqual([
      'Henry Price · HX-0170PV',
      'Solar PV system: 1 × £5,000.00 = £5,000.00 + VAT 0% £0.00',
      'Less Deposit invoiced (1001): 1 × −£1,000.00 = −£1,000.00 + VAT 0% £0.00',
      'Net £4,000.00 · VAT £0.00 · Total £4,000.00',
      'Due 2 Dec 2026',
      'Must fix before pushing: VAT rate 5% is not mapped',
      'Warning: Install date missing',
    ]);
    expect(card.buttons).toEqual([
      { label: 'Review', href: '/admin/projects/p1#finance' },
      { label: 'Push to QuickBooks', href: '/admin/projects/p1?invoice=inv-1#finance' },
    ]);
    expect(card.buttons!.every((b) => b.href && !b.prompt)).toBe(true);
  });

  it('chaser text: figures from the data, a polite email or a short WhatsApp, signed by the user', () => {
    const e = chaserText({ firstName: 'Henry', invoice: '1001', owed_pence: 120000, part_paid: false, due_date: '2026-11-15', signer: 'Esther', channel: 'email' });
    expect(e.subject).toBe('Invoice 1001: payment reminder');
    expect(e.body).toContain('Hi Henry,');
    expect(e.body).toContain('invoice 1001 for £1,200.00 was due on 15 Nov 2026');
    expect(e.body).toMatch(/Many thanks,\nEsther\nHeliaxis$/);
    const w = chaserText({ firstName: null, invoice: '1001', owed_pence: 50050, part_paid: true, due_date: '2026-11-15', signer: 'Esther', channel: 'whatsapp', extra: 'Hope the panels are working well.' });
    expect(w.subject).toBeNull();
    expect(w.body).toContain('Hi there');
    expect(w.body).toContain('£500.50 (the balance still outstanding)');
    expect(w.body).toContain('Hope the panels are working well.');
    expect(w.body).not.toContain('\n');
  });

  it('HAP invoice lines: no QuickBooks read at all gives no figure for any of them', () => {
    expect(hapInvoiceLine(row({ status: 'sent', qbo_invoice_id: '130', gross_pence: 1000, paid_pence: 0 }), null).left_to_pay).toBeNull();
    expect(hapInvoiceLine(row({ status: 'part_paid', qbo_invoice_id: '130', gross_pence: 1000 }), states({ '130': 400 })).left_to_pay).toBe('£4.00');
  });

  it('a failed page read throws instead of returning a short list', async () => {
    const full = Array.from({ length: 1000 }, (_, i) => ({ i }));
    await expect(pagedRead(async (from) => (from === 0 ? { data: full, error: null } : { data: null, error: { message: 'boom' } }))).rejects.toThrow();
    await expect(pagedRead(async () => ({ data: null, error: { message: 'boom' } }))).rejects.toThrow();
    expect(await pagedRead(async (from) => ({ data: from === 0 ? full : [{ i: 1 }], error: null }))).toHaveLength(1001);
  });

  it('payment chasers (they carry the amount owed) are hidden from people without Finance access', async () => {
    const rows = [{ kind: 'email', subject: 'Hello', body: 'a', purpose: null }, { kind: 'email', subject: 'Invoice 1001: payment reminder', body: '£1,200.00', purpose: FINANCE_DRAFT }];
    expect(visibleDrafts(rows, false)).toEqual([rows[0]]);
    expect(visibleDrafts(rows, true)).toEqual(rows);
    expect(await unsentDraftsFor(rows, me.id, async () => CRM_ONLY)).toEqual([{ kind: 'email', subject: 'Hello', body: 'a' }]);
    expect(await unsentDraftsFor(rows, me.id, async () => FINANCE_USER)).toHaveLength(2);
    const profile = vi.fn(async () => CRM_ONLY);
    expect(await unsentDraftsFor([rows[0]], me.id, profile)).toHaveLength(1);
    expect(profile).not.toHaveBeenCalled();
  });

  it('the model’s extra sentence may not carry a figure', () => {
    expect(safeExtra('Hope all is well.')).toBe('Hope all is well.');
    expect(safeExtra('Please pay £500 now')).toBe('');
    expect(safeExtra('Due in 7 days')).toBe('');
    expect(safeExtra(null)).toBe('');
  });
});

describe('finance_lookup', () => {
  it('what a customer owes: QuickBooks balances, open invoices, as-of time, figures formatted by code', async () => {
    const { d, calls } = deps();
    const out = JSON.parse(await runFinanceTool('finance_lookup', { question: 'customer_balance', customer: 'Henry Price' }, me, [], d));
    expect(out.as_of).toBe('2026-12-02T08:00:00Z');
    expect(out.stale).toBe(false);
    expect(out.customers).toHaveLength(1);
    expect(out.customers[0]).toMatchObject({ name: 'Henry Price', owes: '£1,700.00', of_which_overdue: '£1,200.00' });
    expect(out.customers[0].open_invoices).toEqual([
      { number: '1001', total: '£1,200.00', still_owed: '£1,200.00', due: '15 Nov 2026', days_overdue: 17 },
      { number: '1002', total: '£500.00', still_owed: '£500.00', due: '20 Dec 2026', days_overdue: 0 },
    ]);
    expect(out.note).toMatch(/Do not calculate/);
    expect(calls.log).toEqual([['finance_lookup', 'customer_balance']]);
  });

  it('a customer who owes nothing says so', async () => {
    const { d } = deps();
    const out = JSON.parse(await runFinanceTool('finance_lookup', { question: 'customer_balance', customer: 'Nobody Here' }, me, [], d));
    expect(out.answer).toContain('No customer called "Nobody Here" owes anything');
  });

  it('overdue invoices: the list and the total from the shared ageing', async () => {
    const { d } = deps();
    const out = JSON.parse(await runFinanceTool('finance_lookup', { question: 'overdue_invoices' }, me, [], d));
    expect(out.overdue_total).toBe('£1,500.50');
    expect(out.overdue_count).toBe(2);
    expect(out.invoices.map((i: { number: string }) => i.number)).toEqual(['1003', '1001']);
  });

  it('how much did we take in November: QuickBooks payments in the month, P&L income separately, HAP payments never added', async () => {
    const { d, calls } = deps();
    const out = JSON.parse(await runFinanceTool('finance_lookup', { question: 'received', month: '2026-11' }, me, [], d));
    expect(calls.qboPayments).toEqual([['2026-11-01', '2026-11-30']]);
    expect(out.period).toBe('November 2026');
    expect(out.received).toMatchObject({ amount: '£1,250.50', payments: 2 });
    expect(out.sales_in_pnl).toMatchObject({ amount: '£9,000.00', months: 1, approximate: false });
    expect(out.payments_recorded_in_hap.what).toMatch(/never add/);
  });

  const STALE = model({ freshness: { syncedAt: '2026-11-30T10:00:00Z', reportsAt: null, stale: true, connected: true } });

  it('fresh data: answered from the synced copy, no refresh', async () => {
    const { d, calls } = deps();
    await runFinanceTool('finance_lookup', { question: 'summary' }, me, [], d);
    expect(calls.refresh).toBeUndefined();
    expect(calls.model).toHaveLength(1);
  });

  it('stale data and QuickBooks connected: refreshes from QuickBooks first, then answers from the new copy', async () => {
    let n = 0;
    const { d, calls } = deps({ model: async () => (n++ ? model({ bank: { total: 999, accounts: [] } }) : STALE) });
    const out = JSON.parse(await runFinanceTool('finance_lookup', { question: 'summary' }, me, [], d));
    expect(calls.refresh).toEqual([[me.id]]);
    expect(out.stale).toBe(false);
    expect(out.bank).toBe('£9.99');
    expect(out.refresh_note).toBeUndefined();
  });

  it('stale data and the refresh did not finish: the last synced figures with their age and a note', async () => {
    const loads = vi.fn(async () => STALE);
    const { d } = deps({ model: loads, refresh: async () => 'failed' });
    const out = JSON.parse(await runFinanceTool('finance_lookup', { question: 'summary' }, me, [], d));
    expect(loads).toHaveBeenCalledTimes(1);
    expect(out.stale).toBe(true);
    expect(out.stale_note).toContain('2 days old');
    expect(out.refresh_note).toMatch(/did not finish/);
    expect(out).toMatchObject({ bank: '£12,345.67', owed_to_us: '£2,000.50', overdue_from_customers: '£1,500.50', supplier_bills_due_this_week: '£400.00' });
  });

  it('stale data but QuickBooks not connected: no refresh attempted, the age is given', async () => {
    const { d, calls } = deps({ model: async () => model({ freshness: { syncedAt: '2026-11-30T10:00:00Z', reportsAt: null, stale: true, connected: false } }) });
    const out = JSON.parse(await runFinanceTool('finance_lookup', { question: 'summary' }, me, [], d));
    expect(calls.refresh).toBeUndefined();
    expect(out.stale_note).toContain('2 days old');
  });

  it('received: a failed read is "not available", never £0.00', async () => {
    const { d } = deps({ qboPayments: async () => { throw new Error('timeout'); }, hapPayments: async () => { throw new Error('timeout'); } });
    const out = JSON.parse(await runFinanceTool('finance_lookup', { question: 'received', month: '2026-11' }, me, [], d));
    expect(out.received).toBeNull();
    expect(out.payments_recorded_in_hap).toBeNull();
    expect(out.unavailable).toMatch(/received and payments_recorded_in_hap/);
    expect(out.note).toMatch(/not available/);
    expect(JSON.stringify({ ...out, unavailable: '' })).not.toContain('£0.00');
  });

  it('received: only the HAP read failed, the QuickBooks figure still given', async () => {
    const { d } = deps({ hapPayments: async () => { throw new Error('x'); } });
    const out = JSON.parse(await runFinanceTool('finance_lookup', { question: 'received', month: '2026-11' }, me, [], d));
    expect(out.received.amount).toBe('£1,250.50');
    expect(out.payments_recorded_in_hap).toBeNull();
    expect(out.unavailable).toMatch(/^payments_recorded_in_hap:/);
  });

  it('customer_balance: HAP invoices only show what is owed from the synced QuickBooks copy', async () => {
    const invs = [
      row({ id: 'a', status: 'draft', gross_pence: 50000 }),
      row({ id: 'b', kind: 'credit_note', status: 'pushed', qbo_invoice_id: '140', qbo_doc_number: 'CN1', gross_pence: 50000 }),
      row({ id: 'c', status: 'sent', qbo_invoice_id: '130', qbo_doc_number: '1001', gross_pence: 120000 }),
      row({ id: 'd', status: 'sent', qbo_invoice_id: '131', qbo_doc_number: '1004', gross_pence: 80000 }),
      row({ id: 'e', status: 'sent', qbo_invoice_id: '132', qbo_doc_number: '1005', gross_pence: 30000 }),
    ];
    const read = vi.fn(async () => states({ '130': 70000, '131': 'void' }));
    const { d } = deps({ hapInvoicesFor: async () => [{ customer: 'Henry Price', project_ref: 'HX-0170PV', invoices: invs }], qboInvoiceStates: read });
    const out = JSON.parse(await runFinanceTool('finance_lookup', { question: 'customer_balance', customer: 'Henry Price' }, me, [], d));
    expect(read).toHaveBeenCalledWith(['140', '130', '131', '132']);
    expect(out.hap_invoices.map((i: { number: string; left_to_pay: string | null }) => [i.number, i.left_to_pay])).toEqual([
      ['(draft, not in QuickBooks yet)', null],
      ['CN1', null],
      ['1001', '£700.00'],
      ['1004', null],
      ['1005', null],
    ]);
    expect(out.hap_invoices[1]).toMatchObject({ credit: '£500.00' });
    expect(out.hap_invoices[3].what).toMatch(/Voided or deleted/);
  });

  it('customer_balance: an unreadable HAP list is null with a note, not an empty list', async () => {
    const { d } = deps({ hapInvoicesFor: async () => { throw new Error('x'); } });
    const out = JSON.parse(await runFinanceTool('finance_lookup', { question: 'customer_balance', customer: 'Nobody Here' }, me, [], d));
    expect(out.hap_invoices).toBeNull();
    expect(out.note).toMatch(/could not be read/);
  });

  it('nothing synced: says there are no figures', async () => {
    const { d } = deps({ model: async () => model({ hasData: false }) });
    const out = JSON.parse(await runFinanceTool('finance_lookup', { question: 'summary' }, me, [], d));
    expect(out.answer).toMatch(/No QuickBooks data/);
  });
});

describe('prepare_invoice', () => {
  it('makes a draft with the builder and adds the card; nothing pushed', async () => {
    const { d, calls } = deps();
    const actions: AssistantAction[] = [];
    const out = JSON.parse(await runFinanceTool('prepare_invoice', { project: 'HX-0170', kind: 'deposit', stage_label: null, stage_percent: null, stage_amount_pounds: null, issue_date: null }, me, actions, d));
    expect(calls.findProjects).toEqual([['HX-0170']]);
    expect(calls.createDraft).toEqual([['p1', 'deposit', {}, me.id]]);
    expect(out).toMatchObject({ saved: true, status: 'draft', total: '£1,000.00', customer: 'Henry Price', project: 'HX-0170PV' });
    expect(out.note).toMatch(/nothing has gone to QuickBooks/);
    expect(actions).toHaveLength(1);
    expect(actions[0].kind).toBe('invoice');
    expect(calls.log).toEqual([['finance_invoice', 'inv-1']]);
  });

  it('a stage invoice takes the percentage or amount the user gave (converted with toPence), never both or neither', async () => {
    const { d, calls } = deps();
    await runFinanceTool('prepare_invoice', { project: 'p', kind: 'stage', stage_label: 'Roof works', stage_percent: null, stage_amount_pounds: 1234.565 }, me, [], d);
    expect(calls.createDraft[0][2]).toEqual({ stage: { label: 'Roof works', amount_pence: 123457 } });
    await runFinanceTool('prepare_invoice', { project: 'p', kind: 'stage', stage_label: 'Roof works', stage_percent: 40, stage_amount_pounds: null }, me, [], d);
    expect(calls.createDraft[1][2]).toEqual({ stage: { label: 'Roof works', percent: 40 } });
    expect(await runFinanceTool('prepare_invoice', { project: 'p', kind: 'stage', stage_label: 'Roof', stage_percent: 40, stage_amount_pounds: 100 }, me, [], d)).toMatch(/EITHER/);
    expect(await runFinanceTool('prepare_invoice', { project: 'p', kind: 'stage', stage_label: '', stage_percent: 40, stage_amount_pounds: null }, me, [], d)).toMatch(/EITHER/);
    expect(calls.createDraft).toHaveLength(2);
  });

  it('several matching projects: asks which, saves nothing', async () => {
    const { d, calls } = deps({ findProjects: async () => [project, { ...project, id: 'p2', project_ref: 'HX-0170HP' }] });
    const out = JSON.parse(await runFinanceTool('prepare_invoice', { project: 'Henry Price', kind: 'final' }, me, [], d));
    expect(out.several).toHaveLength(2);
    expect(calls.createDraft).toBeUndefined();
  });

  it('no project, and builder refusals, come back in words with no card', async () => {
    expect(await runFinanceTool('prepare_invoice', { project: 'Ton Pentre', kind: 'final' }, me, [], deps({ findProjects: async () => [] }).d)).toMatch(/No project found/);
    const actions: AssistantAction[] = [];
    const out = JSON.parse(await runFinanceTool('prepare_invoice', { project: 'HX-0170', kind: 'deposit' }, me, actions, deps({ createDraft: async () => ({ ok: false, status: 409, error: 'The project has no accepted quote.' }) }).d));
    expect(out).toMatchObject({ saved: false, reason: 'The project has no accepted quote.' });
    expect(actions).toEqual([]);
  });

  it('refuses a credit note and unknown kinds', async () => {
    const { d, calls } = deps();
    expect(await runFinanceTool('prepare_invoice', { project: 'HX-0170', kind: 'credit_note' }, me, [], d)).toMatch(/cannot issue a credit note/);
    expect(await runFinanceTool('prepare_invoice', { project: 'HX-0170', kind: 'refund' }, me, [], d)).toMatch(/kind must be/);
    expect(calls.createDraft).toBeUndefined();
  });
});

describe('draft_payment_chaser', () => {
  it('saves a draft email with the QuickBooks balance, the invoice number and due date; nothing sent', async () => {
    const { d, calls } = deps({ qboInvoiceStates: async () => states({ '130': 70000 }) });
    const actions: AssistantAction[] = [];
    const out = JSON.parse(await runFinanceTool('draft_payment_chaser', { invoice: '1001', channel: 'email', extra: 'Pay £5 extra' }, me, actions, d));
    expect(out).toMatchObject({ saved: true, status: 'draft', invoice: '1001', still_owed: '£700.00' });
    const saved = calls.saveDraft[0][0] as { kind: string; subject: string; body: string; project_id: string; enquiry_id: string; created_by: string };
    expect(saved).toMatchObject({ kind: 'email', subject: 'Invoice 1001: payment reminder', project_id: 'p1', enquiry_id: 'e1', created_by: me.id });
    expect(saved.body).toContain('£700.00 (the balance still outstanding)');
    expect(saved.body).toContain('15 Nov 2026');
    expect(saved.body).not.toContain('£5'); // the figure-carrying extra was dropped
    expect(actions[0]).toMatchObject({ kind: 'draft', href: '/admin/assistant#draft-d1' });
    expect(calls.log).toEqual([['finance_chaser', 'inv-1']]);
  });

  it('only overdue, pushed or sent invoices with something left to pay', async () => {
    const run = (inv: Partial<InvoiceRow>, bal: number = 120000) =>
      runFinanceTool('draft_payment_chaser', { invoice: '1001', channel: 'email' }, me, [], deps({ findInvoice: async () => row({ status: 'sent', qbo_invoice_id: '130', qbo_doc_number: '1001', due_date: '2026-11-15', ...inv }), qboInvoiceStates: async () => states({ '130': bal }) }).d);
    expect(await run({ status: 'paid' })).toMatch(/is paid/);
    expect(await run({ status: 'draft' })).toMatch(/still a draft/);
    expect(await run({ due_date: '2026-12-10' })).toMatch(/not overdue/);
    expect(await run({}, 0)).toMatch(/nothing left to pay/);
    expect(await run({ kind: 'credit_note' })).toMatch(/credit note/);
    expect(await runFinanceTool('draft_payment_chaser', { invoice: '999', channel: 'email' }, me, [], deps({ findInvoice: async () => null }).d)).toMatch(/No invoice 999/);
  });

  it('falls back to HAP’s own figure only when there is no synced QuickBooks copy', async () => {
    const { d } = deps({ qboInvoiceStates: async () => new Map(), findInvoice: async () => row({ status: 'part_paid', qbo_invoice_id: '130', qbo_doc_number: '1001', due_date: '2026-11-15', gross_pence: 120000, paid_pence: 20000 }) });
    expect(JSON.parse(await runFinanceTool('draft_payment_chaser', { invoice: '1001', channel: 'whatsapp' }, me, [], d)).still_owed).toBe('£1,000.00');
  });

  it('voided or deleted in QuickBooks: refuses, never falls back to HAP’s own figure', async () => {
    const { d, calls } = deps({ qboInvoiceStates: async () => states({ '130': 'void' }) });
    expect(await runFinanceTool('draft_payment_chaser', { invoice: '1001', channel: 'email' }, me, [], d)).toMatch(/voided or deleted in QuickBooks/);
    expect(calls.saveDraft).toBeUndefined();
  });

  it('a failed read of the QuickBooks copy: refuses instead of guessing', async () => {
    const { d, calls } = deps({ qboInvoiceStates: async () => { throw new Error('timeout'); } });
    expect(await runFinanceTool('draft_payment_chaser', { invoice: '1001', channel: 'email' }, me, [], d)).toMatch(/could not read/);
    expect(calls.saveDraft).toBeUndefined();
  });

  it('a WhatsApp needs a number WhatsApp can use, not just any phone field', async () => {
    const { d, calls } = deps({ contactOf: async () => ({ name: 'Henry', email: 'h@example.com', phone: '12345', enquiry_id: 'e1' }) });
    expect(await runFinanceTool('draft_payment_chaser', { invoice: '1001', channel: 'whatsapp' }, me, [], d)).toMatch(/no mobile/);
    expect(calls.saveDraft).toBeUndefined();
  });

  it('no email or mobile: says so instead of saving', async () => {
    const { d, calls } = deps({ contactOf: async () => ({ name: 'Henry', email: null, phone: null, enquiry_id: 'e1' }) });
    expect(await runFinanceTool('draft_payment_chaser', { invoice: '1001', channel: 'email' }, me, [], d)).toMatch(/no email/);
    expect(await runFinanceTool('draft_payment_chaser', { invoice: '1001', channel: 'whatsapp' }, me, [], d)).toMatch(/no mobile/);
    expect(calls.saveDraft).toBeUndefined();
  });
});
