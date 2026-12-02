import 'server-only';
import { createHash } from 'node:crypto';
import { buildUrl, describeFault, QboApiError, tokens } from './client';
import { NotConnectedError } from './token-manager';
import { getRealmId, logSync, touchLastSync } from './store';

/**
 * Attaching a file to a QuickBooks record (an Attachable), through QuickBooks' upload endpoint. That endpoint takes
 * multipart/form-data, which qboFetch (JSON only) cannot send, so this is its own small call with the same rules:
 * the same token manager, minorversion and requestid on the URL (a retry with the same requestid never attaches twice),
 * one log line per call to qbo_sync_log with its intuit_tid and a hash of the file (never the file, never the token),
 * a refresh and one retry on 401, and backing off on 429.
 *
 * Only ever adds an attachment: nothing is updated or deleted in QuickBooks here.
 */

export type EntityRef = { type: 'Invoice' | 'CreditMemo'; value: string };

export type UploadOptions = {
  fileName: string;
  bytes: Uint8Array;
  contentType: string;
  entityRef: EntityRef;
  /** True: QuickBooks attaches the file when it emails the invoice, so the customer receives HAP's PDF. */
  includeOnSend: boolean;
  /** Idempotency key, sent as requestid: the same key gives back the same Attachable. */
  requestId: string;
  localId?: string;
  actor?: string | null;
  fetchFn?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
};

export type UploadedAttachable = { id: string; fileName: string | null; size: number | null; intuitTid: string | null };

/** The Attachable's metadata part. Pure (tested). */
export function attachableMetadata(o: Pick<UploadOptions, 'fileName' | 'contentType' | 'entityRef' | 'includeOnSend'>) {
  return {
    AttachableRef: [{ EntityRef: { type: o.entityRef.type, value: o.entityRef.value }, IncludeOnSend: o.includeOnSend }],
    FileName: o.fileName,
    ContentType: o.contentType,
  };
}

/** The multipart body: file_metadata_01 (JSON) and file_content_01 (the file), as QuickBooks' upload endpoint expects. Pure. */
export function uploadForm(o: Pick<UploadOptions, 'fileName' | 'contentType' | 'entityRef' | 'includeOnSend' | 'bytes'>): FormData {
  const form = new FormData();
  form.append('file_metadata_01', new Blob([JSON.stringify(attachableMetadata(o))], { type: 'application/json' }), 'attachment.json');
  form.append('file_content_01', new Blob([Buffer.from(o.bytes)], { type: o.contentType }), o.fileName);
  return form;
}

type UploadResponse = { AttachableResponse?: { Attachable?: { Id?: string; FileName?: string; Size?: number }; Fault?: unknown }[] };

export async function uploadAttachable(o: UploadOptions): Promise<UploadedAttachable> {
  const fetchFn = o.fetchFn ?? fetch;
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const realm = await getRealmId();
  if (!realm) throw new NotConnectedError();
  const url = buildUrl(realm, { path: 'upload', requestId: o.requestId });
  const hash = createHash('sha256').update(o.bytes).digest('hex');

  let refreshed = false;
  for (let attempt = 0; attempt < 5; attempt++) {
    const token = await tokens.getAccessToken({ force: refreshed && attempt > 0 });
    // A fresh body each time: a FormData stream can be read only once. fetch sets the multipart boundary itself.
    const r = await fetchFn(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
      body: uploadForm(o),
      cache: 'no-store',
      signal: AbortSignal.timeout(60000),
    });
    const tid = r.headers.get('intuit_tid');
    const base = { direction: 'push' as const, entity: 'Attachable', localId: o.localId, requestId: o.requestId, intuitTid: tid, callClass: 'Core' as const, payloadHash: hash, actor: o.actor, httpStatus: r.status };

    if (r.ok) {
      const data = (await r.json().catch(() => ({}))) as UploadResponse;
      const first = data.AttachableResponse?.[0];
      const att = first?.Attachable;
      if (!att?.Id) {
        const fault = describeFault(first?.Fault ? { Fault: first.Fault } : null);
        await logSync({ ...base, status: 'error', error: `upload ${fault.message}` });
        throw new QboApiError(fault.message, 400, tid, fault.code);
      }
      await logSync({ ...base, qboId: String(att.Id), status: 'ok' });
      void touchLastSync();
      return { id: String(att.Id), fileName: att.FileName ?? null, size: att.Size ?? null, intuitTid: tid };
    }

    const fault = describeFault(await r.json().catch(() => null));
    await logSync({ ...base, status: 'error', error: `${r.status} ${fault.message}` });
    if (r.status === 401 && !refreshed) {
      refreshed = true;
      continue;
    }
    if (r.status === 429 && attempt < 3) {
      await sleep(Math.min(8000, 1000 * 2 ** attempt));
      continue;
    }
    throw new QboApiError(fault.message, r.status, tid, fault.code);
  }
  throw new QboApiError('QuickBooks is busy (rate limited). Try again in a minute.', 429, null);
}
