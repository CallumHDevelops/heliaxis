import { toWaId } from '@/lib/whatsapp/shared';

/**
 * When two customers who share only a NAME are really the same person. The same email or phone number is enough on its own; a name is
 * not (two Jason Morgans, one in Caerphilly and one in Somerset, are two people). A name match counts only when something backs it up
 * and nothing contradicts it:
 *  - the same postcode backs it up, whatever else differs (people have more than one phone and email);
 *  - postcodes in different areas (a different outward code, "CF64" against "BA4"), or phone numbers on both that share none, or
 *    different emails on both, rule it out;
 *  - with nothing either way, it stands only if one of the two records is nearly empty (a name and nothing else, the kind a quick
 *    entry or a bare lead leaves behind), or both postcodes are in the same area.
 * Pure, so it can be tested.
 */
export type Contactable = { email?: string | null; phone?: string | null; wa_id?: string | null; postcode?: string | null };

const pc = (s: string | null | undefined) => String(s ?? '').replace(/\s+/g, '').toUpperCase();
/** "CF641TA" → "CF64": everything before the last three characters. */
const outward = (p: string) => (p.length >= 5 ? p.slice(0, -3) : p);
const numbers = (c: Contactable) => new Set([toWaId(c.wa_id), toWaId(c.phone)].filter((x): x is string => !!x));
const emailOf = (c: Contactable) => String(c.email ?? '').trim().toLowerCase();
const validEmail = (e: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);

export function sameNameIsSamePerson(a: Contactable, b: Contactable): boolean {
  const pa = pc(a.postcode);
  const pb = pc(b.postcode);
  if (pa && pb && pa === pb) return true;
  if (pa && pb && outward(pa) !== outward(pb)) return false;
  const na = numbers(a);
  const nb = numbers(b);
  if (na.size && nb.size && ![...na].some((n) => nb.has(n))) return false;
  const ea = emailOf(a);
  const eb = emailOf(b);
  if (validEmail(ea) && validEmail(eb) && ea !== eb) return false;
  if (pa && pb) return true; // the same area, nothing against it
  const bare = (c: Contactable) => !pc(c.postcode) && !numbers(c).size && !validEmail(emailOf(c));
  return bare(a) || bare(b);
}
