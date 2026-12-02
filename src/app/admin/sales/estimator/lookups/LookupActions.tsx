'use client';

import { useState } from 'react';

/** Opt an address out of letters (or back in), or mark a letter sent. House-style buttons that say what they are doing. */
export function LookupActions({ id, optedOut, letterSent }: { id: string; optedOut: boolean; letterSent: string | null }) {
  const [out, setOut] = useState(optedOut);
  const [sent, setSent] = useState(letterSent);
  const [busy, setBusy] = useState<string | null>(null);
  const act = async (action: 'opt_out' | 'opt_in' | 'letter_sent') => {
    setBusy(action);
    const r = await fetch('/api/crm/estimator-lookups', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, action }) }).catch(() => null);
    setBusy(null);
    if (!r?.ok) return;
    if (action === 'letter_sent') setSent(new Date().toISOString());
    else setOut(action === 'opt_out');
  };
  return (
    <span className="est-lk-acts">
      <button type="button" className="crm-btn crm-btn--ghost crm-btn--small" disabled={!!busy || out} onClick={() => act('letter_sent')}>
        {busy === 'letter_sent' ? 'Saving…' : sent ? `Letter sent ${sent.slice(0, 10)}` : 'Mark letter sent'}
      </button>
      <button type="button" className="crm-btn crm-btn--ghost crm-btn--small" disabled={!!busy} onClick={() => act(out ? 'opt_in' : 'opt_out')}>
        {busy === 'opt_out' || busy === 'opt_in' ? 'Saving…' : out ? 'Opted out: undo' : 'Opt out of letters'}
      </button>
    </span>
  );
}
