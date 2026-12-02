'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';

/** "Run now": refresh from QuickBooks and rebuild this week's report (the server allows it once every 5 minutes per person). */
export function RunNowButton() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  async function go() {
    setBusy(true);
    setMsg('');
    try {
      const r = await fetch('/api/admin/finance/weekly/run', { method: 'POST' });
      const d = (await r.json().catch(() => ({}))) as { error?: string };
      if (!r.ok) setMsg(d.error || 'The report did not build.');
      else router.refresh();
    } catch {
      setMsg('Could not reach the server.');
    }
    setBusy(false);
  }
  return (
    <span className="fn-refresh">
      <button type="button" className="crm-btn crm-btn--solar crm-btn--small" disabled={busy} onClick={go}>
        {busy ? 'Running…' : 'Run now'}
      </button>
      {msg && <small role="alert">{msg}</small>}
    </span>
  );
}

export function PrintButton() {
  return (
    <button type="button" className="crm-btn crm-btn--ghost crm-btn--small" onClick={() => window.print()}>
      Print
    </button>
  );
}

/** The admin switch for the Monday email to finance staff (fin_settings weekly_report_email). */
export function EmailSwitch({ on: initial }: { on: boolean }) {
  const router = useRouter();
  const [on, setOn] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  async function toggle() {
    setBusy(true);
    setMsg('');
    try {
      const r = await fetch('/api/admin/finance/weekly/email', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ on: !on }) });
      const d = (await r.json().catch(() => ({}))) as { error?: string };
      if (!r.ok) setMsg(d.error || 'Could not save that.');
      else {
        setOn(!on);
        router.refresh();
      }
    } catch {
      setMsg('Could not reach the server.');
    }
    setBusy(false);
  }
  return (
    <span className="fn-refresh">
      <span>Monday email to finance staff: <b>{on ? 'on' : 'off'}</b></span>
      <button type="button" className="crm-btn crm-btn--ghost crm-btn--small" disabled={busy} onClick={toggle}>
        {busy ? 'Saving…' : on ? 'Turn email off' : 'Turn email on'}
      </button>
      {msg && <small role="alert">{msg}</small>}
    </span>
  );
}
