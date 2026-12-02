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
const { attachRequestId, bankFrom, invoiceDocInputs, invoiceDocKey, noticesOnFor, PUBLISH_SLOW, publishAfterPush, publishInvoice } = await import('@/lib/invoices/publish');
const { publishReceipt, receiptAfterPaid, receiptDocKey, receiptFacts, receiptPdf } = await import('@/lib/invoices/receipt');
const { attachableMetadata, attemptBudget, uploadAttachable, uploadForm } = await import('@/lib/qbo/attachable');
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

  it('credit is not money received: an invoice cleared (wholly or partly) by a credit note gets no receipt', async () => {
    // £1,050 cleared in QuickBooks by a credit note: paid_pence says 105000, but no payment was recorded.
    const r1 = receiptFacts(paid(), ctx(), []);
    expect('refused' in r1 && r1.refused).toContain('Receipt held');
    // £200 credit plus £850 paid: only the £850 is a payment, which does not cover the total.
    const part = [{ paid_on: '2026-11-25', amount_pence: 85000, method: 'bank_transfer', reference: null }];
    const r2 = receiptFacts(paid(), ctx(), part);
    expect('refused' in r2 && r2.refused).toContain('£850.00 of £1,050.00');
    // Paid in two payments that cover it: a receipt, and "Paid" is what the payments add up to.
    const two = [
      { paid_on: '2026-11-25', amount_pence: 55000, method: 'card', reference: null },
      { paid_on: '2026-11-21', amount_pence: 50000, method: 'bank_transfer', reference: 'x' },
    ];
    const r3 = receiptFacts(paid(), ctx(), two);
    expect(r3).toMatchObject({ facts: { paidPence: 105000, payments: [{ paid_on: '2026-11-21' }, { paid_on: '2026-11-25' }] } });
    // Nothing stored when held.
    const saved: unknown[] = [];
    const held = await publishReceipt('i1', {
      load: async () => ({ invoice: paid(), ctx: ctx(), noticesOn: true, payments: part }),
      saveDocument: async (_p: string, d: unknown) => {
        saved.push(d);
        return { status: 'saved' as const, doc: { id: 'x', version: 1, name: 'x' } };
      },
      coverNotices: async () => undefined,
    });
    expect(held.status).toBe('refused');
    expect(saved).toEqual([]);
  });

  it('after the sync marks it paid: a held receipt is written to the sync log for a person to check', async () => {
    const lines: Record<string, unknown>[] = [];
    const log = async (e: Record<string, unknown>) => {
      lines.push(e);
    };
    const deps = {
      load: async () => ({ invoice: paid(), ctx: ctx(), noticesOn: true, payments: [] }),
      saveDocument: async () => ({ status: 'saved' as const, doc: { id: 'x', version: 1, name: 'x' } }),
      coverNotices: async () => undefined,
    };
    expect(await receiptAfterPaid('i1', deps, log)).toMatchObject({ status: 'refused' });
    expect(lines[0]).toMatchObject({ entity: 'receipt', localId: 'i1', status: 'error', error: expect.stringContaining('Receipt held') });
    lines.length = 0;
    expect(await receiptAfterPaid('i1', { ...deps, load: async () => ({ invoice: paid(), ctx: ctx(), noticesOn: true, payments: pays }) }, log)).toMatchObject({ status: 'published' });
    expect(lines).toEqual([]);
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

  it('each attempt waits at most 20s, cut short by the deadline, and none starts without time left', () => {
    expect(attemptBudget(0, 20000)).toBe(20000);
    expect(attemptBudget(0, 20000, 50000)).toBe(20000);
    expect(attemptBudget(40000, 20000, 50000)).toBe(10000);
    expect(attemptBudget(49500, 20000, 50000)).toBe(0);
  });

  it('past the deadline it gives up rather than back off again; the abort signal carries the budget', async () => {
    let clock = 1000;
    const signals: AbortSignal[] = [];
    const fetchFn = (async (_u: string, init: RequestInit) => {
      signals.push(init.signal as AbortSignal);
      clock += 5000;
      return new Response('{}', { status: 429 });
    }) as unknown as typeof fetch;
    const o = { fileName: 'a.pdf', bytes: new Uint8Array([1]), contentType: 'application/pdf', entityRef: { type: 'Invoice' as const, value: '55' }, includeOnSend: true, requestId: 'r', fetchFn, sleep: async (ms: number) => void (clock += ms), now: () => clock };
    await expect(uploadAttachable({ ...o, deadline: 7500 })).rejects.toThrow('in time');
    expect(signals).toHaveLength(1);
    expect(signals[0]).toBeInstanceOf(AbortSignal);
    await expect(uploadAttachable({ ...o, deadline: 500 })).rejects.toThrow('in time'); // no time at all: nothing sent
    expect(signals).toHaveLength(1);
  });

  it('a form can be built more than once (a retry sends a fresh body)', () => {
    const o = { fileName: 'a.pdf', bytes: new Uint8Array([1, 2]), contentType: 'application/pdf', entityRef: { type: 'CreditMemo' as const, value: '7' }, includeOnSend: true };
    expect(uploadForm(o)).not.toBe(uploadForm(o));
  });
});

describe('publishing after the push', () => {
  function fakeDeps(over: { invoice?: InvoiceRow; noticesOn?: boolean; uploadFails?: boolean; same?: boolean; ctx?: Ctx; stored?: { bytes: Uint8Array; inputs: unknown } | null; attached?: { id: string; sha256: string | null } | null } = {}) {
    const state = {
      attachables: [] as { id: string; qbo_attachable_id: string; qbo_attachable_sha256: string }[],
      stored: [] as { projectId: string; key: string; name: string; bytes: Uint8Array; category?: string; visible?: boolean; release?: string; force?: boolean }[],
      uploaded: [] as { bytes: Uint8Array; requestId: string; entityRef: { type: string; value: string }; includeOnSend: boolean }[],
      linked: [] as { id: string; document_id: string; pdf_sha256: string }[],
      covered: [] as string[][],
    };
    const deps = {
      load: async () => ({ invoice: over.invoice ?? pushed(), ctx: over.ctx ?? ctx(), noticesOn: over.noticesOn ?? true, attached: over.attached ?? null }),
      stored: async (_projectId: string, _key: string, inputs: unknown) =>
        over.stored && JSON.stringify(over.stored.inputs) === JSON.stringify(inputs) ? { doc: { id: 'doc-1', version: 1, name: 'stored.pdf' }, bytes: over.stored.bytes } : null,
      setAttachable: async (id: string, a: { qbo_attachable_id: string; qbo_attachable_sha256: string }) => {
        state.attachables.push({ id, ...a });
      },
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

  it('the stored document is keyed on the invoice and its version, and the attachment is remembered', async () => {
    const { state, deps } = fakeDeps();
    await publishInvoice('i1', 'admin-1', deps);
    expect((state.stored[0] as unknown as { inputs: unknown }).inputs).toEqual(invoiceDocInputs({ id: 'i1', version: 1 }));
    expect(state.attachables).toEqual([{ id: 'i1', qbo_attachable_id: 'att-1', qbo_attachable_sha256: sha256Hex(state.stored[0].bytes) }]);
  });

  it('publishing again after details round the invoice changed reuses the published file: no new version, nothing uploaded twice', async () => {
    const first = fakeDeps();
    await publishInvoice('i1', 'admin-1', first.deps);
    const original = first.state.stored[0].bytes;
    const sha = sha256Hex(original);
    // The install date is set and the bank details stored after the push; staff press "Publish again".
    const changed = ctx({ installDate: '2027-01-15T08:00:00Z', bank: { accountName: 'Heliaxis Ltd', sortCode: '12-34-56', accountNumber: '12345678' } });
    expect(sha256Hex(await invoicePdf(factsOf(pushed(), changed)))).not.toBe(sha); // it would print differently today
    const again = fakeDeps({ ctx: changed, stored: { bytes: original, inputs: invoiceDocInputs({ id: 'i1', version: 1 }) }, attached: { id: 'att-1', sha256: sha } });
    const r = await publishInvoice('i1', 'admin-1', again.deps);
    expect(r).toMatchObject({ status: 'published', sha256: sha, newVersion: false, attached: true, attachableId: 'att-1', warnings: [] });
    expect(again.state.stored).toEqual([]); // nothing new stored, so the portal keeps one file
    expect(again.state.uploaded).toEqual([]); // QuickBooks already holds this file
    expect(again.state.linked[0].pdf_sha256).toBe(sha);
  });

  it('published but not yet attached: the stored bytes are attached, with the same requestid as before', async () => {
    const first = fakeDeps({ uploadFails: true });
    await publishInvoice('i1', 'admin-1', first.deps);
    const original = first.state.stored[0].bytes;
    const again = fakeDeps({ ctx: ctx({ installDate: null }), stored: { bytes: original, inputs: invoiceDocInputs({ id: 'i1', version: 1 }) } });
    await publishInvoice('i1', 'admin-1', again.deps);
    expect(sha256Hex(again.state.uploaded[0].bytes)).toBe(sha256Hex(original));
    expect(again.state.uploaded[0].requestId).toBe(attachRequestId('i1', 1, sha256Hex(original)));
  });

  it('saved meanwhile by another publish: the stored file is the official one', async () => {
    const other = new Uint8Array([37, 80, 68, 70, 9]);
    let reads = 0;
    const { state, deps } = fakeDeps({ same: true });
    const r = await publishInvoice('i1', 'admin-1', { ...deps, stored: async () => (reads++ ? { doc: { id: 'doc-1', version: 1, name: 'x' }, bytes: other } : null) });
    expect(r).toMatchObject({ status: 'published', sha256: sha256Hex(other) });
    expect(sha256Hex(state.uploaded[0].bytes)).toBe(sha256Hex(other));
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

  it('a new version is attached alongside the old one, and staff are told to untick the old one in QuickBooks', async () => {
    const { state, deps } = fakeDeps({ invoice: pushed({ version: 2 }), attached: { id: 'att-1', sha256: 'old' } });
    const r = await publishInvoice('i1', 'admin-1', deps);
    expect(state.uploaded).toHaveLength(1);
    if (r.status === 'published') expect(r.warnings[0]).toContain('attachment att-1');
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

  it('with a deadline, publishAfterPush answers by then even if QuickBooks hangs, and passes the deadline to the upload', async () => {
    const { deps } = fakeDeps();
    const seen: (number | undefined)[] = [];
    const hang = { ...deps, upload: (o: { deadline?: number }) => (seen.push(o.deadline), new Promise<never>(() => undefined)) };
    const deadline = Date.now() + 300;
    const t0 = Date.now();
    expect(await publishAfterPush('i1', 'admin-1', hang, { deadline })).toEqual([PUBLISH_SLOW]);
    expect(Date.now() - t0).toBeLessThan(2000);
    expect(seen).toEqual([deadline]);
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

  it('withdraws the receipt of an invoice that is no longer paid (a QuickBooks payment deleted or moved)', async () => {
    const unpaid: string[] = [];
    const paidIds: string[] = [];
    const inv = (id: string, qbo: string, status: InvoiceRow['status'], paid: number) => ({ id, project_id: 'p1', kind: 'stage' as const, status, gross_pence: 1000, paid_pence: paid, qbo_invoice_id: qbo, qbo_doc_number: qbo, paid_at: status === 'paid' ? '2026-11-20T12:00:00.000Z' : null });
    const doc = (qbo_id: string, balance: number) => ({ qbo_id, total_pence: 1000, balance_pence: balance, active: true, txn_date: '2026-11-20', doc: {} });
    await applyQboToInvoices(undefined, {
      load: async () => ({
        invoices: [inv('a', '1', 'paid', 1000), inv('b', '2', 'paid', 1000), inv('c', '3', 'paid', 1000)],
        qboInvoices: { '1': doc('1', 400), '2': doc('2', 1000), '3': doc('3', 0) },
        payments: [],
        hapPayments: [],
        projects: { p1: { id: 'p1', deposit_paid_at: null, deposit_ref: null } },
      }),
      write: async (plan) => ({ invoicesUpdated: plan.invoiceUpdates.map((u) => u.id), inserted: 0, linked: 0, updated: 0, depositsMarked: [], failed: 0 }),
      afterDepositPaid: async () => undefined,
      afterInvoicePaid: async (id) => void paidIds.push(id),
      afterInvoiceUnpaid: async (id) => void unpaid.push(id),
      log: async () => undefined,
      now: () => new Date('2026-11-25T10:00:00Z'),
    });
    expect(unpaid).toEqual(['a', 'b']);
    expect(paidIds).toEqual([]);
  });
});
