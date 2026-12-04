import { describe, expect, it } from 'vitest';
import { buildHouse, openings, wallClear } from '@/lib/estimator/house-mesh';

const t = Math.tan((35 * Math.PI) / 180);
// A 10 m × 7 m house, ridge east-west at y = 0, eaves 5 m up. The measured planes stop 0.4 m short of the ridge and are ragged.
const outline = [{ x: -5, y: -3.5 }, { x: 5, y: -3.5 }, { x: 5, y: 3.5 }, { x: -5, y: 3.5 }];
const ridge = 5 + 3.5 * t;
const south = { outer: [{ x: -4.8, y: -3.5 }, { x: 4.9, y: -3.4 }, { x: 4.7, y: -0.4 }, { x: -4.9, y: -0.5 }], plane: { a: 0, b: t, c: ridge } };
const north = { outer: [{ x: -4.9, y: 0.4 }, { x: 4.8, y: 0.5 }, { x: 4.9, y: 3.5 }, { x: -4.7, y: 3.4 }], plane: { a: 0, b: -t, c: ridge } };

const area = (tris: number[]) => {
  let s = 0;
  for (let k = 0; k < tris.length; k += 9) s += Math.abs((tris[k + 3] - tris[k]) * (tris[k + 7] - tris[k + 1]) - (tris[k + 6] - tris[k]) * (tris[k + 4] - tris[k + 1])) / 2;
  return s;
};

describe('the 3D house', () => {
  it('covers the whole outline with roof, with no gap at the ridge', () => {
    const h = buildHouse(outline, [south, north]);
    expect(area(h.roof[0]) + area(h.roof[1])).toBeCloseTo(70, 3);
    // Each side covers exactly its half: the ridge is where the planes cross.
    expect(area(h.roof[0])).toBeCloseTo(35, 3);
    expect(h.heightAt({ x: 0, y: 0 })).toBeCloseTo(ridge, 5);
    expect(h.heightAt({ x: 2, y: -3.5 })).toBeCloseTo(5, 5);
  });
  it('raises the gable walls to a point under the ridge, and needs no step walls', () => {
    const h = buildHouse(outline, [south, north]);
    const east = h.walls.find((w) => w.a.x === 5 && w.b.x === 5)!;
    expect(Math.max(...east.tops.map((p) => p.h))).toBeCloseTo(ridge, 5);
    expect(wallClear(east)).toBeCloseTo(5, 5);
    expect(h.steps.length).toBe(0);
  });
  it('a flat extension behind the house gets a step wall up to the main roof, and keeps its own height', () => {
    const big = [{ x: -5, y: -3.5 }, { x: 5, y: -3.5 }, { x: 5, y: 7.5 }, { x: -5, y: 7.5 }];
    const ext = { outer: [{ x: -4.9, y: 3.6 }, { x: 4.9, y: 3.6 }, { x: 4.9, y: 7.4 }, { x: -4.9, y: 7.4 }], plane: { a: 0, b: 0, c: 3 } };
    const h = buildHouse(big, [south, north, ext]);
    expect(h.heightAt({ x: 0, y: 6 })).toBeCloseTo(3, 5);
    expect(h.heightAt({ x: 0, y: 2 })).toBeCloseTo(ridge - 2 * t, 5);
    expect(h.steps.length).toBeGreaterThan(0);
    expect(area(h.roof[0]) + area(h.roof[1]) + area(h.roof[2])).toBeCloseTo(110, 3);
  });
  it('a hipped end meets both slopes along the hips', () => {
    // The hip end as measured: a triangle from the east eaves to the end of the ridge, kept 0.4 m off its hips.
    const hip = { outer: [{ x: 5, y: -2.7 }, { x: 5, y: 2.7 }, { x: 2.2, y: 0 }], plane: { a: -t, b: 0, c: 5 + 5 * t } };
    const h = buildHouse(outline, [south, north, hip]);
    // At the east wall the hip comes down to the eaves all along.
    const east = h.walls.find((w) => w.a.x === 5 && w.b.x === 5)!;
    for (const p of east.tops) expect(p.h).toBeCloseTo(5, 4);
    expect(area(h.roof[0]) + area(h.roof[1]) + area(h.roof[2])).toBeCloseTo(70, 3);
  });
});

describe('windows and doors', () => {
  it('a two-storey front gets two rows and a door', () => {
    const o = openings(6.8, 5.2, true);
    expect(o.filter((x) => x.kind === 'door')).toHaveLength(1);
    expect(new Set(o.filter((x) => x.kind === 'window').map((x) => x.h)).size).toBe(2);
    for (const x of o) expect(x.h + x.tall / 2).toBeLessThan(5.2);
  });
  it('a bungalow gets one row, a narrow wall none', () => {
    expect(new Set(openings(8, 2.7, false).map((x) => x.h))).toEqual(new Set([1.45]));
    expect(openings(1.2, 5, true)).toHaveLength(0);
  });
  it('a front wall under a porch roof for part of its length: two rows under the main roof, one under the porch', () => {
    // 9 m: the main roof's eaves at 5.2 m over the first 5 m, a porch roof's edge at 2.6 m over the rest.
    const wall = { a: { x: 0, y: 0 }, b: { x: 9, y: 0 }, out: { x: 0, y: -1 }, tops: [{ t: 0, h: 5.2 }, { t: 5, h: 5.2 }, { t: 5, h: 2.6 }, { t: 9, h: 2.6 }] };
    expect(wallClear(wall)).toBeCloseTo(2.6, 5);
    expect(wallClear(wall, 0.5, 4.5)).toBeCloseTo(5.2, 5);
    expect(wallClear(wall, 4.5, 6)).toBeCloseTo(2.6, 5);
    const o = openings(9, (t0, t1) => wallClear(wall, t0, t1), true);
    const upstairs = o.filter((x) => x.h > 3);
    expect(upstairs.length).toBe(1);
    expect(upstairs[0].t).toBeLessThan(5);
    expect(o.filter((x) => x.kind === 'door')).toHaveLength(1);
    // Everything fits under the roof over it.
    for (const x of o) expect(x.h + x.tall / 2).toBeLessThan(wallClear(wall, x.t - x.w / 2, x.t + x.w / 2));
    // Before, one height for the whole wall (its lowest) left the main part with a single row.
    expect(openings(9, wallClear(wall), true).filter((x) => x.h > 3)).toHaveLength(0);
  });
});

describe('tidying a traced footprint', () => {
  it('puts a staircase beside our wall onto the wall, and straightens it', async () => {
    const { tidyRing } = await import('@/lib/estimator/house-mesh');
    const ours = [{ x: 0, y: 0 }, { x: 6, y: 0 }, { x: 6, y: 8 }, { x: 0, y: 8 }];
    // Next door to the east, its west side a staircase 0.2-0.4 m off our east wall.
    const stairs = [];
    for (let y = 0; y <= 8; y += 0.4) stairs.push({ x: 6.2 + ((y / 0.4) % 2) * 0.2, y });
    const ring = [...stairs.reverse(), { x: 12, y: 0 }, { x: 12, y: 8 }].reverse();
    const out = tidyRing(ring, { snapTo: ours });
    expect(out.length).toBeLessThanOrEqual(5);
    expect(out.filter((p) => Math.abs(p.x - 6) < 1e-9).length).toBeGreaterThanOrEqual(2);
  });
});

describe('a gap cut in a slope (where a dormer was)', () => {
  it('is filled by the slope it sits in, not by the plane over the ridge carried on upwards', () => {
    const t = Math.tan((35 * Math.PI) / 180);
    const ridge = 5 + 3.5 * t;
    const outline = [{ x: -5, y: -3.5 }, { x: 5, y: -3.5 }, { x: 5, y: 3.5 }, { x: -5, y: 3.5 }];
    // The south slope with a 3 m wide notch from 0.6 m above its eaves up to the ridge strip.
    const south = { outer: [{ x: -5, y: -3.5 }, { x: 5, y: -3.5 }, { x: 5, y: -0.3 }, { x: 1.6, y: -0.3 }, { x: 1.6, y: -2.9 }, { x: -1.6, y: -2.9 }, { x: -1.6, y: -0.3 }, { x: -5, y: -0.3 }], plane: { a: 0, b: t, c: ridge } };
    const north = { outer: [{ x: -5, y: 0.3 }, { x: 5, y: 0.3 }, { x: 5, y: 3.5 }, { x: -5, y: 3.5 }], plane: { a: 0, b: -t, c: ridge } };
    const h = buildHouse(outline, [south, north]);
    for (const y of [-2.5, -1.5, -1, -0.5]) expect(h.heightAt({ x: 0, y })).toBeCloseTo(ridge + y * t, 5);
    expect(h.steps.length).toBe(0);
  });
});
