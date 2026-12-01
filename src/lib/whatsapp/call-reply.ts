import 'server-only';
import Anthropic from '@anthropic-ai/sdk';
import { recordAi } from '@/lib/ai-usage';
import { createAdminClient } from '@/lib/supabase/admin';

/**
 * The reply to a customer who asked for a call today or tomorrow ("No problem, I'll give you a call tomorrow."), written in the
 * owner's own voice: the WhatsApp messages they have typed themselves (and, when learnt, their email style guide). Short,
 * friendly and professional; it never promises a time or says anything the customer did not ask. If the writer is unavailable
 * or its answer is not safe to send, the plain wording below goes instead.
 */
export type CallWhen = 'today' | 'tomorrow';

/** The plain reply: used when nothing better is available, and the test of what "safe" looks like. */
export function callReplyFallback(first: string, when: CallWhen): string {
  const name = first.trim();
  return `No problem${name ? `, ${name}` : ''}. I’ll give you a call ${when === 'today' ? 'today' : 'tomorrow'}.`;
}

/** A written reply is only sent if it is short, says it will call, and adds no time, price, link or placeholder. */
export function safeCallReply(text: string): string | null {
  const t = text.trim().replace(/^["“]|["”]$/g, '').trim();
  if (t.length < 12 || t.length > 260) return null;
  if (!/\b(call|ring|phone)\b/i.test(t)) return null;
  if (/\d|https?:|www\.|[{}<>]|£|\bat\s+(noon|midday)\b/i.test(t)) return null;
  return t;
}

const MODEL = process.env.WHATSAPP_REPLY_MODEL || 'claude-sonnet-5-5';

export async function draftCallReply(x: { enquiryId: string; first: string; when: CallWhen; customerSaid: string }): Promise<string> {
  const fallback = callReplyFallback(x.first, x.when);
  if (!process.env.ANTHROPIC_API_KEY) return fallback;
  try {
    const db = createAdminClient();
    const [{ data: sent }, { data: box }] = await Promise.all([
      db
        .from('whatsapp_messages')
        .select('body')
        .eq('direction', 'out')
        .eq('kind', 'text')
        .or('sent_by.not.is.null,via.eq.whatsapp-app')
        .order('created_at', { ascending: false })
        .limit(40),
      db.from('mail_boxes').select('style').not('style', 'is', null).limit(1).maybeSingle(),
    ]);
    const samples = (sent ?? []).map((m) => String(m.body ?? '').trim()).filter((b) => b.length >= 12 && b.length <= 400 && !b.startsWith('[')).slice(0, 20);
    const system = `You write one short WhatsApp reply for the owner of Heliaxis, a small UK solar and battery installer, to a customer who has asked for a call ${x.when}.
Say, in the owner's own voice, that it is no problem and that they will give the customer a call ${x.when}. Friendly and professional: warm, plain British English.
Match the owner's voice from their own messages below: how they greet, how warm and how brief they are, their punctuation, and whether they use emoji or a sign-off. Do not use emoji or a sign-off unless their messages do.
Do not promise a time, mention prices or anything else, or ask a question. At most two short sentences. Reply with the message text only.`;
    const user = `${box?.style ? `<email_style>\n${String(box.style).slice(0, 1500)}\n</email_style>\n` : ''}<owner_messages>\n${samples.map((s) => `<m>${s.replace(/</g, '&lt;')}</m>`).join('\n') || '(none yet)'}\n</owner_messages>\n<customer>${x.first || 'the customer'} wrote: ${x.customerSaid.slice(0, 200).replace(/</g, '&lt;')}</customer>`;
    const res = await new Anthropic().messages.create({ model: MODEL, max_tokens: 150, system, messages: [{ role: 'user', content: user }] }, { timeout: 20_000 });
    await recordAi('mail_draft', res.model, res.usage, 'call_reply');
    const block = res.content.find((b) => b.type === 'text');
    return (block && block.type === 'text' ? safeCallReply(block.text) : null) ?? fallback;
  } catch {
    return fallback;
  }
}
