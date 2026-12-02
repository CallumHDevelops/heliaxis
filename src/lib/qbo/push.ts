import 'server-only';
import { createAdminClient } from '@/lib/supabase/admin';
import { pushRequestId, type InvoiceLine, type InvoiceRow, type InvoiceWarning } from '@/lib/invoices/types';
import { loadMappings } from '@/lib/qbo/mappings';
import { QboApiError, qboFetch } from './client';
import { CustomerConflictError, dbCustomerStore, ensureProjectSubCustomer, hapCustomerFor, type CustomerCandidate, type CustomerStore } from './customers';
import { toQboDocument } from './invoice-payload';
import { toPence } from './money';
import { logSync } from './store';
import { NotConnectedError } from './token-manager';

/**
 * Push a HAP invoice to QuickBooks (the admin's explicit "Push to QuickBooks" click) and send it (the separate "Send" click).
 *
 * Push: only a draft, only by an admin (the route checks). Customer and project sub-customer first (a customer match that needs
 * a choice stops here with the candidates). The invoice is created with requestid = pushRequestId(id, version), so a retry
 * after a timeout or a crash returns the same QuickBooks invoice instead of making a second one. QuickBooks' totals are read
 * back and compared with HAP's to the penny. Nothing is ever updated or deleted in QuickBooks here.
 *
 * Send: only a pushed invoice. Uses QuickBooks' own send endpoint, so QuickBooks records that (and when, and to whom) it was
 * emailed; see sendInvoice for why. If the invoice has changed in QuickBooks since the push (its SyncToken moved), nothing is
 * sent until an admin confirms, and HAP's copy is never written over QuickBooks'.
 */

// ---------------------------------------------------------------------------------------------------------------------------
// The invoice store
// ---------------------------------------------------------------------------------------------------------------------------

export type PushedPatch = {
  qbo_invoice_id: string;
  qbo_doc_number: string | null;
  qbo_sync_token: string | null;
  qbo_total_pence: number;
  qbo_tax_pence: number;
  totals_mismatch: boolean;
  push_request_id: string;
  pushed_by: string;
  pushed_at: string;
  warnings: InvoiceWarning[];
};

export type InvoiceStore = {
  get(id: string): Promise<InvoiceRow | null>;
  quoteNumber(quoteId: string): Promise<string | null>;
  /** Records the requestid about to be used, while the invoice is still a draft. */
  setRequestId(id: string, requestId: string): Promise<void>;
  /**
   * Clears that requestid after QuickBooks definitely refused the create (nothing was made), so the draft can be edited or
   * deleted again. Only while the row is still a draft, not in QuickBooks, and still holds this same requestid.
   */
  clearRequestId(id: string, requestId: string): Promise<void>;
  /** draft → pushed. False if it was no longer a draft. */
  markPushed(id: string, patch: PushedPatch): Promise<boolean>;
  /**
   * Claims the send (sent_at set while still 'pushed' and not yet claimed, or claimed before `staleBefore` by a send that
   * never finished), so a double click sends once.
   */
  claimSend(id: string, at: string, staleBefore: string): Promise<boolean>;
  releaseSend(id: string): Promise<void>;
  markSent(id: string, patch: { sent_at: string; qbo_sync_token: string | null }): Promise<void>;
};

const num = (v: unknown) => (v == null ? 0 : Number(v) || 0);
const numOrNull = (v: unknown) => (v == null ? null : Number(v));

/** A crm_invoices row as HAP reads it (bigints as numbers, jsonb as arrays). */
export function toInvoiceRow(r: Record<string, unknown>): InvoiceRow {
  return {
    ...(r as unknown as InvoiceRow),
    lines: Array.isArray(r.lines) ? (r.lines as InvoiceLine[]) : [],
    warnings: Array.isArray(r.warnings) ? (r.warnings as InvoiceWarning[]) : [],
    net_pence: num(r.net_pence),
    vat_pence: num(r.vat_pence),
    gross_pence: num(r.gross_pence),
    paid_pence: num(r.paid_pence),
    qbo_total_pence: numOrNull(r.qbo_total_pence),
    qbo_tax_pence: numOrNull(r.qbo_tax_pence),
    version: num(r.version) || 1,
    totals_mismatch: r.totals_mismatch === true,
  };
}

export function dbInvoiceStore(): InvoiceStore {
  const db = createAdminClient();
  const now = () => new Date().toISOString();
  return {
    async get(id) {
      const { data } = await db.from('crm_invoices').select('*').eq('id', id).maybeSingle();
      return data ? toInvoiceRow(data as Record<string, unknown>) : null;
    },
    async quoteNumber(quoteId) {
      const { data } = await db.from('crm_quotes').select('number').eq('id', quoteId).maybeSingle();
      return ((data as { number?: string } | null)?.number as string) ?? null;
    },
    async setRequestId(id, requestId) {
      await db.from('crm_invoices').update({ push_request_id: requestId, updated_at: now() }).eq('id', id).eq('status', 'draft');
    },
    async clearRequestId(id, requestId) {
      await db
        .from('crm_invoices')
        .update({ push_request_id: null, updated_at: now() })
        .eq('id', id)
        .eq('status', 'draft')
        .is('qbo_invoice_id', null)
        .eq('push_request_id', requestId);
    },
    async markPushed(id, patch) {
      const { data, error } = await db.from('crm_invoices').update({ ...patch, status: 'pushed', updated_at: now() }).eq('id', id).eq('status', 'draft').select('id');
      if (error) throw new Error('The invoice is in QuickBooks but HAP could not save that. Push again: it will not make a second invoice.');
      return (data ?? []).length === 1;
    },
    async claimSend(id, at, staleBefore) {
      const { data } = await db
        .from('crm_invoices')
        .update({ sent_at: at, updated_at: now() })
        .eq('id', id)
        .eq('status', 'pushed')
        .or(`sent_at.is.null,sent_at.lt.${staleBefore}`)
        .select('id');
      return (data ?? []).length === 1;
    },
    async releaseSend(id) {
      await db.from('crm_invoices').update({ sent_at: null, updated_at: now() }).eq('id', id).eq('status', 'pushed');
    },
    async markSent(id, patch) {
      await db.from('crm_invoices').update({ status: 'sent', sent_at: patch.sent_at, ...(patch.qbo_sync_token ? { qbo_sync_token: patch.qbo_sync_token } : {}), updated_at: now() }).eq('id', id).eq('status', 'pushed');
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------------------
// Pure helpers
// ---------------------------------------------------------------------------------------------------------------------------

/** QuickBooks' totals against HAP's: a difference of even 1p is a mismatch ("Totals mismatch — check before sending"). */
export function totalsMismatch(hap: { gross_pence: number; vat_pence: number }, qbo: { total_pence: number; tax_pence: number }): boolean {
  return hap.gross_pence !== qbo.total_pence || hap.vat_pence !== qbo.tax_pence;
}

/** QuickBooks' "stale object" error: the record changed since our SyncToken. */
export const isStaleSyncToken = (e: unknown) => e instanceof QboApiError && (e.qboCode === '5010' || /stale object/i.test(e.message));

/**
 * True when QuickBooks (or HAP before calling it) definitely did not act on the request: not connected, or a 4xx answer
 * other than 408 (timeout) and 429 (rate limit). A timeout, a dropped connection, a 5xx or a crash may have been acted on, so
 * they are never treated as "nothing happened".
 */
export function definitelyRejected(e: unknown): boolean {
  if (e instanceof NotConnectedError) return true;
  return e instanceof QboApiError && e.status >= 400 && e.status < 500 && e.status !== 408 && e.status !== 429;
}

/** Why an invoice cannot be pushed, before anything is sent anywhere. Null: it can. */
export function pushRefusal(inv: InvoiceRow): { http: number; code: string; message: string } | null {
  if (inv.status !== 'draft') return { http: 409, code: 'not_draft', message: `Only a draft can be pushed. This invoice is ${inv.status}.` };
  if (inv.qbo_invoice_id) return { http: 409, code: 'already_pushed', message: 'This invoice is already in QuickBooks.' };
  const blocks = inv.warnings.filter((w) => w.level === 'block');
  if (blocks.length) return { http: 422, code: 'builder_block', message: blocks.map((w) => w.message).join(' ') };
  return null;
}

type QboDoc = { Id?: string; DocNumber?: string; SyncToken?: string; TotalAmt?: number; TxnTaxDetail?: { TotalTax?: number }; EmailStatus?: string; BillEmail?: { Address?: string } };

/** A send that started this long ago and never finished (a crash) no longer holds the claim. */
export const SEND_CLAIM_MS = 5 * 60_000;

/** A fetch that remembers the intuit_tid of the last response, so our own log line can carry it. */
function tidCapture(base: typeof fetch = fetch) {
  const seen = { tid: null as string | null };
  const fetchFn = (async (url: RequestInfo | URL, init?: RequestInit) => {
    const r = await base(url, init);
    seen.tid = r.headers.get('intuit_tid');
    return r;
  }) as typeof fetch;
  return { seen, fetchFn };
}

// ---------------------------------------------------------------------------------------------------------------------------
// Push
// ---------------------------------------------------------------------------------------------------------------------------

export type PushOutcome =
  | {
      status: 'pushed';
      invoice: { id: string; qbo_invoice_id: string; qbo_doc_number: string | null; gross_pence: number; vat_pence: number; qbo_total_pence: number; qbo_tax_pence: number; totals_mismatch: boolean };
      warnings: string[];
    }
  | { status: 'choose'; message: string; customer: { ref: string; name: string; email: string | null; postcode: string | null }; candidates: CustomerCandidate[] }
  | { status: 'blocked'; reasons: string[] }
  | { status: 'refused'; http: number; code: string; message: string }
  | { status: 'error'; http: number; message: string; intuitTid: string | null };

export type PushDeps = { invoices?: InvoiceStore; customers?: CustomerStore; fetchFn?: typeof fetch; now?: () => Date };

type Failure = { status: 'refused'; http: number; code: string; message: string } | { status: 'error'; http: number; message: string; intuitTid: string | null };

function qboError(e: unknown, what: string): Failure {
  if (e instanceof NotConnectedError) return { status: 'refused', http: 409, code: 'not_connected', message: 'QuickBooks is not connected. Reconnect it in Finance › QuickBooks.' };
  if (e instanceof CustomerConflictError) return { status: 'refused', http: 409, code: 'customer_conflict', message: e.message };
  if (e instanceof QboApiError) return { status: 'error', http: e.status === 429 ? 429 : 502, message: `QuickBooks did not accept the ${what}: ${e.message}`, intuitTid: e.intuitTid };
  return { status: 'error', http: 500, message: e instanceof Error ? e.message : `The ${what} did not finish.`, intuitTid: null };
}

export async function pushInvoice(invoiceId: string, actorId: string, deps: PushDeps = {}): Promise<PushOutcome> {
  const invoices = deps.invoices ?? dbInvoiceStore();
  const custStore = deps.customers ?? dbCustomerStore();
  const now = deps.now ?? (() => new Date());

  const inv = await invoices.get(invoiceId);
  if (!inv) return { status: 'refused', http: 404, code: 'not_found', message: 'Invoice not found.' };
  const refusal = pushRefusal(inv);
  if (refusal) return { status: 'refused', ...refusal };

  const project = await custStore.loadProject(inv.project_id);
  if (!project) return { status: 'refused', http: 404, code: 'no_project', message: 'The invoice’s project was not found.' };
  if (project.kind === 'lead' || !project.project_ref) return { status: 'refused', http: 409, code: 'lead', message: 'This is a lead, not a project: it has no project reference yet, so nothing goes to QuickBooks.' };

  const maps = await loadMappings();
  const quoteNumber = inv.quote_id ? await invoices.quoteNumber(inv.quote_id) : null;
  const creditFor = inv.kind === 'credit_note' && inv.credit_for ? await invoices.get(inv.credit_for) : null;
  if (inv.kind === 'credit_note' && inv.credit_for && !creditFor?.qbo_invoice_id) {
    return { status: 'refused', http: 409, code: 'credit_for_not_pushed', message: 'Push the invoice this credit note corrects first.' };
  }
  const refs = {
    projectQboId: '',
    projectRef: project.project_ref,
    quoteNumber,
    installDate: project.install_at,
    // The memo already names the project ref; QuickBooks gives the invoice number only after the push, so no example is shown.
    bankRefHint: null,
    firstTechCode: project.tech_codes[0] ?? null,
    creditForDocNumber: creditFor?.qbo_doc_number ?? null,
  };

  // Check everything HAP can check BEFORE touching QuickBooks, so an unmapped VAT rate never leaves a half-made customer.
  const dry = toQboDocument(inv, maps, { ...refs, projectQboId: 'pending' });
  if ('blocked' in dry.result) return { status: 'blocked', reasons: dry.result.blocked };

  let projectQboId: string;
  try {
    const sub = await ensureProjectSubCustomer(inv.project_id, { store: custStore, actor: actorId });
    if (sub.status === 'refused') return { status: 'refused', http: 409, code: 'project_refused', message: sub.reason };
    if (sub.status === 'choose') {
      return {
        status: 'choose',
        message: 'More than one QuickBooks customer could be this customer. Pick one, or create a new one, then push again.',
        customer: sub.customer,
        candidates: sub.candidates,
      };
    }
    projectQboId = sub.projectQboId;
  } catch (e) {
    return qboError(e, 'customer');
  }

  const doc = toQboDocument(inv, maps, { ...refs, projectQboId });
  if ('blocked' in doc.result) return { status: 'blocked', reasons: doc.result.blocked };
  const { payload, warnings } = doc.result;

  const requestId = pushRequestId(inv.id, inv.version);
  await invoices.setRequestId(inv.id, requestId);
  const cap = tidCapture(deps.fetchFn);
  const path = doc.entity === 'Invoice' ? 'invoice' : 'creditmemo';

  let created: QboDoc | undefined;
  try {
    const r = await qboFetch<Record<string, QboDoc | undefined>>({ method: 'POST', path, body: payload, entity: doc.entity, localId: inv.id, requestId, actor: actorId, fetchFn: cap.fetchFn });
    created = r[doc.entity];
  } catch (e) {
    // QuickBooks refused it outright (e.g. a validation error), so nothing was created: let the draft go back to being
    // editable. After anything ambiguous the requestid stays, so the retry reuses it and cannot make a second invoice.
    if (definitelyRejected(e)) await invoices.clearRequestId(inv.id, requestId);
    return qboError(e, doc.entity === 'Invoice' ? 'invoice' : 'credit note');
  }
  if (!created?.Id) return { status: 'error', http: 502, message: 'QuickBooks did not return the new invoice. Push again: it will not make a second one.', intuitTid: cap.seen.tid };

  const qbo_total_pence = toPence(created.TotalAmt);
  const qbo_tax_pence = toPence(created.TxnTaxDetail?.TotalTax);
  const mismatch = totalsMismatch(inv, { total_pence: qbo_total_pence, tax_pence: qbo_tax_pence });
  const pushWarnings: InvoiceWarning[] = warnings.map((m) => ({ level: 'info', code: 'push_note', message: m }));
  if (mismatch) {
    pushWarnings.push({
      level: 'warn',
      code: 'totals_mismatch',
      message: `Totals mismatch — check before sending. HAP: total £${(inv.gross_pence / 100).toFixed(2)}, VAT £${(inv.vat_pence / 100).toFixed(2)}. QuickBooks: total £${(qbo_total_pence / 100).toFixed(2)}, VAT £${(qbo_tax_pence / 100).toFixed(2)}.`,
    });
  }
  if (!created.DocNumber) pushWarnings.push({ level: 'warn', code: 'no_doc_number', message: 'QuickBooks did not give this invoice a number. Check its custom transaction numbers setting.' });

  const saved = await invoices.markPushed(inv.id, {
    qbo_invoice_id: String(created.Id),
    qbo_doc_number: created.DocNumber ?? null,
    qbo_sync_token: created.SyncToken ?? null,
    qbo_total_pence,
    qbo_tax_pence,
    totals_mismatch: mismatch,
    push_request_id: requestId,
    pushed_by: actorId,
    pushed_at: now().toISOString(),
    warnings: [...inv.warnings.filter((w) => !w.code.startsWith('push_') && w.code !== 'totals_mismatch' && w.code !== 'no_doc_number'), ...pushWarnings],
  });
  await custStore.saveMap({ local_type: 'invoice', local_id: inv.id, qbo_type: doc.entity, qbo_id: String(created.Id), sync_token: created.SyncToken ?? null });
  await logSync({
    direction: 'push',
    entity: doc.entity,
    localId: inv.id,
    qboId: String(created.Id),
    requestId,
    intuitTid: cap.seen.tid,
    callClass: 'Core',
    status: 'ok',
    error: mismatch ? 'totals mismatch' : saved ? null : 'invoice was no longer a draft when saving',
    actor: actorId,
  });

  return {
    status: 'pushed',
    invoice: { id: inv.id, qbo_invoice_id: String(created.Id), qbo_doc_number: created.DocNumber ?? null, gross_pence: inv.gross_pence, vat_pence: inv.vat_pence, qbo_total_pence, qbo_tax_pence, totals_mismatch: mismatch },
    warnings: pushWarnings.map((w) => w.message),
  };
}

// ---------------------------------------------------------------------------------------------------------------------------
// Send
// ---------------------------------------------------------------------------------------------------------------------------

export type SendOutcome =
  | { status: 'sent'; to: string; sent_at: string }
  | { status: 'conflict'; message: string; qbo: { sync_token: string | null; doc_number: string | null; total_pence: number | null } }
  | { status: 'refused'; http: number; code: string; message: string }
  | { status: 'error'; http: number; message: string; intuitTid: string | null };

export type SendOptions = {
  /** The admin has seen the totals mismatch and wants to send anyway. */
  confirmMismatch?: boolean;
  /** The admin has seen that the invoice changed in QuickBooks since the push and wants to send it as it now is. */
  confirmChanged?: boolean;
  /** The admin has seen that QuickBooks already shows the invoice as emailed and wants to email it again. */
  confirmResend?: boolean;
};

/**
 * The explicit Send click. Emails the customer through QuickBooks' own send endpoint (POST invoice/<id>/send?sendTo=…),
 * chosen over HAP's mail because:
 *  - QuickBooks then knows the invoice was emailed (EmailStatus, delivery time and address), which its reminders, its
 *    customer statements and the accountant rely on; a HAP email would leave QuickBooks showing "not sent";
 *  - the customer gets QuickBooks' own copy, with the number and totals QuickBooks holds, so the email can never disagree
 *    with the books, and online payment links work there when Payments is switched on (Phase 2);
 *  - there is one sending path to audit, logged with its intuit_tid like every other QuickBooks call.
 * It goes only to the customer's own stored email (never an address typed into the request).
 */
export async function sendInvoice(invoiceId: string, actorId: string, opts: SendOptions = {}, deps: PushDeps = {}): Promise<SendOutcome> {
  const invoices = deps.invoices ?? dbInvoiceStore();
  const custStore = deps.customers ?? dbCustomerStore();
  const now = deps.now ?? (() => new Date());

  const inv = await invoices.get(invoiceId);
  if (!inv) return { status: 'refused', http: 404, code: 'not_found', message: 'Invoice not found.' };
  if (inv.status !== 'pushed') {
    return { status: 'refused', http: 409, code: 'not_pushed', message: inv.status === 'draft' ? 'Push the invoice to QuickBooks before sending it.' : `Only a pushed invoice that has not been sent can be sent. This invoice is ${inv.status}.` };
  }
  if (!inv.qbo_invoice_id) return { status: 'refused', http: 409, code: 'not_pushed', message: 'This invoice is not in QuickBooks.' };
  const nowAt = now();
  if (inv.sent_at && nowAt.getTime() - Date.parse(inv.sent_at) < SEND_CLAIM_MS) return { status: 'refused', http: 409, code: 'sending', message: 'This invoice is already being sent.' };
  if (inv.totals_mismatch && !opts.confirmMismatch) {
    return { status: 'refused', http: 409, code: 'totals_mismatch', message: 'QuickBooks’ totals differ from HAP’s. Check the invoice, then confirm to send it anyway.' };
  }

  const project = await custStore.loadProject(inv.project_id);
  const customer = project ? hapCustomerFor(project) : null;
  const to = customer?.email ?? null;
  if (!to || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) return { status: 'refused', http: 409, code: 'no_email', message: 'The customer has no email address in HAP. Add one, then send.' };

  const path = inv.kind === 'credit_note' ? 'creditmemo' : 'invoice';
  const entity = inv.kind === 'credit_note' ? 'CreditMemo' : 'Invoice';

  // Has it changed in QuickBooks since the push? Never send over a change silently, and never overwrite it from HAP.
  let current: QboDoc | undefined;
  try {
    const r = await qboFetch<Record<string, QboDoc | undefined>>({ path: `${path}/${inv.qbo_invoice_id}`, entity, localId: inv.id, actor: actorId, fetchFn: deps.fetchFn });
    current = r[entity];
  } catch (e) {
    return qboError(e, 'request');
  }
  if (!current?.Id) return { status: 'error', http: 502, message: 'QuickBooks did not return the invoice.', intuitTid: null };
  // Already emailed (an earlier send that timed out but went through, or someone sent it from QuickBooks): one Send click
  // must not email the customer twice, so a second email needs its own confirmation.
  if (current.EmailStatus === 'EmailSent' && !opts.confirmResend) {
    const where = current.BillEmail?.Address ? ` to ${current.BillEmail.Address}` : '';
    return { status: 'refused', http: 409, code: 'already_emailed', message: `QuickBooks shows this invoice has already been emailed${where}. Nothing was sent. Check it in QuickBooks; confirm only if it should be emailed again.` };
  }
  if (inv.qbo_sync_token && current.SyncToken !== inv.qbo_sync_token && !opts.confirmChanged) {
    return conflictFrom(current, 'This invoice has been changed in QuickBooks since it was pushed. Check it there, then confirm to send it as it now is.');
  }

  const at = nowAt.toISOString();
  if (!(await invoices.claimSend(inv.id, at, new Date(nowAt.getTime() - SEND_CLAIM_MS).toISOString()))) return { status: 'refused', http: 409, code: 'sending', message: 'This invoice is already being sent.' };

  const cap = tidCapture(deps.fetchFn);
  let sent: QboDoc | undefined;
  try {
    const r = await qboFetch<Record<string, QboDoc | undefined>>({ method: 'POST', path: `${path}/${inv.qbo_invoice_id}/send`, query: { sendTo: to }, entity, localId: inv.id, actor: actorId, fetchFn: cap.fetchFn });
    sent = r[entity];
  } catch (e) {
    if (!definitelyRejected(e)) {
      // A timeout, a dropped connection or a 5xx: QuickBooks may already have emailed it. Keep the claim, so nothing is sent
      // again until it goes stale, and then the next Send reads EmailStatus from QuickBooks before doing anything.
      await logSync({ direction: 'push', entity: `${entity}.send`, localId: inv.id, qboId: inv.qbo_invoice_id, intuitTid: e instanceof QboApiError ? e.intuitTid : cap.seen.tid, callClass: 'Core', status: 'error', error: 'send did not finish; outcome unknown', actor: actorId });
      return {
        status: 'error',
        http: 502,
        message: `The send did not finish, and QuickBooks may already have emailed it. Check the invoice in QuickBooks. HAP will check again before any new send, in ${SEND_CLAIM_MS / 60_000} minutes.`,
        intuitTid: e instanceof QboApiError ? e.intuitTid : null,
      };
    }
    await invoices.releaseSend(inv.id);
    if (isStaleSyncToken(e)) {
      const again = await qboFetch<Record<string, QboDoc | undefined>>({ path: `${path}/${inv.qbo_invoice_id}`, entity, localId: inv.id, actor: actorId, fetchFn: deps.fetchFn }).catch(() => null);
      return conflictFrom(again?.[entity], 'QuickBooks says this invoice changed while sending. Nothing was overwritten. Check it in QuickBooks and try again.');
    }
    return qboError(e, 'send');
  }

  await invoices.markSent(inv.id, { sent_at: at, qbo_sync_token: sent?.SyncToken ?? current.SyncToken ?? null });
  await logSync({ direction: 'push', entity: `${entity}.send`, localId: inv.id, qboId: inv.qbo_invoice_id, intuitTid: cap.seen.tid, callClass: 'Core', status: 'ok', actor: actorId });
  return { status: 'sent', to, sent_at: at };
}

function conflictFrom(d: QboDoc | undefined, message: string): SendOutcome {
  return { status: 'conflict', message, qbo: { sync_token: d?.SyncToken ?? null, doc_number: d?.DocNumber ?? null, total_pence: d?.TotalAmt === undefined ? null : toPence(d.TotalAmt) } };
}
