/** Small pure helpers for booking a list of appointments. */

const UK_POSTCODE = /\b([A-Z]{1,2}\d[A-Z\d]?)\s*(\d[A-Z]{2})\b/i;

/** A UK postcode found in some text, tidied ("g11 5ab" gives "G11 5AB"), or null. */
export function postcodeIn(text: string): string | null {
  const m = UK_POSTCODE.exec(text);
  return m ? `${m[1]} ${m[2]}`.toUpperCase() : null;
}

export const hhmm = (v: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(v);

/** "09:00" plus 90 minutes is "10:30"; null if it would pass midnight. */
export function addMinutes(t: string, mins: number): string | null {
  const total = Number(t.slice(0, 2)) * 60 + Number(t.slice(3)) + mins;
  return total >= 24 * 60 ? null : `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}
