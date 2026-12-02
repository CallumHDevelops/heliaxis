import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { badgeFor, portalInvoiceView, type PortalDocLite, type PortalInvoiceRow } from '@/app/my/[token]/invoices-model';
import { InvoicesSection } from '@/app/my/[token]/InvoicesSection';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: () => undefined, push: () => undefined }), usePathname: () => '/my/tok' }));

const TODAY = '2026-12-02';

const inv = (over: Partial<PortalInvoiceRow> = {}): PortalInvoiceRow => ({
  id: 'i1',
  kind: 'deposit',
  status: 'pushed',
  qbo_doc_number: '1042',
  qbo_invoice_id: '55',
  credit_for: null,
  issue_date: '2026-11-20',
  due_date: '2026-12-20',
  gross_pence: 105000,
  qbo_total_pence: 105000,
  paid_pence: 0,
  paid_at: null,
  voided_at: null,
  document_id: 'd1',
  version: 1,
  ...over,
});
const doc = (id: string, key: string, over: Partial<PortalDocLite> = {}): PortalDocLite => ({ id, generated_key: key, visible: true, archived_at: null, version: 1, created_at: '2026-11-20T10:00:00Z', ...over });

describe('portal invoices: the rules', () => {
  it('badges: Due, Overdue, Part paid, Paid, Credit note', () => {
    const b = (o: Partial<PortalInvoiceRow>) => badgeFor({ ...inv(o), amount_pence: 105000 }, TODAY);
    expect(b({})).toBe('Due');
    expect(b({ due_date: '2026-12-02' })).toBe('Due'); // due today is not overdue
    expect(b({ due_date: '2026-12-01' })).toBe('Overdue');
    expect(b({ status: 'part_paid', paid_pence: 40000, due_date: '2026-11-01' })).toBe('Part paid');
    expect(b({ status: 'paid', paid_pence: 105000 })).toBe('Paid');
    expect(b({ kind: 'credit_note' })).toBe('Credit note');
  });

  it('lists only invoices in QuickBooks: no drafts, voided ones only in the history', () => {
    const v = portalInvoiceView({
      rows: [inv(), inv({ id: 'draft', status: 'draft', qbo_invoice_id: null, qbo_doc_number: null }), inv({ id: 'v', status: 'void', qbo_doc_number: '1041', voided_at: '2026-11-19T10:00:00Z' })],
      docs: [doc('d1', 'INVOICE-i1')],
      contract_pence: null,
      today: TODAY,
    });
    expect(v.invoices.map((i) => i.id)).toEqual(['i1']);
    expect(v.history).toEqual([expect.objectContaining({ label: 'Invoice 1041', note: expect.stringContaining('Cancelled') })]);
  });

  it('uses QuickBooks’ total, the paid amount and the balance; part payments show what is left', () => {
    const v = portalInvoiceView({ rows: [inv({ status: 'part_paid', paid_pence: 40000, gross_pence: 104999 })], docs: [doc('d1', 'INVOICE-i1')], contract_pence: null, today: TODAY });
    expect(v.invoices[0]).toMatchObject({ amount_pence: 105000, paid_pence: 40000, balance_pence: 65000, badge: 'Part paid', docId: 'd1' });
  });

  it('a corrected version replaces the old one in the list; the old one stays in the history', () => {
    const v = portalInvoiceView({
      rows: [inv({ document_id: 'd2', version: 2 })],
      docs: [doc('d1', 'INVOICE-i1', { visible: false, archived_at: '2026-11-22T10:00:00Z' }), doc('d2', 'INVOICE-i1', { version: 2, created_at: '2026-11-22T10:00:00Z' })],
      contract_pence: null,
      today: TODAY,
    });
    expect(v.invoices[0]).toMatchObject({ docId: 'd2', version: 2 });
    expect(v.history).toEqual([expect.objectContaining({ label: 'Invoice 1042, version 1', note: expect.stringContaining('Replaced') })]);
  });

  it('a PDF that is hidden or archived is never linked', () => {
    const v = portalInvoiceView({ rows: [inv()], docs: [doc('d1', 'INVOICE-i1', { visible: false })], contract_pence: null, today: TODAY });
    expect(v.invoices[0].docId).toBeNull();
  });

  it('a credit note is its own row, naming the invoice it corrects, and the receipt is linked once paid', () => {
    const v = portalInvoiceView({
      rows: [
        inv({ status: 'paid', paid_pence: 105000, paid_at: '2026-11-25T12:00:00Z' }),
        inv({ id: 'c1', kind: 'credit_note', qbo_doc_number: '1043', credit_for: 'i1', qbo_total_pence: 20000, gross_pence: 20000, document_id: 'dc', issue_date: '2026-11-26' }),
      ],
      docs: [doc('d1', 'INVOICE-i1'), doc('dc', 'INVOICE-c1'), doc('r1', 'RECEIPT-i1')],
      // QuickBooks still holds all £200 of the credit: not applied to the invoice, which was paid in money.
      creditRemaining: { c1: 20000 },
      contract_pence: 500000,
      today: TODAY,
    });
    expect(v.invoices.map((i) => [i.label, i.badge])).toEqual([
      ['Credit note 1043', 'Credit note'],
      ['Invoice 1042', 'Paid'],
    ]);
    expect(v.invoices[0]).toMatchObject({ creditFor: '1042', balance_pence: 0 });
    expect(v.invoices[1]).toMatchObject({ receiptId: 'r1', paidAt: '2026-11-25T12:00:00Z' });
    // Invoiced = invoices less credit notes; paid = money received; balance = contract less credits less paid.
    expect(v.summary).toEqual({ contract_pence: 500000, invoiced_pence: 85000, paid_pence: 105000, balance_pence: 375000 });
  });

  it('with no contract value, the balance is what is invoiced and not yet paid; voided invoices do not count', () => {
    const v = portalInvoiceView({
      rows: [inv({ status: 'part_paid', paid_pence: 40000 }), inv({ id: 'v', status: 'void', qbo_doc_number: '1041', paid_pence: 9999 })],
      docs: [],
      contract_pence: null,
      today: TODAY,
    });
    expect(v.summary).toEqual({ contract_pence: null, invoiced_pence: 105000, paid_pence: 40000, balance_pence: 65000 });
  });

  it('the summary agrees with the rows: an invoice paid in QuickBooks with no HAP payment row still counts as paid', () => {
    // e.g. one QuickBooks payment split across two invoices, sent to review, so no crm_payments row was written.
    const v = portalInvoiceView({ rows: [inv({ qbo_total_pence: 500000, gross_pence: 500000, status: 'paid', paid_pence: 500000 })], docs: [], contract_pence: null, today: TODAY });
    expect(v.invoices[0]).toMatchObject({ paid_pence: 500000, balance_pence: 0, badge: 'Paid' });
    expect(v.summary).toMatchObject({ paid_pence: 500000, balance_pence: 0 });
    // The summary's paid is the rows' paid, capped at each invoice's amount.
    const over = portalInvoiceView({ rows: [inv({ paid_pence: 200000 })], docs: [], contract_pence: null, today: TODAY });
    expect(over.summary.paid_pence).toBe(105000);
  });

  it('a credit note applied to an invoice is counted once, as a credit, not also as paid', () => {
    const rows = [
      inv({ status: 'paid', paid_pence: 105000 }), // QuickBooks: cleared by £850 paid plus the £200 credit applied
      inv({ id: 'c1', kind: 'credit_note', qbo_doc_number: '1043', credit_for: 'i1', qbo_invoice_id: '77', qbo_total_pence: 20000, gross_pence: 20000 }),
    ];
    const applied = portalInvoiceView({ rows, docs: [], creditRemaining: { c1: 0 }, contract_pence: null, today: TODAY });
    expect(applied.summary).toEqual({ contract_pence: null, invoiced_pence: 85000, paid_pence: 85000, balance_pence: 0 });
    const withContract = portalInvoiceView({ rows, docs: [], creditRemaining: { c1: 0 }, contract_pence: 105000, today: TODAY });
    expect(withContract.summary).toMatchObject({ paid_pence: 85000, balance_pence: 0 });
    // Not known how much was applied: treated as applied, so paid is never overstated.
    expect(portalInvoiceView({ rows, docs: [], contract_pence: null, today: TODAY }).summary.paid_pence).toBe(85000);
    // Half applied: £100 still held as credit.
    const half = portalInvoiceView({ rows: [inv({ status: 'part_paid', paid_pence: 10000 }), rows[1]], docs: [], creditRemaining: { c1: 10000 }, contract_pence: null, today: TODAY });
    expect(half.summary).toEqual({ contract_pence: null, invoiced_pence: 85000, paid_pence: 0, balance_pence: 85000 });
  });

  it('a receipt shows only while the invoice is paid', () => {
    const docs = [doc('d1', 'INVOICE-i1'), doc('r1', 'RECEIPT-i1')];
    expect(portalInvoiceView({ rows: [inv({ status: 'paid', paid_pence: 105000 })], docs, contract_pence: null, today: TODAY }).invoices[0].receiptId).toBe('r1');
    // A QuickBooks payment was deleted: the invoice is part paid or due again, and its "paid in full" receipt is not shown.
    expect(portalInvoiceView({ rows: [inv({ status: 'part_paid', paid_pence: 40000 })], docs, contract_pence: null, today: TODAY }).invoices[0].receiptId).toBeNull();
    expect(portalInvoiceView({ rows: [inv({ status: 'sent', due_date: '2026-11-01' })], docs, contract_pence: null, today: TODAY }).invoices[0]).toMatchObject({ badge: 'Overdue', receiptId: null });
  });
});

describe('portal invoices: the section renders', () => {
  const view = () =>
    portalInvoiceView({
      rows: [
        inv({ id: 'a', qbo_doc_number: '1040', issue_date: '2026-10-01', due_date: '2026-10-15', status: 'paid', paid_pence: 105000, paid_at: '2026-10-10T12:00:00Z', document_id: 'da' }),
        inv({ id: 'b', qbo_doc_number: '1041', issue_date: '2026-11-01', due_date: '2026-11-15', status: 'part_paid', paid_pence: 5000, document_id: 'db' }),
        inv({ id: 'c', qbo_doc_number: '1042', issue_date: '2026-11-20', due_date: '2026-11-25', document_id: 'dc' }),
        inv({ id: 'd', qbo_doc_number: '1043', issue_date: '2026-11-28', due_date: '2026-12-28', document_id: null }),
        inv({ id: 'v', qbo_doc_number: '1039', status: 'void', voided_at: '2026-09-30T12:00:00Z' }),
      ],
      docs: [doc('da', 'INVOICE-a'), doc('db', 'INVOICE-b'), doc('dc', 'INVOICE-c'), doc('ra', 'RECEIPT-a')],
      contract_pence: 1000000,
      today: TODAY,
    });

  it('shows the summary, every status badge, the PDFs through the portal document route, and the history', () => {
    const html = renderToStaticMarkup(<InvoicesSection token="tok123" view={view()} />);
    expect(html).toContain('Invoices');
    for (const s of ['Contract value', '£10,000.00', 'Invoiced to date', '£4,200.00', 'Paid to date', '£1,100.00', 'Balance remaining', '£8,900.00']) expect(html).toContain(s);
    for (const b of ['>Paid<', '>Part paid<', '>Overdue<', '>Due<']) expect(html).toContain(b);
    expect(html).toContain('Invoice 1043');
    expect(html).toContain('The PDF is on its way.'); // 1043 has no document yet
    expect(html).toContain('href="/api/my/tok123/doc/dc"');
    expect(html).toContain('href="/api/my/tok123/doc/dc?download=1"');
    expect(html).toContain('href="/api/my/tok123/doc/ra"'); // the receipt of the paid invoice
    expect(html).toContain('Paid on 10 Oct 2026');
    expect(html).toContain('History');
    expect(html).toContain('Invoice 1039');
    expect(html).not.toContain('doc/undefined');
    expect(html).not.toContain('<button'); // read only: nothing to press but links to the PDFs
  });

  it('a credit note shows as a negative amount with no balance', () => {
    const v = portalInvoiceView({ rows: [inv({ id: 'c1', kind: 'credit_note', qbo_doc_number: 'CN-7', qbo_total_pence: 20000, document_id: 'x' })], docs: [doc('x', 'INVOICE-c1')], contract_pence: null, today: TODAY });
    const html = renderToStaticMarkup(<InvoicesSection token="tok123" view={v} />);
    expect(html).toContain('Credit note CN-7');
    expect(html).toContain('−£200.00');
    expect(html).toContain('Credit note PDF');
    expect(html).not.toContain('>Balance<');
  });

  it('no invoices yet', () => {
    const html = renderToStaticMarkup(<InvoicesSection token="tok123" view={portalInvoiceView({ rows: [], docs: [], contract_pence: null, today: TODAY })} />);
    expect(html).toContain('Your invoices will appear here.');
    expect(html).not.toContain('History');
  });
});

// ---- the loader: one project's rows only, found from the customer's own token by the page ----
type Call = { table: string; ops: [string, unknown[]][] };
const calls: Call[] = [];
const TABLES: Record<string, unknown[]> = {};
vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({
    from(table: string) {
      const call: Call = { table, ops: [] };
      calls.push(call);
      const q: Record<string, unknown> = {};
      for (const op of ['select', 'eq', 'neq', 'not', 'or', 'in']) q[op] = (...a: unknown[]) => (call.ops.push([op, a]), q);
      q.maybeSingle = async () => ({ data: (TABLES[table] ?? [])[0] ?? null, error: null });
      q.then = (res: (v: unknown) => unknown) => res({ data: TABLES[table] ?? [], error: null });
      return q;
    },
  }),
}));

describe('portal invoices: the loader', () => {
  it('reads only this project, never drafts, and converts the agreed price with the money helper', async () => {
    const { loadPortalInvoices } = await import('@/app/my/[token]/invoices-data');
    TABLES.crm_invoices = [{ ...inv(), gross_pence: '105000', paid_pence: '0', qbo_total_pence: '105000', version: '1' }];
    TABLES.crm_documents = [doc('d1', 'INVOICE-i1')];
    TABLES.crm_projects = [{ value: '12345.67' }];
    const v = await loadPortalInvoices('proj-1', new Date('2026-12-21T10:00:00Z'));
    for (const t of ['crm_invoices', 'crm_documents']) {
      const c = calls.find((x) => x.table === t)!;
      expect(c.ops).toContainEqual(['eq', ['project_id', 'proj-1']]);
    }
    expect(calls.find((x) => x.table === 'crm_invoices')!.ops).toContainEqual(['neq', ['status', 'draft']]);
    expect(v?.summary.contract_pence).toBe(1234567);
    expect(v?.invoices[0]).toMatchObject({ amount_pence: 105000, badge: 'Overdue', docId: 'd1' }); // due 20 Dec, today 21 Dec
  });

  it('reads the credit QuickBooks still holds on each credit note, so applied credit is not counted as paid', async () => {
    const { loadPortalInvoices } = await import('@/app/my/[token]/invoices-data');
    calls.length = 0;
    TABLES.crm_invoices = [
      { ...inv({ status: 'paid', paid_pence: 105000 }) },
      { ...inv({ id: 'c1', kind: 'credit_note', qbo_invoice_id: '77', qbo_doc_number: '1043', qbo_total_pence: 20000, gross_pence: 20000, document_id: null }) },
    ];
    TABLES.crm_documents = [];
    TABLES.qbo_docs = [{ qbo_id: '77', balance_pence: '5000' }];
    TABLES.crm_projects = [{ value: null }];
    const v = await loadPortalInvoices('proj-1', new Date('2026-12-02T10:00:00Z'));
    const q = calls.find((x) => x.table === 'qbo_docs')!;
    expect(q.ops).toContainEqual(['eq', ['entity', 'CreditMemo']]);
    expect(q.ops).toContainEqual(['in', ['qbo_id', ['77']]]);
    // £150 of the credit applied: paid is £1,050 − £150.
    expect(v?.summary).toMatchObject({ invoiced_pence: 85000, paid_pence: 90000 });
  });

  it('nothing in QuickBooks yet: no section', async () => {
    const { loadPortalInvoices } = await import('@/app/my/[token]/invoices-data');
    TABLES.crm_invoices = [];
    expect(await loadPortalInvoices('proj-1')).toBeNull();
  });
});
