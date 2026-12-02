import 'server-only';
import { createAdminClient } from '@/lib/supabase/admin';
import { currentGenerated, inputsHash, saveGenerated, type SaveGenerated } from '@/lib/documents/store';
import { DOCS_BUCKET } from '@/lib/crm/server';
import { coverDocumentNotices } from '@/lib/crm/portal-notify';
import { uploadAttachable, type UploadedAttachable, type UploadOptions } from '@/lib/qbo/attachable';
import { dbCustomerStore, hapCustomerFor } from '@/lib/qbo/customers';
import { toInvoiceRow } from '@/lib/qbo/push';
import { invoiceFacts, invoiceFileName, invoicePdf, sha256Hex, type BankDetails } from './pdf';
import type { InvoiceRow } from './types';

/**
 * After a push: the invoice's one official PDF, published (brief: "One invoice, the same for us and the customer" and
 * "Customer invoices in the portal").
 *
 *  1. One file per invoice version. The stored document is keyed on the invoice and its version (not on what it printed),
 *     so once a version is published its file is fixed: publishing again reuses the stored bytes, even if something round
 *     the invoice (the install date, an address, the bank details) has changed since. Only a new version (a correction)
 *     makes a new file. The first time, the PDF is made from QuickBooks' figures (invoicePdf) and its sha256 taken.
 *  2. It is stored the way every generated document is (documents/store.ts saveGenerated): crm-docs storage and a
 *     crm_documents row, category 'invoice', on the invoice's project, visible to the customer at once (release 'now').
 *     The portal's own trigger (portal-doc-notices.sql) queues the "new document" notice; if the customer's notices are off
 *     (enquiries.portal_notices = false, see supabase/portal-finance-notices.sql) it is marked covered, so nothing is sent.
 *     A later version of the same invoice is a new version under the same key: the older one is archived, so it leaves the
 *     portal list but stays in the history.
 *  3. crm_invoices.document_id and pdf_sha256 are saved.
 *  4. The same bytes are attached to the QuickBooks invoice (or credit memo) as an Attachable with IncludeOnSend, so the
 *     customer gets HAP's PDF when the invoice is sent, once per file: the Attachable's id and the file's sha256 are kept
 *     (crm_invoices.qbo_attachable_id / qbo_attachable_sha256, supabase/invoice-attachables.sql) and a file already
 *     attached is not uploaded again. The requestid is fixed for the invoice, version and file as well, so a retry never
 *     attaches twice. A new version's file is attached alongside; nothing is removed in QuickBooks, so staff are told to
 *     untick the old attachment there.
 *
 * Nothing is emailed here: publishing to the customer's own portal is the only outward step, as the brief allows.
 */

export const invoiceDocKey = (invoiceId: string) => `INVOICE-${invoiceId}`;
/** What an invoice's stored document is made from: the invoice and its version, so each version has one fixed file. */
export const invoiceDocInputs = (inv: Pick<InvoiceRow, 'id' | 'version'>) => ({ invoice: inv.id, version: inv.version });
/** Fixed for the invoice, its version and the file: the same upload is never attached twice. */
export const attachRequestId = (invoiceId: string, version: number, sha: string) => `hap-att-${invoiceId}-v${version}-${sha.slice(0, 16)}`;

export type PublishContext = Parameters<typeof invoiceFacts>[1];
export type StoredDoc = { id: string; version: number; name: string };
/** The QuickBooks attachment already made for this invoice: its Attachable id and the sha256 of the file attached. */
export type AttachedFile = { id: string; sha256: string | null };

export type PublishDeps = {
  load(invoiceId: string): Promise<{ invoice: InvoiceRow; ctx: PublishContext; noticesOn: boolean; attached?: AttachedFile | null } | null>;
  /** The current stored document under this key, if it was made from these inputs (this invoice version), with its bytes. */
  stored(projectId: string, key: string, inputs: unknown): Promise<{ doc: StoredDoc; bytes: Uint8Array } | null>;
  saveDocument(projectId: string, d: SaveGenerated): Promise<{ status: 'same' | 'saved' | 'out_of_date'; doc: StoredDoc }>;
  setInvoiceDocument(invoiceId: string, patch: { document_id: string; pdf_sha256: string }): Promise<void>;
  setAttachable(invoiceId: string, a: { qbo_attachable_id: string; qbo_attachable_sha256: string }): Promise<void>;
  coverNotices(documentIds: string[]): Promise<void>;
  upload(o: UploadOptions): Promise<UploadedAttachable>;
};

export type PublishOutcome =
  | { status: 'published'; documentId: string; sha256: string; version: number; newVersion: boolean; attached: boolean; attachableId: string | null; warnings: string[] }
  | { status: 'held'; message: string }
  | { status: 'refused'; message: string };

export type PublishOptions = { deadline?: number };

export async function publishInvoice(invoiceId: string, actorId: string | null, deps: PublishDeps = dbPublishDeps(), opts: PublishOptions = {}): Promise<PublishOutcome> {
  const loaded = await deps.load(invoiceId);
  if (!loaded) return { status: 'refused', message: 'Invoice not found.' };
  const { invoice: inv, ctx, noticesOn } = loaded;
  if (inv.status === 'draft') return { status: 'refused', message: 'A draft is not published: push it to QuickBooks first.' };
  if (inv.status === 'void') return { status: 'refused', message: 'A voided invoice is not published.' };
  if (inv.totals_mismatch) return { status: 'held', message: 'Not published to the customer’s portal: QuickBooks’ totals differ from HAP’s. Check the invoice first.' };
  const made = invoiceFacts(inv, ctx);
  if ('refused' in made) return { status: 'refused', message: made.refused };
  const facts = made.facts;
  const key = invoiceDocKey(inv.id);
  const inputs = invoiceDocInputs(inv);

  // This version already published: its file is fixed. Reuse the stored bytes; never print it again from today's details.
  let doc: StoredDoc;
  let bytes: Uint8Array;
  let newVersion = false;
  const existing = await deps.stored(inv.project_id, key, inputs);
  if (existing) {
    ({ doc, bytes } = existing);
  } else {
    bytes = await invoicePdf(facts);
    const saved = await deps.saveDocument(inv.project_id, { key, name: invoiceFileName(facts), bytes, inputs, category: 'invoice', release: 'now', visible: true, force: true, by: actorId });
    if (saved.status === 'saved') {
      doc = saved.doc;
      newVersion = true;
      if (!noticesOn) await deps.coverNotices([saved.doc.id]).catch(() => null);
    } else {
      // Saved meanwhile by another publish: that file is the official one.
      const again = await deps.stored(inv.project_id, key, inputs);
      if (!again) throw new Error('The stored invoice PDF could not be read back.');
      ({ doc, bytes } = again);
    }
  }
  const sha = sha256Hex(bytes);
  await deps.setInvoiceDocument(inv.id, { document_id: doc.id, pdf_sha256: sha });

  const warnings: string[] = [];
  const prior = loaded.attached ?? null;
  if (prior && prior.sha256 === sha) {
    return { status: 'published', documentId: doc.id, sha256: sha, version: doc.version, newVersion, attached: true, attachableId: prior.id, warnings };
  }
  let attachableId: string | null = null;
  try {
    const att = await deps.upload({
      fileName: invoiceFileName(facts),
      bytes,
      contentType: 'application/pdf',
      entityRef: { type: inv.kind === 'credit_note' ? 'CreditMemo' : 'Invoice', value: inv.qbo_invoice_id! },
      includeOnSend: true,
      requestId: attachRequestId(inv.id, inv.version, sha),
      localId: inv.id,
      actor: actorId,
      deadline: opts.deadline,
    });
    attachableId = att.id;
    await deps.setAttachable(inv.id, { qbo_attachable_id: att.id, qbo_attachable_sha256: sha }).catch(() => null);
    if (prior) warnings.push(`QuickBooks still holds the earlier PDF of this invoice (attachment ${prior.id}), set to go out with it. Untick “Include on send” for it in QuickBooks before sending.`);
  } catch {
    warnings.push('The invoice PDF is in HAP and the customer’s portal, but QuickBooks did not take it as an attachment. Publish it again to retry.');
  }
  return { status: 'published', documentId: doc.id, sha256: sha, version: doc.version, newVersion, attached: !!attachableId, attachableId, warnings };
}

export const PUBLISH_SLOW = 'The invoice is in QuickBooks; its PDF is still being published. Check the customer’s portal shortly, and publish it again from the invoice if it is not there.';

/**
 * For the push route: publish straight after a successful push. Never throws; returns what staff should be told. With a
 * deadline (epoch ms), it answers by then whatever happens, so the push's own answer always reaches staff.
 */
export async function publishAfterPush(invoiceId: string, actorId: string | null, deps?: PublishDeps, opts: PublishOptions = {}): Promise<string[]> {
  const work = (async () => {
    try {
      const r = await publishInvoice(invoiceId, actorId, deps, opts);
      if (r.status === 'published') return r.warnings;
      return [r.message];
    } catch {
      return ['The invoice is in QuickBooks, but its PDF was not published to the customer’s portal. Publish it again from the invoice.'];
    }
  })();
  if (opts.deadline == null) return work;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<string[]>((r) => {
    timer = setTimeout(() => r([PUBLISH_SLOW]), Math.max(0, opts.deadline! - Date.now()));
  });
  try {
    return await Promise.race([work, late]);
  } finally {
    clearTimeout(timer);
  }
}

// ---------------------------------------------------------------------------------------------------------------------------
// The database side
// ---------------------------------------------------------------------------------------------------------------------------

const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);

/** The company's bank details, only if all three are stored in company_settings. None stored: the PDF shows the references only. */
export function bankFrom(row: Record<string, unknown> | null | undefined): BankDetails | null {
  const accountName = str(row?.bank_account_name);
  const sortCode = str(row?.bank_sort_code);
  const accountNumber = str(row?.bank_account_number);
  return accountName && sortCode && accountNumber ? { accountName, sortCode, accountNumber } : null;
}

/** Portal notices for this customer: on unless the customer's enquiry says portal_notices = false (default on). */
export const noticesOnFor = (enquiry: Record<string, unknown> | null | undefined) => enquiry?.portal_notices !== false;

/** Everything round the invoice the PDF needs, read through the service role (the push route has checked the admin). */
export async function loadPublishContext(inv: InvoiceRow): Promise<{ ctx: PublishContext; noticesOn: boolean } | null> {
  const db = createAdminClient();
  const project = await dbCustomerStore().loadProject(inv.project_id);
  if (!project) return null;
  const customer = hapCustomerFor(project);
  const [quote, credited, company, enquiry] = await Promise.all([
    inv.quote_id ? db.from('crm_quotes').select('number').eq('id', inv.quote_id).maybeSingle().then((r) => r.data as { number?: string } | null) : Promise.resolve(null),
    inv.credit_for ? db.from('crm_invoices').select('qbo_doc_number').eq('id', inv.credit_for).maybeSingle().then((r) => r.data as { qbo_doc_number?: string } | null) : Promise.resolve(null),
    db.from('company_settings').select('*').eq('id', 1).maybeSingle().then((r) => (r.error ? null : (r.data as Record<string, unknown> | null)), () => null),
    project.enquiry ? db.from('enquiries').select('*').eq('id', project.enquiry.id).maybeSingle().then((r) => r.data as Record<string, unknown> | null) : Promise.resolve(null),
  ]);
  const site = [project.address, project.postcode].map(str).filter(Boolean).join(', ') || null;
  const billingAddress = customer ? [...customer.billing.lines, customer.billing.postcode].filter(Boolean).join(', ') || null : null;
  return {
    noticesOn: noticesOnFor(enquiry),
    ctx: {
      projectRef: project.project_ref,
      customerRef: customer?.ref ?? project.enquiry?.customer_ref ?? null,
      quoteNumber: str(quote?.number),
      installDate: project.install_at,
      billTo: { name: customer?.name ?? project.enquiry?.name ?? 'Customer', address: billingAddress, email: customer?.email ?? null },
      site,
      creditForDocNumber: str(credited?.qbo_doc_number),
      bank: bankFrom(company),
    },
  };
}

export function dbPublishDeps(): PublishDeps {
  const db = createAdminClient();
  return {
    async load(invoiceId) {
      const { data } = await db.from('crm_invoices').select('*').eq('id', invoiceId).maybeSingle();
      if (!data) return null;
      const invoice = toInvoiceRow(data as Record<string, unknown>);
      const c = await loadPublishContext(invoice);
      const raw = data as Record<string, unknown>;
      const attached = str(raw.qbo_attachable_id) ? { id: str(raw.qbo_attachable_id)!, sha256: str(raw.qbo_attachable_sha256) } : null;
      return c ? { invoice, ...c, attached } : null;
    },
    async stored(projectId, key, inputs) {
      const cur = await currentGenerated(db, projectId, key);
      if (!cur || cur.inputs_hash !== inputsHash(inputs)) return null;
      const { data, error } = await db.storage.from(DOCS_BUCKET).download(cur.storage_path);
      if (error || !data) throw new Error('The stored invoice PDF could not be read.');
      return { doc: { id: String(cur.id), version: Number(cur.version) || 1, name: cur.name }, bytes: new Uint8Array(await data.arrayBuffer()) };
    },
    async setAttachable(invoiceId, a) {
      // Before supabase/invoice-attachables.sql this fails quietly: the fixed requestid still stops a second attachment.
      await db.from('crm_invoices').update(a).eq('id', invoiceId);
    },
    async saveDocument(projectId, d) {
      const r = await saveGenerated(db, projectId, d);
      return { status: r.status, doc: { id: String(r.doc.id), version: Number(r.doc.version) || 1, name: r.doc.name } };
    },
    async setInvoiceDocument(invoiceId, patch) {
      const { error } = await db.from('crm_invoices').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', invoiceId);
      if (error) throw new Error('The invoice PDF was stored but could not be linked to the invoice.');
    },
    coverNotices: (ids) => coverDocumentNotices(db, ids),
    upload: (o) => uploadAttachable(o),
  };
}
