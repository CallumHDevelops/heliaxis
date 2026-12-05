import { describe, expect, it } from 'vitest';
import { serverTiming, timed, type Timings } from '@/lib/estimator/timing';

describe('step timings of a roof lookup', () => {
  it('adds the time a step took to its name, and gives back what the step gave', async () => {
    const t: Timings = {};
    const wait = (ms: number) => new Promise<string>((res) => setTimeout(() => res('done'), ms));
    expect(await timed(t, 'slow', () => wait(30))).toBe('done');
    await timed(t, 'slow', () => wait(30));
    expect(t.slow).toBeGreaterThanOrEqual(50);
    expect(t.slow).toBeLessThan(400);
  });
  it('still records a step that fails, and lets the failure through', async () => {
    const t: Timings = {};
    await expect(timed(t, 'broken', async () => { throw new Error('no'); })).rejects.toThrow('no');
    expect(t.broken).toBeGreaterThanOrEqual(0);
  });
  it('measures nothing when no timings are kept', async () => {
    expect(await timed(undefined, 'x', async () => 7)).toBe(7);
  });
  it('writes a Server-Timing header', () => {
    expect(serverTiming({ building: 812, 'roof files': 1403 })).toBe('building;dur=812, roof_files;dur=1403');
  });
});
