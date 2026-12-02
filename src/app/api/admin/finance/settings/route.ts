import { NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/qbo/admin-guard';
import { changedSettings, validateSettings } from '@/lib/finance/settings-validate';
import { loadSettings, saveSetting, type FinanceSettings } from '@/lib/finance/settings';

export const dynamic = 'force-dynamic';

/**
 * Save Finance settings. Admins only (finance members can view the page but not change it). Every field is checked by
 * validateSettings; if any is wrong nothing is saved. Only settings that really changed are written, one row each,
 * and the database trigger logs who changed what (old → new).
 */
export async function POST(req: Request) {
  const s = await requireAdmin();
  if (!s) return NextResponse.json({ error: 'Only admins can change Finance settings.' }, { status: 403 });
  const body = (await req.json().catch(() => null)) as { settings?: unknown } | null;
  const v = validateSettings(body?.settings);
  if (!v.ok) return NextResponse.json({ error: 'Some settings need fixing.', errors: v.errors }, { status: 400 });
  const changed = changedSettings(await loadSettings(), v.values);
  const keys = Object.keys(changed) as (keyof FinanceSettings)[];
  const saved: string[] = [];
  try {
    for (const k of keys) {
      await saveSetting(k, changed[k] as FinanceSettings[typeof k], s.user.id);
      saved.push(k);
    }
  } catch {
    const error = saved.length ? `Saved ${saved.length} of ${keys.length} changes, then saving failed. Check the page and try again.` : 'Could not save the settings. Has supabase/qbo-data.sql been run?';
    return NextResponse.json({ error, saved }, { status: 500 });
  }
  return NextResponse.json({ ok: true, saved });
}
