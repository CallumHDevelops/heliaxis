import { beforeEach, describe, expect, it, vi } from 'vitest';
import { randomBytes } from 'node:crypto';
import { PDFDocument } from 'pdf-lib';
import { iline, row } from './invoices-fixtures';
import type { InvoiceRow } from '@/lib/invoices/types';

// The QuickBooks client's own dependencies, as tests/qbo-client.test.ts mocks them: no database, no real token.
const logged: Record<string, unknown>[] = [];
vi.mock('@/lib/qbo/store', () => ({
  dbTokenStore: {},
  getRealmId: async () => '9341458786495285',
  logSync: async (e: Record<string, unknown>) => {
    logged.push(e);
  },
  touchLastSync: async () => undefined,
}));
vi.mock('@/lib/qbo/token-manager', async (orig) => {
  const real = await orig<typeof import('@/lib/qbo/token-manager')>();
  return { ...real, createTokenManager: () => ({ getAccessToken: async () => 'token-abc' }) };
});
process.env.QBO_TOKEN_KEY = randomBytes(32).toString('base64');
process.env.QBO_ENV = 'sandbox';

const { bankReference, documentLabel, invoiceFacts, invoiceFileName, invoicePdf, sha256Hex } = await import('@/lib/invoices/pdf');
const { attachRequestId, bankFrom, invoiceDocKey, noticesOnFor, publishAfterPush, publishInvoice } = await import('@/lib/invoices/publish');
const { publishReceipt, receiptDocKey, receiptFacts, receiptPdf } = await import('@/lib/invoices/receipt');
const { attachableMetadata, uploadAttachable, uploadForm } = await import('@/lib/qbo/attachable');
const { applyQboToInvoices } = await import('@/lib/qbo/payments-apply');

type Ctx = Parameters<typeof invoiceFacts>[1];
const ctx = (over: Partial<Ctx> = {}): Ctx => ({
  projectRef: 'HX-0198PVBS',
  customerRef: 'HX-0198',
  quoteNumber: 'Q-1004',
  installDate: '2026-11-12T08:00:00Z',
  billTo: { name: 'Sam Example', address: '1 High Street, Swansea, SA1 1AA', email: 'sam@example.com' },
  site: '1 High Street, SA1 1AA',
  creditForDocNumber: null,
  bank: null,
  ...over,
});

/** A pushed deposit invoice: HAP's £1,000 + 5% VAT, and QuickBooks' figures read back (1042, £1,050.00, £50.00). */
const pushed = (over: Partial<InvoiceRow> = {}): InvoiceRow =>
  row({
    lines: [iline('l1', 100000, 5, { description: 'Deposit for Solar and battery (Q-1004)' })],
    status: 'pushed',
    title: 'Deposit: Solar and battery (Q-1004)',
    qbo_invoice_id: '55',
    qbo_doc_number: '1042',
    qbo_total_pence: 105000,
    qbo_tax_pence: 5000,
    issue_date: '2026-11-20',
    due_date: '2026-11-27',
    ...over,
  });

const factsOf = (inv: InvoiceRow, c: Ctx = ctx()) => {
  const r = invoiceFacts(inv, c);
  if (!('facts' in r)) throw new Error(r.refused);
  return r.facts;
};

describe('the official invoice PDF', () => {
  it('uses the figures read back from QuickBooks, and refuses until it has them', () => {
    const f = factsOf(pushed({ gross_pence: 104999, vat_pence: 4999 }));
    expect(f).toMatchObject({ docNumber: '1042', totalPence: 105000, taxPence: 5000, projectRef: 'HX-0198PVBS', quoteNumber: 'Q-1004', due: '2026-11-27' });
    expect(invoiceFacts(pushed({ qbo_invoice_id: null }), ctx())).toEqual({ refused: 'The invoice is not in QuickBooks yet.' });
    expect(invoiceFacts(pushed({ qbo_doc_number: null }), ctx())).toEqual({ refused: 'QuickBooks has not given this invoice a number.' });
    expect('refused' in invoiceFacts(pushed({ qbo_total_pence: null }), ctx())).toBe(true);
    expect('refused' in invoiceFacts(pushed(), ctx({ projectRef: null }))).toBe(true);
  });

  it('asks for the invoice number and project ref as the bank reference, and names the file by them', () => {
    const f = factsOf(pushed());
    expect(bankReference(f)).toBe('1042 HX-0198PVBS');
    expect(documentLabel(f)).toBe('Invoice 1042');
    expect(invoiceFileName(f)).toBe('HX-0198PVBS Invoice 1042.pdf');
    expect(documentLabel({ kind: 'credit_note', docNumber: '1043' })).toBe('Credit note 1043');
  });

  it('prints bank details only when all three are stored', () => {
    expect(bankFrom(null)).toBeNull();
    expect(bankFrom({ bank_account_name: 'Heliaxis Ltd', bank_sort_code: '', bank_account_number: '12345678' })).toBeNull();
    expect(bankFrom({ bank_account_name: 'Heliaxis Ltd', bank_sort_code: '12-34-56', bank_account_number: '12345678' })).toEqual({ accountName: 'Heliaxis Ltd', sortCode: '12-34-56', accountNumber: '12345678' });
  });

  it('is the same bytes every time for the same invoice (a stable sha256), in three pages with the Heliaxis title', async () => {
    const f = factsOf(pushed());
    const a = await invoicePdf(f);
    await new Promise((r) => setTimeout(r, 1100)); // a second later: no clock in the file
    const b = await invoicePdf(f);
    expect(Buffer.from(a.slice(0, 5)).toString()).toBe('%PDF-');
    expect(sha256Hex(a)).toBe(sha256Hex(b));
    const doc = await PDFDocument.load(a);
    expect(doc.getPageCount()).toBe(3); // cover, items, how to pay
    expect(doc.getTitle()).toBe('Invoice 1042 Deposit invoice – HX-0198PVBS');
    expect(doc.getCreationDate()?.toISOString()).toBe('2026-11-20T12:00:00.000Z');
  });

  it('a new version, a different total or bank details make different bytes', async () => {
    const base = sha256Hex(await invoicePdf(factsOf(pushed())));
    expect(sha256Hex(await invoicePdf(factsOf(pushed({ version: 2 }))))).not.toBe(base);
    expect(sha256Hex(await invoicePdf(factsOf(pushed({ qbo_total_pence: 105001 }))))).not.toBe(base);
    expect(sha256Hex(await invoicePdf(factsOf(pushed(), ctx({ bank: { accountName: 'Heliaxis Ltd', sortCode: '12-34-56', accountNumber: '12345678' } }))))).not.toBe(base);
  });

  it('a credit note has no due date and names the invoice it corrects', async () => {
    const f = factsOf(pushed({ kind: 'credit_note', credit_for: 'i0', qbo_doc_number: 'CN-7', due_date: '2026-12-01' }), ctx({ creditForDocNumber: '1042' }));
    expect(f.due).toBeNull();
    expect(f.creditForDocNumber).toBe('1042');
    const doc = await PDFDocument.load(await invoicePdf(f));
    expect(doc.getTitle()).toBe('Credit note CN-7 Credit note – HX-0198PVBS');
  });
});

describe('the receipt', () => {
  const paid = () => pushed({ status: 'paid', paid_pence: 105000, paid_at: '2026-11-25T12:00:00.000Z' });
  const pays = [{ paid_on: '2026-11-25', amount_pence: 105000, method: 'bank_transfer', reference: '1042 HX-0198PVBS' }];

  it('only for a paid invoice, never a credit note', () => {
    expect(receiptFacts(pushed(), ctx(), pays)).toEqual({ refused: 'The invoice is not paid.' });
    expect(receiptFacts(pushed({ kind: 'credit_note', status: 'paid', paid_at: '2026-11-25T12:00:00Z' }), ctx(), pays)).toEqual({ refused: 'A credit note has no receipt.' });
    const r = receiptFacts(paid(), ctx(), pays);
    expect(r).toMatchObject({ facts: { docNumber: '1042', paidOn: '2026-11-25', totalPence: 105000, paidPence: 105000, receivedFrom: 'Sam Example' } });
  });

  it('is deterministic', async () => {
    const r = receiptFacts(paid(), ctx(), pays);
    if (!('facts' in r)) throw new Error();
    const a = await receiptPdf(r.facts);
    const b = await receiptPdf(r.facts);
    expect(sha256Hex(a)).toBe(sha256Hex(b));
    expect((await PDFDocument.load(a)).getTitle()).toBe('Receipt 1042 Payment receipt – HX-0198PVBS');
  });

  it('publishReceipt stores it as a receipt on the project, visible, and covers the notice when notices are off', async () => {
    const saved: { projectId: string; d: { key: string; category?: string; visible?: boolean; release?: string } }[] = [];
    const covered: string[][] = [];
    const deps = {
      load: async () => ({ invoice: paid(), ctx: ctx(), noticesOn: false, payments: pays }),
      saveDocument: async (projectId: string, d: { key: string; category?: string; visible?: boolean; release?: string }) => {
        saved.push({ projectId, d });
        return { status: 'saved' as const, doc: { id: 'doc-r1', version: 1, name: 'x' } };
      },
      coverNotices: async (ids: string[]) => {
        covered.push(ids);
      },
    };
    const r = await publishReceipt('i1', deps);
    expect(r).toMatchObject({ status: 'published', documentId: 'doc-r1' });
    expect(saved[0]).toMatchObject({ projectId: 'p1', d: { key: receiptDocKey('i1'), category: 'receipt', visible: true, release: 'now' } });
    expect(covered).toEqual([['doc-r1']]);
    expect(await publishReceipt('i1', { ...deps, load: async () => ({ invoice: pushed(), ctx: ctx(), noticesOn: true, payments: [] }) })).toEqual({ status: 'refused', message: 'The invoice is not paid.' });
  });
});

describe('the QuickBooks attachment', () => {
  beforeEach(() => {
    logged.length = 0;
  });

  it('metadata ties the file to the invoice with IncludeOnSend', () => {
    expect(attachableMetadata({ fileName: 'a.pdf', contentType: 'application/pdf', entityRef: { type: 'Invoice', value: '55' }, includeOnSend: true })).toEqual({
      AttachableRef: [{ EntityRef: { type: 'Invoice', value: '55' }, IncludeOnSend: true }],
      FileName: 'a.pdf',
      ContentType: 'application/pdf',
    });
  });

  it('uploads multipart to /upload with minorversion and requestid, the exact bytes, and logs a hash (never the file or token)', async () => {
    const bytes = new Uint8Array([37, 80, 68, 70, 45, 1, 2, 3]);
    const seen: { url: string; form: FormData; auth: string | null }[] = [];
    const fetchFn = (async (url: string, init: RequestInit) => {
      seen.push({ url, form: init.body as FormData, auth: new Headers(init.headers).get('Authorization') });
      return new Response(JSON.stringify({ AttachableResponse: [{ Attachable: { Id: '900', FileName: 'a.pdf', Size: 8 } }] }), { status: 200, headers: { intuit_tid: 'tid-9' } });
    }) as unknown as typeof fetch;
    const r = await uploadAttachable({ fileName: 'a.pdf', bytes, contentType: 'application/pdf', entityRef: { type: 'Invoice', value: '55' }, includeOnSend: true, requestId: 'hap-att-x', localId: 'i1', fetchFn });
    expect(r).toMatchObject({ id: '900', intuitTid: 'tid-9' });
    const u = new URL(seen[0].url);
    expect(u.pathname).toBe('/v3/company/9341458786495285/upload');
    expect(u.searchParams.get('minorversion')).toBe('75');
    expect(u.searchParams.get('requestid')).toBe('hap-att-x');
    expect(seen[0].auth).toBe('Bearer token-abc');
    const file = seen[0].form.get('file_content_01') as File;
    expect(new Uint8Array(await file.arrayBuffer())).toEqual(bytes);
    expect(JSON.parse(await (seen[0].form.get('file_metadata_01') as File).text()).AttachableRef[0].IncludeOnSend).toBe(true);
    expect(logged[0]).toMatchObject({ entity: 'Attachable', status: 'ok', qboId: '900', callClass: 'Core', payloadHash: sha256Hex(bytes) });
    expect(JSON.stringify(logged)).not.toContain('token-abc');
  });

  it('a fault in the upload answer is an error', async () => {
    const fetchFn = (async () => new Response(JSON.stringify({ AttachableResponse: [{ Fault: { Error: [{ Message: 'Bad file', code: '2000' }] } }] }), { status: 200 })) as unknown as typeof fetch;
    await expect(uploadAttachable({ fileName: 'a.pdf', bytes: new Uint8Array([1]), contentType: 'application/pdf', entityRef: { type: 'Invoice', value: '55' }, includeOnSend: true, requestId: 'r', fetchFn })).rejects.toThrow('Bad file');
    expect(logged[0]).toMatchObject({ status: 'error' });
  });

  it('a form can be built more than once (a retry sends a fresh body)', () => {
    const o = { fileName: 'a.pdf', bytes: new Uint8Array([1, 2]), contentType: 'application/pdf', entityRef: { type: 'CreditMemo' as const, value: '7' }, includeOnSend: true };
    expect(uploadForm(o)).not.toBe(uploadForm(o));
  });
});

describe('publishing after the push', () => {
  function fakeDeps(over: { invoice?: InvoiceRow; noticesOn?: boolean; uploadFails?: boolean; same?: boolean } = {}) {
    const state = {
      stored: [] as { projectId: string; key: string; name: string; bytes: Uint8Array; category?: string; visible?: boolean; release?: string; force?: boolean }[],
      uploaded: [] as { bytes: Uint8Array; requestId: string; entityRef: { type: string; value: string }; includeOnSend: boolean }[],
      linked: [] as { id: string; document_id: string; pdf_sha256: string }[],
      covered: [] as string[][],
    };
    const deps = {
      load: async () => ({ invoice: over.invoice ?? pushed(), ctx: ctx(), noticesOn: over.noticesOn ?? true }),
      saveDocument: async (projectId: string, d: { key: string; name: string; bytes: Uint8Array; category?: string; visible?: boolean; release?: string; force?: boolean }) => {
        state.stored.push({ projectId, ...d });
        return { status: over.same ? ('same' as const) : ('saved' as const), doc: { id: 'doc-1', version: 1, name: d.name } };
      },
      setInvoiceDocument: async (id: string, p: { document_id: string; pdf_sha256: string }) => {
        state.linked.push({ id, ...p });
      },
      coverNotices: async (ids: string[]) => {
        state.covered.push(ids);
      },
      upload: async (o: { bytes: Uint8Array; requestId: string; entityRef: { type: string; value: string }; includeOnSend: boolean }) => {
        if (over.uploadFails) throw new Error('QuickBooks down');
        state.uploaded.push(o);
        return { id: 'att-1', fileName: null, size: null, intuitTid: null };
      },
    };
    return { state, deps };
  }

  it('HAP, the portal and QuickBooks get the same file: the stored hash is the hash of the bytes uploaded', async () => {
    const { state, deps } = fakeDeps();
    const r = await publishInvoice('i1', 'admin-1', deps);
    expect(r).toMatchObject({ status: 'published', documentId: 'doc-1', attached: true, attachableId: 'att-1', warnings: [] });
    const stored = state.stored[0];
    const uploaded = state.uploaded[0];
    expect(sha256Hex(uploaded.bytes)).toBe(sha256Hex(stored.bytes));
    expect(state.linked[0]).toEqual({ id: 'i1', document_id: 'doc-1', pdf_sha256: sha256Hex(uploaded.bytes) });
    if (r.status === 'published') expect(r.sha256).toBe(sha256Hex(stored.bytes));
    // Stored the existing way: on the project, category invoice, visible in the portal now, under the invoice's own key.
    expect(stored).toMatchObject({ projectId: 'p1', key: invoiceDocKey('i1'), name: 'HX-0198PVBS Invoice 1042.pdf', category: 'invoice', visible: true, release: 'now', force: true });
    // Attached to the QuickBooks invoice, sent with it, with a requestid fixed for the invoice, version and file.
    expect(uploaded).toMatchObject({ entityRef: { type: 'Invoice', value: '55' }, includeOnSend: true, requestId: attachRequestId('i1', 1, sha256Hex(stored.bytes)) });
    expect(state.covered).toEqual([]); // notices on: the portal's own notice goes
  });

  it('publishing again gives the same file and the same requestid (no second attachment)', async () => {
    const a = fakeDeps();
    const b = fakeDeps({ same: true });
    await publishInvoice('i1', 'admin-1', a.deps);
    await publishInvoice('i1', 'admin-1', b.deps);
    expect(b.state.uploaded[0].requestId).toBe(a.state.uploaded[0].requestId);
    expect(sha256Hex(b.state.uploaded[0].bytes)).toBe(sha256Hex(a.state.uploaded[0].bytes));
  });

  it('a corrected version is a new file under the same key (the store archives the old one, keeping it in history)', async () => {
    const a = fakeDeps();
    const b = fakeDeps({ invoice: pushed({ version: 2 }) });
    await publishInvoice('i1', 'admin-1', a.deps);
    await publishInvoice('i1', 'admin-1', b.deps);
    expect(b.state.stored[0].key).toBe(a.state.stored[0].key);
    expect(sha256Hex(b.state.stored[0].bytes)).not.toBe(sha256Hex(a.state.stored[0].bytes));
    expect(b.state.uploaded[0].requestId).not.toBe(a.state.uploaded[0].requestId);
  });

  it('a credit note is attached to the credit memo', async () => {
    const { state, deps } = fakeDeps({ invoice: pushed({ kind: 'credit_note', credit_for: 'i0', qbo_invoice_id: '77', qbo_doc_number: 'CN-7' }) });
    await publishInvoice('i9', 'admin-1', deps);
    expect(state.uploaded[0].entityRef).toEqual({ type: 'CreditMemo', value: '77' });
  });

  it('notices off for this customer: the document is in the portal but its notice is covered', async () => {
    const { state, deps } = fakeDeps({ noticesOn: false });
    await publishInvoice('i1', 'admin-1', deps);
    expect(state.covered).toEqual([['doc-1']]);
    expect(noticesOnFor(null)).toBe(true); // default on
    expect(noticesOnFor({ portal_notices: true })).toBe(true);
    expect(noticesOnFor({ portal_notices: false })).toBe(false);
  });

  it('drafts, voids and totals mismatches are never published', async () => {
    for (const [inv, status] of [
      [pushed({ status: 'draft' }), 'refused'],
      [pushed({ status: 'void' }), 'refused'],
      [pushed({ totals_mismatch: true }), 'held'],
    ] as const) {
      const { state, deps } = fakeDeps({ invoice: inv });
      expect((await publishInvoice('i1', 'admin-1', deps)).status).toBe(status);
      expect(state.stored).toEqual([]);
      expect(state.uploaded).toEqual([]);
    }
  });

  it('QuickBooks refusing the attachment leaves the PDF in HAP and the portal, with a warning to publish again', async () => {
    const { state, deps } = fakeDeps({ uploadFails: true });
    const r = await publishInvoice('i1', 'admin-1', deps);
    expect(r).toMatchObject({ status: 'published', attached: false });
    expect(state.linked).toHaveLength(1);
    if (r.status === 'published') expect(r.warnings[0]).toContain('Publish it again');
  });

  it('publishAfterPush never throws: it returns what staff should be told', async () => {
    const { deps } = fakeDeps();
    expect(await publishAfterPush('i1', 'admin-1', deps)).toEqual([]);
    expect(await publishAfterPush('i1', 'admin-1', { ...deps, load: async () => Promise.reject(new Error('db down')) })).toEqual([
      'The invoice is in QuickBooks, but its PDF was not published to the customer’s portal. Publish it again from the invoice.',
    ]);
    expect(await publishAfterPush('i1', 'admin-1', fakeDeps({ invoice: pushed({ totals_mismatch: true }) }).deps)).toEqual([expect.stringContaining('totals differ')]);
  });
});

describe('the payments sync hook', () => {
  it('makes a receipt only for an invoice that has just become paid', async () => {
    const paidIds: string[] = [];
    const inv = (id: string, qbo: string, status: InvoiceRow['status'], paid: number) => ({ id, project_id: 'p1', kind: 'stage' as const, status, gross_pence: 1000, paid_pence: paid, qbo_invoice_id: qbo, qbo_doc_number: qbo, paid_at: null });
    const doc = (qbo_id: string, balance: number) => ({ qbo_id, total_pence: 1000, balance_pence: balance, active: true, txn_date: '2026-11-20', doc: {} });
    await applyQboToInvoices(undefined, {
      load: async () => ({
        invoices: [inv('a', '1', 'sent', 0), inv('b', '2', 'sent', 0), inv('c', '3', 'paid', 1000)],
        qboInvoices: { '1': doc('1', 0), '2': doc('2', 400), '3': doc('3', 0) },
        payments: [],
        hapPayments: [],
        projects: { p1: { id: 'p1', deposit_paid_at: null, deposit_ref: null } },
      }),
      write: async (plan) => ({ invoicesUpdated: plan.invoiceUpdates.map((u) => u.id), inserted: 0, linked: 0, updated: 0, depositsMarked: [], failed: 0 }),
      afterDepositPaid: async () => undefined,
      afterInvoicePaid: async (id) => {
        paidIds.push(id);
      },
      log: async () => undefined,
      now: () => new Date('2026-11-25T10:00:00Z'),
    });
    expect(paidIds).toEqual(['a']); // b is part paid (balance shown in the portal), c was already paid
  });
});
