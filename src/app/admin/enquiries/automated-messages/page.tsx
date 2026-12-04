import Link from 'next/link';
import { notFound } from 'next/navigation';
import { AdminShell } from '@/components/admin/AdminShell';
import { requirePortal } from '@/lib/auth';
import { AUTOMATIONS } from '@/lib/automations/registry';
import type { AutoGroup, AutoMessage } from '@/lib/automations/types';
import { createAdminClient } from '@/lib/supabase/admin';
import './automated.css';

export const dynamic = 'force-dynamic';

const GROUPS: AutoGroup[] = ['New enquiries', 'WhatsApp', 'Surveys & appointments', 'Quotes & estimates', 'Customer jobs & portal', 'Reviews', 'Staff & subcontractors'];
const LEVEL_ORDER = { high: 0, medium: 1, low: 2 } as const;
const worst = (a: AutoMessage) => (a.risks.length ? Math.min(...a.risks.map((r) => LEVEL_ORDER[r.level])) : 3);

type Sent = { key: string; at: string; channel: string; what: string; body: string | null; status: string | null; enquiryId: string; name: string };

/** The newest automatic sends to anyone (nobody's name on them), from the two places they're recorded: the WhatsApp/text log and the email log. */
async function recentSends(): Promise<{ sends: Sent[]; counts: { label: string; n: number }[] }> {
  const db = createAdminClient();
  const since = new Date(Date.now() - 30 * 86_400_000).toISOString();
  const [wa, em] = await Promise.all([
    db
      .from('whatsapp_messages')
      .select('id, enquiry_id, kind, body, template_name, status, via, rule_id, created_at')
      .eq('direction', 'out')
      .is('sent_by', null)
      .gte('created_at', since)
      .order('created_at', { ascending: false })
      .limit(1500),
    db.from('crm_emails').select('id, enquiry_id, subject, body, at').eq('direction', 'out').is('sent_by', null).gte('at', since).order('at', { ascending: false }).limit(800),
  ]);
  const rows: Omit<Sent, 'name'>[] = [];
  for (const m of wa.data ?? []) {
    if (m.via === 'whatsapp-app' || m.via === 'import') continue;
    const sms = String(m.via || '').startsWith('sms') || String(m.body || '').startsWith('Text message');
    const what = m.rule_id ? 'Smart reply' : m.via === 'chase' ? 'Chaser' : m.via === 'stop-reply' ? 'STOP / START confirmation' : m.kind === 'template' ? `Template ${m.template_name || ''}`.trim() : m.via ? `Automatic (${m.via})` : 'Automatic message';
    rows.push({ key: `wa-${m.id}`, at: m.created_at as string, channel: sms ? 'SMS' : 'WhatsApp', what, body: (m.body as string | null) ?? null, status: (m.status as string | null) ?? null, enquiryId: m.enquiry_id as string });
  }
  for (const e of em.data ?? []) {
    rows.push({ key: `em-${e.id}`, at: e.at as string, channel: 'Email', what: (e.subject as string) || 'Automatic email', body: (e.body as string | null) ?? null, status: 'sent', enquiryId: e.enquiry_id as string });
  }
  rows.sort((a, b) => b.at.localeCompare(a.at));

  const counts = [...new Map(rows.map((r) => [`${r.channel} · ${r.what}`, 0])).keys()].map((label) => ({ label, n: rows.filter((r) => `${r.channel} · ${r.what}` === label).length })).sort((a, b) => b.n - a.n);

  const top = rows.slice(0, 60);
  const ids = [...new Set(top.map((r) => r.enquiryId))];
  const { data: leads } = ids.length ? await db.from('enquiries').select('id, name').in('id', ids) : { data: [] };
  const nameOf = new Map((leads ?? []).map((l) => [l.id as string, (l.name as string) || 'Unknown']));
  return { sends: top.map((r) => ({ ...r, name: nameOf.get(r.enquiryId) || 'Unknown' })), counts };
}

const when = (iso: string) => new Date(iso).toLocaleString('en-GB', { timeZone: 'Europe/London', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

export default async function AutomatedMessagesPage() {
  if (!(await requirePortal('enquiries'))) notFound();
  const { sends, counts } = await recentSends();
  const flagged = AUTOMATIONS.filter((a) => a.risks.some((r) => r.level === 'high'));

  return (
    <AdminShell active="whatsapp" fluid>
      <div className="am">
        <div className="am-top">
          <div>
            <h1>Automated messages</h1>
            <p>
              Every message the system sends by itself, what makes it go, who gets it and the wording. Below it, what has actually gone out in the last 30 days.{' '}
              <Link href="/admin/enquiries">← Enquiries</Link>
            </p>
          </div>
        </div>

        {flagged.length > 0 && (
          <div className="am-alert">
            <b>{flagged.length} need a look:</b> {flagged.map((a) => a.name).join(' · ')}
          </div>
        )}

        <nav className="am-jump" aria-label="Sections">
          {GROUPS.filter((g) => AUTOMATIONS.some((a) => a.group === g)).map((g) => (
            <a key={g} href={`#g-${g.replace(/\W+/g, '-')}`}>
              {g}
            </a>
          ))}
          <a href="#sent">Sent recently</a>
        </nav>

        {GROUPS.map((g) => {
          const list = AUTOMATIONS.filter((a) => a.group === g).sort((a, b) => worst(a) - worst(b));
          if (!list.length) return null;
          return (
            <section key={g} id={`g-${g.replace(/\W+/g, '-')}`} className="am-group">
              <h2>{g}</h2>
              {list.map((a) => (
                <details key={a.id} className={`am-card${worst(a) === 0 ? ' is-high' : worst(a) === 1 ? ' is-med' : ''}`}>
                  <summary>
                    <span className="am-name">{a.name}</span>
                    <span className="am-chips">
                      {a.channels.map((c) => (
                        <i key={c}>{c}</i>
                      ))}
                      <i className="am-to">to {a.audience.toLowerCase()}</i>
                      {worst(a) === 0 && <i className="am-flag high">high risk</i>}
                      {worst(a) === 1 && <i className="am-flag med">check</i>}
                    </span>
                    <span className="am-when">{a.timing}</span>
                  </summary>
                  <dl>
                    <dt>What triggers it</dt>
                    <dd>{a.trigger}</dd>
                    <dt>Timing</dt>
                    <dd>{a.timing}</dd>
                    <dt>Wording</dt>
                    <dd>
                      <pre>{a.wording}</pre>
                    </dd>
                    <dt>Switch it off</dt>
                    <dd>{a.offSwitch}</dd>
                    <dt>Respects opt-outs</dt>
                    <dd>{a.respectsOptOut}</dd>
                    <dt>Recorded as</dt>
                    <dd>{a.loggedAs}</dd>
                    <dt>Code</dt>
                    <dd className="am-files">{a.files.join(', ')}</dd>
                  </dl>
                  {a.risks.length > 0 && (
                    <ul className="am-risks">
                      {[...a.risks]
                        .sort((x, y) => LEVEL_ORDER[x.level] - LEVEL_ORDER[y.level])
                        .map((r, i) => (
                          <li key={i} className={r.level}>
                            <b>{r.level}</b> {r.note}
                          </li>
                        ))}
                    </ul>
                  )}
                </details>
              ))}
            </section>
          );
        })}

        <section id="sent" className="am-group">
          <h2>Sent recently</h2>
          <p className="am-muted">
            Everything sent with no person’s name on it in the last 30 days (newest 60 shown). Open a lead on the Enquiries page and use “Sent automatically” to see one lead’s.
            Automatic emails and texts that aren’t recorded against a lead (for example some staff and portal notices) don’t appear here.
          </p>
          {counts.length > 0 && (
            <div className="am-counts">
              {counts.map((c) => (
                <span key={c.label}>
                  {c.label} <b>{c.n}</b>
                </span>
              ))}
            </div>
          )}
          {sends.length === 0 ? (
            <p className="am-muted">Nothing has been sent automatically in the last 30 days.</p>
          ) : (
            <table className="am-log">
              <thead>
                <tr>
                  <th>When (UK)</th>
                  <th>Who</th>
                  <th>What</th>
                  <th>Wording</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {sends.map((s) => (
                  <tr key={s.key}>
                    <td>{when(s.at)}</td>
                    <td>
                      <Link href={`/admin/enquiries?open=${s.enquiryId}`}>{s.name}</Link>
                    </td>
                    <td>
                      {s.channel} · {s.what}
                    </td>
                    <td className="am-body">{s.body ? (s.body.length > 220 ? `${s.body.slice(0, 220)}…` : s.body) : '—'}</td>
                    <td>{s.status || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      </div>
    </AdminShell>
  );
}
