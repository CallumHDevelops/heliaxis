import 'server-only';
import { createAdminClient } from '@/lib/supabase/admin';
import type { Recurring } from '@/lib/vfd/forecast';

/**
 * Finance settings: defaults here, overrides in fin_settings (supabase/qbo-data.sql), every change logged (who, when, old → new).
 * The financial year start is a setting, not a constant: the dashboard spec has it as 1 September, to be confirmed against QuickBooks.
 */

export type FinanceSettings = {
  fy_start_month: number;
  minimum_balance_pence: number;
  overrun_pct: number;
  amber_points: number;
  target_margin_pct: Record<string, number>;
  win_probability: Record<string, number>;
  default_days_late: number;
  overdue_in: 'week1' | 'week2';
  concentration_pct: number;
  freshness_hours: number;
  recurring: Recurring[];
  vat_payments: { name: string; amount_pence: number; date: string }[];
  cis_payment_day: number;
  weekly_report_email: boolean;
};

export const DEFAULT_SETTINGS: FinanceSettings = {
  fy_start_month: 9,
  minimum_balance_pence: 0,
  overrun_pct: 5,
  amber_points: 2,
  target_margin_pct: { PV: 25, BS: 25, EV: 25, AC: 25, HP: 25, IR: 25 },
  win_probability: { quote_sent: 30 },
  default_days_late: 0,
  overdue_in: 'week1',
  concentration_pct: 25,
  freshness_hours: 24,
  recurring: [],
  vat_payments: [],
  cis_payment_day: 22,
  weekly_report_email: true,
};

export async function loadSettings(): Promise<FinanceSettings> {
  const { data, error } = await createAdminClient().from('fin_settings').select('key, value');
  if (error) return DEFAULT_SETTINGS; // before qbo-data.sql has run
  const merged: Record<string, unknown> = { ...DEFAULT_SETTINGS };
  for (const r of (data ?? []) as { key: string; value: unknown }[]) if (r.key in DEFAULT_SETTINGS) merged[r.key] = r.value;
  return merged as FinanceSettings;
}

/** Saves one setting. The database trigger writes the audit row (old → new, by whom). */
export async function saveSetting<K extends keyof FinanceSettings>(key: K, value: FinanceSettings[K], by: string) {
  const { error } = await createAdminClient().from('fin_settings').upsert({ key, value, updated_by: by, updated_at: new Date().toISOString() }, { onConflict: 'key' });
  if (error) throw new Error('Could not save that setting');
}
