import 'server-only';
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { createAdminClient } from '@/lib/supabase/admin';
import { qboFetch, QboApiError } from './client';
import { toDocRow, type DocEntity, type DocRow } from './docs';
import { logSync, notifyAdmins } from './store';
import { NotConnectedError } from './token-manager';
import { applyQboToInvoices, readPayment, type ApplySummary } from './payments-apply';

/**
 * QuickBooks webhooks (CloudEvents). The route verifies the signature on the raw body, stores each event once
 * (qbo_webhook_events, unique on event_id) and answers 200 straight away; this module then re-reads each changed
 * record from QuickBooks (the event is only a hint, so order does not matter), saves it to qbo_docs and applies
 * payments to HAP's invoices. Nothing here writes to QuickBooks.
 *
 * CloudEvents fields assumed (to be confirmed with a sandbox event):
 *   id                -> event_id (unique; if missing, a hash of the event is used so a resend is still a duplicate)
 *   type              -> e.g. "qbo.payment.created.v1": the entity and operation are read from its dot-separated parts
 *   intuitentityid    -> the QuickBooks Id of the record (falls back to data.id / data.entityId / subject)
 *   intuitaccountid   -> the realm (company) id (falls back to data.realmId / data.accountId)
 *   time              -> occurred_at
 * The body may be one event or an array of events. The retired `eventNotifications` shape is also read, in case
 * an older subscription still sends it.
 */

/** The entities we re-read when QuickBooks says they changed, and their API path. */
export const WEBHOOK_ENTITIES: Record<string, DocEntity> = {
  invoice: 'Invoice',
  payment: 'Payment',
  customer: 'Customer',
  creditmemo: 'CreditMemo',
  bill: 'Bill',
  billpayment: 'BillPayment',
  vendor: 'Vendor',
};

export const MAX_ATTEMPTS = 5;

export const ACCEPTED_CONTENT_TYPES = ['application/cloudevents+json', 'application/cloudevents-batch+json', 'application/json'];

/** True for the content types Intuit sends (parameters such as charset are ignored). */
export function contentTypeOk(header: string | null): boolean {
  const base = (header ?? '').split(';')[0].trim().toLowerCase();
  return ACCEPTED_CONTENT_TYPES.includes(base);
}

/**
 * intuit-signature = base64(HMAC-SHA256(raw body, verifier token)). Compared in constant time. Pure.
 * A missing header, a missing secret or a header that is not the right length is simply false.
 */
export function verifySignature(raw: string, header: string | null | undefined, secret: string | null | undefined): boolean {
  if (!header || !secret) return false;
  const expected = createHmac('sha256', secret).update(raw, 'utf8').digest();
  let given: Buffer;
  try {
    given = Buffer.from(header.trim(), 'base64');
  } catch {
    return false;
  }
  return given.length === expected.length && timingSafeEqual(given, expected);
}

export type ParsedEvent = {
  event_id: string;
  event_type: string;
  /** QuickBooks entity name (Invoice, Payment …) or null if it could not be read. */
  entity: string | null;
  operation: string | null;
  qbo_id: string | null;
  realm_id: string | null;
  occurred_at: string | null;
  payload: Record<string, unknown>;
};

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const s = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : typeof v === 'number' ? String(v) : null);
const iso = (v: unknown): string | null => {
  const t = s(v);
  return t && !Number.isNaN(Date.parse(t)) ? new Date(t).toISOString() : null;
};

/** The canonical entity name for a lower-case name such as "payment" or "credit_memo"; otherwise the name as given. */
function canonicalEntity(name: string | null): string | null {
  if (!name) return null;
  const key = name.toLowerCase().replace(/[^a-z]/g, '');
  return WEBHOOK_ENTITIES[key] ?? name;
}

/** "qbo.payment.created.v1" → { entity: 'Payment', operation: 'created' }. Tolerant of other prefixes. */
export function readEventType(type: string): { entity: string | null; operation: string | null } {
  const parts = type.split('.').map((p) => p.trim()).filter(Boolean);
  const i = parts.findIndex((p) => WEBHOOK_ENTITIES[p.toLowerCase().replace(/[^a-z]/g, '')]);
  if (i >= 0) return { entity: canonicalEntity(parts[i]), operation: parts[i + 1] && !/^v\d+$/i.test(parts[i + 1]) ? parts[i + 1].toLowerCase() : null };
  // Unknown entity: take the part after a leading "qbo" (or the first part) as its name.
  const start = parts[0]?.toLowerCase() === 'qbo' ? 1 : 0;
  return { entity: parts[start] ? canonicalEntity(parts[start]) : null, operation: parts[start + 1] && !/^v\d+$/i.test(parts[start + 1]) ? parts[start + 1].toLowerCase() : null };
}

const hashId = (o: unknown) => `sha256:${createHash('sha256').update(JSON.stringify(o)).digest('hex')}`;

function fromCloudEvent(e: Obj): ParsedEvent {
  const data = isObj(e.data) ? e.data : {};
  const type = s(e.type) ?? 'unknown';
  const t = readEventType(type);
  return {
    event_id: s(e.id) ?? hashId(e),
    event_type: type,
    entity: t.entity ?? canonicalEntity(s(data.entityName) ?? s(data.name)),
    operation: t.operation ?? (s(data.operation)?.toLowerCase() ?? null),
    qbo_id: s(e.intuitentityid) ?? s(data.id) ?? s(data.entityId) ?? s(e.subject),
    realm_id: s(e.intuitaccountid) ?? s(data.realmId) ?? s(data.accountId) ?? s(e.intuitrealmid),
    occurred_at: iso(e.time) ?? iso(data.lastUpdated),
    payload: e,
  };
}

/** The retired shape: { eventNotifications: [{ realmId, dataChangeEvent: { entities: [{ name, id, operation, lastUpdated }] } }] }. */
function fromLegacy(body: Obj): ParsedEvent[] {
  const out: ParsedEvent[] = [];
  for (const n of Array.isArray(body.eventNotifications) ? body.eventNotifications : []) {
    if (!isObj(n)) continue;
    const ents = isObj(n.dataChangeEvent) && Array.isArray(n.dataChangeEvent.entities) ? n.dataChangeEvent.entities : [];
    for (const x of ents) {
      if (!isObj(x)) continue;
      const entity = canonicalEntity(s(x.name));
      const operation = s(x.operation)?.toLowerCase() ?? null;
      const payload = { realmId: s(n.realmId), ...x };
      out.push({
        event_id: hashId(payload),
        event_type: `qbo.${(entity ?? 'unknown').toLowerCase()}.${operation ?? 'unknown'}.legacy`,
        entity,
        operation,
        qbo_id: s(x.id),
        realm_id: s(n.realmId),
        occurred_at: iso(x.lastUpdated),
        payload,
      });
    }
  }
  return out;
}

/** Parses the raw body into events. Throws on JSON that does not parse; ignores entries that are not objects. Pure. */
export function parseCloudEvents(raw: string): ParsedEvent[] {
  const body: unknown = JSON.parse(raw);
  if (isObj(body) && Array.isArray(body.eventNotifications)) return fromLegacy(body);
  const list = Array.isArray(body) ? body : [body];
  return list.filter(isObj).map(fromCloudEvent);
}

/** Splits events into those for the connected company and the rest. An event with no realm is kept (it is re-read from our own company anyway). */
export function forRealm(events: ParsedEvent[], realmId: string | null): { keep: ParsedEvent[]; ignored: number } {
  if (!realmId) return { keep: [], ignored: events.length };
  const keep = events.filter((e) => !e.realm_id || e.realm_id === realmId);
  return { keep, ignored: events.length - keep.length };
}

/** Stores verified events once each: a duplicate event_id is ignored, never re-processed. Returns the ids of the new rows. */
export async function storeEvents(events: ParsedEvent[]): Promise<number[]> {
  if (!events.length) return [];
  // The same id twice in one delivery: keep the first.
  const seen = new Set<string>();
  const rows = events
    .filter((e) => (seen.has(e.event_id) ? false : (seen.add(e.event_id), true)))
    .map((e) => ({ event_id: e.event_id, event_type: e.event_type, entity: e.entity, qbo_id: e.qbo_id, realm_id: e.realm_id, occurred_at: e.occurred_at, payload: e.payload }));
  const { data, error } = await createAdminClient().from('qbo_webhook_events').upsert(rows, { onConflict: 'event_id', ignoreDuplicates: true }).select('id');
  if (error) throw new Error('Could not store the QuickBooks events');
  return ((data ?? []) as { id: number }[]).map((r) => Number(r.id));
}

/** QuickBooks' "last updated" time of a record, for not overwriting a newer copy with an older one. */
export const lastUpdated = (doc: Obj | null | undefined): number | null => {
  const t = isObj(doc?.MetaData) ? s((doc.MetaData as Obj).LastUpdatedTime) : null;
  const n = t ? Date.parse(t) : NaN;
  return Number.isNaN(n) ? null : n;
};

/** True if `incoming` should replace `stored`: anything replaces nothing, and an older copy never replaces a newer one. Pure. */
export function shouldReplace(incoming: Obj, stored: Obj | null): boolean {
  if (!stored) return true;
  const a = lastUpdated(incoming);
  const b = lastUpdated(stored);
  if (a === null || b === null) return true;
  return a >= b;
}

export type PendingEvent = { id: number; event_id: string; entity: string | null; qbo_id: string | null; attempts: number };

/** What processing needs from the database and QuickBooks; passed in so it is tested without either. */
export type ProcessDeps = {
  /** Unprocessed events with attempts left; with `ids`, only those events. */
  loadPending: (limit: number, ids?: number[]) => Promise<PendingEvent[]>;
  /** GET <entity>/<id>; returns the record, or null if QuickBooks says it no longer exists. */
  fetchEntity: (entity: DocEntity, id: string) => Promise<Obj | null>;
  /** The copy of a record already in qbo_docs, or null. */
  storedDoc: (entity: DocEntity, id: string) => Promise<Obj | null>;
  saveDoc: (row: DocRow) => Promise<'saved' | 'older'>;
  markDeleted: (entity: DocEntity, id: string) => Promise<void>;
  markEvents: (ids: number[], outcome: { ok: boolean; error: string | null; attempts: (id: number) => number }) => Promise<void>;
  apply: (docs: DocRow[]) => Promise<ApplySummary | null>;
  onGaveUp: (count: number) => Promise<void>;
};

export type ProcessResult = { events: number; records: number; saved: number; deleted: number; ignored: number; failed: number; notConnected: boolean; applied: ApplySummary | null };

/** True when QuickBooks says the record is not there (deleted): HTTP 404, or its "object not found" code 610. */
export const isNotFound = (e: unknown) => e instanceof QboApiError && (e.status === 404 || e.qboCode === '610');

/** The QuickBooks invoices a Payment record is applied to. Pure. */
export function paymentInvoiceIds(doc: Obj | null): string[] {
  if (!doc) return [];
  return readPayment({ qbo_id: s(doc.Id) ?? '', total_pence: null, balance_pence: null, active: true, txn_date: null, doc }).allocations.map((a) => a.invoiceQboId);
}

/**
 * Processes up to `limit` stored events (with `ids`, only those: the webhook route passes the events it has just
 * stored, so a burst of deliveries never spends the retries of older failed events; those are left to the daily cron).
 * Each changed record is read once from QuickBooks (whatever order the events came in) and saved to qbo_docs
 * (deleted → active false). For a Payment, every invoice it pays now or paid before is read too, so the invoice's
 * balance is as fresh as the payment. Then payments are applied to HAP's invoices.
 */
export async function processPendingEvents(limit = 50, deps: ProcessDeps = dbDeps, ids?: number[]): Promise<ProcessResult> {
  if (ids && !ids.length) return { events: 0, records: 0, saved: 0, deleted: 0, ignored: 0, failed: 0, notConnected: false, applied: null };
  const pending = await deps.loadPending(limit, ids);
  const res: ProcessResult = { events: pending.length, records: 0, saved: 0, deleted: 0, ignored: 0, failed: 0, notConnected: false, applied: null };
  if (!pending.length) return res;

  // One read per record, however many events mention it.
  const groups = new Map<string, PendingEvent[]>();
  const ignored: PendingEvent[] = [];
  for (const e of pending) {
    const entity = e.entity ? WEBHOOK_ENTITIES[e.entity.toLowerCase().replace(/[^a-z]/g, '')] : undefined;
    if (!entity || !e.qbo_id) {
      ignored.push(e);
      continue;
    }
    const k = `${entity}:${e.qbo_id}`;
    groups.set(k, [...(groups.get(k) ?? []), e]);
  }
  if (ignored.length) {
    await deps.markEvents(ignored.map((e) => e.id), { ok: true, error: 'ignored: not a tracked entity or no id', attempts: (id) => attemptsOf(pending, id) + 1 });
    res.ignored = ignored.length;
  }

  const changed: DocRow[] = [];
  const fetched = new Set<string>(); // entity:id read in this run
  let gaveUp = 0;
  // Reads one record from QuickBooks and saves it (once per run).
  const refresh = async (entity: DocEntity, id: string) => {
    const key = `${entity}:${id}`;
    if (fetched.has(key)) return;
    const raw = await deps.fetchEntity(entity, id);
    fetched.add(key);
    res.records++;
    if (!raw) {
      await deps.markDeleted(entity, id);
      res.deleted++;
      changed.push({ ...emptyRow(entity, id), active: false });
      return;
    }
    const row = toDocRow(entity, raw);
    if (!row) return;
    if ((await deps.saveDoc(row)) === 'saved') res.saved++;
    changed.push(row);
  };
  for (const [k, evs] of groups) {
    const cut = k.indexOf(':');
    const entity = k.slice(0, cut) as DocEntity;
    const id = k.slice(cut + 1);
    const ids = evs.map((e) => e.id);
    const next = (eid: number) => attemptsOf(pending, eid) + 1;
    try {
      // A Payment: the invoices it paid before this change (from the stored copy) as well as those it pays now.
      const before = entity === 'Payment' ? paymentInvoiceIds(await deps.storedDoc(entity, id)) : [];
      await refresh(entity, id);
      if (entity === 'Payment') {
        const nowRow = changed.find((d) => d.entity === 'Payment' && d.qbo_id === id);
        const after = nowRow?.active ? paymentInvoiceIds(nowRow.doc as Obj) : [];
        for (const inv of new Set([...before, ...after])) await refresh('Invoice', inv);
      }
      await deps.markEvents(ids, { ok: true, error: null, attempts: next });
    } catch (e) {
      if (e instanceof NotConnectedError) {
        res.notConnected = true; // leave the events for when QuickBooks is reconnected; no attempt counted
        break;
      }
      res.failed += evs.length;
      gaveUp += evs.filter((x) => next(x.id) >= MAX_ATTEMPTS).length;
      await deps.markEvents(ids, { ok: false, error: errorText(e), attempts: next });
    }
  }

  if (changed.length) res.applied = await deps.apply(changed);
  if (gaveUp) await deps.onGaveUp(gaveUp);
  return res;
}

const attemptsOf = (list: PendingEvent[], id: number) => list.find((e) => e.id === id)?.attempts ?? 0;

/** A short error for the events table: QuickBooks' own message or a generic one; never a payload or a token. */
function errorText(e: unknown): string {
  if (e instanceof QboApiError) return `QuickBooks ${e.status}${e.qboCode ? ` (${e.qboCode})` : ''}: ${e.message}`.slice(0, 300);
  return (e instanceof Error ? e.message : 'failed').slice(0, 300);
}

const emptyRow = (entity: DocEntity, id: string): DocRow => ({
  entity,
  qbo_id: id,
  doc_number: null,
  txn_date: null,
  due_date: null,
  total_pence: null,
  balance_pence: null,
  tax_pence: null,
  party_id: null,
  party_name: null,
  active: false,
  sync_token: null,
  doc: { Id: id, status: 'Deleted' },
});

const db = () => createAdminClient();

const dbDeps: ProcessDeps = {
  async loadPending(limit, ids) {
    let q = db()
      .from('qbo_webhook_events')
      .select('id, event_id, entity, qbo_id, attempts')
      .is('processed_at', null)
      .lt('attempts', MAX_ATTEMPTS);
    if (ids) q = q.in('id', ids);
    const { data, error } = await q.order('received_at', { ascending: true }).limit(limit);
    if (error) throw new Error('Could not read the QuickBooks events');
    return (data ?? []) as PendingEvent[];
  },
  async fetchEntity(entity, id) {
    try {
      const r = await qboFetch<Record<string, Obj>>({ path: `${entity.toLowerCase()}/${encodeURIComponent(id)}`, entity });
      return r[entity] ?? null;
    } catch (e) {
      if (isNotFound(e)) return null;
      throw e;
    }
  },
  async storedDoc(entity, id) {
    const { data, error } = await db().from('qbo_docs').select('doc').eq('entity', entity).eq('qbo_id', id).maybeSingle();
    if (error) throw new Error(`Reading ${entity} failed`);
    return (data as { doc?: Obj } | null)?.doc ?? null;
  },
  async saveDoc(row) {
    const { data } = await db().from('qbo_docs').select('doc').eq('entity', row.entity).eq('qbo_id', row.qbo_id).maybeSingle();
    if (!shouldReplace(row.doc, ((data as { doc?: Obj } | null)?.doc ?? null))) return 'older';
    const { error } = await db().from('qbo_docs').upsert({ ...row, fetched_at: new Date().toISOString() }, { onConflict: 'entity,qbo_id' });
    if (error) throw new Error(`Saving ${row.entity} failed`);
    return 'saved';
  },
  async markDeleted(entity, id) {
    const { error } = await db().from('qbo_docs').update({ active: false, fetched_at: new Date().toISOString() }).eq('entity', entity).eq('qbo_id', id);
    if (error) throw new Error(`Marking ${entity} deleted failed`);
  },
  async markEvents(ids, o) {
    for (const id of ids) {
      await db()
        .from('qbo_webhook_events')
        .update({ processed_at: o.ok ? new Date().toISOString() : null, attempts: o.attempts(id), error: o.error })
        .eq('id', id);
    }
  },
  async apply(docs) {
    return applyQboToInvoices(docs);
  },
  async onGaveUp(count) {
    await notifyAdmins('QuickBooks updates could not be read', `${count} change${count === 1 ? '' : 's'} from QuickBooks failed ${MAX_ATTEMPTS} times and will not be retried. The nightly sync will still pick them up.`);
  },
};

/** For the webhook route: one log line per authenticated delivery (counts only). */
export async function logDelivery(status: 'ok' | 'error', error: string | null, httpStatus: number) {
  await logSync({ direction: 'pull', entity: 'webhook', callClass: 'Auth', status, error, httpStatus });
}

/** At most one sync-log row per reason in this window (per server instance) for requests that are refused before they are authenticated. */
export const REJECT_LOG_WINDOW_MS = 60 * 60_000;
const lastRejectLogged = new Map<string, number>();

/** True if a refusal for `reason` at `now` should be written to the sync log (and records it). Pure apart from the window state. */
export function shouldLogRejection(reason: string, now: number): boolean {
  const last = lastRejectLogged.get(reason);
  if (last !== undefined && now - last < REJECT_LOG_WINDOW_MS) return false;
  lastRejectLogged.set(reason, now);
  return true;
}

/**
 * A refused, unauthenticated request (bad or missing signature, or no verifier configured). Anyone can send these, so
 * they go to the server log, and to the sync log at most once an hour per reason, so the admin log cannot be flooded.
 */
export async function logRejection(reason: string, httpStatus: number, now = Date.now()) {
  console.warn(`[qbo webhook] refused (${httpStatus}): ${reason}`);
  if (!shouldLogRejection(reason, now)) return;
  await logSync({ direction: 'pull', entity: 'webhook', callClass: 'Auth', status: 'error', error: `${reason} (further refusals within the hour are not logged here)`, httpStatus }).catch(() => null);
}
