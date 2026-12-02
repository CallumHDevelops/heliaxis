'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';

/** Re-sync QuickBooks and re-read the reports (the server allows it once every 5 minutes per person). */
export function RefreshButton({ disabled }: { disabled?: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  async function go() {
    setBusy(true);
    setMsg('');
    try {
      const r = await fetch('/api/admin/finance/refresh', { method: 'POST' });
      const d = (await r.json().catch(() => ({}))) as { error?: string };
      if (!r.ok) setMsg(d.error || 'The refresh did not work.');
      else router.refresh();
    } catch {
      setMsg('Could not reach the server.');
    }
    setBusy(false);
  }
  return (
    <span className="fn-refresh">
      <button type="button" className="crm-btn crm-btn--ghost crm-btn--small" disabled={busy || disabled} onClick={go}>
        {busy ? 'Refreshing…' : 'Refresh'}
      </button>
      {msg && <small role="alert">{msg}</small>}
    </span>
  );
}
