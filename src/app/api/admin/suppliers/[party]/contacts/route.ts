import { requireFinance } from '@/lib/finance/access';
import { body, fail, FORBIDDEN_FINANCE, json } from '@/lib/suppliers/http';
import { addContact, deleteContact, updateContact } from '@/lib/suppliers/server';
import { cleanContact, parsePartyKey } from '@/lib/suppliers/types';

export const dynamic = 'force-dynamic';
type Ctx = { params: Promise<{ party: string }> };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The supplier's contacts with roles (accounts / sales / orders / deliveries). Finance users.
 * POST { name, email, phone, roles[], notes } adds one; PATCH { id, … } changes one; DELETE ?id= removes one.
 * Only these stored contacts are ever emailed by HAP.
 */
export async function POST(req: Request, { params }: Ctx) {
  const s = await requireFinance();
  if (!s) return json(FORBIDDEN_FINANCE, 403);
  const { party } = await params;
  if (!parsePartyKey(party)) return json({ error: 'Supplier not found.' }, 404);
  const c = cleanContact(await body(req));
  if (!c.ok) return json({ error: c.error }, 400);
  try {
    return json({ ok: true, contact: await addContact(party, c.value, s.user.id) });
  } catch (e) {
    return fail(e);
  }
}

export async function PATCH(req: Request, { params }: Ctx) {
  const s = await requireFinance();
  if (!s) return json(FORBIDDEN_FINANCE, 403);
  const { party } = await params;
  const b = await body(req);
  if (!parsePartyKey(party) || !UUID.test(String(b.id ?? ''))) return json({ error: 'Contact not found.' }, 404);
  const c = cleanContact(b);
  if (!c.ok) return json({ error: c.error }, 400);
  try {
    await updateContact(party, String(b.id), c.value, s.user.id);
    return json({ ok: true });
  } catch (e) {
    return fail(e);
  }
}

export async function DELETE(req: Request, { params }: Ctx) {
  const s = await requireFinance();
  if (!s) return json(FORBIDDEN_FINANCE, 403);
  const { party } = await params;
  const id = new URL(req.url).searchParams.get('id') ?? '';
  if (!parsePartyKey(party) || !UUID.test(id)) return json({ error: 'Contact not found.' }, 404);
  try {
    await deleteContact(party, id, s.user.id);
    return json({ ok: true });
  } catch (e) {
    return fail(e);
  }
}
