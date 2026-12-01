/**
 * Money is integer pence everywhere in HAP. QuickBooks speaks decimal pounds (1234.56). These two functions are the
 * ONLY place that converts, so rounding is decided once (to the nearest penny, halves away from zero) and tested.
 */

/** QuickBooks decimal pounds → integer pence. Null, undefined and non-numbers become 0. */
export function toPence(pounds: unknown): number {
  const n = typeof pounds === 'string' ? Number(pounds) : (pounds as number);
  if (typeof n !== 'number' || !Number.isFinite(n)) return 0;
  // The tiny nudge stops 1.005-style binary errors rounding the wrong way; QuickBooks sends at most 2 decimal places.
  return Math.sign(n) * Math.round(Math.abs(n) * 100 + 1e-7);
}

/** Integer pence → decimal pounds for QuickBooks (exactly 2 decimal places). */
export function toPounds(pence: number): number {
  return Math.round(pence) / 100;
}
