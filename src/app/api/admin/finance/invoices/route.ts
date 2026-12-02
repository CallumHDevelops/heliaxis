import { NextResponse } from 'next/server';
import { FORBIDDEN, requireFinance } from '@/lib/finance/access';
import { createDraftInvoice, listProjectInvoices, type CreateOpts } from '@/lib/invoices/server';
import { INVOICE_KINDS, type InvoiceKind } from '@/lib/invoices/types';

export const dynamic = 'force-dynamic';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** GET /api/admin/finance/invoices?project=<id> : the project's invoices, drafts included (403 without finance). */
export async function GET(req: Request) {
  if (!(await requireFinance())) return NextResponse.json(FORBIDDEN, { status: 403 });
  const project = new URL(req.url).searchParams.get('project') ?? '';
  if (!UUID.test(project)) return NextResponse.json({ error: 'Say which project (?project=<id>).' }, { status: 400 });
  try {
    return NextResponse.json({ invoices: await listProjectInvoices(project) }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch {
    return NextResponse.json({ error: 'Could not read the invoices.' }, { status: 500 });
  }
}

/**
 * POST /api/admin/finance/invoices : make a DRAFT with the invoice builder and save it in HAP. Nothing goes to QuickBooks or the
 * customer from here. Body: { project_id, kind: deposit | stage | final | credit_note, issue_date?, terms_days?,
 * stage?: { label, amount_pence? | percent? }, credit_for?, lines?: string[], amount_pence?, reason? }.
 */
export async function POST(req: Request) {
  const s = await requireFinance();
  if (!s) return NextResponse.json(FORBIDDEN, { status: 403 });
  const b = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const projectId = String(b.project_id ?? '');
  const kind = String(b.kind ?? '') as InvoiceKind;
  if (!UUID.test(projectId)) return NextResponse.json({ error: 'Say which project.' }, { status: 400 });
  if (!INVOICE_KINDS.includes(kind)) return NextResponse.json({ error: 'The invoice type must be deposit, stage, final or credit_note.' }, { status: 400 });
  const st = b.stage && typeof b.stage === 'object' ? (b.stage as Record<string, unknown>) : null;
  const opts: CreateOpts = {
    issue_date: typeof b.issue_date === 'string' ? b.issue_date : undefined,
    terms_days: b.terms_days == null ? undefined : Number(b.terms_days),
    stage: st ? { label: String(st.label ?? ''), amount_pence: st.amount_pence == null ? null : Number(st.amount_pence), percent: st.percent == null ? null : Number(st.percent) } : undefined,
    credit_for: typeof b.credit_for === 'string' && UUID.test(b.credit_for) ? b.credit_for : undefined,
    lines: Array.isArray(b.lines) ? b.lines.filter((x): x is string => typeof x === 'string').slice(0, 200) : undefined,
    amount_pence: b.amount_pence == null ? undefined : Number(b.amount_pence),
    reason: typeof b.reason === 'string' ? b.reason : undefined,
  };
  try {
    const r = await createDraftInvoice(projectId, kind, opts, s.user.id);
    if (!r.ok) return NextResponse.json({ error: r.error, ...(r.warnings ? { warnings: r.warnings } : {}) }, { status: r.status });
    return NextResponse.json({ invoice: r.value }, { status: 201 });
  } catch {
    return NextResponse.json({ error: 'The draft could not be made. Try again.' }, { status: 500 });
  }
}
