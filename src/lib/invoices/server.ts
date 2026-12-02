import 'server-only';
import { createAdminClient } from '@/lib/supabase/admin';
import { cleanContent } from '@/lib/quotes/types';
import { applyDraftPatch, buildCreditNote, buildDeposit, buildFinal, buildStage, londonYmd, mayDelete, mayEdit, PERMANENT_BLOCKS, type BuilderProject, type BuilderQuote, type DraftPatch, type LimitContext, type StageInput } from './builder';
import { dryRun, type DryRunReport } from './dry-run';
import { INVOICE_KINDS, type InvoiceDraft, type InvoiceKind, type InvoiceLine, type InvoiceRow, type InvoiceWarning } from './types';

/**
 * Invoices in HAP (crm_invoices): make drafts with the builder, list, edit and delete drafts. Server only, service role: every
 * caller checks access first (requireFinance). Nothing here talks to QuickBooks or emails anyone; pushing and sending are
 * separate routes and separate clicks.
 */
type Db = ReturnType<typeof createAdminClient>;
export type Result<T> = { ok: true; value: T } | { ok: false; status: number; error: string; warnings?: InvoiceWarning[] };

const PROJECT_COLS = 'id, project_ref, tech_codes, install_at';
const QUOTE_COLS = 'id, number, title, status, content, deposit_pence, project_id, updated_at';

/** How many ids go in one `.in()` filter. */
const IN_CHUNK = 100;

const num = (v: unknown) => (v == null ? 0 : Number(v) || 0);
const numOrNull = (v: unknown) => (v == null ? null : Number(v));

/** A crm_invoices row as HAP reads it (bigint columns made numbers, jsonb made arrays). */
export function invoiceRow(r: Record<string, unknown>): InvoiceRow {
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

const projectOf = (r: Record<string, unknown>): BuilderProject => ({ id: String(r.id), project_ref: (r.project_ref as string | null) ?? null, tech_codes: Array.isArray(r.tech_codes) ? (r.tech_codes as string[]) : [], install_at: (r.install_at as string | null) ?? null });
const quoteOf = (r: Record<string, unknown>): BuilderQuote => ({ id: String(r.id), number: String(r.number ?? ''), title: String(r.title ?? ''), status: String(r.status ?? ''), content: cleanContent(r.content), deposit_pence: r.deposit_pence == null ? null : Number(r.deposit_pence) });

async function loadProject(db: Db, projectId: string): Promise<BuilderProject | null> {
  const { data } = await db.from('crm_projects').select(PROJECT_COLS).eq('id', projectId).maybeSingle();
  return data ? projectOf(data as Record<string, unknown>) : null;
}

/** The project's accepted quote: the most recently changed, if there is more than one (flagged). */
async function loadAcceptedQuote(db: Db, projectId: string): Promise<{ quote: BuilderQuote | null; count: number }> {
  const { data } = await db.from('crm_quotes').select(QUOTE_COLS).eq('project_id', projectId).eq('status', 'accepted').order('updated_at', { ascending: false }).limit(5);
  const rows = (data ?? []) as Record<string, unknown>[];
  return { quote: rows[0] ? quoteOf(rows[0]) : null, count: rows.length };
}

export async function listProjectInvoices(projectId: string, db: Db = createAdminClient()): Promise<InvoiceRow[]> {
  const { data, error } = await db.from('crm_invoices').select('*').eq('project_id', projectId).order('created_at', { ascending: true });
  if (error) throw new Error('Could not read the invoices.');
  return ((data ?? []) as Record<string, unknown>[]).map(invoiceRow);
}

export async function getInvoice(id: string, db: Db = createAdminClient()): Promise<InvoiceRow | null> {
  const { data } = await db.from('crm_invoices').select('*').eq('id', id).maybeSingle();
  return data ? invoiceRow(data as Record<string, unknown>) : null;
}

export type CreateOpts = {
  issue_date?: string;
  terms_days?: number;
  /** For a stage invoice. */
  stage?: StageInput;
  /** For a credit note: the invoice it corrects, and what to credit. */
  credit_for?: string;
  lines?: string[];
  amount_pence?: number;
  reason?: string;
};

/** Build a draft for the project with the builder (nothing saved). */
export async function previewDraft(projectId: string, kind: InvoiceKind, opts: CreateOpts, db: Db = createAdminClient()): Promise<Result<InvoiceDraft>> {
  if (!INVOICE_KINDS.includes(kind)) return { ok: false, status: 400, error: 'Unknown invoice type.' };
  const project = await loadProject(db, projectId);
  if (!project) return { ok: false, status: 404, error: 'Project not found.' };
  const prior = await listProjectInvoices(projectId, db);
  const base = { issue_date: opts.issue_date, terms_days: opts.terms_days };

  if (kind === 'credit_note') {
    const inv = opts.credit_for ? prior.find((i) => i.id === opts.credit_for) : undefined;
    if (!inv) return { ok: false, status: 404, error: 'The invoice to credit is not on this project.' };
    return { ok: true, value: buildCreditNote(inv, { ...base, lines: opts.lines, amount_pence: opts.amount_pence, reason: opts.reason ?? '', priorCredits: prior }) };
  }
  const { quote, count } = await loadAcceptedQuote(db, projectId);
  const extra: InvoiceWarning[] = count > 1 ? [{ level: 'warn', code: 'several_accepted', message: `The project has ${count} accepted quotes; the most recently changed (${quote?.number}) is used.` }] : [];
  let draft: InvoiceDraft;
  if (kind === 'final') draft = buildFinal(quote, project, prior, base);
  else if (!quote) return { ok: false, status: 409, error: 'The project has no accepted quote.' };
  else if (kind === 'deposit') draft = buildDeposit(quote, project, { ...base, prior });
  else {
    if (!opts.stage) return { ok: false, status: 400, error: 'A stage invoice needs a stage: a label and an amount or percentage.' };
    draft = buildStage(quote, project, opts.stage, { ...base, prior });
  }
  return { ok: true, value: { ...draft, warnings: [...extra, ...draft.warnings] } };
}

/**
 * Build and save a draft. A draft with no lines (no accepted quote, no deposit, an amount over the quote…) is not saved: the
 * warnings come back instead. Anything else is saved as 'draft' with its warnings; 'block' warnings stop the push, not the draft.
 */
export async function createDraftInvoice(projectId: string, kind: InvoiceKind, opts: CreateOpts, actorId: string, db: Db = createAdminClient()): Promise<Result<InvoiceRow>> {
  const p = await previewDraft(projectId, kind, opts, db);
  if (!p.ok) return p;
  const d = p.value;
  if (!d.lines.length) return { ok: false, status: 409, error: d.warnings.find((w) => w.level === 'block')?.message ?? 'There is nothing to invoice.', warnings: d.warnings };
  // A block no edit can clear (a credit note with no reason, of a draft or a void…) would leave a draft that can never be pushed.
  const permanent = d.warnings.find((w) => w.level === 'block' && PERMANENT_BLOCKS.has(w.code));
  if (permanent) return { ok: false, status: 409, error: permanent.message, warnings: d.warnings };
  const { data, error } = await db
    .from('crm_invoices')
    .insert({
      project_id: d.project_id,
      quote_id: d.quote_id,
      kind: d.kind,
      status: 'draft',
      title: d.title,
      stage_label: d.stage_label,
      credit_for: d.credit_for,
      lines: d.lines,
      net_pence: d.totals.net_pence,
      vat_pence: d.totals.vat_pence,
      gross_pence: d.totals.gross_pence,
      issue_date: d.issue_date,
      due_date: d.due_date,
      warnings: d.warnings,
      created_by: actorId,
    })
    .select('*')
    .single();
  if (error || !data) return { ok: false, status: 500, error: 'The draft could not be saved.' };
  return { ok: true, value: invoiceRow(data as Record<string, unknown>) };
}

/** What an edited draft's money limits are checked against: the quote it came from, or the invoice it credits, and the project's invoices. */
async function limitContext(db: Db, row: InvoiceRow): Promise<LimitContext> {
  if (row.kind === 'final') return {};
  const prior = await listProjectInvoices(row.project_id, db);
  if (row.kind === 'credit_note') return { prior, invoice: prior.find((i) => i.id === row.credit_for) ?? null };
  if (!row.quote_id) return { prior, quote: null };
  const { data, error } = await db.from('crm_quotes').select(QUOTE_COLS).eq('id', row.quote_id).maybeSingle();
  if (error) throw new Error('Could not read the quote.');
  return { prior, quote: data ? quoteOf(data as Record<string, unknown>) : null };
}

/**
 * Edit a draft: only while it is a draft that has never been pushed. Totals, line warnings and the money limits (against the quote
 * or the credited invoice as they are now) are worked out again.
 */
export async function updateDraft(id: string, patch: DraftPatch, db: Db = createAdminClient()): Promise<Result<InvoiceRow>> {
  const row = await getInvoice(id, db);
  if (!row) return { ok: false, status: 404, error: 'Invoice not found.' };
  if (!mayEdit(row)) return { ok: false, status: 409, error: 'Only a draft that has not been pushed can be changed. Use a credit note to correct an issued invoice.' };
  const project = await loadProject(db, row.project_id);
  const r = applyDraftPatch(row, patch, project?.tech_codes ?? [], await limitContext(db, row));
  if (!r.ok) return { ok: false, status: 400, error: r.error };
  // Conditional on still being an unpushed draft, so a push that started meanwhile wins.
  const { data, error } = await db
    .from('crm_invoices')
    .update({ ...r.fields, updated_at: new Date().toISOString() })
    .eq('id', id)
    .eq('status', 'draft')
    .is('qbo_invoice_id', null)
    .is('push_request_id', null)
    .select('*')
    .maybeSingle();
  if (error) return { ok: false, status: 500, error: 'The draft could not be saved.' };
  if (!data) return { ok: false, status: 409, error: 'The invoice changed while you were editing it. Reload and try again.' };
  return { ok: true, value: invoiceRow(data as Record<string, unknown>) };
}

/** Delete a draft that has never been pushed. HAP only: nothing is ever deleted in QuickBooks. */
export async function deleteDraft(id: string, db: Db = createAdminClient()): Promise<Result<{ id: string }>> {
  const row = await getInvoice(id, db);
  if (!row) return { ok: false, status: 404, error: 'Invoice not found.' };
  if (!mayDelete(row)) return { ok: false, status: 409, error: 'Only a draft that has not been pushed can be deleted. Void it or raise a credit note instead.' };
  const { data, error } = await db.from('crm_invoices').delete().eq('id', id).eq('status', 'draft').is('qbo_invoice_id', null).is('push_request_id', null).select('id');
  if (error) return { ok: false, status: 500, error: 'The draft could not be deleted.' };
  if (!data || !data.length) return { ok: false, status: 409, error: 'The invoice changed meanwhile. Reload and try again.' };
  return { ok: true, value: { id } };
}

/** The M3 dry run over every accepted quote. Reads only: nothing is saved, pushed or sent. */
export async function runDryRun(db: Db = createAdminClient(), now = new Date()): Promise<DryRunReport> {
  const { data: qs, error } = await db.from('crm_quotes').select(QUOTE_COLS).eq('status', 'accepted').order('updated_at', { ascending: false }).limit(1000);
  if (error) throw new Error('Could not read the accepted quotes.');
  const quotes = (qs ?? []) as Record<string, unknown>[];
  const projectIds = [...new Set(quotes.map((q) => String(q.project_id)))];
  // In chunks, so no request URL carries a thousand ids; any failed read fails the run rather than giving a report with gaps.
  const chunks: string[][] = [];
  for (let i = 0; i < projectIds.length; i += IN_CHUNK) chunks.push(projectIds.slice(i, i + IN_CHUNK));
  const reads = await Promise.all(chunks.map((ids) => Promise.all([db.from('crm_projects').select(PROJECT_COLS).in('id', ids), db.from('crm_invoices').select('*').in('project_id', ids)])));
  if (reads.some(([p, i]) => p.error || i.error)) throw new Error('Could not read the projects or their invoices.');
  const ps = reads.flatMap(([p]) => (p.data ?? []) as Record<string, unknown>[]);
  const invs = reads.flatMap(([, i]) => (i.data ?? []) as Record<string, unknown>[]);
  const projects = new Map(ps.map((p) => [String(p.id), projectOf(p)]));
  const rows = invs.map(invoiceRow);
  const inputs = quotes.flatMap((q) => {
    const project = projects.get(String(q.project_id));
    return project ? [{ quote: quoteOf(q), project, prior: rows.filter((r) => r.project_id === project.id) }] : [];
  });
  return dryRun(inputs, londonYmd(now));
}
