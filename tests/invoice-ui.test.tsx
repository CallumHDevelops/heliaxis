import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { qboLink } from '@/lib/finance/format';
import { summarise, toPanelInvoice, type CustomerCard, type ProjectFinanceData } from '@/lib/finance/project-finance';
import type { InvoiceRow } from '@/lib/invoices/types';
import { iline, row } from './invoices-fixtures';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: () => undefined, push: () => undefined }), usePathname: () => '/admin/crm/p1' }));

const TODAY = '2026-12-02';
const link = (id: string) => qboLink('Invoice', id, 'sandbox');

function data(rows: InvoiceRow[], over: Partial<ProjectFinanceData> = {}): ProjectFinanceData {
  return {
    project: { id: '11111111-1111-4111-8111-111111111111', ref: 'HX-0198PVBS', title: 'Solar and battery' },
    customer: { ref: 'HX-0198', name: 'Henry Price', email: 'henry@example.com', kind: 'domestic' },
    today: TODAY,
    summary: summarise(rows, TODAY),
    invoices: rows.map((r) => toPanelInvoice(r, TODAY, link)).reverse(),
    qbo: { connected: true, customerLinked: false, projectLinked: false, projectUrl: null, openPence: null },
    canPush: true,
    ...over,
  };
}

const draft = row({ id: 'dr', kind: 'final', status: 'draft', due_date: '2026-12-30', lines: [iline('a', 500000, 5, { description: 'Solar PV system' }), iline('d', -100000, 5, { kind: 'deduction', description: 'Deposit invoice 1042' })] });
const blocked = { ...draft, id: 'bl', warnings: [{ level: 'block' as const, code: 'unmapped_rate', message: 'VAT 5% has no QuickBooks tax code.' }] };
const pushed = row({ id: 'pu', kind: 'deposit', status: 'pushed', qbo_invoice_id: '77', qbo_doc_number: '1042', due_date: '2026-11-20', totals_mismatch: true, qbo_total_pence: 120001, qbo_tax_pence: 20001, lines: [iline('x', 100000, 20)] });
const paid = row({ id: 'pa', kind: 'stage', status: 'paid', paid_pence: 52500, qbo_invoice_id: '78', qbo_doc_number: '1043', lines: [iline('y', 50000, 5)] });

describe('Finance tab on a project', () => {
  it('the headline, every invoice with its status in words, the QuickBooks link and the mismatch warning', async () => {
    const { FinancePanelView } = await import('@/app/admin/crm/[id]/finance/FinancePanel');
    const html = renderToStaticMarkup(<FinancePanelView data={data([pushed, paid, draft])} onNew={() => undefined} onOpen={() => undefined} />);
    expect(html).toContain('Invoiced');
    expect(html).toContain('£1,725.00'); // 1,200 + 525
    expect(html).toContain('Outstanding');
    expect(html).toContain('12 days'); // the deposit is 12 days past due
    expect(html).toContain('Overdue 12 days');
    expect(html).toContain('Pushed');
    expect(html).toContain('Paid');
    expect(html).toContain('Draft');
    expect(html).toContain('Invoice 1042');
    expect(html).toContain('Not numbered yet');
    expect(html).toContain('https://app.sandbox.qbo.intuit.com/app/invoice?txnId=77');
    expect(html).toContain('Totals mismatch — check before sending');
    expect(html).toContain('QuickBooks: total £1,200.01');
    expect(html).toContain('1 draft (£4,200.00) not yet in QuickBooks');
    for (const b of ['New deposit invoice', 'New stage invoice', 'New final invoice', 'Credit note']) expect(html).toContain(b);
    expect(html).not.toMatch(/<button(?![^>]*type="button")/); // every button is a real type="button"
  });

  it('empty project, QuickBooks disconnected, a finance member (no push), and credit notes only once something is sent', async () => {
    const { FinancePanelView } = await import('@/app/admin/crm/[id]/finance/FinancePanel');
    const html = renderToStaticMarkup(<FinancePanelView data={data([], { canPush: false, qbo: { connected: false, customerLinked: false, projectLinked: false, projectUrl: null, openPence: null } })} onNew={() => undefined} onOpen={() => undefined} />);
    expect(html).toContain('No invoices yet');
    expect(html).toContain('QuickBooks is not connected');
    expect(html).toContain('Only an admin can push them to QuickBooks');
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Credit note</);
  });

  it('says when QuickBooks shows a different open balance', async () => {
    const { FinancePanelView } = await import('@/app/admin/crm/[id]/finance/FinancePanel');
    const html = renderToStaticMarkup(<FinancePanelView data={data([pushed], { qbo: { connected: true, customerLinked: true, projectLinked: true, projectUrl: 'https://q/p', openPence: 100 } })} onNew={() => undefined} onOpen={() => undefined} />);
    expect(html).toContain('QuickBooks shows £1.00 open on this project');
    expect(html).toContain('Project in QuickBooks');
  });

  it('an unused credit note does not read as a QuickBooks mismatch', async () => {
    const { FinancePanelView } = await import('@/app/admin/crm/[id]/finance/FinancePanel');
    const sent = row({ id: 'se', kind: 'final', status: 'sent', qbo_invoice_id: '80', due_date: '2026-12-20', lines: [iline('x', 100000, 20)] });
    const cn = row({ id: 'cn', kind: 'credit_note', status: 'pushed', credit_for: 'se', qbo_invoice_id: 'CM1', lines: [iline('k', 20000, 20)] });
    // QuickBooks: invoice open £1,200 less credit memo open £240 = £960, the same as HAP's outstanding.
    const qbo = { connected: true, customerLinked: true, projectLinked: true, projectUrl: 'https://q/p', openPence: 96000 };
    expect(renderToStaticMarkup(<FinancePanelView data={data([sent, cn], { qbo })} onNew={() => undefined} onOpen={() => undefined} />)).not.toContain('QuickBooks shows');
    // Fully paid with the credit unused: HAP is in credit by £240, QuickBooks nets to −£240. Still no warning.
    const paidAll = { ...sent, status: 'paid' as const, paid_pence: 120000 };
    expect(renderToStaticMarkup(<FinancePanelView data={data([paidAll, cn], { qbo: { ...qbo, openPence: -24000 } })} onNew={() => undefined} onOpen={() => undefined} />)).not.toContain('QuickBooks shows');
  });

  it('the stage and credit note forms', async () => {
    const { NewInvoiceSheet } = await import('@/app/admin/crm/[id]/finance/FinancePanel');
    const stage = renderToStaticMarkup(<NewInvoiceSheet kind="stage" invoices={[]} busy={false} error={null} onClose={() => undefined} onCreate={async () => true} />);
    expect(stage).toContain('New stage invoice');
    expect(stage).toContain('% of the quote');
    expect(stage).toContain('Amount (£, incl. VAT)');
    expect(stage).toContain('Nothing goes to QuickBooks or the customer');
    const sent = toPanelInvoice({ ...paid }, TODAY, link);
    const cn = renderToStaticMarkup(<NewInvoiceSheet kind="credit_note" invoices={[sent]} busy error={null} onClose={() => undefined} onCreate={async () => true} />);
    expect(cn).toContain('Invoice to credit');
    expect(cn).toContain('Stage 1043');
    expect(cn).toContain('Making the draft…');
  });
});

describe('the review sheet', () => {
  const sheet = async (inv: InvoiceRow, over: Partial<ProjectFinanceData> = {}, initialStep?: Parameters<typeof import('@/app/admin/crm/[id]/finance/InvoiceSheet').InvoiceSheet>[0]['initialStep']) => {
    const { InvoiceSheet } = await import('@/app/admin/crm/[id]/finance/InvoiceSheet');
    const d = data([inv], over);
    return renderToStaticMarkup(<InvoiceSheet inv={d.invoices[0]} data={d} onClose={() => undefined} onChanged={async () => undefined} initialStep={initialStep} />);
  };

  it('a draft: customer, lines, the deduction, VAT by rate, total, editable due date, edit / delete / push', async () => {
    const html = await sheet(draft);
    expect(html).toContain('HX-0198 · Henry Price');
    expect(html).toContain('Solar PV system');
    expect(html).toContain('Less: Deposit invoice 1042');
    expect(html).toContain('VAT at 5% on £4,000.00');
    expect(html).toContain('£4,200.00'); // total
    expect(html).toContain('type="date"');
    expect(html).toContain('Edit lines');
    expect(html).toContain('Delete draft');
    expect(html).toMatch(/<button[^>]*class="crm-btn crm-btn--solar[^"]*"(?![^>]*disabled)[^>]*>Push to QuickBooks</);
  });

  it('a block disables Push and says why', async () => {
    const html = await sheet(blocked);
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Push to QuickBooks</);
    expect(html).toContain('Stops the push: VAT 5% has no QuickBooks tax code.');
    expect(html).toContain('Push is off: VAT 5% has no QuickBooks tax code.');
  });

  it('a finance member sees no Push button', async () => {
    const html = await sheet(draft, { canPush: false });
    expect(html).not.toContain('Push to QuickBooks');
    expect(html).toContain('An admin pushes this to QuickBooks');
  });

  it('the push confirmation states what will be created', async () => {
    const html = await sheet(draft, {}, { kind: 'confirmPush' });
    expect(html).toContain('Push to QuickBooks?');
    expect(html).toContain('A QuickBooks customer for HX-0198 · Henry Price');
    expect(html).toContain('HX-0198PVBS · Henry Price under that customer');
    expect(html).toContain('One invoice against the project with the 2 lines below, total £4,200.00 including VAT.');
    expect(html).toContain('Push invoice for £4,200.00');
    expect(html).toContain('Nobody is emailed until you press Send');
    expect(html).not.toContain('portal'); // portal publishing does not exist yet: never claim it
  });

  it('choosing the QuickBooks customer: the candidates, one already linked elsewhere, and Create new', async () => {
    const html = await sheet(draft, {}, {
      kind: 'choose',
      message: 'More than one QuickBooks customer could be this one.',
      customer: { ref: 'HX-0198', name: 'Henry Price', email: 'henry@example.com', postcode: 'CF10 1AA' },
      candidates: [
        { id: '5', displayName: 'Henry Price', companyName: null, email: 'henry@example.com', postcode: 'CF10 1AA', balancePence: 0, linkedTo: null },
        { id: '6', displayName: 'H Price', companyName: null, email: null, postcode: 'CF10 1AA', balancePence: 12000, linkedTo: 'e9' },
      ],
    });
    expect(html).toContain('Which QuickBooks customer is this?');
    expect(html).toContain('H Price');
    expect(html).toContain('balance £120.00');
    expect(html).toContain('Already linked to another HAP customer');
    expect((html.match(/>Use this customer</g) ?? []).length).toBe(2);
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Use this customer</);
    expect(html).toContain('Create new customer');
  });

  it('a pushed invoice: Send is its own click, and the confirmation names the address', async () => {
    const view = await sheet(pushed);
    expect(view).toContain('Send to customer');
    expect(view).toContain('Totals mismatch — check before sending');
    expect(view).not.toContain('Edit lines');
    const confirm = await sheet(pushed, {}, { kind: 'confirmSend', flags: {}, warning: null });
    expect(confirm).toContain('QuickBooks will email invoice 1042 for £1,200.01 to <b>henry@example.com</b>');
    expect(confirm).toContain('Send to henry@example.com');
    const again = await sheet(pushed, {}, { kind: 'confirmSend', flags: { confirmMismatch: true }, warning: 'QuickBooks’ totals differ from HAP’s.' });
    expect(again).toContain('Send anyway');
  });

  it('no email address: Send is off and says so', async () => {
    const html = await sheet(pushed, { customer: { ref: 'HX-0198', name: 'Henry Price', email: null, kind: 'domestic' } });
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Send to customer</);
    expect(html).toContain('Add the customer’s email address in HAP');
  });
});

describe('QuickBooks card on contacts and organisations', () => {
  const card: CustomerCard = {
    customers: [{ qbo_id: 'C1', name: 'HX-0198 · Henry Price', balance_pence: 150000, url: 'https://app.sandbox.qbo.intuit.com/app/customerdetail?nameId=C1' }],
    balance_pence: 150000,
    overdue_pence: 100000,
    open: [{ qbo_id: 'I1', number: '1042', party: 'HX-0198PV · Henry Price', date: '2026-11-01', due_date: '2026-11-30', total_pence: 100000, balance_pence: 100000, overdue_days: 2, url: 'https://app.sandbox.qbo.intuit.com/app/invoice?txnId=I1' }],
    credit_pence: 0,
    linked: true,
  };

  it('balance, overdue, open invoices with links', async () => {
    const { QboCardView } = await import('@/app/admin/crm/contacts/[id]/QboCard');
    const html = renderToStaticMarkup(<QboCardView card={card} />);
    expect(html).toContain('£1,500.00');
    expect(html).toContain('£1,000.00 overdue');
    expect(html).toContain('Invoice 1042');
    expect(html).toContain('Overdue 2 days');
    expect(html).toContain('txnId=I1');
    expect(html).toContain('customerdetail?nameId=C1');
  });

  it('not in QuickBooks yet, and a read failure', async () => {
    const { QboCardView } = await import('@/app/admin/crm/contacts/[id]/QboCard');
    expect(renderToStaticMarkup(<QboCardView card={{ ...card, customers: [], open: [], linked: false }} />)).toContain('Not in QuickBooks yet');
    expect(renderToStaticMarkup(<QboCardView card={null} failed />)).toContain('could not be read');
  });

  it('renders nothing until the finance API answers (and so nothing for non-finance users)', async () => {
    const { QboCard } = await import('@/app/admin/crm/contacts/[id]/QboCard');
    expect(renderToStaticMarkup(<QboCard kind="contact" id="c1" />)).toBe('');
  });
});
