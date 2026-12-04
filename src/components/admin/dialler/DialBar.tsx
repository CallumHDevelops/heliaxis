'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { DIAL_EVENT, type DialRequest } from '@/lib/calls/dial-client';
import './dial-bar.css';

type Phase = 'idle' | 'connecting' | 'ringing' | 'live' | 'ended';
type VoiceCall = { disconnect: () => void; mute: (m: boolean) => void; on: (e: string, f: (...a: unknown[]) => void) => void; isMuted: () => boolean };
type VoiceDevice = { connect: (o: { params: Record<string, string> }) => Promise<VoiceCall>; updateToken: (t: string) => void; on: (e: string, f: (...a: unknown[]) => void) => void; destroy: () => void };

const mmss = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

/**
 * The call bar: appears when a Call button is pressed, rings the customer through Twilio from this device (no mobile
 * ringing first), and shows who you're on with, a timer, mute and hang up. Mounted once for every admin page.
 */
export function DialBar() {
  const [phase, setPhase] = useState<Phase>('idle');
  const [who, setWho] = useState('');
  const [secs, setSecs] = useState(0);
  const [muted, setMuted] = useState(false);
  const [note, setNote] = useState('');
  const device = useRef<VoiceDevice | null>(null);
  const call = useRef<VoiceCall | null>(null);
  const timer = useRef<ReturnType<typeof setInterval> | undefined>(undefined);
  const busy = useRef(false);

  const fetchToken = useCallback(async (): Promise<string | null> => {
    const r = await fetch('/api/calls/dial/token', { cache: 'no-store' });
    if (!r.ok) return null;
    return ((await r.json()) as { token: string }).token;
  }, []);

  // Is the dialler set up? Only then do Call buttons use it.
  useEffect(() => {
    let off = false;
    void fetchToken().then((t) => {
      if (!off && t) (window as Window & { hxDialReady?: boolean }).hxDialReady = true;
    });
    return () => {
      off = true;
      (window as Window & { hxDialReady?: boolean }).hxDialReady = false;
    };
  }, [fetchToken]);

  const finish = useCallback((text: string) => {
    clearInterval(timer.current);
    call.current = null;
    busy.current = false;
    setMuted(false);
    setNote(text);
    setPhase('ended');
    setTimeout(() => setPhase((p) => (p === 'ended' ? 'idle' : p)), 4000);
  }, []);

  const dial = useCallback(
    async (req: DialRequest) => {
      if (busy.current) return;
      busy.current = true;
      setWho(req.name || req.to);
      setSecs(0);
      setNote('');
      setPhase('connecting');
      try {
        await navigator.mediaDevices.getUserMedia({ audio: true }).then((s) => s.getTracks().forEach((t) => t.stop()));
      } catch {
        finish('Allow the microphone to make calls.');
        return;
      }
      try {
        if (!device.current) {
          const token = await fetchToken();
          if (!token) throw new Error('not available');
          const { Device } = await import('@twilio/voice-sdk');
          const d = new Device(token, { codecPreferences: ['opus', 'pcmu'] as never, closeProtection: true }) as unknown as VoiceDevice;
          d.on('tokenWillExpire', () => void fetchToken().then((t) => t && d.updateToken(t)));
          device.current = d;
        }
        const params: Record<string, string> = { To: req.to };
        if (req.projectId) params.projectId = req.projectId;
        const c = await device.current.connect({ params });
        call.current = c;
        c.on('ringing', () => setPhase('ringing'));
        c.on('accept', () => {
          setPhase('live');
          const t0 = Date.now();
          timer.current = setInterval(() => setSecs(Math.round((Date.now() - t0) / 1000)), 1000);
        });
        c.on('disconnect', () => finish('Call ended.'));
        c.on('cancel', () => finish('Call cancelled.'));
        c.on('error', () => finish('The call could not be placed.'));
      } catch {
        finish('The call could not be placed.');
      }
    },
    [fetchToken, finish]
  );

  useEffect(() => {
    const on = (e: Event) => void dial((e as CustomEvent<DialRequest>).detail);
    window.addEventListener(DIAL_EVENT, on);
    return () => window.removeEventListener(DIAL_EVENT, on);
  }, [dial]);

  useEffect(() => () => { clearInterval(timer.current); device.current?.destroy(); }, []);

  if (phase === 'idle') return null;
  const label = phase === 'connecting' ? 'Connecting…' : phase === 'ringing' ? 'Ringing…' : phase === 'live' ? mmss(secs) : note;
  return (
    <div className={`dialbar dialbar--${phase}`} role="status" aria-live="polite">
      <div className="dialbar__who">
        <b>{who}</b>
        <span>{label}</span>
      </div>
      {phase !== 'ended' && (
        <div className="dialbar__acts">
          <button type="button" className="dialbar__btn" aria-pressed={muted} onClick={() => { const m = !muted; call.current?.mute(m); setMuted(m); }} disabled={phase !== 'live'}>
            {muted ? 'Unmute' : 'Mute'}
          </button>
          <button type="button" className="dialbar__btn dialbar__btn--end" onClick={() => call.current?.disconnect() ?? finish('Call cancelled.')}>
            Hang up
          </button>
        </div>
      )}
    </div>
  );
}
