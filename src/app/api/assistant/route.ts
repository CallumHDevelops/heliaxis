import { createAdminClient } from '@/lib/supabase/admin';
import { crmSession, json } from '@/lib/crm/server';
import { assistantConfigured, runAssistant } from '@/lib/assistant/run';
import { validateImages } from '@/lib/assistant/images';
import { loadUploads } from '@/lib/assistant/uploads';
import { currentThread as thread, visibleMessages as visible } from '@/lib/assistant/thread';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

type Session = NonNullable<Awaited<ReturnType<typeof crmSession>>>;
const actor = (s: Session) => ({ id: s.user.id, name: s.profile.full_name || s.profile.email || 'Someone' });

export async function GET() {
  const s = await crmSession();
  if (!s) return json({ error: 'unauthorized' }, 401);
  const t = await thread(s.user.id).catch(() => undefined);
  return json({ configured: assistantConfigured(), messages: visible(t?.messages ?? []) });
}

/** { text, images? } — one message to Metis, with pictures she can read (screenshots, notes, plans). Returns her reply and what she did. */
export async function POST(req: Request) {
  const s = await crmSession();
  if (!s) return json({ error: 'unauthorized' }, 401);
  if (!assistantConfigured()) return json({ error: 'Add ANTHROPIC_API_KEY in Vercel to switch the assistant on.' }, 400);
  const b = await req.json().catch(() => ({}));
  const text = typeof b.text === 'string' ? b.text.trim().slice(0, 8000) : '';
  const small = validateImages(b.images);
  if (!small.ok) return json({ error: small.error }, 400);
  const big = await loadUploads(s.user.id, b.files);
  if (!big.ok) return json({ error: big.error }, 400);
  const pics = { ok: true as const, images: [...small.images, ...big.images].slice(0, 4) };
  if (!text && !pics.images.length) return json({ error: 'Say something first.' }, 400);

  const db = createAdminClient();
  const { error: missing } = await db.from('assistant_threads').select('id').limit(1);
  if (missing) return json({ error: 'Run supabase/assistant.sql in Supabase first.' }, 400);
  const t = await thread(s.user.id);
  let result;
  try {
    result = await runAssistant(t?.messages ?? [], text, actor(s), { images: pics.images });
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'Metis didn’t answer';
    return json({ error: /overloaded|529/i.test(msg) ? 'Metis is busy right now — try again in a minute.' : msg }, 502);
  }
  const now = new Date().toISOString();
  if (t) await db.from('assistant_threads').update({ messages: result.messages, updated_at: now }).eq('id', t.id);
  else await db.from('assistant_threads').insert({ user_id: s.user.id, messages: result.messages });
  return json({ reply: result.reply, actions: result.actions });
}

/** Start a new conversation (the old one is kept, archived). */
export async function DELETE() {
  const s = await crmSession();
  if (!s) return json({ error: 'unauthorized' }, 401);
  await createAdminClient().from('assistant_threads').update({ archived: true }).eq('user_id', s.user.id).eq('archived', false);
  return json({ ok: true });
}
