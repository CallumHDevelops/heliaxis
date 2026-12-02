import { requireFinance } from '@/lib/finance/access';
import { requireAdmin } from '@/lib/qbo/admin-guard';
import { createAdminClient } from '@/lib/supabase/admin';
import { body, FORBIDDEN_FINANCE, json } from '@/lib/suppliers/http';
import { listTerms } from '@/lib/suppliers/server';
import { cleanTerms } from '@/lib/suppliers/terms';

export const dynamic = 'force-dynamic';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const taken = (code?: string) => (code === '23505' ? 'There are already terms with that name.' : null);

/** GET /api/admin/suppliers/terms : the payment terms list. Finance users. */
export async function GET() {
  if (!(await requireFinance())) return json(FORBIDDEN_FINANCE, 403);
  return json({ terms: await listTerms() });
}

/** POST : add terms. Admins only (the list is managed by an admin). */
export async function POST(req: Request) {
  const s = await requireAdmin();
  if (!s) return json({ error: 'Only an admin can change the payment terms list.' }, 403);
  const c = cleanTerms(await body(req));
  if (!c.ok) return json({ error: c.error }, 400);
  const { data, error } = await createAdminClient().from('supplier_terms').insert({ ...c.terms, created_by: s.user.id }).select('id').single();
  if (error) return json({ error: taken(error.code) ?? 'Could not save the terms.' }, error.code === '23505' ? 409 : 500);
  return json({ ok: true, id: (data as { id: string }).id, terms: await listTerms() });
}

/**
 * PATCH { id, name, kind, days, basis, eom_rule } or { id, active }. Admins only. Terms already linked to a QuickBooks Term can be
 * renamed or hidden, but not given different days (QuickBooks would disagree): add new terms instead.
 */
export async function PATCH(req: Request) {
  const s = await requireAdmin();
  if (!s) return json({ error: 'Only an admin can change the payment terms list.' }, 403);
  const b = await body(req);
  const id = String(b.id ?? '');
  if (!UUID.test(id)) return json({ error: 'Terms not found.' }, 404);
  const db = createAdminClient();
  const { data: cur } = await db.from('supplier_terms').select('id, kind, days, basis, eom_rule, qbo_term_id').eq('id', id).maybeSingle();
  if (!cur) return json({ error: 'Terms not found.' }, 404);
  const now = new Date().toISOString();
  if (Object.keys(b).every((k) => k === 'id' || k === 'active')) {
    const { error: e } = await db.from('supplier_terms').update({ active: b.active === true, updated_at: now }).eq('id', id);
    if (e) return json({ error: 'Could not save the terms.' }, 500);
    return json({ ok: true, terms: await listTerms() });
  }
  const c = cleanTerms(b);
  if (!c.ok) return json({ error: c.error }, 400);
  const was = cur as { kind: string; days: number | null; basis: string | null; eom_rule: string; qbo_term_id: string | null };
  if (was.qbo_term_id && (was.kind !== c.terms.kind || was.days !== c.terms.days || was.basis !== c.terms.basis || was.eom_rule !== c.terms.eom_rule)) {
    return json({ error: 'These terms are already in QuickBooks, so their days can’t change. Add new terms instead and move suppliers to them.' }, 409);
  }
  const { error } = await db.from('supplier_terms').update({ ...c.terms, updated_at: now }).eq('id', id);
  if (error) return json({ error: taken(error.code) ?? 'Could not save the terms.' }, error.code === '23505' ? 409 : 500);
  return json({ ok: true, terms: await listTerms() });
}
