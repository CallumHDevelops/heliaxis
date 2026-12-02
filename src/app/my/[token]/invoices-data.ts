import 'server-only';
import { createAdminClient } from '@/lib/supabase/admin';
import { toPence } from '@/lib/qbo/money';
import { INVOICE_KEY, portalInvoiceView, RECEIPT_KEY, type PortalDocLite, type PortalInvoiceRow, type PortalInvoicesView } from './invoices-model';

/**
 * The Invoices section's data for one project. Called by the portal page only after loadPortal(token) has found the
 * project from the customer's own token (the portal's existing access check), so a customer only ever reads their own
 * project's invoices. Reads HAP's tables only (including qbo_docs, HAP's synced copy of QuickBooks); nothing is fetched from QuickBooks. Null when there is nothing to show
 * (no invoice in QuickBooks yet) or the tables are not there.
 */

const INVOICE_COLS = 'id, kind, status, qbo_doc_number, qbo_invoice_id, credit_for, issue_date, due_date, gross_pence, qbo_total_pence, paid_pence, paid_at, voided_at, document_id, version';
/** Today in London, YYYY-MM-DD (for Overdue). */
const londonDay = (iso: string) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso));
const n = (v: unknown) => (v == null ? 0 : Number(v) || 0);

export async function loadPortalInvoices(projectId: string, now: Date = new Date()): Promise<PortalInvoicesView | null> {
  const db = createAdminClient();
  const { data: rows, error } = await db.from('crm_invoices').select(INVOICE_COLS).eq('project_id', projectId).neq('status', 'draft').not('qbo_invoice_id', 'is', null);
  if (error || !rows?.length) return null;
  // Credit notes: how much credit QuickBooks still holds on each (qbo_docs, CreditMemo Balance), so applied credit is not counted as paid.
  const creditQboIds = (rows as Record<string, unknown>[]).filter((r) => r.kind === 'credit_note' && r.qbo_invoice_id).map((r) => String(r.qbo_invoice_id));
  const [{ data: docs }, { data: memos }, { data: project }] = await Promise.all([
    db
      .from('crm_documents')
      .select('id, generated_key, visible, archived_at, version, created_at')
      .eq('project_id', projectId)
      .or(`generated_key.like.${INVOICE_KEY}%,generated_key.like.${RECEIPT_KEY}%`),
    creditQboIds.length
      ? db.from('qbo_docs').select('qbo_id, balance_pence').eq('entity', 'CreditMemo').in('qbo_id', creditQboIds)
      : Promise.resolve({ data: [] as Record<string, unknown>[] }),
    db.from('crm_projects').select('value').eq('id', projectId).maybeSingle(),
  ]);
  const value = (project as { value?: unknown } | null)?.value;
  const balanceByQbo = new Map(((memos ?? []) as Record<string, unknown>[]).filter((m) => m.balance_pence != null).map((m) => [String(m.qbo_id), n(m.balance_pence)]));
  const creditRemaining: Record<string, number> = {};
  for (const r of rows as Record<string, unknown>[]) {
    const left = r.kind === 'credit_note' ? balanceByQbo.get(String(r.qbo_invoice_id)) : undefined;
    if (left != null) creditRemaining[String(r.id)] = left;
  }
  return portalInvoiceView({
    rows: (rows as Record<string, unknown>[]).map((r) => ({
      ...(r as unknown as PortalInvoiceRow),
      gross_pence: n(r.gross_pence),
      paid_pence: n(r.paid_pence),
      qbo_total_pence: r.qbo_total_pence == null ? null : n(r.qbo_total_pence),
      version: n(r.version) || 1,
    })),
    docs: (docs ?? []) as PortalDocLite[],
    creditRemaining,
    // crm_projects.value is the agreed price in pounds: converted once, with the one money helper.
    contract_pence: value == null || value === '' ? null : toPence(value),
    today: londonDay(now.toISOString()),
  });
}
