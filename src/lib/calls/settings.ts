import 'server-only';
import { createAdminClient } from '@/lib/supabase/admin';
import { parseKv, toKv } from '@/lib/kv-json';
import { cleanCallSettings, DEFAULT_CALL_SETTINGS, type CallSettings } from './settings-shared';

const KEY = 'calls-settings';

export async function getCallSettings(): Promise<CallSettings> {
  try {
    const { data } = await createAdminClient().from('cms_kv').select('value').eq('key', KEY).maybeSingle();
    return cleanCallSettings(parseKv<CallSettings>(data?.value));
  } catch {
    return DEFAULT_CALL_SETTINGS;
  }
}

export async function saveCallSettings(s: Partial<CallSettings>) {
  const { error } = await createAdminClient()
    .from('cms_kv')
    .upsert({ key: KEY, value: toKv(cleanCallSettings(s)), updated_at: new Date().toISOString() });
  if (error) throw new Error(error.message);
}
