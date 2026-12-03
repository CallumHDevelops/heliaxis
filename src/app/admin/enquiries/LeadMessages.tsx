'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { ChatPane } from '@/components/admin/whatsapp/ChatPane';
import { isUkMobile } from '@/app/admin/crm/TextSheet';
import type { PanelAutomated, PanelEmail } from '@/app/api/enquiries/[id]/thread/route';
import './lead-messages.css';

type Channel = 'whatsapp' | 'text' | 'email';
type Thread = {
  stop: { source: string; label: string; at: string | null } | null;
  emails: PanelEmail[];
  automated: PanelAutomated[];
  queued: { id: string; kind: string; body: string | null; template: string | null; at: string; status: string; error: string | null }[];
};

const when = (iso: string) =>
  new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const firstName = (n: string) => String(n || '').trim().split(/\s+/)[0] || '';

/**
 * "Message them" in the enquiry side panel: WhatsApp (the same chat as the inbox, with its 24-hour window, templates,
 * quiet-hours and send-later rules), Text (SMS) and Email, then everything the system has sent them by itself.
 * Nothing here sends by its own route: WhatsApp is ChatPane, Text is /api/crm/customers/{id}/text, Email is
 * /api/whatsapp/conversations/{id}/email, so each is logged exactly as it is from the inbox and the CRM.
 */
export function LeadMessages({
  lead,
  me,
  canInbox,
  canCrm,
}: {
  lead: { id: string; name: string; phone: string; email: string };
  me: string;
  canInbox: boolean;
  canCrm: boolean;
}) {
  const hasWa = !!lead.phone;
  const [tab, setTab] = useState<Channel>(hasWa ? 'whatsapp' : lead.email ? 'email' : 'text');
  const [thread, setThread] = useState<Thread | null>(null);
  const [loadErr, setLoadErr] = useState('');
  const [showAuto, setShowAuto] = useState(false);

  const load = useCallback(async () => {
    try {
      const r = await fetch(`/api/enquiries/${lead.id}/thread`, { cache: 'no-store' });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || 'Could not load');
      setThread(d);
      setLoadErr('');
    } catch (e) {
      setLoadErr(e instanceof Error ? e.message : 'Could not load');
    }
  }, [lead.id]);

  // The panel's WhatsApp button: show the chat here, scrolled into view.
  useEffect(() => {
    const open = (e: Event) => {
      const t = (e as CustomEvent<Channel>).detail;
      if (t === 'whatsapp' && !hasWa) return;
      setTab(t);
      document.getElementById('lead-messages')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    };
    window.addEventListener('lm-open', open);
    return () => window.removeEventListener('lm-open', open);
  }, [hasWa]);

  useEffect(() => {
    void load();
    const t = setInterval(() => {
      if (document.visibilityState === 'visible') void load();
    }, 30_000);
    return () => clearInterval(t);
  }, [load]);

  const first = firstName(lead.name);
  const canText = isUkMobile(lead.phone);

  return (
    <section className="lm" id="lead-messages" aria-label={`Message ${lead.name}`}>
      <div className="lm-head">
        <div className="enq-label">Message {first || 'them'}</div>
        <div className="lm-tabs" role="tablist">
          {hasWa && (
            <button type="button" role="tab" aria-selected={tab === 'whatsapp'} onClick={() => setTab('whatsapp')}>
              WhatsApp
            </button>
          )}
          {canText && (
            <button type="button" role="tab" aria-selected={tab === 'text'} onClick={() => setTab('text')}>
              Text
            </button>
          )}
          {lead.email && (
            <button type="button" role="tab" aria-selected={tab === 'email'} onClick={() => setTab('email')}>
              Email
            </button>
          )}
        </div>
      </div>

      {thread?.stop && (
        <p className="lm-warn">
          They asked us to stop automatic WhatsApps ({thread.stop.label}). Automatic messages are blocked; something you write
          yourself still goes, so only send it if it’s a reply they’d expect.
        </p>
      )}
      {loadErr && <p className="lm-warn">{loadErr}</p>}

      {tab === 'whatsapp' && hasWa && (
        <div className="lm-chat">
          {/* key: a fresh chat (scroll, draft, read state) for each lead */}
          <ChatPane key={lead.id} threadId={lead.id} me={me} variant="dock" active canInbox={canInbox} canCrm={canCrm} onSent={() => void load()} />
        </div>
      )}
      {tab === 'text' && canText && <TextBox lead={lead} onSent={() => void load()} />}
      {tab === 'email' && lead.email && <EmailBox lead={lead} emails={thread?.emails ?? []} onSent={() => void load()} />}

      {tab !== 'whatsapp' && hasWa && (
        <p className="lm-hint">
          Texts you send here show in the WhatsApp chat too, so the conversation is in one place.
        </p>
      )}

      <div className="lm-auto">
        <button type="button" className="lm-auto-btn" aria-expanded={showAuto} onClick={() => setShowAuto((v) => !v)}>
          Sent automatically ({thread ? thread.automated.length : '…'}
          {thread && thread.queued.length ? ` · ${thread.queued.length} waiting` : ''}) {showAuto ? '▴' : '▾'}
        </button>
        {showAuto && thread && (
          <div className="lm-auto-list">
            {thread.queued.map((o) => (
              <div key={o.id} className={`lm-row lm-row--queued${o.status === 'failed' ? ' is-bad' : ''}`}>
                <div className="lm-row-top">
                  <b>{o.status === 'failed' ? 'Failed to send' : 'Waiting to send'} · {o.kind}</b>
                  <span>{when(o.at)}</span>
                </div>
                {(o.body || o.template) && <p>{o.body || `Template ${o.template}`}</p>}
                {o.error && <small>{o.error}</small>}
              </div>
            ))}
            {thread.automated.length === 0 && thread.queued.length === 0 && <p className="lm-hint">Nothing has been sent to them automatically.</p>}
            {thread.automated.map((m) => (
              <div key={m.id} className={`lm-row${m.status === 'failed' ? ' is-bad' : ''}`}>
                <div className="lm-row-top">
                  <b>
                    {m.channel} · {m.what}
                  </b>
                  <span>{when(m.at)}</span>
                </div>
                {m.body && <p>{m.body}</p>}
                {(m.status === 'failed' || m.error) && <small>{m.error || 'Failed'}</small>}
              </div>
            ))}
            <p className="lm-hint">
              The full list of what the system sends, and when, is under <Link href="/admin/enquiries/automated-messages">Automated messages</Link>.
            </p>
          </div>
        )}
      </div>
    </section>
  );
}

function TextBox({ lead, onSent }: { lead: { id: string; name: string; phone: string }; onSent: () => void }) {
  const [text, setText] = useState(`Hi ${firstName(lead.name)}, it's Heliaxis. `);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [done, setDone] = useState('');
  const segments = Math.max(1, Math.ceil(text.length / 160));
  async function send() {
    setBusy(true);
    setErr('');
    setDone('');
    try {
      const r = await fetch(`/api/crm/customers/${lead.id}/text`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text }) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || 'Couldn’t send the text. Try again.');
      setDone(`Sent to ${lead.phone}.`);
      setText(`Hi ${firstName(lead.name)}, it's Heliaxis. `);
      onSent();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Couldn’t send the text.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="lm-box">
      <p className="lm-hint">
        To {lead.phone}. Comes from the name “Heliaxis”, so they can’t reply to it: say how to reach you (call 01633 965205 or message us on WhatsApp). Only text people who
        have enquired or agreed to hear from us. About {4 * segments}p.
      </p>
      <textarea rows={5} value={text} maxLength={600} onChange={(e) => setText(e.target.value)} aria-label="Text message" />
      <div className="lm-actions">
        <span>{text.length}/600</span>
        <button type="button" className="enq-btn solar" disabled={busy || text.trim().length < 2} onClick={() => void send()}>
          {busy ? 'Sending…' : 'Send text'}
        </button>
      </div>
      {err && <p className="lm-warn">{err}</p>}
      {done && <p className="lm-ok">{done} It’s in their WhatsApp chat as “Text message”.</p>}
    </div>
  );
}

function EmailBox({ lead, emails, onSent }: { lead: { id: string; name: string; email: string }; emails: PanelEmail[]; onSent: () => void }) {
  const [subject, setSubject] = useState(`${firstName(lead.name) ? `${firstName(lead.name)}, ` : ''}a message from Heliaxis`);
  const [text, setText] = useState(`Hi ${firstName(lead.name)},\n\n`);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [done, setDone] = useState('');
  async function send() {
    setBusy(true);
    setErr('');
    setDone('');
    try {
      const r = await fetch(`/api/whatsapp/conversations/${lead.id}/email`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ subject, text, direct: true }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || 'Email not sent');
      setDone(`Sent to ${d.to || lead.email}. Their reply will land in their CRM log.`);
      setText(`Hi ${firstName(lead.name)},\n\n`);
      onSent();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Email not sent');
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="lm-box">
      <p className="lm-hint">To {lead.email}, from the shared mailbox. Replies come back through the mailbox onto this lead.</p>
      <input value={subject} onChange={(e) => setSubject(e.target.value)} aria-label="Email subject" maxLength={200} />
      <textarea rows={7} value={text} onChange={(e) => setText(e.target.value)} aria-label="Email message" />
      <div className="lm-actions">
        <span />
        <button type="button" className="enq-btn solar" disabled={busy || !text.trim() || !subject.trim()} onClick={() => void send()}>
          {busy ? 'Sending…' : 'Send email'}
        </button>
      </div>
      {err && <p className="lm-warn">{err}</p>}
      {done && <p className="lm-ok">{done}</p>}
      {emails.length > 0 && (
        <div className="lm-emails">
          <div className="enq-label">Emails with {firstName(lead.name) || 'them'}</div>
          {emails.map((e) => (
            <div key={e.id} className={`lm-row lm-mail lm-mail--${e.direction}`}>
              <div className="lm-row-top">
                <b>
                  {e.direction === 'in' ? 'From them' : e.by ? `From ${e.by}` : 'Automatic'} · {e.subject || '(no subject)'}
                </b>
                <span>{when(e.at)}</span>
              </div>
              {e.body && <p>{e.body.slice(0, 400)}</p>}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
