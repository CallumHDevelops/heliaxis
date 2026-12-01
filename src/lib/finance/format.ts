/** Display helpers for Finance. Pure. Money arrives as integer pence. Tiles show whole pounds, tables show pence. */

export const gbp = (pence: number | null | undefined, dp = 0): string => {
  if (pence === null || pence === undefined) return '–';
  const neg = pence < 0;
  const abs = Math.abs(pence) / 100;
  const s = abs.toLocaleString('en-GB', { minimumFractionDigits: dp, maximumFractionDigits: dp });
  return `${neg ? '−' : ''}£${s}`;
};
export const gbp2 = (pence: number | null | undefined) => gbp(pence, 2);

export const shortDay = (iso: string | null | undefined): string =>
  iso ? new Date(`${iso.slice(0, 10)}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }) : '–';
export const longDay = (iso: string | null | undefined): string =>
  iso ? new Date(`${iso.slice(0, 10)}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '–';
export const clock = (iso: string | null | undefined): string =>
  iso ? new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/London' }) : '';

/** "Updated 14:05", or "Updated 14:05 (may be out of date)" once it is older than the freshness setting. */
export const updatedLabel = (iso: string | null, staleAfterHours: number, now = Date.now()): { text: string; stale: boolean } => {
  if (!iso) return { text: 'Not updated yet', stale: true };
  const stale = now - Date.parse(iso) > staleAfterHours * 3_600_000;
  return { text: `Updated ${clock(iso)}${stale ? ': may be out of date' : ''}`, stale };
};

/** Where to open a record in QuickBooks (the sandbox and live sites have different addresses). */
export function qboLink(entity: 'Invoice' | 'Bill' | 'Customer' | 'Vendor', id: string, env: 'sandbox' | 'production'): string {
  const host = env === 'production' ? 'https://app.qbo.intuit.com' : 'https://app.sandbox.qbo.intuit.com';
  const path = entity === 'Invoice' ? 'invoice' : entity === 'Bill' ? 'bill' : entity === 'Customer' ? 'customerdetail' : 'vendordetail';
  return `${host}/app/${path}?${entity === 'Customer' || entity === 'Vendor' ? 'nameId' : 'txnId'}=${encodeURIComponent(id)}`;
}

/** Arrow and percent for a change, with a word as well as a colour (never colour alone). */
export const trend = (pct: number | null): { arrow: string; text: string; word: 'up' | 'down' | 'flat' | 'none' } =>
  pct === null ? { arrow: '', text: '', word: 'none' } : pct > 0.05 ? { arrow: '▲', text: `${pct}%`, word: 'up' } : pct < -0.05 ? { arrow: '▼', text: `${Math.abs(pct)}%`, word: 'down' } : { arrow: '■', text: '0%', word: 'flat' };
