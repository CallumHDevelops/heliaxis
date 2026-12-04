'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import type { AssistantAction } from '@/lib/assistant/tools';
import { atWords } from '@/lib/whatsapp/schedule';
import { MetisIcon } from '@/components/admin/MetisIcon';
import { fixName, heard, joinSaid } from '@/lib/assistant/dictation';
import { FileButton } from '@/app/admin/crm/CrmUi';
import '@/app/admin/crm/crm.css';
import './assistant.css';

type Line = { role: 'user' | 'assistant'; text: string; actions?: AssistantAction[]; error?: boolean; /** Pictures sent with this message (kept only until the page is reloaded). */ pics?: string[]; /** Names of documents sent with it. */ files?: string[] };

/** A picture Metis is going to read: shrunk to fit a request, as a JPEG (a photo or screenshot of any size and type). */
type Pic = { url: string; mediaType: string; data: string; name: string; /** A document (PDF, Word, text) rather than a picture. */ file?: boolean; /** Uploaded to storage (a big file): the path Metis reads it from. */ ref?: string };
const MAX_PICS = 4;
const MAX_TOTAL = 3_600_000; // base64 characters across all pictures (the server allows 4,000,000)

const DOC_TYPES: Record<string, string> = { pdf: 'application/pdf', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', txt: 'text/plain', csv: 'text/plain', md: 'text/plain', json: 'text/plain', tsv: 'text/plain' };
const MAX_FILE_BYTES = 20 * 1024 * 1024;
/** Up to here a file travels inside the message; bigger ones are uploaded first (the host stops a request at about 4.5 MB). */
const INLINE_BYTES = 1_800_000;

/** A PDF, Word or text file, sent as it is (the server reads it). */
async function prepareFile(file: File): Promise<Pic> {
  const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
  const mediaType = DOC_TYPES[ext] ?? (file.type === 'application/pdf' ? 'application/pdf' : file.type.startsWith('text/') ? 'text/plain' : '');
  if (!mediaType) throw new Error('I can read pictures, PDFs, Word (.docx) files and text or CSV files. For a spreadsheet, save it as CSV first.');
  if (file.size > MAX_FILE_BYTES) throw new Error('That file is too big (the limit is 20 MB). Try a smaller one, or just the pages you need.');
  if (file.size > INLINE_BYTES) {
    const slot = await fetch('/api/assistant/upload', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: file.name, size: file.size }) }).then((r) => r.json().catch(() => ({})));
    if (!slot.uploadUrl) throw new Error(slot.error || 'I couldn’t start the upload. Try again.');
    const form = new FormData();
    form.append('cacheControl', '3600');
    form.append('', file);
    const up = await fetch(slot.uploadUrl, { method: 'PUT', body: form, headers: { 'x-upsert': 'false' } });
    if (!up.ok) throw new Error('The upload didn’t finish. Try again.');
    return { url: '', mediaType, data: '', name: file.name || 'file', file: true, ref: slot.path };
  }
  const url: string = await new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result));
    r.onerror = () => rej(new Error('I couldn’t open that file.'));
    r.readAsDataURL(file);
  });
  return { url: '', mediaType, data: url.slice(url.indexOf(',') + 1), name: file.name || 'file', file: true };
}

async function preparePic(file: File): Promise<Pic> {
  if (!/^image\/(png|jpe?g|gif|webp|heic|heif|bmp)$/i.test(file.type) && !file.type.startsWith('image/')) throw new Error('That isn’t a picture I can read.');
  const bmp = await createImageBitmap(file).catch(() => null);
  if (!bmp) throw new Error('I couldn’t open that picture.');
  const k = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(bmp.width * k));
  c.height = Math.max(1, Math.round(bmp.height * k));
  const g = c.getContext('2d');
  if (!g) throw new Error('I couldn’t open that picture.');
  g.fillStyle = '#fff';
  g.fillRect(0, 0, c.width, c.height);
  g.drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close?.();
  const url = c.toDataURL('image/jpeg', 0.86);
  return { url, mediaType: 'image/jpeg', data: url.slice(url.indexOf(',') + 1), name: file.name || 'picture' };
}
type Draft = {
  id: string;
  kind: 'email' | 'whatsapp';
  project_id: string | null;
  enquiry_id: string | null;
  subject: string | null;
  body: string;
  customer: string;
  to: string | null;
  by: string | null;
  created_at: string;
};

const STARTERS = [
  'Give me my briefing',
  'What’s urgent?',
  'What’s on today?',
  'Book me in: I’ve agreed a survey with ',
  'Just left a survey with ',
  'Get Esther to send the EV guide to ',
  'Draft a WhatsApp chasing ',
];

/* Browser speech-to-text (Chrome / the Android app). Not in TypeScript's DOM types yet. */
type Recognition = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  start(): void;
  stop(): void;
  abort(): void;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onend: (() => void) | null;
  onerror: ((e: { error: string }) => void) | null;
};
/** A dictation in progress: `keep` — carry on to the next sentence; `live` — its words still go in the box. */
type Mic = { r: Recognition; keep: boolean; live: boolean };
function hush(m: Mic | null) {
  if (!m) return;
  m.keep = false;
  m.live = false;
  try {
    m.r.abort();
  } catch {}
}
/** Whether this browser has speech-to-text. False on the server, so the first render matches it. */
const noSubscribe = () => () => {};
function hasSpeech() {
  const w = window as unknown as { SpeechRecognition?: unknown; webkitSpeechRecognition?: unknown };
  return !!(w.SpeechRecognition || w.webkitSpeechRecognition);
}
function makeRecognition(): Recognition | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition };
  const C = w.SpeechRecognition || w.webkitSpeechRecognition;
  return C ? new C() : null;
}

/**
 * Metis's words with the app's pages it names (/admin/…, e.g. a Help article) as links: a bare path, or
 * [words](/admin/…). Anything else stays text.
 */
export function withLinks(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /\[([^\]\n]{1,120})\]\((\/admin(?:\/[^\s)]*)?)\)|(\/admin(?![\w-])(?:\/[^\s)\]]*)?)/g;
  let at = 0;
  for (const m of text.matchAll(re)) {
    const start = m.index ?? 0;
    let href = m[2] ?? m[3];
    let label = m[1] ?? href;
    let end = start + m[0].length;
    // A bare path inside a longer address (https://…/admin/…) or a word is left as it is.
    if (!m[2] && start > 0 && !/[\s(["'“‘]/.test(text[start - 1])) continue;
    if (!m[2]) {
      // A bare path: full stops, commas and closing quotes after it aren't part of it.
      const tail = /[.,;:!?'"’”)]+$/.exec(href)?.[0] ?? '';
      href = href.slice(0, href.length - tail.length);
      label = href;
      end -= tail.length;
    }
    if (start > at) out.push(text.slice(at, start));
    out.push(
      <Link key={start} href={href} className="as-link">
        {label}
      </Link>,
    );
    at = end;
  }
  if (at < text.length) out.push(text.slice(at));
  return out;
}

/** `initialText`: already in the box, not sent (/admin/assistant?q=…, e.g. "Ask Metis" in Help). */
export function AssistantView({ firstName, initialText = '' }: { firstName: string; initialText?: string }) {
  const [lines, setLines] = useState<Line[]>([]);
  const [configured, setConfigured] = useState(true);
  const [loaded, setLoaded] = useState(false);
  const [text, setText] = useState(initialText);
  const box = useRef<HTMLTextAreaElement>(null);
  const [busy, setBusy] = useState(false);
  const [aloud, setAloud] = useState(false);
  /** Pictures waiting to go with the next message. */
  const [pics, setPics] = useState<Pic[]>([]);
  const [picErr, setPicErr] = useState('');
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [listening, setListening] = useState(false);
  const canListen = useSyncExternalStore(noSubscribe, hasSpeech, () => false);
  const mic = useRef<Mic | null>(null);
  const end = useRef<HTMLDivElement>(null);

  const loadDrafts = useCallback(
    () =>
      fetch('/api/assistant/drafts')
        .then((r) => r.json())
        .then((d) => setDrafts(d.drafts ?? []))
        .catch(() => {}),
    []
  );

  // The last conversation is kept on this device, so Metis opens at once on where you left off, then brings itself up to date.
  const cacheKey = `metis-chat:${firstName || 'me'}`;
  useEffect(() => {
    Promise.resolve()
      .then(() => {
        try {
          const c = JSON.parse(window.localStorage.getItem(cacheKey) || 'null') as Line[] | null;
          if (Array.isArray(c) && c.length) {
            setLines(c);
            setLoaded(true);
          }
        } catch {
          /* no cache */
        }
        return fetch('/api/assistant');
      })
      .then((r) => r.json())
      .then((d) => {
        setLines(d.messages ?? []);
        setConfigured(d.configured !== false);
      })
      .catch(() => {})
      .finally(() => setLoaded(true));
    loadDrafts();
  }, [loadDrafts, cacheKey]);

  // Coming back to Metis after a while (switching apps, unlocking the phone, another tab): the conversation and drafts bring themselves up to
  // date, with whatever was added elsewhere in the meantime, and it settles on the newest message. Not while a reply is being written.
  const away = useRef<number | null>(null);
  const busyNow = useRef(false);
  useEffect(() => {
    busyNow.current = busy;
  }, [busy]);
  useEffect(() => {
    const back = () => {
      if (document.visibilityState === 'hidden') {
        away.current = Date.now();
        return;
      }
      const gone = away.current ? Date.now() - away.current : 0;
      away.current = null;
      if (gone < 30_000 || busyNow.current) return;
      fetch('/api/assistant', { cache: 'no-store' })
        .then((r) => r.json())
        .then((d: { messages?: Line[] }) => {
          if (busyNow.current || !Array.isArray(d.messages)) return;
          setLines((cur) => {
            const next = d.messages as Line[];
            const same = cur.length === next.length && cur[cur.length - 1]?.text === next[next.length - 1]?.text;
            return same ? cur : next;
          });
          firstScroll.current = true;
        })
        .catch(() => {});
      loadDrafts();
    };
    document.addEventListener('visibilitychange', back);
    window.addEventListener('focus', back);
    return () => {
      document.removeEventListener('visibilitychange', back);
      window.removeEventListener('focus', back);
    };
  }, [loadDrafts]);

  // Saved after each change: the last 40 messages are plenty to open on.
  useEffect(() => {
    if (!loaded) return;
    try {
      window.localStorage.setItem(cacheKey, JSON.stringify(lines.slice(-40)));
    } catch {
      /* storage full or blocked */
    }
  }, [lines, loaded, cacheKey]);

  // Opens at the newest message with no scrolling through the history; later messages glide into view.
  const firstScroll = useRef(true);
  useEffect(() => {
    if (!lines.length && !busy) return;
    end.current?.scrollIntoView({ block: 'end', behavior: firstScroll.current ? 'auto' : 'smooth' });
    if (lines.length) firstScroll.current = false;
  }, [lines, busy]);
  // Only the latest few show to begin with; the rest are one tap away.
  const [showAll, setShowAll] = useState(false);
  const RECENT = 8;
  const hidden = showAll ? 0 : Math.max(0, lines.length - RECENT);
  const shown = hidden ? lines.slice(hidden) : lines;

  // Leaving the page mid-dictation switches the mic off.
  useEffect(() => () => hush(mic.current), []);

  // Arrived with a question in the box (?q=): the cursor at its end, ready to finish or send. The address
  // loses the ?q= so a reload doesn't put it back after it's sent.
  useEffect(() => {
    if (!initialText) return;
    const el = box.current;
    el?.focus();
    el?.setSelectionRange(el.value.length, el.value.length);
    const url = new URL(window.location.href);
    url.searchParams.delete('q');
    window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
  }, [initialText]);

  function listen() {
    if (mic.current) {
      mic.current.keep = false;
      mic.current.r.stop();
      return;
    }
    // Chrome on Android can't listen continuously (see dictation.ts), so there it hears one sentence at a time.
    // Big Android tablets ask for desktop sites and call themselves Linux; a touchscreen gives them away.
    const ua = navigator.userAgent;
    const oneSentence = /Android/i.test(ua) || (/\bLinux\b/.test(ua) && !/CrOS/.test(ua) && navigator.maxTouchPoints > 0);
    let said = text;
    const m: Mic = { r: null as unknown as Recognition, keep: true, live: true };
    const done = () => {
      if (mic.current !== m) return; // already sent, or a newer dictation has the mic
      mic.current = null;
      setListening(false);
    };
    const begin = () => {
      const r = makeRecognition();
      if (!r) return done();
      r.lang = 'en-GB';
      r.continuous = !oneSentence;
      r.interimResults = true;
      let now = '';
      r.onresult = (e) => {
        if (!m.live) return;
        now = heard(Array.from(e.results, (x) => x[0]?.transcript ?? ''), oneSentence);
        setText(fixName(joinSaid(said, now)));
      };
      // Any error (no speech for a while, no permission, no signal) ends it; onend still runs.
      r.onerror = () => {
        m.keep = false;
      };
      r.onend = () => {
        if (!m.live) return done();
        said = joinSaid(said, now);
        if (oneSentence && m.keep && now) begin();
        else done();
      };
      m.r = r;
      try {
        r.start();
      } catch {
        done();
      }
    };
    mic.current = m;
    setListening(true);
    begin();
  }

  async function addPics(files: File[]) {
    setPicErr('');
    for (const f of files) {
      try {
        const p = f.type.startsWith('image/') ? await preparePic(f) : await prepareFile(f);
        let blocked = '';
        setPics((cur) => {
          if (cur.length >= MAX_PICS) {
            blocked = `Up to ${MAX_PICS} files at a time.`;
            return cur;
          }
          if (cur.reduce((n, x) => n + x.data.length, p.data.length) > MAX_TOTAL) {
            blocked = 'Those files are too big to send together. Try one at a time.';
            return cur;
          }
          return [...cur, p];
        });
        if (blocked) setPicErr(blocked);
      } catch (e) {
        setPicErr(e instanceof Error ? e.message : 'I couldn’t open that file.');
      }
    }
    box.current?.focus();
  }

  async function send(msg = text) {
    const t = msg.trim();
    const sending = pics;
    if ((!t && !sending.length) || busy) return;
    // Sent: anything the mic hears after this mustn't put the words back in the box.
    hush(mic.current);
    mic.current = null;
    setListening(false);
    setText('');
    setPics([]);
    setPicErr('');
    setLines((l) => [...l, { role: 'user', text: t || (sending.every((p) => !p.file) ? 'Here is a picture.' : 'Here is a file.'), ...(sending.some((p) => !p.file) ? { pics: sending.filter((p) => !p.file).map((p) => p.url) } : {}), ...(sending.some((p) => p.file) ? { files: sending.filter((p) => p.file).map((p) => p.name) } : {}) }]);
    setBusy(true);
    try {
      const r = await fetch('/api/assistant', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: t, ...(sending.some((p) => !p.ref) ? { images: sending.filter((p) => !p.ref).map((p) => ({ mediaType: p.mediaType, data: p.data, name: p.name })) } : {}), ...(sending.some((p) => p.ref) ? { files: sending.filter((p) => p.ref).map((p) => ({ path: p.ref, name: p.name })) } : {}) }),
      });
      const d = await r.json().catch(() => ({}));
      if (r.ok && aloud && d.reply) say(d.reply);
      setLines((l) => [
        ...l,
        r.ok
          ? { role: 'assistant', text: d.reply, actions: d.actions }
          : { role: 'assistant', text: d.error || 'Something went wrong.', error: true },
      ]);
      if (d.actions?.some((a: AssistantAction) => a.kind === 'draft')) loadDrafts();
    } catch {
      setLines((l) => [...l, { role: 'assistant', text: 'No connection — try again when you have signal.', error: true }]);
    } finally {
      setBusy(false);
    }
  }

  /** Reads a reply out loud (the phone's own voice), for when you are driving. */
  function say(t: string) {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(t.replace(/\/admin\/\S+/g, '').replace(/[*_#`]/g, ''));
    u.lang = 'en-GB';
    window.speechSynthesis.speak(u);
  }

  function toggleAloud() {
    if (aloud && typeof window !== 'undefined' && 'speechSynthesis' in window) window.speechSynthesis.cancel();
    setAloud((a) => !a);
  }

  async function fresh() {
    if (!lines.length) return;
    setLines([]);
    await fetch('/api/assistant', { method: 'DELETE' }).catch(() => {});
  }

  return (
    <div className="as">
      <header className="as-head">
        <div>
          <h1><MetisIcon size={36} /> Metis</h1>
          <p>Tell me what happened and I’ll add the notes, tasks and drafts.</p>
        </div>
        <div className="as-head-btns">
          <button type="button" className="as-new" aria-pressed={aloud} onClick={toggleAloud}>
            {aloud ? 'Reading aloud' : 'Read aloud'}
          </button>
          {lines.length > 0 && (
            <button type="button" className="as-new" onClick={fresh}>
              New chat
            </button>
          )}
        </div>
      </header>

      {!configured && (
        <p className="as-banner">
          Metis switches on once <b>ANTHROPIC_API_KEY</b> is added in Vercel — it’s on your “From Claude” list on the
          dashboard.
        </p>
      )}

      <Drafts drafts={drafts} onChange={loadDrafts} />

      <div className="as-chat" aria-live="polite">
        {loaded && !lines.length && (
          <div className="as-empty">
            <p>
              {firstName ? `Hi ${firstName}, I’m Metis. ` : 'I’m Metis. '}Talk to me like you would a colleague in the van — I’ll sort it into the
              CRM. Nothing goes to a customer until you press Send.
            </p>
            <div className="as-starters">
              {STARTERS.map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => (s.endsWith(' ') ? setText(s) : send(s))}
                >
                  {s.trim()}
                  {s.endsWith(' ') ? '…' : ''}
                </button>
              ))}
            </div>
          </div>
        )}
        {hidden > 0 && (
          <button type="button" className="as-more" onClick={() => setShowAll(true)}>
            Show {hidden} earlier message{hidden === 1 ? '' : 's'}
          </button>
        )}
        {shown.map((l, i) => (
          <div key={hidden + i} className={`as-msg is-${l.role}${l.error ? ' is-error' : ''}`}>
            {l.role === 'assistant' && <MetisIcon size={22} className="as-avatar" />}
            {l.pics && l.pics.length > 0 && (
              <span className="as-pics">
                {l.pics.map((u, k) => (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img key={k} src={u} alt="Picture you sent" />
                ))}
              </span>
            )}
            {l.files && l.files.length > 0 && (
              <span className="as-pics">
                {l.files.map((n, k) => (
                  <span key={k} className="as-attached__file">📎 {n}</span>
                ))}
              </span>
            )}
            <p>{l.role === 'assistant' ? withLinks(l.text) : l.text}</p>
            {l.actions && l.actions.length > 0 && (
              <ul className="as-actions">
                {l.actions.map((a, j) => (
                  <li key={j}>
                    <Link href={a.href} className={`as-chip is-${a.kind}`}>
                      {a.label}
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </div>
        ))}
        {busy && (
          <div className="as-msg is-assistant is-busy" aria-label="Metis is working">
            <MetisIcon size={22} className="as-avatar" />
            <span />
            <span />
            <span />
          </div>
        )}
        <div ref={end} />
      </div>

      <form
        className="as-compose"
        onSubmit={(e) => {
          e.preventDefault();
          send();
        }}
      >
        {(pics.length > 0 || picErr) && (
          <div className="as-attached">
            {pics.map((p, k) => (
              <span key={k} className="as-attached__pic">
                {p.file ? (
                  <span className="as-attached__file">📎 {p.name}</span>
                ) : (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={p.url} alt={p.name} />
                )}
                <button type="button" aria-label="Remove attachment" onClick={() => setPics((cur) => cur.filter((_, j) => j !== k))}>
                  ×
                </button>
              </span>
            ))}
            {picErr && <small className="as-err">{picErr}</small>}
          </div>
        )}
        <textarea
          ref={box}
          value={text}
          onPaste={(e) => {
            const files = Array.from(e.clipboardData?.items ?? [])
              .map((i) => (i.kind === 'file' && i.type.startsWith('image/') ? i.getAsFile() : null))
              .filter((f): f is File => !!f);
            if (files.length) {
              e.preventDefault();
              void addPics(files);
            }
          }}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && window.matchMedia('(pointer: fine)').matches) {
              e.preventDefault();
              send();
            }
          }}
          placeholder={listening ? 'Listening…' : 'Message Metis'}
          rows={text.length > 80 ? 4 : 1}
        />
        <span className="crm as-attach">
          <FileButton label="Attach" accept="image/*,.pdf,.docx,.txt,.csv,.md,.json,.tsv" multiple disabled={busy} onFiles={(f) => void addPics(f)} />
        </span>
        {canListen && (
          <button
            type="button"
            className={`as-mic${listening ? ' is-on' : ''}`}
            onClick={listen}
            aria-label={listening ? 'Stop dictating' : 'Dictate'}
          >
            <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" aria-hidden="true">
              <rect x="9" y="3" width="6" height="12" rx="3" />
              <path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21" />
            </svg>
          </button>
        )}
        <button type="submit" className="as-send" disabled={busy || (!text.trim() && !pics.length)} aria-label="Send">
          <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M5 12h14M13 6l6 6-6 6" />
          </svg>
        </button>
      </form>
    </div>
  );
}

/** Emails and WhatsApps Metis wrote, waiting for a person to check and send. */
function Drafts({ drafts, onChange }: { drafts: Draft[]; onChange: () => void }) {
  const [open, setOpen] = useState<string | null>(null);
  if (!drafts.length) return null;
  return (
    <section className="as-drafts" aria-label="Drafts to check">
      <h2>
        {drafts.length} draft{drafts.length === 1 ? '' : 's'} to check
      </h2>
      {drafts.map((d) => (
        <DraftCard key={d.id} d={d} open={open === d.id} onToggle={() => setOpen(open === d.id ? null : d.id)} onDone={onChange} />
      ))}
    </section>
  );
}

function DraftCard({ d, open, onToggle, onDone }: { d: Draft; open: boolean; onToggle: () => void; onDone: () => void }) {
  const [subject, setSubject] = useState(d.subject || '');
  const [body, setBody] = useState(d.body);
  const [state, setState] = useState<'idle' | 'sending' | 'sent'>('idle');
  /** A WhatsApp sent late at night waits for the morning (the late-night rule): when it goes. */
  const [later, setLater] = useState<string | null>(null);
  /** It's late, but their free window shuts before the morning: Send becomes Send now, while it's still free. */
  const [shut, setShut] = useState(false);
  /** WhatsApp wouldn't take it, so it went another way. */
  const [sentVia, setSentVia] = useState<'email' | 'text' | null>(null);
  const [error, setError] = useState('');

  const patch = (b: Record<string, unknown>) =>
    fetch(`/api/assistant/drafts/${d.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(b),
    });

  /** Send it (a WhatsApp late at night waits for the morning); `now` sends it straight away anyway. */
  async function send(now = false) {
    setState('sending');
    setError('');
    setShut(false);
    const r =
      d.kind === 'email'
        ? await fetch(`/api/crm/projects/${d.project_id}/email`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ subject, text: body }),
          }).catch(() => null)
        : await fetch(`/api/whatsapp/conversations/${d.enquiry_id}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(now ? { text: body, now: true } : { text: body }),
          }).catch(() => null);
    const res = await r?.json().catch(() => ({}));
    // WhatsApp won't take it (the free 24-hour window has closed): send the same words by email, or failing that as a text.
    if (!r?.ok && d.kind === 'whatsapp' && /window is closed|only allows a template/i.test(String(res?.error ?? ''))) {
      const ch = await fetch(`/api/assistant/drafts/${d.id}/channels`).then((x) => x.json()).catch(() => null);
      let via: 'email' | 'text' | null = null;
      if (ch?.email && ch.projectId) {
        const m = await fetch(`/api/crm/projects/${ch.projectId}/email`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ subject: subject || 'Your Heliaxis enquiry', text: body }) }).catch(() => null);
        if (m?.ok) via = 'email';
      }
      if (!via && ch?.text && ch.enquiryId) {
        const t = await fetch(`/api/crm/customers/${ch.enquiryId}/text`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: body }) }).catch(() => null);
        if (t?.ok) via = 'text';
      }
      if (via) {
        await patch({ status: 'sent', subject, body });
        setSentVia(via);
        setState('sent');
        setTimeout(onDone, 2500);
        return;
      }
      setState('idle');
      setError('WhatsApp can’t take this until they message back (the 24-hour window has closed), and there is no email or UK mobile to send it by instead. Send a WhatsApp template from the chat, or ring them.');
      return;
    }
    if (!r?.ok) {
      setState('idle');
      setError(res?.error || 'Not sent — check your connection.');
      // Still open now, but shut before the morning: it can go free straight away.
      setShut(!!res?.windowClosesAt && Date.parse(res.windowClosesAt) > Date.now());
      return;
    }
    await patch({ status: 'sent', subject, body });
    if (res?.scheduled?.at) setLater(atWords(new Date(res.scheduled.at), new Date()));
    setState('sent');
    setTimeout(onDone, res?.scheduled?.at ? 2500 : 900);
  }

  async function discard() {
    await patch({ status: 'discarded' });
    onDone();
  }

  return (
    <article id={`draft-${d.id}`} className={`as-draft${open ? ' is-open' : ''}`}>
      <button type="button" className="as-draft-head" onClick={onToggle} aria-expanded={open}>
        <span className={`as-kind is-${d.kind}`}>{d.kind === 'email' ? 'Email' : 'WhatsApp'}</span>
        <span className="as-draft-who">
          <b>{d.customer}</b>
          <small>{d.kind === 'email' ? subject || '(no subject)' : body.slice(0, 60)}</small>
        </span>
        <span className="as-chev" aria-hidden="true">›</span>
      </button>
      {open && (
        <div className="as-draft-body">
          <p className="as-to">
            To {d.to || '—'}
            {d.by ? ` · for ${d.by.split(' ')[0]}` : ''}
          </p>
          {d.kind === 'email' && (
            <input value={subject} onChange={(e) => setSubject(e.target.value)} aria-label="Subject" placeholder="Subject" />
          )}
          <textarea value={body} onChange={(e) => setBody(e.target.value)} rows={d.kind === 'email' ? 10 : 5} aria-label="Message" />
          {error && (
            <p className="as-err">
              {error}
              {d.kind === 'whatsapp' && d.enquiry_id && (
                <>
                  {' '}
                  <Link href={`/admin/enquiries/inbox/${d.enquiry_id}`}>Open the chat</Link>
                </>
              )}
            </p>
          )}
          <div className="as-draft-actions">
            <button type="button" className="as-btn is-primary" onClick={() => void send(shut)} disabled={state !== 'idle' || !body.trim()}>
              {state === 'sending' ? 'Sending…' : state === 'sent' ? (sentVia ? `Sent by ${sentVia} instead ✓` : later ? `Scheduled for ${later} ✓` : 'Sent ✓') : shut ? 'Send now (free)' : 'Send'}
            </button>
            {d.project_id && (
              <Link href={`/admin/crm/${d.project_id}`} className="as-btn">
                Customer
              </Link>
            )}
            <button type="button" className="as-btn is-quiet" onClick={discard} disabled={state !== 'idle'}>
              Discard
            </button>
          </div>
        </div>
      )}
    </article>
  );
}
