import { crmSession, json } from '@/lib/crm/server';
import { getCallSettings, saveCallSettings } from '@/lib/calls/settings';
import { cleanCallSettings } from '@/lib/calls/settings-shared';
import { audit } from '@/lib/calls/views';

export const dynamic = 'force-dynamic';

/** Call settings (key terms for transcription, notes back to Rinkel, how long recordings are kept). Admins change them. */
export async function GET() {
  const session = await crmSession();
  if (!session) return json({ error: 'Not allowed' }, 403);
  return json({ settings: await getCallSettings(), isAdmin: session.profile.role === 'admin' });
}

export async function POST(req: Request) {
  const session = await crmSession();
  if (!session || session.profile.role !== 'admin') return json({ error: 'Only admins can change call settings' }, 403);
  const raw = await req.json().catch(() => null);
  const settings = cleanCallSettings(raw);
  await saveCallSettings(settings);
  await audit(null, session.user.id, 'settings', {});
  return json({ settings });
}
