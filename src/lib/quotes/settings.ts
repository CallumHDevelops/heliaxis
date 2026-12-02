import 'server-only';
import { parseKv, toKv } from '@/lib/kv-json';
import { createAdminClient } from '@/lib/supabase/admin';

/** Quote settings kept in cms_kv (no SQL): the margin Heliaxis wants on a job. 0 = no target. */
export type QuoteSettings = {
  minMarginPct: number;
  /** The deposit asked for once a customer accepts, as a percentage of the total to pay. 0 = none unless one is typed on the quote. */
  defaultDepositPct: number;
};
const KEY = 'quote-settings';
/** Every job asks for a quarter up front unless it says otherwise. */
export const DEFAULT_DEPOSIT_PCT = 25;

/** The deposit, in pence, a quote asks for by default: that share of the total to pay (gross, in pence), rounded to the penny. */
export const defaultDepositPence = (grossPence: number, pct: number) => (pct > 0 && grossPence > 0 ? Math.round((grossPence * pct) / 100) : 0);

export async function readQuoteSettings(): Promise<QuoteSettings> {
  const { data } = await createAdminClient().from('cms_kv').select('value').eq('key', KEY).maybeSingle();
  const raw = parseKv<Partial<QuoteSettings>>(data?.value);
  const v = Number(raw.minMarginPct);
  const dep = raw.defaultDepositPct === undefined ? DEFAULT_DEPOSIT_PCT : Number(raw.defaultDepositPct);
  return { minMarginPct: Number.isFinite(v) ? Math.max(0, Math.min(90, v)) : 0, defaultDepositPct: Number.isFinite(dep) ? Math.max(0, Math.min(100, dep)) : DEFAULT_DEPOSIT_PCT };
}

export async function writeQuoteSettings(s: Partial<QuoteSettings>): Promise<{ ok: true; settings: QuoteSettings } | { ok: false; error: string }> {
  const current = await readQuoteSettings();
  const settings: QuoteSettings = {
    minMarginPct: s.minMarginPct === undefined ? current.minMarginPct : Math.max(0, Math.min(90, Number(s.minMarginPct) || 0)),
    defaultDepositPct: s.defaultDepositPct === undefined ? current.defaultDepositPct : Math.max(0, Math.min(100, Number(s.defaultDepositPct) || 0)),
  };
  const now = new Date().toISOString();
  const { error } = await createAdminClient().from('cms_kv').upsert({ key: KEY, value: toKv(settings), updated_at: now });
  return error ? { ok: false, error: error.message } : { ok: true, settings };
}
