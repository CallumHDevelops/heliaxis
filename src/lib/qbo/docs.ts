import { toPence } from './money';

/**
 * Turns a QuickBooks record into the row the dashboard queries (qbo_docs, supabase/qbo-data.sql).
 * Pure: no database, no network. The raw JSON is kept alongside, so nothing is lost.
 */

export const DOC_ENTITIES = ['Invoice', 'Bill', 'Payment', 'BillPayment', 'CreditMemo', 'VendorCredit', 'Customer', 'Vendor', 'Account'] as const;
export type DocEntity = (typeof DOC_ENTITIES)[number];

type Ref = { value?: string; name?: string } | undefined;
type Raw = Record<string, unknown> & { Id?: string; SyncToken?: string; status?: string };

export type DocRow = {
  entity: DocEntity;
  qbo_id: string;
  doc_number: string | null;
  txn_date: string | null;
  due_date: string | null;
  total_pence: number | null;
  balance_pence: number | null;
  tax_pence: number | null;
  party_id: string | null;
  party_name: string | null;
  active: boolean;
  sync_token: string | null;
  doc: Raw;
};

const str = (v: unknown) => (typeof v === 'string' && v ? v : null);
const day = (v: unknown) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : null);
const money = (v: unknown) => (v === undefined || v === null ? null : toPence(v));

/** A voided QuickBooks invoice or bill keeps its number but goes to zero with a "Voided" note. */
export const isVoided = (r: Raw): boolean => /^voided/i.test(String(r.PrivateNote ?? '')) && toPence(r.TotalAmt) === 0;

export function toDocRow(entity: DocEntity, r: Raw): DocRow | null {
  if (!r?.Id) return null;
  const party: Ref = (entity === 'Invoice' || entity === 'Payment' || entity === 'CreditMemo' ? (r.CustomerRef as Ref) : entity === 'Bill' || entity === 'BillPayment' || entity === 'VendorCredit' ? (r.VendorRef as Ref) : undefined);
  const deleted = r.status === 'Deleted';
  const base = { entity, qbo_id: String(r.Id), sync_token: str(r.SyncToken), doc: r };

  if (entity === 'Account') {
    return { ...base, doc_number: str(r.AcctNum), txn_date: null, due_date: null, total_pence: money(r.CurrentBalance), balance_pence: null, tax_pence: null, party_id: null, party_name: str(r.Name), active: r.Active !== false && !deleted };
  }
  if (entity === 'Customer' || entity === 'Vendor') {
    return { ...base, doc_number: null, txn_date: null, due_date: null, total_pence: null, balance_pence: money(r.Balance), tax_pence: null, party_id: String(r.Id), party_name: str(r.DisplayName), active: r.Active !== false && !deleted };
  }
  const detail = (r.TxnTaxDetail ?? {}) as { TotalTax?: unknown };
  return {
    ...base,
    doc_number: str(r.DocNumber),
    txn_date: day(r.TxnDate),
    due_date: day(r.DueDate),
    total_pence: money(r.TotalAmt),
    // Invoices, bills and credit notes carry what is still open. A payment's open part is what it has not yet been applied to.
    balance_pence: entity === 'Payment' ? money(r.UnappliedAmt) : money(r.Balance),
    tax_pence: money(detail.TotalTax),
    party_id: party?.value ?? null,
    party_name: party?.name ?? null,
    active: !deleted && !isVoided(r),
  };
}
