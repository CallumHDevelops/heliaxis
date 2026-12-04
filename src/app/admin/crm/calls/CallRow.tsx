'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type WaveSurfer from 'wavesurfer.js';
import type { CallDetail, CallListItem } from '@/lib/calls/views';
import type { Segment } from '@/lib/calls/speakers';
import { WritingSpark } from '@/app/admin/sales/quotes/[id]/WritingSpark';
import { BrandIcon } from '../CrmUi';

/**
 * A recorded call, compact: direction, who, how long, the headline, then a player (waveform drawn
 * from peaks worked out on the server, so nothing downloads until Play), key-moment markers and
 * chips, download, and "Show transcript & AI summary". Expanded: key points, the transcript (click a
 * line to hear it, the line being spoken is highlighted, search), and the AI summary with each point's
 * moment. Missed calls are one line; calls still being worked on show a placeholder; a failed one says
 * why, with Retry for admins.
 *
 * One call plays at a time across the page; Space plays or pauses the last one used.
 */

const PROCESSING: Record<string, string> = {
  received: 'Fetching the recording…',
  fetched: 'Sending for transcription…',
  transcribing: 'Transcribing…',
  transcribed: 'Writing the summary…',
};
const PLAY_EVENT = 'heliaxis-call-play';
let lastUsed: string | null = null;

export const mmss = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
};
const durationText = (s: number | null) => (s == null ? '' : s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s`);

export function callTitle(c: Pick<CallListItem, 'kind' | 'direction'>): string {
  if (c.kind === 'missed') return c.direction === 'outbound' ? 'Called, no answer' : 'Missed call';
  if (c.kind === 'voicemail') return 'Voicemail';
  return c.direction === 'outbound' ? 'Outgoing call' : 'Incoming call';
}

export function callIcon(c: Pick<CallListItem, 'kind' | 'direction'>) {
  if (c.kind === 'missed') return 'call-missed' as const;
  if (c.kind === 'voicemail') return 'voicemail' as const;
  return c.direction === 'outbound' ? ('call-out' as const) : ('call-in' as const);
}

async function post(id: string, body: unknown): Promise<{ ok?: boolean; error?: string }> {
  const r = await fetch(`/api/crm/calls/${id}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return r.json().catch(() => ({ error: 'Something went wrong' }));
}

export function CallRow({ call, isAdmin, onChanged, showWho = false }: { call: CallListItem; isAdmin: boolean; onChanged?: () => void; showWho?: boolean }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const who = call.staff.map((s) => s.name).join(' → ');

  const retry = async (action: 'retry' | 'rerun') => {
    setBusy(action);
    setErr(null);
    const r = await post(call.id, { action });
    setBusy(null);
    if (r.error) setErr(r.error);
    else onChanged?.();
  };

  const head = (
    <div className="crm-call__h">
      <span className="crm-call__ic">
        <BrandIcon k={callIcon(call)} size={16} />
      </span>
      <b>{callTitle(call)}</b>
      <span className="crm-muted crm-small">
        {[showWho && (call.enquiry?.name || call.supplier?.name || call.phone), !showWho && call.phone, durationText(call.duration_s), who && (call.direction === 'outbound' ? `by ${who}` : `answered by ${who}`)]
          .filter(Boolean)
          .join(' · ')}
      </span>
    </div>
  );

  if (call.kind === 'missed') {
    return (
      <div className="crm-call is-missed">
        {head}
      </div>
    );
  }

  if (call.status === 'failed') {
    return (
      <div className="crm-call is-failed">
        {head}
        <p className="crm-call__err">
          Couldn&rsquo;t finish this call{call.error_step ? ` (${call.error_step})` : ''}: {call.error || 'unknown error'}
        </p>
        {isAdmin && (
          <div className="crm-call__acts">
            <button type="button" className="crm-btn crm-btn--ghost crm-btn--small" disabled={!!busy} onClick={() => retry('retry')}>
              {busy === 'retry' ? 'Retrying…' : 'Retry'}
            </button>
          </div>
        )}
        {err && <p className="crm-call__err">{err}</p>}
      </div>
    );
  }

  const processing = PROCESSING[call.status];
  return (
    <div className="crm-call">
      {head}
      {call.headline && <p className="crm-call__headline">{call.headline}</p>}
      {processing && (
        <div className="crm-call__wait">
          {call.status === 'transcribed' ? <WritingSpark label="Writing the summary" /> : <span className="crm-call__skel" aria-hidden="true" />}
          {call.status !== 'transcribed' && <span className="crm-muted crm-small">{processing}</span>}
        </div>
      )}
      {call.has_audio ? (
        <Player call={call} isAdmin={isAdmin} onChanged={onChanged} />
      ) : call.audio_deleted ? (
        <p className="crm-muted crm-small">The recording was deleted under the retention policy; the transcript and summary are kept.</p>
      ) : !processing ? (
        <p className="crm-muted crm-small">Not recorded.</p>
      ) : null}
      {err && <p className="crm-call__err">{err}</p>}
    </div>
  );
}

/* ── The player ──────────────────────────────────────────────────────────────────────────────── */

function Player({ call, isAdmin, onChanged }: { call: CallListItem; isAdmin: boolean; onChanged?: () => void }) {
  const wave = useRef<HTMLDivElement>(null);
  const ws = useRef<WaveSurfer | null>(null);
  const media = useRef<HTMLAudioElement | null>(null);
  const loaded = useRef<Promise<boolean> | null>(null);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const durMs = call.audio_ms ?? (call.duration_s ?? 0) * 1000;

  // The signed link is fetched on first play (and again if it expires).
  const ensureLoaded = useCallback(() => {
    if (loaded.current) return loaded.current;
    loaded.current = (async () => {
      setLoading(true);
      try {
        const r = await fetch(`/api/crm/calls/${call.id}/audio`);
        const j = await r.json();
        if (!r.ok || !j.url) throw new Error(j.error || 'Could not open the recording');
        const m = media.current!;
        m.src = j.url;
        await new Promise<void>((ok, bad) => {
          const done = () => (m.removeEventListener('loadedmetadata', done), ok());
          m.addEventListener('loadedmetadata', done);
          m.addEventListener('error', () => bad(new Error('Could not play the recording')), { once: true });
          m.load();
        });
        return true;
      } catch (e) {
        loaded.current = null;
        setError(e instanceof Error ? e.message : 'Could not play the recording');
        return false;
      } finally {
        setLoading(false);
      }
    })();
    return loaded.current;
  }, [call.id]);

  const seek = useCallback(
    async (ms: number, play = true) => {
      lastUsed = call.id;
      if (!(await ensureLoaded())) return;
      const m = media.current!;
      m.currentTime = Math.max(0, ms / 1000);
      setTime(ms);
      if (play) {
        window.dispatchEvent(new CustomEvent(PLAY_EVENT, { detail: call.id }));
        await m.play().catch(() => null);
      }
    },
    [call.id, ensureLoaded]
  );

  const toggle = useCallback(async () => {
    lastUsed = call.id;
    const m = media.current;
    if (!m) return;
    if (!m.paused) return m.pause();
    if (!(await ensureLoaded())) return;
    window.dispatchEvent(new CustomEvent(PLAY_EVENT, { detail: call.id }));
    await m.play().catch(() => setError('Could not play the recording'));
  }, [call.id, ensureLoaded]);

  useEffect(() => {
    const m = new Audio();
    m.preload = 'none';
    media.current = m;
    const onPlay = () => setPlaying(true);
    const onPause = () => setPlaying(false);
    const onTime = () => setTime(m.currentTime * 1000);
    const onErr = () => {
      // An expired link: fetch a fresh one next time.
      loaded.current = null;
      setPlaying(false);
    };
    m.addEventListener('play', onPlay);
    m.addEventListener('pause', onPause);
    m.addEventListener('ended', onPause);
    m.addEventListener('timeupdate', onTime);
    m.addEventListener('error', onErr);
    const others = (e: Event) => {
      if ((e as CustomEvent).detail !== call.id) m.pause();
    };
    window.addEventListener(PLAY_EVENT, others);
    const key = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || lastUsed !== call.id) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.closest('input, textarea, select, button, [contenteditable="true"]') || t.isContentEditable)) return;
      e.preventDefault();
      void toggle();
    };
    window.addEventListener('keydown', key);

    let cancelled = false;
    void import('wavesurfer.js').then(({ default: WS }) => {
      if (cancelled || !wave.current) return;
      const css = getComputedStyle(wave.current);
      ws.current = WS.create({
        container: wave.current,
        media: m,
        peaks: call.peaks?.length ? [call.peaks] : [[0]],
        duration: durMs / 1000 || 1,
        height: 36,
        barWidth: 2,
        barGap: 1,
        barRadius: 2,
        cursorWidth: 1,
        normalize: true,
        waveColor: css.getPropertyValue('--call-wave').trim() || '#cfc8b8',
        progressColor: css.getPropertyValue('--call-progress').trim() || '#c77f04',
        cursorColor: css.getPropertyValue('--call-progress').trim() || '#c77f04',
        interact: true,
      });
      // Clicking the waveform before anything has loaded: load, then go there.
      ws.current.on('interaction', (t: number) => void seek(t * 1000));
    });
    return () => {
      cancelled = true;
      window.removeEventListener(PLAY_EVENT, others);
      window.removeEventListener('keydown', key);
      m.pause();
      ws.current?.destroy();
      ws.current = null;
      m.removeAttribute('src');
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [call.id]);

  const download = async () => {
    setDownloading(true);
    try {
      const r = await fetch(`/api/crm/calls/${call.id}/audio?download=1`);
      const j = await r.json();
      if (!r.ok || !j.url) throw new Error(j.error || 'Could not download');
      const a = document.createElement('a');
      a.href = j.url;
      a.download = j.name || 'call.mp3';
      document.body.appendChild(a);
      a.click();
      a.remove();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not download');
    } finally {
      setDownloading(false);
    }
  };

  const moments = call.key_moments ?? [];
  return (
    <div className="crm-call__player">
      <div className="crm-call__bar">
        <button type="button" className="crm-call__play" onClick={() => void toggle()} disabled={loading} aria-label={playing ? 'Pause' : 'Play'} title={playing ? 'Pause (Space)' : 'Play (Space)'}>
          <BrandIcon k={playing ? 'pause' : 'play'} size={18} />
        </button>
        <div className="crm-call__wave">
          <div ref={wave} className="crm-call__wavebox" />
          {durMs > 0 &&
            moments.map((k, i) => (
              <button
                key={i}
                type="button"
                className={`crm-call__mark t-${k.type}`}
                style={{ left: `${Math.min(100, (k.timestamp_ms / durMs) * 100)}%` }}
                title={`${mmss(k.timestamp_ms)} ${k.label}`}
                aria-label={`Play from ${mmss(k.timestamp_ms)}: ${k.label}`}
                onClick={() => void seek(k.timestamp_ms)}
              />
            ))}
        </div>
        <span className="crm-call__time">
          {loading ? 'Loading…' : `${mmss(time)} / ${mmss(durMs)}`}
        </span>
        <button type="button" className="crm-btn crm-btn--ghost crm-btn--small crm-call__dl" onClick={download} disabled={downloading} title="Download the recording">
          <BrandIcon k="download" size={15} /> {downloading ? 'Preparing…' : 'Download'}
        </button>
      </div>
      {moments.length > 0 && (
        <div className="crm-call__chips">
          {moments.map((k, i) => (
            <button key={i} type="button" className={`crm-call__chip t-${k.type}`} onClick={() => void seek(k.timestamp_ms)}>
              <span>{mmss(k.timestamp_ms)}</span> {k.label}
            </button>
          ))}
        </div>
      )}
      {error && <p className="crm-call__err">{error}</p>}
      <button type="button" className="crm-link crm-call__more" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <span className={`crm-call__chev${open ? ' is-open' : ''}`}>
          <BrandIcon k="chevron" size={14} />
        </span>
        {open ? 'Hide transcript & AI summary' : 'Show transcript & AI summary'}
      </button>
      {open && <Details id={call.id} timeMs={time} playing={playing} seek={seek} isAdmin={isAdmin} onChanged={onChanged} />}
    </div>
  );
}

/* ── Expanded: transcript and AI summary ─────────────────────────────────────────────────────── */

function Details({ id, timeMs, playing, seek, isAdmin, onChanged }: { id: string; timeMs: number; playing: boolean; seek: (ms: number, play?: boolean) => Promise<void>; isAdmin: boolean; onChanged?: () => void }) {
  const [d, setD] = useState<CallDetail | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const [tick, setTick] = useState(0);
  useEffect(() => {
    let live = true;
    fetch(`/api/crm/calls/${id}`)
      .then(async (r) => {
        const j = await r.json().catch(() => ({}));
        if (!live) return;
        if (!r.ok) setErr(j.error || 'Could not load the call');
        else setD(j.call);
      })
      .catch(() => live && setErr('Could not load the call'));
    return () => {
      live = false;
    };
  }, [id, tick]);

  const act = async (key: string, body: unknown) => {
    setBusy(key);
    setErr(null);
    const r = await post(id, body);
    setBusy(null);
    if (r.error) setErr(r.error);
    else {
      setTick((n) => n + 1);
      onChanged?.();
    }
  };

  if (!d) return <div className="crm-call__details">{err ? <p className="crm-call__err">{err}</p> : <span className="crm-call__skel" aria-hidden="true" />}</div>;
  const a = d.analysis?.result;
  const T = ({ ms }: { ms: number | null | undefined }) =>
    ms == null ? null : (
      <button type="button" className="crm-call__ts" onClick={() => void seek(ms)} aria-label={`Play from ${mmss(ms)}`}>
        <BrandIcon k="play" size={11} />
        {mmss(ms)}
      </button>
    );

  return (
    <div className="crm-call__details">
      {a && a.key_point_summary.length > 0 && (
        <ul className="crm-call__kps">
          {a.key_point_summary.map((p, i) => (
            <li key={i}>{p}</li>
          ))}
        </ul>
      )}
      {d.transcript ? (
        <Transcript segments={d.transcript.segments} lowConfidence={d.transcript.speaker_confidence === 'low'} timeMs={timeMs} playing={playing} seek={seek} />
      ) : (
        <p className="crm-muted crm-small">No transcript yet.</p>
      )}
      {a ? (
        <div className="crm-call__ai">
          <h4>AI summary</h4>
          <p>{a.summary}</p>
          {a.diarisation_issue && <p className="crm-muted crm-small">Note: {a.diarisation_issue}</p>}
          <div className="crm-call__signals">
            <span className={`crm-call__sig s-${a.sentiment.value}`} title={a.sentiment.reason}>
              <BrandIcon k={a.sentiment.value === 'negative' ? 'frown' : a.sentiment.value === 'positive' ? 'smile' : 'neutral'} size={14} /> Sentiment: {a.sentiment.value}
            </span>
            <span className="crm-call__sig" title={a.urgency.reason}>
              Urgency: {a.urgency.value}
            </span>
            <span className="crm-call__sig" title={a.buying_signal.reason}>
              Buying signal: {a.buying_signal.value}
            </span>
          </div>
          <Section title="Why they called" show={!!a.call_purpose.detail}>
            <p>{a.call_purpose.detail}</p>
          </Section>
          <Section title="What we promised" show={a.promises_by_us.length > 0}>
            <ul>
              {a.promises_by_us.map((p, i) => (
                <li key={i}>
                  <b>{p.what}</b>
                  {p.who ? ` (${p.who})` : ''}
                  {p.due_text || p.due ? ` · ${p.due_text || p.due}` : ''} <T ms={p.timestamp_ms} />
                  <q>{p.evidence_quote}</q>
                </li>
              ))}
            </ul>
          </Section>
          <Section title="What they promised" show={a.promises_by_customer.length > 0}>
            <ul>
              {a.promises_by_customer.map((p, i) => (
                <li key={i}>
                  <b>{p.what}</b>
                  {p.due_text || p.due ? ` · ${p.due_text || p.due}` : ''} <T ms={p.timestamp_ms} />
                </li>
              ))}
            </ul>
          </Section>
          <Section title="Requests" show={a.requests.length > 0}>
            <ul>
              {a.requests.map((r, i) => (
                <li key={i}>
                  {r.what}
                  {r.resolved_on_call ? ` (answered${r.resolution ? `: ${r.resolution}` : ''})` : ' (open)'} <T ms={r.timestamp_ms} />
                </li>
              ))}
            </ul>
          </Section>
          <Section title="Key points" show={a.key_points.length > 0}>
            <ul>
              {a.key_points.map((k, i) => (
                <li key={i}>
                  {k.point} <T ms={k.timestamp_ms} />
                </li>
              ))}
            </ul>
          </Section>
          <Section title="Concerns" show={a.concerns_objections.length > 0}>
            <ul>
              {a.concerns_objections.map((c, i) => (
                <li key={i}>
                  <b>{c.concern}</b>
                  {c.handling ? `: ${c.handling}` : ''}
                  {c.resolved ? ' (resolved)' : ''} <T ms={c.timestamp_ms} />
                </li>
              ))}
            </ul>
          </Section>
          <Section title="Next steps" show={a.next_steps.length > 0}>
            <ul>
              {a.next_steps.map((n, i) => (
                <li key={i}>
                  {n.action} <span className="crm-muted">({n.owner === 'us' ? 'us' : n.owner === 'customer' ? 'them' : n.owner}{n.due_text || n.due ? `, ${n.due_text || n.due}` : ''})</span> <T ms={n.timestamp_ms} />
                </li>
              ))}
            </ul>
          </Section>
          <Section title="Risks" show={a.risks.length > 0}>
            <ul>
              {a.risks.map((r, i) => (
                <li key={i}>
                  {r.risk} <T ms={r.timestamp_ms} />
                </li>
              ))}
            </ul>
          </Section>
          <Section title="Tasks made from this call" show={d.tasks.length > 0}>
            <ul>
              {d.tasks.map((t) => (
                <li key={t.id}>
                  <Link className="crm-link" href={`/admin/tasks?task=${t.id}`}>
                    {t.title}
                  </Link>
                  <span className="crm-muted crm-small"> · {t.status === 'done' ? 'done' : t.due_date ? `due ${t.due_date}` : 'open'}</span>
                </li>
              ))}
            </ul>
          </Section>
          <Section title="Suggested updates to the record" show={a.data_updates.length > 0}>
            <ul className="crm-call__updates">
              {a.data_updates.map((u, i) => {
                const done = d.analysis!.approved.includes(i);
                return (
                  <li key={i}>
                    <span>
                      {u.field.replace(/_/g, ' ')}: <b>{u.value}</b> <T ms={u.timestamp_ms} />
                    </span>
                    {done ? (
                      <span className="crm-muted crm-small">Applied</span>
                    ) : (
                      <button type="button" className="crm-btn crm-btn--ghost crm-btn--small" disabled={!!busy || !d.enquiry} title={d.enquiry ? undefined : 'Link the call to a customer first'} onClick={() => act(`u${i}`, { action: 'approve', index: i })}>
                        {busy === `u${i}` ? 'Saving…' : 'Approve'}
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          </Section>
          <p className="crm-muted crm-small">AI summary from the transcript; check anything important against the recording.</p>
        </div>
      ) : (
        <p className="crm-muted crm-small">No AI summary yet.</p>
      )}
      {isAdmin && (
        <div className="crm-call__acts">
          <button type="button" className="crm-btn crm-btn--ghost crm-btn--small" disabled={!!busy || !d.transcript} onClick={() => act('rerun', { action: 'rerun' })}>
            {busy === 'rerun' ? 'Starting…' : 'Re-run AI summary'}
          </button>
        </div>
      )}
      {err && <p className="crm-call__err">{err}</p>}
    </div>
  );
}

function Section({ title, show, children }: { title: string; show: boolean; children: React.ReactNode }) {
  if (!show) return null;
  return (
    <section className="crm-call__sec">
      <h5>{title}</h5>
      {children}
    </section>
  );
}

function Transcript({ segments, lowConfidence, timeMs, playing, seek }: { segments: Segment[]; lowConfidence: boolean; timeMs: number; playing: boolean; seek: (ms: number, play?: boolean) => Promise<void> }) {
  const box = useRef<HTMLDivElement>(null);
  const [q, setQ] = useState('');
  const userScrolled = useRef(0);
  const current = useMemo(() => {
    let idx = -1;
    for (let i = 0; i < segments.length; i++) if (segments[i]!.start_ms <= timeMs) idx = i;
    return idx;
  }, [segments, timeMs]);
  const needle = q.trim().toLowerCase();
  const hits = useMemo(() => (needle ? segments.map((s, i) => (s.text.toLowerCase().includes(needle) ? i : -1)).filter((i) => i >= 0) : []), [segments, needle]);

  // Follow the line being spoken, unless someone scrolled the transcript in the last few seconds.
  useEffect(() => {
    if (!playing || current < 0 || Date.now() - userScrolled.current < 4000 || !box.current) return;
    const el = box.current.querySelector<HTMLElement>(`[data-i="${current}"]`);
    if (!el) return;
    const b = box.current;
    const top = el.offsetTop - b.offsetTop;
    if (top < b.scrollTop || top + el.offsetHeight > b.scrollTop + b.clientHeight) b.scrollTo({ top: Math.max(0, top - 40), behavior: 'smooth' });
  }, [current, playing]);

  useEffect(() => {
    if (!hits.length || !box.current) return;
    const el = box.current.querySelector<HTMLElement>(`[data-i="${hits[0]}"]`);
    if (el) box.current.scrollTo({ top: Math.max(0, el.offsetTop - box.current.offsetTop - 40) });
  }, [hits]);

  const mark = (text: string) => {
    if (!needle) return text;
    const out: React.ReactNode[] = [];
    let i = 0;
    const low = text.toLowerCase();
    for (let at = low.indexOf(needle); at >= 0; at = low.indexOf(needle, i)) {
      out.push(text.slice(i, at), <mark key={at}>{text.slice(at, at + needle.length)}</mark>);
      i = at + needle.length;
    }
    out.push(text.slice(i));
    return out;
  };

  return (
    <div className="crm-call__tr">
      <div className="crm-call__trh">
        <h4>Transcript</h4>
        <input type="search" className="crm-input crm-call__search" placeholder="Search the transcript" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search the transcript" />
        {needle && <span className="crm-muted crm-small">{hits.length} found</span>}
      </div>
      {lowConfidence && <p className="crm-muted crm-small">Who said what may be mixed up in places on this call.</p>}
      <div
        ref={box}
        className="crm-call__lines"
        onWheel={() => (userScrolled.current = Date.now())}
        onTouchMove={() => (userScrolled.current = Date.now())}
      >
        {segments.map((s, i) => (
          <button
            key={i}
            type="button"
            data-i={i}
            className={`crm-call__line r-${s.speaker}${i === current ? ' is-now' : ''}${needle && !hits.includes(i) ? ' is-dim' : ''}`}
            onClick={() => void seek(s.start_ms)}
          >
            <span className="crm-call__lt">{mmss(s.start_ms)}</span>
            <span className="crm-call__ls">{s.label}</span>
            <span className="crm-call__lx">{mark(s.text)}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
