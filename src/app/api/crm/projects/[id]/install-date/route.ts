import { crmSession, isUuid, json } from '@/lib/crm/server';
import { askForPin, confirmInstallDate, proposeInstallDate } from '@/lib/crm/install-date';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/**
 * The office deals with the date a customer asked for: { action: 'confirm', date, days? } sets the install date and tells them (asking
 * for the pin if we do not have one), { action: 'propose', date } suggests another day, { action: 'ask_pin' } asks for the pin on its own.
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const s = await crmSession();
  if (!s) return json({ error: 'unauthorized' }, 401);
  const { id } = await params;
  if (!isUuid(id)) return json({ error: 'Not found' }, 404);
  const b = (await req.json().catch(() => ({}))) as { action?: string; date?: string; days?: number };
  const by = { id: s.user.id, name: (s.profile.full_name || s.profile.email || 'Heliaxis') as string };
  const r =
    b.action === 'confirm'
      ? await confirmInstallDate({ projectId: id, date: String(b.date ?? ''), days: b.days, by })
      : b.action === 'propose'
        ? await proposeInstallDate({ projectId: id, date: String(b.date ?? ''), by })
        : b.action === 'ask_pin'
          ? await askForPin({ projectId: id, by })
          : ({ ok: false, error: 'Unknown action.' } as const);
  return r.ok ? json(r) : json({ error: r.error }, 400);
}
