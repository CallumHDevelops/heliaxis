import { createAdminClient } from '@/lib/supabase/admin';
import { permissionSourceLabel, permissionStop } from '@/lib/whatsapp/permission';
import { chatSession, json, mayOpenChat } from '@/lib/whatsapp/routes';

export const dynamic = 'force-dynamic';
type Ctx = { params: Promise<{ id: string }> };

/** What the enquiry side panel shows beside the WhatsApp chat (the chat itself comes from /api/whatsapp/conversations/{id}). */
export type PanelEmail = { id: string; direction: 'in' | 'out'; subject: string | null; body: string | null; at: string; by: string | null };
export type PanelAutomated = { id: string; channel: 'WhatsApp' | 'SMS' | 'Email'; what: string; body: string | null; status: string | null; error: string | null; at: string };

const first = (s: string | null | undefined, n: number) => (s ? (s.length > n ? `${s.slice(0, n)}…` : s) : null);

/**
 * { stop } whether they've asked us to stop automatic WhatsApps, { emails } the emails to and from them, and
 * { automated } every message the system sent them by itself (no person's name on it): smart replies, chasers, first
 * messages, template sends, automatic emails. Same access as the chat: Enquiries staff any lead, CRM staff leads with a job.
 */
export async function GET(_req: Request, { params }: Ctx) {
  const { id } = await params;
  const s = await chatSession(id);
  if (!s) return json({ error: 'unauthorized' }, 401);
  if (!(await mayOpenChat(s, id))) return json({ error: 'Not found' }, 404);
  const db = createAdminClient();

  const [stop, emailRes, waRes, outboxRes] = await Promise.all([
    permissionStop(id).catch(() => null),
    db.from('crm_emails').select('id, direction, subject, body, at, sent_by').eq('enquiry_id', id).order('at', { ascending: false }).limit(40),
    // Out, and nobody's name on it: the system sent it. 'whatsapp-app' and 'import' are people / history, not automation.
    db
      .from('whatsapp_messages')
      .select('id, kind, body, template_name, status, error, via, rule_id, created_at')
      .eq('enquiry_id', id)
      .eq('direction', 'out')
      .is('sent_by', null)
      .order('created_at', { ascending: false })
      .limit(60),
    // Queued and not gone yet (or failed): so "what is about to be sent" is visible too.
    db.from('whatsapp_outbox').select('id, kind, body, template_name, send_after, status, last_error').eq('enquiry_id', id).in('status', ['pending', 'failed']).order('send_after').limit(20),
  ]);

  const emails = (emailRes.data ?? []) as { id: string; direction: 'in' | 'out'; subject: string | null; body: string | null; at: string; sent_by: string | null }[];
  const people = [...new Set(emails.map((e) => e.sent_by).filter(Boolean))] as string[];
  const { data: profiles } = people.length ? await db.from('profiles').select('id, full_name, email').in('id', people) : { data: [] };
  const name = new Map((profiles ?? []).map((p) => [p.id as string, (p.full_name || p.email || 'Team') as string]));

  const ruleIds = [...new Set((waRes.data ?? []).map((m) => m.rule_id).filter(Boolean))] as string[];
  const { data: rules } = ruleIds.length ? await db.from('whatsapp_rules').select('id, name').in('id', ruleIds) : { data: [] };
  const ruleName = new Map((rules ?? []).map((r) => [r.id as string, r.name as string]));

  const automated: PanelAutomated[] = [];
  for (const m of waRes.data ?? []) {
    if (m.via === 'whatsapp-app' || m.via === 'import') continue;
    const sms = String(m.via || '').startsWith('sms') || String(m.body || '').startsWith('Text message');
    const what = m.rule_id
      ? `Smart reply · ${ruleName.get(m.rule_id as string) || 'rule'}`
      : m.via === 'chase'
        ? 'Chaser (they hadn’t replied)'
        : m.via === 'stop-reply'
          ? 'STOP / START confirmation'
          : m.kind === 'template'
            ? `Template${m.template_name ? ` · ${m.template_name}` : ''}`
            : m.via
              ? `Automatic (${m.via})`
              : 'Automatic message';
    automated.push({ id: `wa-${m.id}`, channel: sms ? 'SMS' : 'WhatsApp', what, body: first(m.body as string | null, 600), status: (m.status as string | null) ?? null, error: (m.error as string | null) ?? null, at: m.created_at as string });
  }
  for (const e of emails) {
    if (e.direction !== 'out' || e.sent_by) continue;
    automated.push({ id: `em-${e.id}`, channel: 'Email', what: e.subject || 'Automatic email', body: first(e.body, 600), status: 'sent', error: null, at: e.at });
  }
  automated.sort((a, b) => b.at.localeCompare(a.at));

  return json({
    stop: stop ? { source: stop.source, label: permissionSourceLabel(stop.source), at: stop.at } : null,
    emails: emails.map((e) => ({ id: e.id, direction: e.direction, subject: e.subject, body: first(e.body, 1500), at: e.at, by: e.sent_by ? name.get(e.sent_by) || 'Team' : null })) satisfies PanelEmail[],
    automated: automated.slice(0, 50),
    queued: (outboxRes.data ?? []).map((o) => ({ id: o.id as string, kind: o.kind as string, body: first(o.body as string | null, 400), template: (o.template_name as string | null) ?? null, at: o.send_after as string, status: o.status as string, error: (o.last_error as string | null) ?? null })),
  });
}
