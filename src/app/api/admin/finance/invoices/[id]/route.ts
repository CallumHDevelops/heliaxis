import { NextResponse } from 'next/server';
import { FORBIDDEN, requireFinance } from '@/lib/finance/access';
import { deleteDraft, getInvoice, updateDraft } from '@/lib/invoices/server';

export const dynamic = 'force-dynamic';
type Ctx = { params: Promise<{ id: string }> };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const notFound = () => NextResponse.json({ error: 'Invoice not found.' }, { status: 404 });

/** GET /api/admin/finance/invoices/<id> : one invoice (403 without finance). */
export async function GET(_: Request, { params }: Ctx) {
  if (!(await requireFinance())) return NextResponse.json(FORBIDDEN, { status: 403 });
  const { id } = await params;
  if (!UUID.test(id)) return notFound();
  const inv = await getInvoice(id).catch(() => null);
  if (!inv) return notFound();
  return NextResponse.json({ invoice: inv }, { headers: { 'Cache-Control': 'private, no-store' } });
}

/** PATCH : edit a draft that has not been pushed ({ title?, issue_date?, due_date?, stage_label?, lines? }). Totals are worked out again. */
export async function PATCH(req: Request, { params }: Ctx) {
  if (!(await requireFinance())) return NextResponse.json(FORBIDDEN, { status: 403 });
  const { id } = await params;
  if (!UUID.test(id)) return notFound();
  const b = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!b || typeof b !== 'object') return NextResponse.json({ error: 'Send the changes as JSON.' }, { status: 400 });
  const r = await updateDraft(id, { title: b.title, issue_date: b.issue_date, due_date: b.due_date, stage_label: b.stage_label, lines: b.lines }).catch(() => null);
  if (!r) return NextResponse.json({ error: 'The draft could not be saved. Try again.' }, { status: 500 });
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
  return NextResponse.json({ invoice: r.value });
}

/** DELETE : remove a draft that has never been pushed. HAP only; nothing in QuickBooks is ever deleted. */
export async function DELETE(_: Request, { params }: Ctx) {
  if (!(await requireFinance())) return NextResponse.json(FORBIDDEN, { status: 403 });
  const { id } = await params;
  if (!UUID.test(id)) return notFound();
  const r = await deleteDraft(id).catch(() => null);
  if (!r) return NextResponse.json({ error: 'The draft could not be deleted. Try again.' }, { status: 500 });
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
  return NextResponse.json({ ok: true, id: r.value.id });
}
