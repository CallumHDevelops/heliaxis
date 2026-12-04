import { parsePhoneNumberFromString } from 'libphonenumber-js/max';

/**
 * Phone numbers for call matching: everything compared as E.164 (default region GB), using
 * libphonenumber. Pure, safe in the browser and in tests.
 */

/** E.164 for a number as typed anywhere in the CRM (+44…, 07…, 0044…, spaces, brackets), or null. */
export function toE164(raw: string | null | undefined, region: 'GB' = 'GB'): string | null {
  if (!raw) return null;
  let s = String(raw).trim();
  if (!s || /^anonymous$/i.test(s)) return null;
  // 0044… and 44… without the plus are common in imports.
  s = s.replace(/^00/, '+');
  const digits = s.replace(/[^\d+]/g, '');
  if (/^44\d{9,10}$/.test(digits)) s = `+${digits}`;
  const p = parsePhoneNumberFromString(s, region);
  if (p && p.isPossible()) return p.number;
  return null;
}

/** The digits of an E.164 number without the plus, the form crm_aliases keeps phone values in. */
export const aliasDigits = (e164: string) => e164.replace(/^\+/, '');

/** UK display: "07700 900123" for a UK number, international format otherwise. */
export function displayPhone(e164: string | null | undefined): string {
  if (!e164) return 'Withheld number';
  const p = parsePhoneNumberFromString(e164);
  if (!p) return e164;
  return p.countryCallingCode === '44' ? p.formatNational() : p.formatInternational();
}
