import { NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/qbo/admin-guard';
import { QboApiError } from '@/lib/qbo/client';
import { CustomerConflictError, customerMatchFor, resolveCustomerChoice } from '@/lib/qbo/customers';
import { NotConnectedError } from '@/lib/qbo/token-manager';

export const dynamic = 'force-dynamic';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const QBO_ID = /^\d{1,20}$/;
const forbidden = () => NextResponse.json({ error: 'Only an admin can link customers to QuickBooks.' }, { status: 403 });

function failed(e: unknown) {
  if (e instanceof NotConnectedError) return NextResponse.json({ error: 'QuickBooks is not connected.' }, { status: 409 });
  if (e instanceof CustomerConflictError) return NextResponse.json({ error: e.message, code: 'customer_conflict' }, { status: 409 });
  if (e instanceof QboApiError) return NextResponse.json({ error: e.message, intuit_tid: e.intuitTid }, { status: 502 });
  return NextResponse.json({ error: 'That did not finish. Try again in a minute.' }, { status: 500 });
}

/** GET ?projectId=<uuid> : the QuickBooks customers that could be this project's customer (asks QuickBooks; admins only). */
export async function GET(req: Request) {
  const s = await requireAdmin();
  if (!s) return forbidden();
  const projectId = new URL(req.url).searchParams.get('projectId') ?? '';
  if (!UUID.test(projectId)) return NextResponse.json({ error: 'Project not found.' }, { status: 404 });
  try {
    const r = await customerMatchFor(projectId, { actor: s.user.id });
    if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
    return NextResponse.json({ customer: r.customer, match: r.match }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (e) {
    return failed(e);
  }
}

/**
 * POST { projectId, action: 'use', qboCustomerId } links the project's customer to one of the candidates;
 * POST { projectId, action: 'create' } creates a new QuickBooks customer instead. Admins only. Nothing is merged or deleted.
 */
export async function POST(req: Request) {
  const s = await requireAdmin();
  if (!s) return forbidden();
  const b = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  const projectId = typeof b?.projectId === 'string' ? b.projectId : '';
  if (!UUID.test(projectId)) return NextResponse.json({ error: 'Project not found.' }, { status: 404 });
  let choice: { action: 'use'; qboCustomerId: string } | { action: 'create' };
  if (b?.action === 'create') choice = { action: 'create' };
  else if (b?.action === 'use' && typeof b.qboCustomerId === 'string' && QBO_ID.test(b.qboCustomerId)) choice = { action: 'use', qboCustomerId: b.qboCustomerId };
  else return NextResponse.json({ error: 'Choose a QuickBooks customer, or create a new one.' }, { status: 400 });
  try {
    const r = await resolveCustomerChoice(projectId, choice, { actor: s.user.id });
    if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
    return NextResponse.json({ ok: true, qboCustomerId: r.qboId, created: r.created });
  } catch (e) {
    return failed(e);
  }
}
