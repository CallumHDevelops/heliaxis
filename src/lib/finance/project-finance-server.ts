import 'server-only';
import { createAdminClient } from '@/lib/supabase/admin';
import { listProjectInvoices } from '@/lib/invoices/server';
import { londonYmd } from '@/lib/invoices/builder';
import { qboEnv } from '@/lib/qbo/config';
import { dbCustomerStore, hapCustomerFor, type CustomerStore } from '@/lib/qbo/customers';
import { getConnection } from '@/lib/qbo/store';
import { qboLink } from './format';
import { childCustomerIds, customerCard, summarise, toPanelInvoice, type CardDoc, type CustomerCard, type ProjectFinanceData } from './project-finance';

/**
 * Reads for the project Finance panel and the contact / organisation QuickBooks card. Service role: every caller has already
 * checked requireFinance. Nothing here calls QuickBooks; it reads HAP's invoices and the synced tables (qbo_docs, qbo_entity_map).
 */
type Db = ReturnType<typeof createAdminClient>;

export type PanelDeps = { db?: Db; store?: CustomerStore; now?: () => Date; connected?: () => Promise<boolean>; env?: 'sandbox' | 'production' };

const DOC_COLS = 'qbo_id, doc_number, txn_date, due_date, total_pence, balance_pence, party_id, party_name, doc';

/** A failed read is an error, never an empty card: supabase-js returns errors rather than throwing. No details leave here. */
function must(error: unknown): void {
  if (error) throw new Error('Could not read the QuickBooks records just now.');
}

async function isConnected(): Promise<boolean> {
  const c = await getConnection().catch(() => null);
  return c?.status === 'connected';
}

/** The panel for one project. Null when the project does not exist; `{ lead: true }` when it is a lead (leads have no finance panel). */
export async function loadProjectFinance(projectId: string, canPush: boolean, deps: PanelDeps = {}): Promise<ProjectFinanceData | { lead: true } | null> {
  const db = deps.db ?? createAdminClient();
  const store = deps.store ?? dbCustomerStore();
  const env = deps.env ?? qboEnv();
  const today = londonYmd((deps.now ?? (() => new Date()))());
  const p = await store.loadProject(projectId);
  if (!p) return null;
  if (p.kind === 'lead' || !p.project_ref) return { lead: true };

  const c = hapCustomerFor(p);
  const [rows, cm, pm, connected] = await Promise.all([
    listProjectInvoices(projectId, db),
    c ? store.getMap('customer', c.localId) : Promise.resolve(null),
    store.getMap('project', p.id),
    (deps.connected ?? isConnected)(),
  ]);

  // What QuickBooks itself shows open on the project sub-customer (synced), to set beside HAP's figure: open invoices less
  // credit notes not yet applied, so an unused credit note does not read as a mismatch.
  let openPence: number | null = null;
  if (pm) {
    const { data, error } = await db.from('qbo_docs').select('entity, balance_pence').in('entity', ['Invoice', 'CreditMemo']).eq('active', true).eq('party_id', pm.qbo_id).gt('balance_pence', 0).limit(1000);
    if (!error) openPence = ((data ?? []) as { entity: string; balance_pence: number | string | null }[]).reduce((a, r) => a + (r.entity === 'CreditMemo' ? -1 : 1) * (Number(r.balance_pence) || 0), 0);
  }

  // Each pushed credit note's CreditMemo open balance, so a credit applied in QuickBooks is not also counted as money received.
  const creditIds = rows.filter((r) => r.kind === 'credit_note' && r.qbo_invoice_id).map((r) => r.qbo_invoice_id as string);
  const creditBalances = new Map<string, number>();
  if (creditIds.length) {
    const { data, error } = await db.from('qbo_docs').select('qbo_id, balance_pence').eq('entity', 'CreditMemo').eq('active', true).in('qbo_id', creditIds.slice(0, 500));
    if (error) throw new Error('Could not read the credit notes from QuickBooks’ synced records.');
    for (const r of (data ?? []) as { qbo_id: string; balance_pence: number | string | null }[]) {
      if (r.balance_pence != null && Number.isFinite(Number(r.balance_pence))) creditBalances.set(String(r.qbo_id), Number(r.balance_pence));
    }
  }

  const link = (id: string) => qboLink('Invoice', id, env);
  const invoices = rows.map((r) => toPanelInvoice(r, today, link));
  // Newest first on screen; the summary does not care about order.
  invoices.reverse();
  return {
    project: { id: p.id, ref: p.project_ref, title: p.title },
    customer: c ? { ref: c.ref, name: c.name, email: c.email, kind: c.kind } : null,
    today,
    summary: summarise(rows, today, creditBalances),
    invoices,
    qbo: { connected, customerLinked: !!cm, projectLinked: !!pm, projectUrl: pm ? qboLink('Customer', pm.qbo_id, env) : null, openPence },
    canPush,
  };
}

/**
 * The QuickBooks card for a contact or an organisation. Their jobs (crm_projects.contact_id / organisation_id) give the HAP
 * customers (the enquiries) and projects; qbo_entity_map gives the QuickBooks customers and project sub-customers; qbo_docs gives
 * the balances and open invoices.
 */
export async function loadCustomerCard(kind: 'contact' | 'organisation', id: string, deps: { db?: Db; now?: () => Date; env?: 'sandbox' | 'production' } = {}): Promise<CustomerCard | null> {
  const db = deps.db ?? createAdminClient();
  const env = deps.env ?? qboEnv();
  const today = londonYmd((deps.now ?? (() => new Date()))());
  const table = kind === 'contact' ? 'crm_contacts' : 'organisations';
  const { data: who, error: whoErr } = await db.from(table).select('id').eq('id', id).maybeSingle();
  must(whoErr);
  if (!who) return null;

  const { data: jobs, error: jobsErr } = await db.from('crm_projects').select('id, enquiry_id').eq(kind === 'contact' ? 'contact_id' : 'organisation_id', id).limit(2000);
  must(jobsErr);
  const jobRows = (jobs ?? []) as { id: string; enquiry_id: string | null }[];
  const enquiryIds = [...new Set(jobRows.map((j) => j.enquiry_id).filter((x): x is string => !!x))];
  const projectIds = jobRows.map((j) => j.id);
  const empty: CustomerCard = { customers: [], balance_pence: 0, overdue_pence: 0, open: [], credit_pence: 0, linked: false };
  if (!enquiryIds.length && !projectIds.length) return empty;

  const none = Promise.resolve({ data: [], error: null });
  const [cm, pm] = await Promise.all([
    enquiryIds.length ? db.from('qbo_entity_map').select('qbo_id').eq('local_type', 'customer').in('local_id', enquiryIds.slice(0, 500)) : none,
    projectIds.length ? db.from('qbo_entity_map').select('qbo_id').eq('local_type', 'project').in('local_id', projectIds.slice(0, 500)) : none,
  ]);
  must(cm.error);
  must(pm.error);
  const customerIds = new Set(((cm.data ?? []) as { qbo_id: string }[]).map((r) => String(r.qbo_id)));
  const projectQboIds = ((pm.data ?? []) as { qbo_id: string }[]).map((r) => String(r.qbo_id));
  if (!customerIds.size && !projectQboIds.length) return empty;

  // The customers' own rows, and any sub-customers under them (projects made in QuickBooks or before the mapping existed).
  const parentList = [...customerIds].slice(0, 500);
  const [own, kids] = parentList.length
    ? await Promise.all([
        db.from('qbo_docs').select(DOC_COLS).eq('entity', 'Customer').eq('active', true).in('qbo_id', parentList),
        db.from('qbo_docs').select(DOC_COLS).eq('entity', 'Customer').eq('active', true).in('doc->ParentRef->>value', parentList).limit(1000),
      ])
    : [{ data: [], error: null }, { data: [], error: null }];
  must(own.error);
  must(kids.error);
  const parents = ((own.data ?? []) as CardDoc[]).filter((r) => customerIds.has(r.qbo_id));
  const party = new Set<string>([...customerIds, ...projectQboIds, ...childCustomerIds((kids.data ?? []) as CardDoc[], customerIds)]);
  const ids = [...party].slice(0, 500);

  const [inv, cr] = await Promise.all([
    db.from('qbo_docs').select(DOC_COLS).eq('entity', 'Invoice').eq('active', true).gt('balance_pence', 0).in('party_id', ids).limit(1000),
    db.from('qbo_docs').select(DOC_COLS).eq('entity', 'CreditMemo').eq('active', true).gt('balance_pence', 0).in('party_id', ids).limit(1000),
  ]);
  must(inv.error);
  must(cr.error);
  const num = (r: CardDoc): CardDoc => ({ ...r, total_pence: r.total_pence == null ? null : Number(r.total_pence), balance_pence: r.balance_pence == null ? null : Number(r.balance_pence) });
  return customerCard(parents.map(num), ((inv.data ?? []) as CardDoc[]).map(num), ((cr.data ?? []) as CardDoc[]).map(num), party, today, (e, i) => qboLink(e, i, env));
}
