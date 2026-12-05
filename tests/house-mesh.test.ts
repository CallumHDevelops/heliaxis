import { describe, expect, it } from 'vitest';
import { buildHouse, clearOf, doorWall, inLineWith, openings, pointIn, ringArea, ringDist, unionRing, wallClear } from '@/lib/estimator/house-mesh';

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
  it('the narrow front of a terraced house, in two parts beside each other, has its windows and its door', () => {
    // 2.6 m beside a bay 2 m wide: before, a wall under 2.2 m had no window and one under 2.4 m no door.
    const bay = openings(2, 6.3, false);
    expect(bay.map((x) => x.kind)).toEqual(['window', 'window']);
    for (const x of bay) expect(x.t - x.w / 2).toBeGreaterThan(0.25);
    const beside = openings(2.3, 5.2, true);
    expect(beside.filter((x) => x.kind === 'door')).toHaveLength(1);
    expect(beside.filter((x) => x.kind === 'window').map((x) => x.h)).toEqual([4.05]);
    // A strip of wall narrower than an opening and its reveals stays plain.
    expect(openings(1.6, 5.2, true)).toHaveLength(0);
  });
  it('the door goes on the longest wall that has room for one', () => {
    type W = { len: number; clear: number };
    const pick = (ws: W[]) => doorWall(ws, (w) => w.len, (w) => w.clear);
    const [long, low, short] = [{ len: 6, clear: 5 }, { len: 6.5, clear: 1.8 }, { len: 3, clear: 5 }];
    expect(pick([short, long])).toBe(long);
    // The longest is under a roof too low to stand a door in: the next one has it.
    expect(pick([low, short])).toBe(short);
    expect(pick([low, short, long])).toBe(long);
    // No wall with room: no door, as before.
    expect(pick([low, { len: 1.2, clear: 5 }])).toBeUndefined();
    expect(pick([])).toBeUndefined();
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

describe('a plane is only roof near where it was measured', () => {
  // A main roof with its ridge east-west at y = 0, 8.3 m up: the back slope (43°) runs down to 3.5 m, where a shallower lean-to
  // (26°) carries on to the back wall; the front slope (39°) has a gable wing on it, 4.4 m wide, its ridge north-south at x = 2.2
  // and 7.35 m up, running back into the front slope. Far apart as they are, the lean-to's slope carried on runs through the
  // wing's ridge, and the wing's west side carried on runs through the lean-to.
  const R = 8.3;
  const tA = Math.tan((43 * Math.PI) / 180);
  const tF = Math.tan((39 * Math.PI) / 180);
  const tH = Math.tan((26 * Math.PI) / 180);
  const tW = 2.35 / 2.2;
  const yN = (R - 5) / tF; // the front wall
  const yF = -(R - 3.5) / tA; // where the back slope meets the lean-to
  const yB = yF - 3; // the back wall
  const yM = (R - 7.35) / tF; // where the wing's ridge runs into the front slope
  const A = { a: 0, b: tA, c: R };
  const F = { a: 0, b: -tF, c: R };
  const H = { a: 0, b: tH, c: 3.5 - tH * yF };
  const J = { a: -tW, b: 0, c: 7.35 + 2.2 * tW };
  const K = { a: tW, b: 0, c: 7.35 - 2.2 * tW };
  const z = (p: { a: number; b: number; c: number }, x: number, y: number) => p.a * x + p.b * y + p.c;
  const outline = [{ x: -4, y: yB }, { x: 5, y: yB }, { x: 5, y: yN }, { x: 4.4, y: yN }, { x: 4.4, y: yN + 3 }, { x: 0, y: yN + 3 }, { x: 0, y: yN }, { x: -4, y: yN }];
  // As measured: each plane kept about 0.3 m inside its edges, the front slope without the part the wing's roof covers, and the
  // lean-to only from x = -2 (its west end under a tree, say).
  const planes = [
    { outer: [{ x: -3.7, y: yF + 0.3 }, { x: 4.7, y: yF + 0.3 }, { x: 4.7, y: -0.3 }, { x: -3.7, y: -0.3 }], plane: A },
    { outer: [{ x: -3.7, y: 0.3 }, { x: 4.7, y: 0.3 }, { x: 4.7, y: yN - 0.3 }, { x: 4.55, y: yN - 0.3 }, { x: 2.2, y: 0.8 }, { x: -0.15, y: yN - 0.3 }, { x: -3.7, y: yN - 0.3 }], plane: F },
    { outer: [{ x: 2.5, y: 1.95 }, { x: 4.1, y: 4.06 }, { x: 4.1, y: yN + 2.7 }, { x: 2.5, y: yN + 2.7 }], plane: J },
    { outer: [{ x: 0.3, y: 4.06 }, { x: 1.9, y: 1.95 }, { x: 1.9, y: yN + 2.7 }, { x: 0.3, y: yN + 2.7 }], plane: K },
    { outer: [{ x: -2, y: yB + 0.3 }, { x: 4.7, y: yB + 0.3 }, { x: 4.7, y: yF - 0.3 }, { x: -2, y: yF - 0.3 }], plane: H },
  ];
  const h = buildHouse(outline, planes);

  it('the lean-to keeps its own slope all along, with no trough where the wing’s side would cut in', () => {
    for (const [x, y] of [[-3.5, -6], [-3, -7], [-2.5, -7.8], [0, -6.5], [3, -7]]) expect(h.heightAt({ x, y })).toBeCloseTo(z(H, x, y), 5);
  });

  it('the wing’s ridge runs level from the front until it meets the front slope, where its two valleys meet', () => {
    for (const y of [yN + 2.5, yN + 1, 3, 2, 1.4]) expect(h.heightAt({ x: 2.2, y })).toBeCloseTo(7.35, 5);
    const near = (p: { x: number; y: number }, x: number, y: number) => Math.hypot(p.x - x, p.y - y) < 0.05;
    const ridge = h.seams.find((s) => s.kind === 'ridge' && Math.abs(s.a.x - 2.2) < 0.05 && Math.abs(s.b.x - 2.2) < 0.05);
    expect(ridge).toBeDefined();
    expect(Math.min(ridge!.a.y, ridge!.b.y)).toBeCloseTo(yM, 2);
    expect(Math.max(ridge!.a.y, ridge!.b.y)).toBeCloseTo(yN + 3, 2);
    expect(h.seams.filter((s) => s.kind === 'valley' && (near(s.a, 2.2, yM) || near(s.b, 2.2, yM)))).toHaveLength(2);
  });

  it('every point of the roof is the height of a plane measured within 2.5 m of it', () => {
    const d = (p: { x: number; y: number }, r: { x: number; y: number }[]) => {
      if (pointIn(p, r)) return 0;
      let best = Infinity;
      for (let k = 0; k < r.length; k++) {
        const a = r[k];
        const b = r[(k + 1) % r.length];
        const t = Math.max(0, Math.min(1, ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / ((b.x - a.x) ** 2 + (b.y - a.y) ** 2)));
        best = Math.min(best, Math.hypot(p.x - a.x - t * (b.x - a.x), p.y - a.y - t * (b.y - a.y)));
      }
      return best;
    };
    let far = 0;
    for (let x = -3.9; x < 5; x += 0.25) {
      for (let y = yB + 0.1; y < yN + 3; y += 0.25) {
        const p = { x, y };
        if (!pointIn(p, outline)) continue;
        const top = h.heightAt(p);
        if (!planes.some((q) => Math.abs(z(q.plane, x, y) - top) < 0.01 && d(p, q.outer) <= 2.5)) far++;
      }
    }
    expect(far).toBe(0);
  });
});

describe('the outline drawn out under a dormer built out over the wall', () => {
  const rect = (x0: number, y0: number, x1: number, y1: number) => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
  const has = (r: { x: number; y: number }[], x: number, y: number) => r.some((q) => Math.hypot(q.x - x, q.y - y) < 1e-9);

  it('takes in the part standing past a wall, and only that', () => {
    const u = unionRing(outline, rect(-1, -4.2, 1, -2.5))!;
    expect(u).toHaveLength(8);
    expect(ringArea(u)).toBeCloseTo(70 + 2 * 0.7, 9);
    for (const [x, y] of [[-1, -4.2], [1, -4.2], [-1, -3.5], [1, -3.5], [-5, -3.5], [5, 3.5]]) expect(has(u, x, y)).toBe(true);
    expect(pointIn({ x: 0, y: -4 }, u)).toBe(true);
    expect(pointIn({ x: 1.5, y: -4 }, u)).toBe(false);
  });

  it('fills in an inside corner where the piece stands over it, either way round', () => {
    const L = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 4 }, { x: 5, y: 4 }, { x: 5, y: 8 }, { x: 0, y: 8 }];
    for (const ring of [L, [...L].reverse()]) {
      const u = unionRing(ring, rect(4, 3.3, 6.5, 5))!;
      expect(ringArea(u)).toBeCloseTo(60 + 1.5, 9);
      expect(u).toHaveLength(8);
      expect(has(u, 5, 4)).toBe(false);
      for (const [x, y] of [[6.5, 4], [6.5, 5], [5, 5]]) expect(has(u, x, y)).toBe(true);
    }
  });

  it('leaves the outline as it is round a piece inside it, and adds nothing it does not touch', () => {
    expect(unionRing(outline, rect(-1, -2, 1, -1))).toEqual(outline);
    expect(unionRing(outline, rect(6, -1, 7, 1))).toBeNull();
  });
});


describe('eaves: the roof standing out past the walls', () => {
  it('covers the outline and the overhang all round, carrying on down at its own pitch; the walls stay on the outline', () => {
    const h = buildHouse(outline, [south, north], { eaves: 0.3 });
    expect(area(h.roof[0]) + area(h.roof[1])).toBeCloseTo(10.6 * 7.6, 2);
    expect(h.heightAt({ x: 0, y: -3.5 })).toBeCloseTo(5, 5);
    expect(h.heightAt({ x: 0, y: -3.75 })).toBeCloseTo(5 - 0.25 * t, 5);
    // The walls: on the outline, up to the roof over them.
    expect(h.walls).toHaveLength(4);
    for (const w of h.walls) expect(outline.some((p) => Math.hypot(p.x - w.a.x, p.y - w.a.y) < 1e-9)).toBe(true);
    const front = h.walls.find((w) => Math.abs(w.a.y + 3.5) < 1e-9 && Math.abs(w.b.y + 3.5) < 1e-9)!;
    for (const p of front.tops) expect(p.h).toBeCloseTo(5, 5);
    // The roof's edge: 0.3 m out from each wall, lower along the eaves by its fall over the overhang, up to the ridge at the verge.
    expect(h.edge).toHaveLength(4);
    const eavesEdge = h.edge!.find((e) => Math.abs(e.a.y + 3.8) < 1e-9 && Math.abs(e.b.y + 3.8) < 1e-9)!;
    for (const p of eavesEdge.tops) expect(p.h).toBeCloseTo(5 - 0.3 * t, 5);
    const verge = h.edge!.find((e) => Math.abs(e.a.x - 5.3) < 1e-9 && Math.abs(e.b.x - 5.3) < 1e-9)!;
    expect(Math.max(...verge.tops.map((p) => p.h))).toBeCloseTo(ridge, 5);
    expect(Math.min(...verge.tops.map((p) => p.h))).toBeCloseTo(5 - 0.3 * t, 5);
    // The ridge runs out to the verges.
    const top = h.seams.filter((s) => s.kind === 'ridge');
    expect(top.reduce((s, l) => s + Math.hypot(l.b.x - l.a.x, l.b.y - l.a.y), 0)).toBeCloseTo(10.6, 3);
  });
  it('none along an edge given none (a party wall), whichever way round the outline is given', () => {
    // Eaves at the front and back only: the roof stops at the two gable walls.
    const h = buildHouse(outline, [south, north], { eaves: [0.3, 0, 0.3, 0] });
    expect(area(h.roof[0]) + area(h.roof[1])).toBeCloseTo(10 * 7.6, 2);
    // At the back only, the outline given clockwise (from the north-west corner: north, east, south, west walls).
    const cw = [{ x: -5, y: 3.5 }, { x: 5, y: 3.5 }, { x: 5, y: -3.5 }, { x: -5, y: -3.5 }];
    const back = buildHouse(cw, [south, north], { eaves: [0.3, 0, 0, 0] });
    expect(area(back.roof[0])).toBeCloseTo(35, 2);
    expect(area(back.roof[1])).toBeCloseTo(10 * 3.8, 2);
    // At the east gable only.
    const side = buildHouse(cw, [south, north], { eaves: [0, 0.3, 0, 0] });
    expect(area(side.roof[0]) + area(side.roof[1])).toBeCloseTo(10.3 * 7, 2);
    expect(side.heightAt({ x: 5.2, y: 0 })).toBeCloseTo(ridge, 5);
  });
  it('a roof given no eaves stops at the walls and has no edge of its own', () => {
    expect(buildHouse(outline, [south, north]).edge).toBeUndefined();
    expect(buildHouse(outline, [south, north], { eaves: 0 }).edge).toBeUndefined();
    expect(buildHouse(outline, [south, north], { eaves: [0, 0, 0, 0] }).edge).toBeUndefined();
  });
  it('a hipped roof with eaves: the hips run on to the corners of the roof', () => {
    const hipE = { outer: [{ x: 5, y: -2.7 }, { x: 5, y: 2.7 }, { x: 2.2, y: 0 }], plane: { a: -t, b: 0, c: 5 + 5 * t } };
    const hipW = { outer: [{ x: -5, y: 2.7 }, { x: -5, y: -2.7 }, { x: -2.2, y: 0 }], plane: { a: t, b: 0, c: 5 + 5 * t } };
    const h = buildHouse(outline, [south, north, hipE, hipW], { eaves: 0.3 });
    const hips = h.seams.filter((s) => s.kind === 'hip');
    expect(hips).toHaveLength(4);
    for (const s of hips) expect(Math.hypot(s.b.x - s.a.x, s.b.y - s.a.y)).toBeCloseTo(Math.hypot(3.8, 3.8), 3);
    // Level eaves all round, 0.3 m out and lower by the fall over the overhang.
    for (const e of h.edge!) for (const p of e.tops) expect(p.h).toBeCloseTo(5 - 0.3 * t, 4);
  });
});

describe('one slope found as two planes', () => {
  it('given one equation, they are one roof with no wall and no line between them', () => {
    const left = { outer: [{ x: -4.8, y: -3.5 }, { x: -0.2, y: -3.5 }, { x: -0.2, y: -0.5 }, { x: -4.8, y: -0.5 }], plane: { ...south.plane } };
    const right = { outer: [{ x: 0.2, y: -3.5 }, { x: 4.8, y: -3.5 }, { x: 4.8, y: -0.5 }, { x: 0.2, y: -0.5 }], plane: { ...south.plane } };
    const h = buildHouse(outline, [left, right, north]);
    expect(h.steps).toHaveLength(0);
    expect(area(h.roof[0]) + area(h.roof[1])).toBeCloseTo(35, 3);
    expect(area(h.roof[2])).toBeCloseTo(35, 3);
    for (const x of [-4, -0.1, 0, 0.1, 4]) expect(h.heightAt({ x, y: -2 })).toBeCloseTo(ridge - 2 * t, 5);
    // The only line is the ridge, from end to end.
    expect(h.seams.every((s) => s.kind === 'ridge')).toBe(true);
    expect(h.seams.reduce((s, l) => s + Math.hypot(l.b.x - l.a.x, l.b.y - l.a.y), 0)).toBeCloseTo(10, 3);
  });
});

describe('a slope that runs on past a hip, over a lower part built on at that end', () => {
  // The house hipped at its east end, with a gabled part built on there (x 5 to 8, y -0.5 to 3.5, its ridge at y = 1.5 and 2 m lower).
  // The north slope is one plane from end to end: it runs on east over the part built on, so the hip slope stays above it over
  // most of its patch (all of the house) but not over all of it (the part built on).
  const walls = [{ x: -5, y: -3.5 }, { x: 5, y: -3.5 }, { x: 5, y: -0.5 }, { x: 8, y: -0.5 }, { x: 8, y: 3.5 }, { x: -5, y: 3.5 }];
  const front = { outer: [{ x: -4.8, y: -3.5 }, { x: 4.9, y: -3.4 }, { x: 2.0, y: -0.4 }, { x: -4.9, y: -0.5 }], plane: south.plane };
  const back = { outer: [{ x: -4.9, y: 0.4 }, { x: 2.0, y: 0.5 }, { x: 4.9, y: 3.4 }, { x: 5.1, y: 1.6 }, { x: 7.9, y: 1.6 }, { x: 7.9, y: 3.5 }, { x: -4.7, y: 3.4 }], plane: north.plane };
  const hip = { outer: [{ x: 4.9, y: -2.7 }, { x: 4.9, y: 2.7 }, { x: 2.3, y: 0 }], plane: { a: -t, b: 0, c: 5 + 5 * t } };
  const part = { outer: [{ x: 5.1, y: -0.4 }, { x: 7.9, y: -0.4 }, { x: 7.9, y: 1.4 }, { x: 5.1, y: 1.4 }], plane: { a: 0, b: t, c: 5 + 0.5 * t } };
  const h = buildHouse(walls, [front, back, hip, part]);
  it('is one roof with the hip slope: no slope is carried on past its ridge to stand on a wall', () => {
    expect(h.steps).toHaveLength(0);
    // Each slope where it was measured: the front and back either side of the ridge, the hip end, and the part built on.
    for (const x of [-2, 0]) {
      expect(h.heightAt({ x, y: -0.3 })).toBeCloseTo(ridge - 0.3 * t, 5);
      expect(h.heightAt({ x, y: 0.3 })).toBeCloseTo(ridge - 0.3 * t, 5);
    }
    expect(h.heightAt({ x: 4.5, y: -1 })).toBeCloseTo(5 + 0.5 * t, 5);
    expect(h.heightAt({ x: 6.5, y: 0.5 })).toBeCloseTo(5 + t, 5);
    // North of the lower ridge the back slope runs on, over the corner of the house and over the part built on.
    for (const x of [4.6, 6.5]) expect(h.heightAt({ x, y: 3 })).toBeCloseTo(5 + 0.5 * t, 5);
  });
  it('the lines are the ones such a roof has: the ridge, the two hips, the lower ridge run back to the hip, and the valley', () => {
    const lines = (kind: string) => h.seams.filter((s) => s.kind === kind).map((s) => [s.a, s.b].sort((p, q) => p.x - q.x));
    const at = (p: { x: number; y: number }, x: number, y: number) => expect(Math.hypot(p.x - x, p.y - y)).toBeLessThan(1e-3);
    expect(h.seams).toHaveLength(5);
    const [main, lower] = lines('ridge').sort((p, q) => p[0].x - q[0].x);
    at(main[0], -5, 0);
    at(main[1], 1.5, 0);
    at(lower[0], 3, 1.5);
    at(lower[1], 8, 1.5);
    const [short, long] = lines('hip').sort((p, q) => p[1].x - q[1].x);
    at(short[0], 1.5, 0);
    at(short[1], 3, 1.5);
    at(long[0], 1.5, 0);
    at(long[1], 5, -3.5);
    const [valley] = lines('valley');
    at(valley[0], 3, 1.5);
    at(valley[1], 5, -0.5);
  });
});

describe('the wall between a roof and a lower one', () => {
  // The house above with a lean-to behind its west half (x -5 to 0, y 3.5 to 6.5), falling north from 3.4 m at the house wall.
  const big = [{ x: -5, y: -3.5 }, { x: 5, y: -3.5 }, { x: 5, y: 3.5 }, { x: 0, y: 3.5 }, { x: 0, y: 6.5 }, { x: -5, y: 6.5 }];
  const lean = (from: number) => ({ outer: [{ x: -4.9, y: from }, { x: -0.1, y: from }, { x: -0.1, y: 6.4 }, { x: -4.9, y: 6.4 }], plane: { a: 0, b: -0.3, c: 3.4 + 0.3 * 3.5 } });
  const stepsOf = (h: ReturnType<typeof buildHouse>) => {
    const out: { x0: number; x1: number; y0: number; y1: number }[] = [];
    for (let q = 0; q < h.steps.length; q += 12) out.push({ x0: h.steps[q], y0: h.steps[q + 1], x1: h.steps[q + 3], y1: h.steps[q + 4] });
    return out;
  };
  it('stands on the line of the house wall, though the upper roof was measured out past it (its eaves overhang the lower roof)', () => {
    // The main back slope's patch runs on 0.4 m past the wall; the lean-to's begins 0.7 m out from it.
    const backOver = { outer: [{ x: -4.9, y: 0.4 }, { x: 4.8, y: 0.5 }, { x: 4.9, y: 3.5 }, { x: 0, y: 3.5 }, { x: 0, y: 3.9 }, { x: -4.7, y: 3.9 }], plane: north.plane };
    const h = buildHouse(big, [south, backOver, lean(4.2)]);
    const st = stepsOf(h);
    expect(st.length).toBeGreaterThan(0);
    // Every step wall is on the back wall of the house, carried on (y = 3.5): none out on the lean-to, none along its side.
    for (const s of st) {
      expect(s.y0).toBeCloseTo(3.5, 6);
      expect(s.y1).toBeCloseTo(3.5, 6);
    }
    expect(Math.min(...st.map((s) => Math.min(s.x0, s.x1)))).toBeCloseTo(-5, 6);
    expect(Math.max(...st.map((s) => Math.max(s.x0, s.x1)))).toBeCloseTo(0, 6);
    // The lean-to keeps its own height right up to the wall.
    expect(h.heightAt({ x: -2.5, y: 3.6 })).toBeCloseTo(3.4 - 0.3 * 0.1, 5);
  });
  it('is not pulled onto the line of a wall at the far end of the house', () => {
    // A porch roof on the front, its east end 0.4 m short of the line of the lean-to's side wall (x = 0) at the back of the house.
    const withPorch = [{ x: -5, y: -4.7 }, { x: 5, y: -4.7 }, ...big.slice(2)];
    const front = { outer: [{ x: -4.9, y: -3.4 }, { x: 4.9, y: -3.4 }, { x: 4.9, y: -0.5 }, { x: -4.9, y: -0.5 }], plane: south.plane };
    const porch = { outer: [{ x: -4.9, y: -4.6 }, { x: -0.5, y: -4.6 }, { x: -0.5, y: -3.7 }, { x: -4.9, y: -3.7 }], plane: { a: 0, b: 0.5, c: 2.4 + 0.5 * 4.7 } };
    const rest = { outer: [{ x: -0.3, y: -4.6 }, { x: 4.9, y: -4.6 }, { x: 4.9, y: -3.7 }, { x: -0.3, y: -3.7 }], plane: { a: 0, b: 0, c: 3.3 } };
    const h = buildHouse(withPorch, [front, north, lean(3.6), porch, rest]);
    // The step between the porch and the flat roof beside it is where they were measured (about x = -0.4), not on x = 0.
    const across = stepsOf(h).filter((s) => Math.abs(s.x0 - s.x1) < 1e-6 && s.y0 < -3.6 && s.y1 < -3.6);
    expect(across.length).toBeGreaterThan(0);
    for (const s of across) expect(Math.abs(s.x0 + 0.4)).toBeLessThan(0.11);
  });
});

describe('the eaves of a lower roof', () => {
  const stepsOf = (h: ReturnType<typeof buildHouse>) => {
    const out: { x0: number; x1: number; y0: number; y1: number }[] = [];
    for (let q = 0; q < h.steps.length; q += 12) out.push({ x0: h.steps[q], y0: h.steps[q + 1], x1: h.steps[q + 3], y1: h.steps[q + 4] });
    return out;
  };
  // A gabled house (x -4 to 4, y -3.5 to 3.5, ridge running north-south) with a flat-roofed part 2.6 m high against its south gable.
  // The part's east wall stands `back` m in from the house's (like the side part of 12 Anthony Drive): an inside corner at (4 - back, -3.5).
  const gabled = (back: number) => {
    const walls = [{ x: -4, y: -6.5 }, { x: 4 - back, y: -6.5 }, { x: 4 - back, y: -3.5 }, { x: 4, y: -3.5 }, { x: 4, y: 3.5 }, { x: -4, y: 3.5 }];
    const west = { outer: [{ x: -3.9, y: -3.4 }, { x: -0.3, y: -3.4 }, { x: -0.3, y: 3.4 }, { x: -3.9, y: 3.4 }], plane: { a: t, b: 0, c: 5 + 4 * t } };
    const east = { outer: [{ x: 0.3, y: -3.4 }, { x: 3.9, y: -3.4 }, { x: 3.9, y: 3.4 }, { x: 0.3, y: 3.4 }], plane: { a: -t, b: 0, c: 5 + 4 * t } };
    const flat = { outer: [{ x: -3.9, y: -6.4 }, { x: 3.9 - back, y: -6.4 }, { x: 3.9 - back, y: -3.7 }, { x: -3.9, y: -3.7 }], plane: { a: 0, b: 0, c: 2.6 } };
    return buildHouse(walls, [west, east, flat], { eaves: 0.22 });
  };
  it('is that roof’s own edge all round, not a strip of the house’s roof standing on the lower part’s wall', () => {
    for (const back of [0.6, 1, 2]) {
      const h = gabled(back);
      // Out past the part's east wall, its south wall and its west wall: its own flat roof, at 2.6 m.
      for (const y of [-6.6, -6, -5, -4, -3.8]) expect(h.heightAt({ x: 4 - back + 0.1, y })).toBeCloseTo(2.6, 5);
      expect(h.heightAt({ x: 0, y: -6.6 })).toBeCloseTo(2.6, 5);
      expect(h.heightAt({ x: -4.1, y: -5 })).toBeCloseTo(2.6, 5);
      // The only wall above the flat roof is the house's gable wall (y = -3.5), as far as the flat roof goes.
      const st = stepsOf(h);
      expect(st.length).toBeGreaterThan(0);
      for (const s of st) {
        expect(s.y0).toBeCloseTo(-3.5, 6);
        expect(s.y1).toBeCloseTo(-3.5, 6);
      }
      expect(Math.min(...st.map((s) => Math.min(s.x0, s.x1)))).toBeCloseTo(-4, 6);
      expect(Math.max(...st.map((s) => Math.max(s.x0, s.x1)))).toBeCloseTo(4 - back, 6);
    }
  });
  it('at the inside corner where the lower part’s wall meets the house’s, the house’s roof runs on over the corner', () => {
    // The verge of the gable stands out over the corner, above the flat roof's eaves: from above it is the roof seen there.
    const h = gabled(1);
    expect(h.heightAt({ x: 3.1, y: -3.6 })).toBeCloseTo(5 + 0.9 * t, 5);
    expect(h.heightAt({ x: 3.5, y: -3.6 })).toBeCloseTo(5 + 0.5 * t, 5);
    // The same where a lean-to's side wall meets the back wall of the house: the house's eaves run on over the corner.
    const big = [{ x: -5, y: -3.5 }, { x: 5, y: -3.5 }, { x: 5, y: 3.5 }, { x: 0, y: 3.5 }, { x: 0, y: 6.5 }, { x: -5, y: 6.5 }];
    const lean = { outer: [{ x: -4.9, y: 3.6 }, { x: -0.1, y: 3.6 }, { x: -0.1, y: 6.4 }, { x: -4.9, y: 6.4 }], plane: { a: 0, b: -0.3, c: 3.4 + 0.3 * 3.5 } };
    const l = buildHouse(big, [south, north, lean], { eaves: 0.22 });
    expect(l.heightAt({ x: 0.1, y: 3.6 })).toBeCloseTo(5 - 0.1 * t, 5);
    expect(l.heightAt({ x: 0.1, y: 3.8 })).toBeCloseTo(3.4 - 0.3 * 0.3, 5);
  });
  it('no wall stands out past the walls: where the house’s eaves end over a lean-to’s, there is only the roof’s edge', () => {
    // The lean-to behind the west half of the house, flush with its west wall: the two roofs' eaves meet along that wall at y = 3.5.
    const big = [{ x: -5, y: -3.5 }, { x: 5, y: -3.5 }, { x: 5, y: 3.5 }, { x: 0, y: 3.5 }, { x: 0, y: 6.5 }, { x: -5, y: 6.5 }];
    const lean = { outer: [{ x: -4.9, y: 3.6 }, { x: -0.1, y: 3.6 }, { x: -0.1, y: 6.4 }, { x: -4.9, y: 6.4 }], plane: { a: 0, b: -0.3, c: 3.4 + 0.3 * 3.5 } };
    const h = buildHouse(big, [south, north, lean], { eaves: 0.22 });
    // Each roof's eaves at its own height, either side of the line.
    expect(h.heightAt({ x: -5.1, y: 3.4 })).toBeCloseTo(5 + 0.1 * t, 5);
    expect(h.heightAt({ x: -5.1, y: 3.6 })).toBeCloseTo(3.4 - 0.3 * 0.1, 5);
    // The step wall is the back wall of the house between its west wall and the lean-to's east wall, and no more.
    const st = stepsOf(h);
    expect(st.length).toBeGreaterThan(0);
    for (const s of st) {
      expect(s.y0).toBeCloseTo(3.5, 6);
      expect(s.y1).toBeCloseTo(3.5, 6);
    }
    expect(Math.min(...st.map((s) => Math.min(s.x0, s.x1)))).toBeCloseTo(-5, 6);
    expect(Math.max(...st.map((s) => Math.max(s.x0, s.x1)))).toBeCloseTo(0, 6);
  });
});

describe('a low roof found from the heights', () => {
  // The house above with a single-storey part behind its west half (x -5 to 0, y 3.5 to 6.5). A flat roof was found from the heights
  // over the west 2.5 m of it only.
  const big = [{ x: -5, y: -3.5 }, { x: 5, y: -3.5 }, { x: 5, y: 3.5 }, { x: 0, y: 3.5 }, { x: 0, y: 6.5 }, { x: -5, y: 6.5 }];
  const found = [{ x: -5, y: 3.5 }, { x: -2.5, y: 3.5 }, { x: -2.5, y: 6.5 }, { x: -5, y: 6.5 }];
  it('is drawn only where it was found, not carried on over what lies beside it', () => {
    const h = buildHouse(big, [south, north, { outer: found, plane: { a: 0, b: 0, c: 2.6 }, bounded: true }]);
    expect(h.heightAt({ x: -4, y: 5 })).toBeCloseTo(2.6, 5);
    // Half a metre beside it nothing low was found: the house's back slope carries on there.
    expect(h.heightAt({ x: -2, y: 6 })).toBeCloseTo(ridge - 6 * t, 5);
    expect(h.heightAt({ x: -1, y: 5 })).toBeCloseTo(ridge - 5 * t, 5);
  });
  it('a measured roof, though, is carried on to what lies nearest it', () => {
    const h = buildHouse(big, [south, north, { outer: found, plane: { a: 0, b: 0, c: 2.6 } }]);
    expect(h.heightAt({ x: -2, y: 6 })).toBeCloseTo(2.6, 5);
  });
});

describe('the strips between a lower roof and the next', () => {
  // A detached house as it was measured: the main roof to the west (ridge east-west), and down its east side a wing with its own
  // gabled roof, a porch roof at the wing's south end and a low flat roof at its north end. The patches are ragged and stop short
  // of each other, and the roof has eaves, as the page draws it.
  const P = (v: number[][]) => v.map(([x, y]) => ({ x, y }));
  const ring = P([[-7.89, -5.66], [3.59, -5.66], [3.59, 5.44], [-1.67, 5.44], [-1.67, 3.86], [-7.89, 3.86]]);
  const mainBack = { outer: P([[-1.23, -1.01], [-1.21, 2.52], [-0.37, 2.51], [-0.52, 2.1], [0.04, 1.9], [0.84, 3.52], [0.46, 3.66], [0.12, 2.72], [-0.44, 2.92], [-0.72, 3.81], [-4.77, 3.84], [-5.61, 4.14], [-5.62, 3.06], [-6.75, 3.69], [-6.35, 4.08], [-7.47, 4.08], [-8.09, 2.9], [-8.12, -0.98]]), plane: { a: 0, b: -0.7493, c: 8.7812 } };
  const mainFront = { outer: P([[-1.41, -5.95], [-1.39, -2.69], [-1.63, -2.18], [-1.17, -1.01], [-8.07, -0.98], [-7.81, -0.98], [-8.13, -2.96], [-8.15, -5.92]]), plane: { a: 0, b: 0.7261, c: 10.2462 } };
  const wingBack = { outer: P([[-0.5, -0.23], [3.74, -0.25], [3.75, 1.63], [3.08, 2.08], [2.49, 1.02], [1.07, 2.38], [0.55, 2.14], [0.22, 1.2], [-0.85, 1.79], [-1.2, -0.23]]), plane: { a: 0, b: -0.6875, c: 7.173 } };
  const wingFront = { outer: P([[3.84, -3.92], [3.85, -0.25], [-0.84, -0.23], [-0.85, -1.57], [0.13, -1.58], [0.77, -2.62], [1.4, -2.62], [1.99, -1.56], [2.55, -1.77], [3.53, -3.18], [3.33, -3.74]]), plane: { a: 0, b: 0.7527, c: 7.5171 } };
  const porch = { outer: P([[1.07, -5.73], [3.48, -5.7], [3.45, -4], [3.12, -4.43], [1.05, -4.46]]), plane: { a: 0, b: 0.9377, c: 8.799 } };
  const flat = { outer: P([[-2.27, 3.9], [3.73, 3.9], [3.73, 5.5], [-2.27, 5.5]]), plane: { a: 0, b: 0, c: 3.933 }, bounded: true };
  const h = buildHouse(ring, [mainBack, mainFront, wingBack, wingFront, porch, flat], { eaves: ring.map(() => 0.22) });
  const at = (r: { plane: { a: number; b: number; c: number } }, x: number, y: number) => r.plane.a * x + r.plane.b * y + r.plane.c;
  it('no fin of the main roof stands between the porch roof and the wing’s roof', () => {
    // The porch roof's rectangle ends 0.4 m short of the wing's. The main roof's front slope, carried on there, would stand 2 m over both.
    for (const x of [0.5, 1, 2, 3]) {
      const y = -3.68;
      expect(at(mainFront, x, y) - Math.max(at(porch, x, y), at(wingFront, x, y))).toBeGreaterThan(2);
      const top = h.heightAt({ x, y });
      expect(Math.min(Math.abs(top - at(porch, x, y)), Math.abs(top - at(wingFront, x, y)))).toBeLessThan(0.01);
    }
  });
  it('the main roof stays where it was measured, and the lower roofs where they were', () => {
    expect(h.heightAt({ x: -4, y: 1 })).toBeCloseTo(at(mainBack, -4, 1), 5);
    expect(h.heightAt({ x: -4, y: -3 })).toBeCloseTo(at(mainFront, -4, -3), 5);
    expect(h.heightAt({ x: -0.5, y: 2.4 })).toBeCloseTo(at(mainBack, -0.5, 2.4), 5);
    expect(h.heightAt({ x: 2, y: -4.8 })).toBeCloseTo(at(porch, 2, -4.8), 5);
    expect(h.heightAt({ x: 2, y: -2 })).toBeCloseTo(at(wingFront, 2, -2), 5);
    expect(h.heightAt({ x: 1, y: 4.6 })).toBeCloseTo(3.933, 5);
  });
  it('the low flat roof is not carried on over the end of the wing’s roof', () => {
    // Between the wing's roof and the flat roof nothing low was found: it is not the flat roof's, though that is the nearest patch.
    expect(h.heightAt({ x: 2, y: 3.4 })).toBeGreaterThan(3.933 + 0.5);
  });
});

describe('next door’s footprint, cut clear of ours', () => {
  const R = (x0: number, y0: number, x1: number, y1: number) => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
  const ours = R(-4, -3.5, 4, 3.5);
  /** The share of a ring's area that lies inside ours, by sampling. */
  const lap = (r: { x: number; y: number }[]) => {
    let hit = 0;
    for (let x = -3.95; x < 4; x += 0.1) for (let y = -3.45; y < 3.5; y += 0.1) if (pointIn({ x, y }, r) && ringDist({ x, y }, ours) > 0.03) hit++;
    return hit * 0.01;
  };
  it('leaves alone a footprint that only shares our wall', () => {
    const theirs = R(4, -3.5, 12, 3.5);
    expect(clearOf(theirs, ours)).toBe(theirs);
    const apart = R(6, -3.5, 12, 3.5);
    expect(clearOf(apart, ours)).toBe(apart);
  });
  it('takes off a corner that stands inside our walls', () => {
    // Traced half a metre into our house along the party wall, and a metre in at one corner.
    const theirs = [{ x: 3.5, y: -3.5 }, { x: 12, y: -3.5 }, { x: 12, y: 3.5 }, { x: 3, y: 3.5 }, { x: 3, y: 1 }, { x: 3.5, y: 1 }];
    expect(lap(theirs)).toBeGreaterThan(4);
    const out = clearOf(theirs, ours)!;
    expect(lap(out)).toBeLessThan(0.05);
    // What is left is their house beside our wall, all of it.
    expect(Math.abs(ringArea(out))).toBeCloseTo(8 * 7, 0);
    for (const p of out) expect(pointIn(p, ours) && ringDist(p, ours) > 0.03).toBe(false);
  });
  it('goes round our corner where its edge cuts across it', () => {
    // A footprint that wraps our north-east corner, its edge crossing the corner on the slant.
    const theirs = [{ x: 2, y: 3.5 }, { x: 4, y: 1.5 }, { x: 10, y: 1.5 }, { x: 10, y: 9 }, { x: 2, y: 9 }];
    const out = clearOf(theirs, ours)!;
    expect(lap(out)).toBeLessThan(0.05);
    expect(out.some((p) => Math.hypot(p.x - 4, p.y - 3.5) < 1e-6)).toBe(true);
    // Their footprint less the corner of our house it stood over (a triangle 2 m by 2 m).
    expect(Math.abs(ringArea(out))).toBeCloseTo(Math.abs(ringArea(theirs)) - 2, 1);
  });
  it('goes round the side of our house that lies inside it, not the shorter way', () => {
    // Their building runs behind ours and over its back 1 m deep: the cut follows our back wall, the long way between the crossings.
    const theirs = [{ x: -9, y: 2.5 }, { x: 9, y: 2.5 }, { x: 9, y: 9 }, { x: -9, y: 9 }];
    const out = clearOf(theirs, ours)!;
    expect(lap(out)).toBeLessThan(0.05);
    expect(Math.abs(ringArea(out))).toBeCloseTo(18 * 6.5 - 8 * 1, 1);
    for (const c of [{ x: -4, y: 3.5 }, { x: 4, y: 3.5 }]) expect(out.some((p) => Math.hypot(p.x - c.x, p.y - c.y) < 1e-6)).toBe(true);
  });
  it('leaves out a strip that lies along our wall inside it, with no spike left behind', () => {
    // Our own roof's edge traced as next door's: a strip 0.4 m inside our front wall, joined to their house.
    const theirs = [{ x: 4, y: -3.5 }, { x: 12, y: -3.5 }, { x: 12, y: 3.5 }, { x: 4, y: 3.5 }, { x: 4, y: -3.1 }, { x: -4, y: -3.1 }, { x: -4, y: -3.5 }];
    const out = clearOf(theirs, ours)!;
    expect(lap(out)).toBeLessThan(0.05);
    expect(Math.abs(ringArea(out))).toBeCloseTo(8 * 7, 1);
    // No corner of it is left out along our front wall.
    expect(out.every((p) => p.x >= 4 - 1e-6)).toBe(true);
  });
  it('draws nothing of a footprint inside our walls, or one that has our house inside it', () => {
    expect(clearOf(R(-2, -2, 2, 2), ours)).toBeNull();
    expect(clearOf(R(-12, -12, 12, 12), ours)).toBeNull();
  });
});

describe('next door’s walls in line with ours', () => {
  const ours = [{ x: -4, y: -3.5 }, { x: 4, y: -3.5 }, { x: 4, y: 3.5 }, { x: -4, y: 3.5 }];
  it('puts a front that stands a little proud of ours on our line', () => {
    // Traced at the roof: their front and back 0.4 m outside our wall lines, starting at our corners.
    const theirs = [{ x: 4, y: -3.5 }, { x: 12, y: -3.9 }, { x: 12, y: 3.9 }, { x: 4, y: 3.5 }];
    const out = inLineWith(theirs, ours);
    expect(out[1].y).toBeCloseTo(-3.5, 6);
    expect(out[2].y).toBeCloseTo(3.5, 6);
    expect(out[1].x).toBeCloseTo(12, 1);
    expect(out[0]).toEqual(theirs[0]);
  });
  it('keeps a real step in the row', () => {
    const theirs = [{ x: 4, y: -4.7 }, { x: 12, y: -4.7 }, { x: 12, y: 2.3 }, { x: 4, y: 2.3 }];
    expect(inLineWith(theirs, ours)).toEqual(theirs);
  });
  it('leaves alone what runs at an angle to our walls', () => {
    const theirs = [{ x: 4, y: -3.5 }, { x: 10, y: -2.0 }, { x: 10, y: 3.5 }, { x: 4, y: 3.5 }];
    const out = inLineWith(theirs, ours);
    expect(out[1]).toEqual(theirs[1]);
  });
});
