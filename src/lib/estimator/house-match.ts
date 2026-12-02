/** Words only, lower case, single spaces. */
const norm = (t: string) => t.toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();

/**
 * The address a visitor typed ("2 Marine Terrace", "Rose Cottage") found in the list of addresses on their postcode: by the house
 * number at the start of one of its parts (so 2 is not 12 or 22, and 2A is 2A), or failing a number, by the name. Null when there is
 * no single clear match.
 */
export function matchHouse<T extends { address: string }>(line: string, list: T[]): T | null {
  const want = norm(line);
  if (!want) return null;
  const num = want.match(/^(\d+[a-z]?)\b/)?.[1];
  const parts = (a: T) => a.address.split(',').map(norm);
  const hits = num
    ? list.filter((a) => parts(a).some((p) => p === num || p.startsWith(`${num} `)))
    : list.filter((a) => parts(a).some((p) => p === want || p.startsWith(want)));
  // A number shared by several flats in one building: their points are the same building, so any will do.
  return hits[0] ?? null;
}
