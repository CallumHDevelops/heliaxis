/**
 * How long each step of a roof lookup took, in milliseconds, by name. Kept only where asked for (preview builds): pass `undefined`
 * and nothing is measured.
 */
export type Timings = Record<string, number>;

/** Runs a step and adds the time it took to its name. */
export async function timed<T>(t: Timings | undefined, name: string, step: () => Promise<T>): Promise<T> {
  if (!t) return step();
  const start = performance.now();
  try {
    return await step();
  } finally {
    t[name] = Math.round((t[name] ?? 0) + performance.now() - start);
  }
}

/** The timings as a Server-Timing header, so they show in a browser's network panel. */
export function serverTiming(t: Timings): string {
  return Object.entries(t)
    .map(([name, ms]) => `${name.replace(/[^a-z0-9_-]/gi, '_')};dur=${ms}`)
    .join(', ');
}
