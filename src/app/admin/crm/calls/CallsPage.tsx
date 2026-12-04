'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import type { CallFilter, CallListItem } from '@/lib/calls/views';
import type { CallSettings } from '@/lib/calls/settings-shared';
import { Avatar } from '../Avatar';
import { CallRow } from './CallRow';

const FILTERS: [CallFilter, string][] = [
  ['all', 'All calls'],
  ['unmatched', 'Unmatched'],
  ['open_promises', 'Open promises'],
  ['overdue_promises', 'Overdue promises'],
  ['negative', 'Negative'],
  ['failed', 'Failed'],
];

const when = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/London' }) : '';

export function CallsPage({ isAdmin }: { isAdmin: boolean }) {
  const [filter, setFilter] = useState<CallFilter>('all');
  const [calls, setCalls] = useState<CallListItem[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const [more, setMore] = useState(false);

  useEffect(() => {
    let live = true;
    fetch(`/api/crm/calls?filter=${filter}&limit=50`)
      .then(async (r) => {
        const j = await r.json().catch(() => ({}));
        if (!live) return;
        if (!r.ok) setErr(j.error || 'Could not load calls');
        else {
          setErr(null);
          setCalls(j.calls);
          setMore((j.calls ?? []).length === 50 && filter !== 'open_promises' && filter !== 'overdue_promises' && filter !== 'negative');
        }
      })
      .catch(() => live && setErr('Could not load calls'));
    return () => {
      live = false;
    };
  }, [filter, tick]);

  const older = async () => {
    const last = calls?.at(-1)?.started_at;
    if (!last) return;
    const r = await fetch(`/api/crm/calls?filter=${filter}&limit=50&before=${encodeURIComponent(last)}`);
    const j = await r.json().catch(() => ({}));
    if (r.ok) {
      setCalls((c) => [...(c ?? []), ...(j.calls ?? [])]);
      setMore((j.calls ?? []).length === 50);
    }
  };

  return (
    <>
      <div className="crmh-chipsrow" role="group" aria-label="Show">
        {FILTERS.map(([k, label]) => (
          <button
            key={k}
            type="button"
            className={`crmh-chipf${filter === k ? ' on' : ''}`}
            aria-pressed={filter === k}
            onClick={() => {
              setCalls(null);
              setFilter(k);
            }}
          >
            {label}
          </button>
        ))}
      </div>
      {err && <p className="crm-call__err">{err}</p>}
      {!calls ? (
        <span className="crm-call__skel" aria-hidden="true" />
      ) : calls.length === 0 ? (
        <p className="crm-muted crm-empty">{filter === 'all' ? 'No calls yet. Recorded calls appear here a few minutes after they end.' : 'Nothing here.'}</p>
      ) : (
        <div className="crm-calls__list">
          {calls.map((c) => (
            <div key={c.id} className="crmr-act crmr-card">
              <span className="crmr-act__av">
                {c.staff.length ? <Avatar id={c.staff[0]!.id} name={c.staff[0]!.name} more={c.staff.length - 1} /> : c.kind === 'missed' ? <Avatar empty /> : <Avatar auto />}
              </span>
              <div className="crmr-act__b">
                <div className="crmr-act__h">
                  {c.project ? (
                    <Link className="crm-link" href={`/admin/crm/${c.project.id}?tab=activity`}>
                      {c.enquiry?.name ?? 'Customer'} · {c.project.title}
                    </Link>
                  ) : c.enquiry ? (
                    <b>{c.enquiry.name}</b>
                  ) : c.supplier ? (
                    <b>{c.supplier.name} (supplier)</b>
                  ) : (
                    <b>{c.phone}</b>
                  )}
                  {c.needs_review && <span className="crm-calls__flag">Needs checking</span>}
                  <time>{when(c.started_at)}</time>
                </div>
                <CallRow call={c} isAdmin={isAdmin} onChanged={() => setTick((n) => n + 1)} />
                <LinkCall call={c} onDone={() => setTick((n) => n + 1)} />
              </div>
            </div>
          ))}
          {more && (
            <button type="button" className="crm-btn crm-btn--ghost" onClick={older}>
              Load older
            </button>
          )}
        </div>
      )}
      {isAdmin && <Settings />}
    </>
  );
}

/** Put a call on a customer by hand (unmatched calls, or a wrong match), or take it off. */
function LinkCall({ call, onDone }: { call: CallListItem; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [found, setFound] = useState<{ id: string; name: string; postcode: string | null; phone: string | null }[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (!open || q.trim().length < 2) return;
    let live = true;
    const t = setTimeout(() => {
      fetch(`/api/crm/customers?q=${encodeURIComponent(q.trim())}`)
        .then((r) => r.json())
        .then((j) => live && setFound((j.customers ?? []).slice(0, 8)))
        .catch(() => null);
    }, 250);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [q, open]);

  const send = async (key: string, body: unknown) => {
    setBusy(key);
    setErr(null);
    const r = await fetch(`/api/crm/calls/${call.id}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    setBusy(null);
    if (!r.ok) setErr(j.error || 'Something went wrong');
    else {
      setOpen(false);
      onDone();
    }
  };

  if (call.kind === 'missed' && !call.needs_review && call.enquiry) return null;
  return (
    <div className="crm-calls__link">
      {!open ? (
        <div className="crm-call__acts">
          <button type="button" className="crm-btn crm-btn--ghost crm-btn--small" onClick={() => setOpen(true)}>
            {call.enquiry ? 'Move to another customer' : 'Link to a customer'}
          </button>
          {call.enquiry && (
            <button type="button" className="crm-btn crm-btn--ghost crm-btn--small" disabled={!!busy} onClick={() => send('unlink', { action: 'unlink' })}>
              {busy === 'unlink' ? 'Unlinking…' : 'Unlink'}
            </button>
          )}
        </div>
      ) : (
        <div className="crm-calls__picker">
          <input className="crm-input" type="search" autoFocus placeholder="Search customers by name, phone or postcode" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search customers" />
          <ul>
            {(q.trim().length < 2 ? [] : found).map((c) => (
              <li key={c.id}>
                <span>
                  <b>{c.name}</b> <span className="crm-muted crm-small">{[c.postcode, c.phone].filter(Boolean).join(' · ')}</span>
                </span>
                <button type="button" className="crm-btn crm-btn--solar crm-btn--small" disabled={!!busy} onClick={() => send(c.id, { action: 'link', enquiryId: c.id })}>
                  {busy === c.id ? 'Linking…' : 'Link'}
                </button>
              </li>
            ))}
          </ul>
          <button type="button" className="crm-btn crm-btn--ghost crm-btn--small" onClick={() => setOpen(false)}>
            Cancel
          </button>
        </div>
      )}
      {err && <p className="crm-call__err">{err}</p>}
    </div>
  );
}

/** Admins: key terms for the transcriber, notes back to Rinkel, and how long recordings are kept. */
function Settings() {
  const [s, setS] = useState<CallSettings | null>(null);
  const [terms, setTerms] = useState('');
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    let live = true;
    fetch('/api/crm/calls/settings')
      .then((r) => r.json())
      .then((j) => {
        if (!live || !j.settings) return;
        setS(j.settings);
        setTerms((j.settings.keyterms ?? []).join('\n'));
      })
      .catch(() => null);
    return () => {
      live = false;
    };
  }, [open]);

  const save = async () => {
    if (!s) return;
    setSaving(true);
    setMsg(null);
    const body = { ...s, keyterms: terms.split('\n').map((t) => t.trim()).filter(Boolean) };
    const r = await fetch('/api/crm/calls/settings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    setSaving(false);
    if (!r.ok) setMsg(j.error || 'Could not save');
    else {
      setS(j.settings);
      setTerms(j.settings.keyterms.join('\n'));
      setMsg('Saved');
    }
  };

  return (
    <section className="crm-calls__settings">
      <button type="button" className="crm-link" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        {open ? 'Hide call settings' : 'Call settings'}
      </button>
      {open && !s && <span className="crm-call__skel" aria-hidden="true" />}
      {open && s && (
        <div className="crm-calls__form">
          <label>
            <b>Words the transcriber should know</b>
            <span className="crm-muted crm-small">One per line: product names, places, jargon. Up to 300.</span>
            <textarea className="crm-input" rows={8} value={terms} onChange={(e) => setTerms(e.target.value)} />
          </label>
          <label className="crm-calls__check">
            <input type="checkbox" checked={s.rinkelNotes} onChange={(e) => setS({ ...s, rinkelNotes: e.target.checked })} />
            <span>Add the summary as a note on the call in Rinkel</span>
          </label>
          <label className="crm-calls__check">
            <input type="checkbox" checked={s.followWarranty} onChange={(e) => setS({ ...s, followWarranty: e.target.checked })} />
            <span>Keep recordings of jobs we installed for the workmanship warranty (set in Handover settings)</span>
          </label>
          <label>
            <b>Warranty if none is set (years)</b>
            <input className="crm-input" type="number" min={1} max={30} value={s.fallbackWarrantyYears} onChange={(e) => setS({ ...s, fallbackWarrantyYears: Number(e.target.value) })} />
          </label>
          <label>
            <b>Other recordings are deleted after (months)</b>
            <span className="crm-muted crm-small">Calls with no job, lost jobs and suppliers. Transcripts and summaries are kept.</span>
            <input className="crm-input" type="number" min={1} max={120} value={s.audioMonthsUnlinked} onChange={(e) => setS({ ...s, audioMonthsUnlinked: Number(e.target.value) })} />
          </label>
          <div className="crm-call__acts">
            <button type="button" className="crm-btn crm-btn--solar" disabled={saving} onClick={save}>
              {saving ? 'Saving…' : 'Save'}
            </button>
            {msg && <span className="crm-muted crm-small">{msg}</span>}
          </div>
        </div>
      )}
    </section>
  );
}
