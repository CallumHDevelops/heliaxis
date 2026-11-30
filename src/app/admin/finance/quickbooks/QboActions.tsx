'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';

/** Connect / Disconnect / Re-check. Buttons say what they are doing and are disabled while they work. */
export function QboActions({ connected, configured }: { connected: boolean; configured: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState<'' | 'disconnect' | 'check'>('');
  const [msg, setMsg] = useState('');

  /** A full page load: the connect route redirects to Intuit. */
  const go = () => window.location.assign('/api/qbo/connect');

  async function post(url: string, what: 'disconnect' | 'check') {
    setBusy(what);
    setMsg('');
    try {
      const r = await fetch(url, { method: 'POST' });
      const d = (await r.json().catch(() => ({}))) as { error?: string };
      if (!r.ok) setMsg(d.error || 'That did not work. Try again in a moment.');
      else router.refresh();
    } catch {
      setMsg('Could not reach the server. Try again.');
    }
    setBusy('');
  }

  return (
    <div className="qb-actions">
      {!connected && (
        <button type="button" className="crm-btn crm-btn--solar" disabled={!configured || busy !== ''} onClick={go}>
          Connect QuickBooks
        </button>
      )}
      {connected && (
        <>
          <button type="button" className="crm-btn crm-btn--ghost" disabled={busy !== ''} onClick={() => post('/api/qbo/check', 'check')}>
            {busy === 'check' ? 'Checking…' : 'Check company settings'}
          </button>
          <button type="button" className="crm-btn crm-btn--ghost" disabled={busy !== ''} onClick={go}>
            Reconnect
          </button>
          <button
            type="button"
            className="crm-btn crm-btn--ghost"
            disabled={busy !== ''}
            onClick={() => {
              if (window.confirm('Disconnect QuickBooks? HAP stops syncing. Nothing in QuickBooks is deleted.')) void post('/api/qbo/disconnect', 'disconnect');
            }}
          >
            {busy === 'disconnect' ? 'Disconnecting…' : 'Disconnect'}
          </button>
        </>
      )}
      {msg && <p className="qb-msg" role="alert">{msg}</p>}
    </div>
  );
}
