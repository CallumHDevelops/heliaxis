import 'server-only';
import { createAdminClient } from '@/lib/supabase/admin';

/**
 * Every address run through the estimator, for the follow-up letters (supabase/estimator-lookups.sql). One row a house: a
 * second look updates it. Never throws and never slows the lookup: a missing table or a failed write is only logged.
 */
export type LookupRoof = { found: boolean; reason?: string; maxPanels?: number; planes?: number; bearing?: number; pitch?: number; storeys?: number | null; kwhPerKwp?: number };

/** The same house however it was typed: lower case, single spaces, the postcode without its space at the end. */
export function addressKey(address: string, postcode: string): string {
  const pc = postcode.toUpperCase().replace(/\s+/g, '');
  const a = address
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(new RegExp(`\\b${pc.slice(0, -3).toLowerCase()}\\s*${pc.slice(-3).toLowerCase()}\\b`), ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return `${a}|${pc}`;
}

export async function recordLookup(l: { address: string; postcode: string; lat?: number | null; lng?: number | null; roof: LookupRoof }): Promise<void> {
  const address = l.address.trim().slice(0, 200);
  const postcode = l.postcode.toUpperCase().replace(/\s+/g, '').replace(/^(.+)(\d[A-Z]{2})$/, '$1 $2');
  if (!address || !/^[A-Z]{1,2}\d[A-Z\d]? \d[A-Z]{2}$/.test(postcode)) return;
  const key = addressKey(address, postcode);
  try {
    const db = createAdminClient();
    const { data: row } = await db.from('estimator_lookups').select('id, lookups').eq('address_key', key).maybeSingle();
    const now = new Date().toISOString();
    if (row) {
      await db.from('estimator_lookups').update({ last_at: now, lookups: (Number(row.lookups) || 1) + 1, roof: l.roof, found: l.roof.found, ...(l.lat != null && l.lng != null ? { lat: l.lat, lng: l.lng } : {}) }).eq('id', row.id);
    } else {
      await db.from('estimator_lookups').insert({ address_key: key, address, postcode, lat: l.lat ?? null, lng: l.lng ?? null, found: l.roof.found, roof: l.roof, first_at: now, last_at: now });
    }
  } catch (e) {
    console.error('Estimator lookup not recorded (estimator-lookups.sql run?)', e instanceof Error ? e.message : e);
  }
}

/** A quote request from an address we have: marked on its row, so letters can leave out people already talking to us. */
export async function linkLookupToEnquiry(address: string, postcode: string, enquiryId: string): Promise<void> {
  if (!address || !postcode) return;
  try {
    await createAdminClient().from('estimator_lookups').update({ enquiry_id: enquiryId }).eq('address_key', addressKey(address, postcode));
  } catch {
    // best effort
  }
}
