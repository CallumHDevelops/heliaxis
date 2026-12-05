import { describe, expect, it } from 'vitest';
import { fitOutline, standing, wallProfiles, type P2 } from '@/lib/estimator/outline-fit';

/** A rectangle's corners, turned by `deg` about the origin and moved by (dx, dy). */
const box = (x0: number, y0: number, x1: number, y1: number, deg = 0, dx = 0, dy = 0): P2[] => {
  const c = Math.cos((deg * Math.PI) / 180);
  const s = Math.sin((deg * Math.PI) / 180);
  return [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }].map((p) => ({ x: p.x * c - p.y * s + dx, y: p.x * s + p.y * c + dy }));
};
const inRing = (p: P2, r: P2[]) => {
  let inside = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    if (r[i].y > p.y !== r[j].y > p.y && p.x < ((r[j].x - r[i].x) * (p.y - r[i].y)) / (r[j].y - r[i].y) + r[i].x) inside = !inside;
  }
  return inside;
};
/** A height map: each roof stands `h` metres over flat ground. Later roofs win where they overlap. */
const heights = (roofs: { ring: P2[]; h: number }[]) => (x: number, y: number) => {
  let z = 0;
  for (const r of roofs) if (inRing({ x, y }, r.ring)) z = r.h;
  return z;
};

describe('a wall and the height drop across it', () => {
  it('finds the drop where the roof ends, and none along a wall with roof both sides', () => {
    // An 8 m by 6 m house whose roof carries on to the east (a party wall on that side).
    const ring = box(-4, -3, 4, 3);
    const walls = wallProfiles(ring, heights([{ ring: box(-4, -3, 12, 3), h: 6 }]));
    expect(walls).toHaveLength(4);
    const west = walls.find((w) => w.n.x < -0.9)!;
    const east = walls.find((w) => w.n.x > 0.9)!;
    expect(standing(west, 0)).toBeGreaterThan(0.8);
    expect(standing(west, 0)).toBeGreaterThan(standing(west, 0.2));
    expect(standing(west, 0)).toBeGreaterThan(standing(west, -0.2));
    expect(standing(west, 1.5)).toBe(0);
    expect(standing(west, -1.5)).toBe(0);
    for (let u = -2; u <= 2; u += 0.25) expect(standing(east, u)).toBe(0);
  });

  it('gives every wall an outward normal whichever way round the outline runs', () => {
    const z = heights([{ ring: box(-4, -3, 4, 3), h: 6 }]);
    for (const ring of [box(-4, -3, 4, 3), box(-4, -3, 4, 3).reverse()]) {
      for (const w of wallProfiles(ring, z)) expect(w.n.x * w.mid.x + w.n.y * w.mid.y).toBeGreaterThan(0);
    }
  });

  it('leaves out walls too short to say anything', () => {
    const ring: P2[] = [{ x: -4, y: -3 }, { x: 4, y: -3 }, { x: 4, y: 3 }, { x: 3, y: 3 }, { x: 3, y: 2.2 }, { x: -4, y: 2.2 }];
    const walls = wallProfiles(ring, heights([{ ring, h: 6 }]));
    expect(walls.map((w) => w.edge)).toEqual([0, 1, 4, 5]);
  });
});

describe('sliding an outline onto its building', () => {
  it('moves a detached house onto its roof when the two sit apart', () => {
    const ring = box(-4, -3, 4, 3);
    const fit = fitOutline(ring, heights([{ ring: box(-4, -3, 4, 3, 0, 0.9, -0.6), h: 6 }]));
    expect(fit.x).toBeCloseTo(0.9, 0);
    expect(fit.y).toBeCloseTo(-0.6, 0);
    expect(Math.hypot(fit.x - 0.9, fit.y + 0.6)).toBeLessThan(0.4);
    expect(fit.onDrop).toBe(4);
    expect(fit.after).toBeGreaterThan(fit.before);
  });

  it('does the same for a house standing at an angle to north', () => {
    const ring = box(-4, -3, 4, 3, 30);
    const fit = fitOutline(ring, heights([{ ring: box(-4, -3, 4, 3, 30, -0.7, 1.0), h: 6 }]));
    expect(Math.hypot(fit.x + 0.7, fit.y - 1.0)).toBeLessThan(0.4);
  });

  it('leaves a house alone when its roof simply oversails the walls all round', () => {
    const ring = box(-4, -3, 4, 3);
    const fit = fitOutline(ring, heights([{ ring: box(-4.45, -3.45, 4.45, 3.45), h: 6 }]));
    expect(fit.x).toBe(0);
    expect(fit.y).toBe(0);
    expect(fit.oversail[0]).toBeGreaterThan(0.3);
    expect(fit.oversail[1]).toBeGreaterThan(0.3);
  });

  it('finds deep eaves along one direction and a flush gable along the other without sliding', () => {
    const ring = box(-4, -3, 4, 3);
    // Eaves 0.6 m out to north and south, gables flush east and west.
    const fit = fitOutline(ring, heights([{ ring: box(-4, -3.6, 4, 3.6), h: 6 }]));
    expect(fit.x).toBe(0);
    expect(fit.y).toBe(0);
    const [along, across] = fit.oversail;
    expect(Math.max(along, across)).toBeGreaterThanOrEqual(0.5);
    expect(Math.min(along, across)).toBeLessThanOrEqual(0.15);
  });

  it('centres a house whose roof is wider than the outline instead of pushing it to one side', () => {
    const ring = box(-4, -3, 4, 3);
    // The roof stands 0.5 m out all round and sits 0.8 m east of the outline: the west drop is 0.3 m east of its wall, the east 1.3 m.
    const fit = fitOutline(ring, heights([{ ring: box(-4.5, -3.5, 4.5, 3.5, 0, 0.8, 0), h: 6 }]));
    expect(fit.x).toBeCloseTo(0.8, 0);
    expect(Math.abs(fit.x - 0.8)).toBeLessThan(0.25);
    expect(Math.abs(fit.y)).toBeLessThan(0.25);
  });

  it('never slides a mid-terrace house along its row', () => {
    // The row's roof runs on both ways along x; the outline is 1 m off along the row and 0.8 m off across it.
    const ring = box(-2.5, -4, 2.5, 4);
    const fit = fitOutline(ring, heights([{ ring: box(-30, -4, 30, 4, 0, 1.0, 0.8), h: 6 }]));
    expect(fit.x).toBe(0);
    expect(fit.y).toBeCloseTo(0.8, 0);
  });

  it('is not pulled along the row by a step in the roof well inside the house', () => {
    // A terrace house with its own low side part: the roof steps down 3 m at 2.5 m inside the south wall, and carries on next door.
    const ring = box(-4, -6, 4, 4);
    const z = heights([{ ring: box(-4, -30, 4, 30), h: 3 }, { ring: box(-4, -3.5, 4, 30), h: 6 }]);
    const fit = fitOutline(ring, z);
    expect(fit.x).toBe(0);
    expect(fit.y).toBe(0);
  });

  it("moves a semi along the pair by its one side wall, but no more than a metre or so", () => {
    // Our half is the west one: the roof carries on east over next door's half. Its eaves stand 0.3 m out.
    const ring = box(-6, -4, 0, 4);
    const roof = (dx: number, dy: number) => heights([{ ring: box(-6.3, -4.3, 6.3, 4.3, 0, dx, dy), h: 6 }]);
    const near = fitOutline(ring, roof(0.7, 0.5));
    expect(Math.hypot(near.x - 0.7, near.y - 0.5)).toBeLessThan(0.4);
    // Two metres along the pair is more than one wall may answer for: only the move across the pair is made.
    const far = fitOutline(ring, roof(2.0, 0.5));
    expect(far.x).toBe(0);
    expect(far.y).toBeCloseTo(0.5, 0);
  });

  it('does not slide where two walls of one side disagree', () => {
    // A semi's half with a rear wing: the main side wall's roof stands 1.2 m out, the wing's 0.3 m. No slide suits both.
    const ring: P2[] = [{ x: -6, y: -4 }, { x: 0, y: -4 }, { x: 0, y: 12 }, { x: -3, y: 12 }, { x: -3, y: 4 }, { x: -6, y: 4 }];
    const z = heights([{ ring: box(-7.2, -4.3, 8, 4.3), h: 6 }, { ring: box(-3.3, 4.3, 3, 12.3), h: 6 }]);
    const fit = fitOutline(ring, z);
    expect(Math.abs(fit.x)).toBeLessThan(0.05);
  });

  it('leaves a small difference alone', () => {
    const ring = box(-4, -3, 4, 3);
    const fit = fitOutline(ring, heights([{ ring: box(-4.3, -3.3, 4.3, 3.3, 0, 0.2, 0.15), h: 6 }]));
    expect(fit.x).toBe(0);
    expect(fit.y).toBe(0);
  });

  it('does not move on the word of one wall', () => {
    // Only the north wall has a drop near it (the roof runs on east, west and south).
    const ring = box(-4, -3, 4, 3);
    const fit = fitOutline(ring, heights([{ ring: box(-30, -30, 30, 3.9), h: 6 }]));
    expect(fit.x).toBe(0);
    expect(fit.y).toBe(0);
  });

  it('works for a bungalow, whose walls are half the height', () => {
    const ring = box(-5, -4, 5, 4);
    const fit = fitOutline(ring, heights([{ ring: box(-5.3, -4.3, 5.3, 4.3, 0, -0.9, 0.7), h: 2.6 }]));
    expect(Math.hypot(fit.x + 0.9, fit.y - 0.7)).toBeLessThan(0.4);
  });

  it('holds an L-shaped house by all its walls', () => {
    const ell = (dx: number, dy: number): P2[] => [{ x: -5, y: -4 }, { x: 5, y: -4 }, { x: 5, y: 1 }, { x: 0, y: 1 }, { x: 0, y: 6 }, { x: -5, y: 6 }].map((p) => ({ x: p.x + dx, y: p.y + dy }));
    const fit = fitOutline(ell(0, 0), heights([{ ring: ell(0.6, 0.9), h: 6 }]));
    expect(Math.hypot(fit.x - 0.6, fit.y - 0.9)).toBeLessThan(0.35);
    expect(fit.onDrop).toBe(6);
  });

  it('gives no slide, and does not throw, with nothing to go on', () => {
    expect(fitOutline([], () => 0)).toMatchObject({ x: 0, y: 0, walls: 0 });
    expect(fitOutline(box(-4, -3, 4, 3), () => NaN)).toMatchObject({ x: 0, y: 0 });
    expect(fitOutline(box(-4, -3, 4, 3), () => 5)).toMatchObject({ x: 0, y: 0, onDrop: 0 });
    expect(fitOutline(box(-0.5, -0.5, 0.5, 0.5), heights([{ ring: box(-0.5, -0.5, 0.5, 0.5), h: 6 }]))).toMatchObject({ x: 0, y: 0, walls: 0 });
  });

  it('never slides further than its limit, however far off the roof is', () => {
    const ring = box(-4, -3, 4, 3);
    const fit = fitOutline(ring, heights([{ ring: box(-4, -3, 4, 3, 0, 5, 0), h: 6 }]));
    expect(Math.hypot(fit.x, fit.y)).toBeLessThanOrEqual(2.4 + 1e-9);
  });
});
