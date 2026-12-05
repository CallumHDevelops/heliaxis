import { describe, expect, it } from 'vitest';
import { buildHouse, ringArea, type PlaneEq, type RoofIn, type V2 } from '@/lib/estimator/house-mesh';
import { drawnFrom, houseAxis, squareRing, tidyPlanes } from '@/lib/estimator/roof-tidy';

/** The measured roof made tidy for drawing: the walls squared, each plane set out along them, a slope found in parts made one. */
const DEG = Math.PI / 180;
const t = (deg: number) => Math.tan(deg * DEG);
const box = (x0: number, y0: number, x1: number, y1: number): V2[] => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
const turn = (p: V2, deg: number): V2 => ({ x: p.x * Math.cos(deg * DEG) - p.y * Math.sin(deg * DEG), y: p.x * Math.sin(deg * DEG) + p.y * Math.cos(deg * DEG) });
const middle = (r: V2[]): V2 => ({ x: r.reduce((s, p) => s + p.x, 0) / r.length, y: r.reduce((s, p) => s + p.y, 0) / r.length });
const z = (e: PlaneEq, p: V2) => e.a * p.x + e.b * p.y + e.c;
/** The plane that rises towards `deg` (from east, anticlockwise) at `pitch`, `h` high over the point `at`. */
const rising = (deg: number, pitch: number, at: V2, h: number): PlaneEq => {
  const a = t(pitch) * Math.cos(deg * DEG);
  const b = t(pitch) * Math.sin(deg * DEG);
  return { a, b, c: h - a * at.x - b * at.y };
};
/** A patch with the plane over it that rises towards `deg` at `pitch`, `h` high over the patch's middle. */
const patch = (outer: V2[], deg: number, pitch: number, h: number): RoofIn => ({ outer, plane: rising(deg, pitch, middle(outer), h) });
const towards = (e: PlaneEq) => Math.atan2(e.b, e.a) / DEG;
const pitchOf = (e: PlaneEq) => Math.atan(Math.hypot(e.a, e.b)) / DEG;
/** How far each corner of a ring is from the nearest corner of another. */
const moved = (from: V2[], to: V2[]) => from.map((p) => Math.min(...to.map((q) => Math.hypot(p.x - q.x, p.y - q.y))));
const corners = (r: V2[]) => r.map((p, i) => {
  const a = r[(i + r.length - 1) % r.length];
  const b = r[(i + 1) % r.length];
  const u = { x: p.x - a.x, y: p.y - a.y };
  const v = { x: b.x - p.x, y: b.y - p.y };
  return Math.abs(u.x * v.x + u.y * v.y) / (Math.hypot(u.x, u.y) * Math.hypot(v.x, v.y));
});

describe('the direction of the house', () => {
  it('is that of its longest wall, trued up by the other walls', () => {
    // A 10 m × 7 m house turned 20°, its longest wall drawn 3° out.
    const ring = box(-5, -3.5, 5, 3.5).map((p) => turn(p, 20));
    ring[1] = turn({ x: 5, y: -3.5 + 10 * t(3) }, 20);
    const longest = Math.atan2(ring[1].y - ring[0].y, ring[1].x - ring[0].x) / DEG;
    expect(longest).toBeCloseTo(23, 6);
    const axis = houseAxis(ring) / DEG;
    expect(axis).toBeGreaterThan(20);
    expect(axis).toBeLessThan(21.5);
  });
  it('takes no notice of a wall at another angle', () => {
    // A square house with one corner cut off at 45°.
    const ring = [{ x: -5, y: -4 }, { x: 5, y: -4 }, { x: 5, y: 2 }, { x: 3, y: 4 }, { x: -5, y: 4 }];
    expect(houseAxis(ring)).toBeCloseTo(0, 9);
  });
});

describe('squaring the outline', () => {
  it('puts walls a few degrees out onto the axes, moving no corner far', () => {
    const rough = [{ x: -5.1, y: -3.4 }, { x: 5, y: -3.6 }, { x: 5.15, y: 3.5 }, { x: -4.9, y: 3.6 }];
    const sq = squareRing(rough, houseAxis(rough));
    expect(sq).toHaveLength(4);
    for (const c of corners(sq)) expect(c).toBeLessThan(1e-9);
    for (const d of moved(rough, sq)) expect(d).toBeLessThan(0.3);
    expect(Math.abs(Math.abs(ringArea(sq)) - Math.abs(ringArea(rough)))).toBeLessThan(1);
  });
  it('makes one wall of a wall drawn as two that are a hand\'s width out of line', () => {
    const ring = [{ x: -5, y: -3.5 }, { x: 0.2, y: -3.42 }, { x: 5, y: -3.5 }, { x: 5, y: 3.5 }, { x: -5, y: 3.5 }];
    const sq = squareRing(ring, 0);
    expect(sq).toHaveLength(4);
    for (const c of corners(sq)) expect(c).toBeLessThan(1e-9);
  });
  it('keeps a real step in a wall, square', () => {
    const ring = [{ x: -5, y: -3.5 }, { x: 0.05, y: -3.45 }, { x: 0, y: -2.4 }, { x: 5, y: -2.5 }, { x: 5.05, y: 3.5 }, { x: -5, y: 3.45 }];
    const sq = squareRing(ring, 0);
    expect(sq).toHaveLength(6);
    for (const c of corners(sq)) expect(c).toBeLessThan(1e-9);
  });
  it('leaves a wall at another angle as it is, and squares the rest', () => {
    const ring = [{ x: -5, y: -4.05 }, { x: 5, y: -3.95 }, { x: 5, y: 2 }, { x: 3, y: 4 }, { x: -5, y: 4 }];
    const sq = squareRing(ring, 0);
    expect(sq).toHaveLength(5);
    // The south wall is level now; the cut-off corner still runs at 45°.
    const walls = sq.map((p, i) => ({ p, q: sq[(i + 1) % sq.length] }));
    const south = walls.find((e) => e.p.y < -3 && e.q.y < -3)!;
    expect(south.p.y).toBeCloseTo(south.q.y, 9);
    expect(south.p.y).toBeCloseTo(-4, 9);
    const cut = walls.find((e) => Math.abs(e.p.x - 5) < 1e-6 && Math.abs(e.p.y - 2) < 1e-6)!;
    expect(cut.q).toEqual({ x: 3, y: 4 });
  });
  it('gives the outline back where squaring would move it far: a house that is not square is drawn as it is', () => {
    // A 14 m wall 7° out: its ends would move 85 cm.
    const ring = [{ x: -7, y: -3 }, { x: 7, y: -3 + 14 * t(7) }, { x: 7, y: 5 }, { x: -7, y: 5 }];
    expect(squareRing(ring, 0)).toBe(ring);
    const tri = [{ x: 0, y: 0 }, { x: 6, y: 0 }, { x: 3, y: 5 }];
    expect(squareRing(tri, 0)).toBe(tri);
  });
  it('works for a house at any angle', () => {
    const rough = [{ x: -5.1, y: -3.4 }, { x: 5, y: -3.6 }, { x: 5.15, y: 3.5 }, { x: -4.9, y: 3.6 }].map((p) => turn(p, 33));
    const sq = squareRing(rough, houseAxis(rough));
    for (const c of corners(sq)) expect(c).toBeLessThan(1e-9);
    for (const d of moved(rough, sq)) expect(d).toBeLessThan(0.3);
  });
});

describe('the planes set out along the walls', () => {
  it('a slope a few degrees out is turned onto the axes, at the same height over its own patch', () => {
    const south = patch(box(-4.4, -3.5, 4.4, -0.4), 96, 35, 6);
    const [out] = tidyPlanes([south], 0);
    expect(towards(out.plane)).toBeCloseTo(90, 6);
    expect(z(out.plane, middle(south.outer))).toBeCloseTo(6, 2);
    // Nearly the pitch it had: what it rose along the old way, it rises along the new.
    expect(Math.abs(pitchOf(out.plane) - 35)).toBeLessThan(0.5);
    expect(out.outer).toBe(south.outer);
  });
  it('a large slope well off the axes keeps its own direction', () => {
    const skew = patch(box(-4.4, -3.5, 4.4, -0.4), 105, 35, 6);
    expect(tidyPlanes([skew], 0)[0].plane).toEqual(skew.plane);
  });
  it('a small plane is turned further (its direction is roughly measured), a mid-sized one less far', () => {
    const small = patch(box(0, 0, 1.6, 1.5), 90 + 24, 40, 7);
    expect(towards(tidyPlanes([small], 0)[0].plane)).toBeCloseTo(90, 6);
    const mid = patch(box(0, 0, 2.5, 1.8), 90 + 24, 40, 7);
    expect(tidyPlanes([mid], 0)[0].plane).toEqual(mid.plane);
  });
  it('a nearly flat roof falls along the nearest axis', () => {
    const flat = patch(box(0, 0, 4, 3), 38, 4, 2.8);
    const [out] = tidyPlanes([flat], 0);
    expect(towards(out.plane)).toBeCloseTo(0, 6);
    expect(z(out.plane, middle(flat.outer))).toBeCloseTo(2.8, 2);
  });
  it('follows the house, whichever way it faces', () => {
    const south = patch(box(-4.4, -3.5, 4.4, -0.4).map((p) => turn(p, 20)), 20 + 96, 35, 6);
    expect(towards(tidyPlanes([south], 20 * DEG)[0].plane)).toBeCloseTo(110, 6);
  });
});

describe('one slope found in parts', () => {
  it('two planes side by side on a slope, nearly one surface, become one plane', () => {
    const a = patch(box(-4.4, -3.5, -0.2, -0.4), 88, 34, 6.05);
    const b = patch(box(0.2, -3.5, 4.4, -0.4), 93, 36, 5.97);
    const out = tidyPlanes([a, b], 0);
    expect(out[0].plane).toEqual(out[1].plane);
    expect(towards(out[0].plane)).toBeCloseTo(90, 6);
    expect(Math.abs(z(out[0].plane, { x: 0, y: -1.95 }) - 6)).toBeLessThan(0.05);
    // Each keeps its own outline, in the order given.
    expect(out[0].outer).toBe(a.outer);
    expect(out[1].outer).toBe(b.outer);
  });
  it('two roofs side by side at different heights stay two', () => {
    const a = patch(box(-4.4, -3.5, -0.2, -0.4), 90, 35, 6);
    const b = patch(box(0.2, -3.5, 4.4, -0.4), 90, 35, 5);
    const out = tidyPlanes([a, b], 0);
    expect(z(out[0].plane, { x: 0, y: -2 }) - z(out[1].plane, { x: 0, y: -2 })).toBeCloseTo(1, 6);
  });
  it('a slope that changes pitch part-way down stays two planes meeting in a fold', () => {
    // 43° above, 26° below, meeting along y = -3.
    const upper: RoofIn = { outer: box(-4, -2.9, 4, 0), plane: { a: 0, b: t(43), c: 6 + 3 * t(43) } };
    const lower: RoofIn = { outer: box(-4, -6, 4, -3.1), plane: { a: 0, b: t(26), c: 6 + 3 * t(26) } };
    const out = tidyPlanes([upper, lower], 0);
    expect(pitchOf(out[0].plane)).toBeCloseTo(43, 6);
    expect(pitchOf(out[1].plane)).toBeCloseTo(26, 6);
  });
  it('a slope found as an upper and a lower part of one pitch, in line, becomes one plane', () => {
    const upper: RoofIn = { outer: box(-4, -2.9, 4, 0), plane: { a: 0, b: t(35), c: 8 } };
    const lower: RoofIn = { outer: box(-4, -6, 4, -3.1), plane: { a: 0, b: t(36.5), c: 8.1 } };
    const out = tidyPlanes([upper, lower], 0);
    expect(out[0].plane).toEqual(out[1].plane);
    expect(Math.abs(pitchOf(out[0].plane) - 35.7)).toBeLessThan(1);
  });
  it('a narrow slope along a ridge is not joined to a bigger one beside it where that would put the ridge down its middle', () => {
    // A small gable with its ridge along y = 0, 7.5 m up: its far slope, and its near slope found as a strip 25 cm wide.
    const far: RoofIn = { outer: box(0, 0, 3, 2), plane: { a: 0, b: -1, c: 7.5 } };
    const strip: RoofIn = { outer: box(0, -0.25, 3, 0), plane: { a: 0, b: 1, c: 7.5 } };
    // Beside the strip, a big slope lying the same way, a hand's width higher: nearly one surface with it by its heights.
    const big: RoofIn = { outer: box(3.3, -1.5, 8, 1), plane: { a: 0, b: 1, c: 7.74 } };
    const out = tidyPlanes([far, strip, big], 0);
    // On the big slope's plane the strip would stand over the far slope along nearly half of its width; it keeps its own, and
    // the ridge stays at its edge.
    expect(out[1].plane).not.toEqual(out[2].plane);
    for (const p of strip.outer) expect(z(out[1].plane, p)).toBeLessThanOrEqual(z(out[0].plane, p) + 1e-9);
    // With no ridge beside it to keep, the same strip is one slope with the big one.
    const alone = tidyPlanes([strip, big], 0);
    expect(alone[0].plane).toEqual(alone[1].plane);
  });
  it('the two halves of a small hip end, found pointing apart, become one hip', () => {
    // A hip end 5.4 m wide rising north at 40°, found as two triangles turned 12° either way.
    const left = patch([{ x: -2.7, y: -5 }, { x: 0, y: -5 }, { x: 0, y: -2.3 }], 90 + 12, 41, 7.9);
    const right = patch([{ x: 0, y: -5 }, { x: 2.7, y: -5 }, { x: 0, y: -2.3 }], 90 - 12, 39, 7.9);
    const out = tidyPlanes([left, right], 0);
    expect(out[0].plane).toEqual(out[1].plane);
    expect(towards(out[0].plane)).toBeCloseTo(90, 6);
  });
});

describe('the house as drawn', () => {
  // A half-hipped house 9 m × 11.5 m (ridge north-south, 40° over eaves at 5.5 m, each gable cut off above 7 m by a small hip),
  // with a single-storey range along its south end that carries on east as a gabled wing (see the same house in roof-3d-shapes).
  // Here as a survey finds it: every plane a few degrees out, the south slope in three parts, one hip end in two halves.
  const k = t(40);
  const w = t(34);
  const outline = [{ x: -4.45, y: -4.05 }, { x: 12, y: -3.9 }, { x: 12.05, y: 0 }, { x: 4.5, y: 0.1 }, { x: 4.55, y: 10 }, { x: -4.5, y: 9.9 }];
  const truth = (x: number, y: number) => {
    const main = Math.min(5.5 + k * (4.5 - Math.abs(x)), 7 + k * (10 - y), 7 + k * (y + 1.5));
    const range = x <= 4.5 ? 2.4 + w * (y + 4) : 2.4 + w * Math.min(y + 4, -y);
    return y >= -1.5 && x <= 4.5 ? main : range;
  };
  const at = (outer: V2[]) => { const m = middle(outer); return truth(m.x, m.y); };
  const found = (outer: V2[], deg: number, pitch: number, lift = 0): RoofIn => patch(outer, deg, pitch, at(outer) + lift);
  const planes: RoofIn[] = [
    // The main slopes (west and east), a few degrees out.
    found([{ x: -4.4, y: -1.4 }, { x: -0.3, y: 0.6 }, { x: -0.3, y: 7.9 }, { x: -4.4, y: 9.9 }], 0 + 4, 41),
    found([{ x: 4.4, y: -1.4 }, { x: 4.4, y: 9.9 }, { x: 0.3, y: 7.9 }, { x: 0.3, y: 0.6 }], 180 - 3, 39.5),
    // The far hip end, in two halves pointing apart; the near one in one piece.
    found([{ x: -2.6, y: 9.9 }, { x: -0.1, y: 9.9 }, { x: -0.1, y: 7.5 }], 270 - 11, 41),
    found([{ x: 0.1, y: 9.9 }, { x: 2.6, y: 9.9 }, { x: 0.1, y: 7.5 }], 270 + 12, 39),
    found([{ x: -2.6, y: -1.4 }, { x: 2.6, y: -1.4 }, { x: 0, y: 1 }], 90 + 5, 40),
    // The south slope of the range, in three parts that do not quite line up.
    found(box(-4.4, -3.9, -0.2, -1.7), 90 - 3, 33, 0.05),
    found(box(0.2, -3.9, 5, -2.2), 90 + 4, 35.5, -0.04),
    found(box(5.3, -3.9, 11.9, -2.2), 90 + 2, 34, 0.02),
    // The wing's north slope.
    found(box(4.7, -1.8, 11.9, -0.1), 270 - 4, 34),
  ];

  it('is one tidy roof: level ridges, one slope along the south side, the hips whole, walls only where the house steps down', () => {
    const d = drawnFrom(outline, planes);
    expect(Math.abs(d.angle / DEG)).toBeLessThan(1.5);
    for (const c of corners(d.ring)) expect(c).toBeLessThan(1e-9);
    // The three parts of the south slope are one plane, and so are the two halves of the hip.
    expect(d.roofs[5].plane).toEqual(d.roofs[6].plane);
    expect(d.roofs[6].plane).toEqual(d.roofs[7].plane);
    expect(d.roofs[2].plane).toEqual(d.roofs[3].plane);
    const h = buildHouse(d.ring, d.roofs, { angle: d.angle });
    const into = (p: V2) => turn(p, d.angle / DEG);
    const spread = (hs: number[]) => Math.max(...hs) - Math.min(...hs);
    // Both ridges level (drawn as measured, each would run downhill by a hand or two).
    expect(spread([3, 5, 7].map((y) => h.heightAt(into({ x: 0.02, y }))))).toBeLessThan(0.03);
    expect(spread([6, 8, 11].map((x) => h.heightAt(into({ x, y: -2 }))))).toBeLessThan(0.08);
    expect(spread([-3, 0, 3, 6, 10].map((x) => h.heightAt(into({ x, y: -3 }))))).toBeLessThan(0.03);
    // Close to the true roof nearly everywhere.
    let n = 0;
    let close = 0;
    for (let x = -4; x <= 11.6; x += 0.4) for (let y = -3.6; y <= 9.6; y += 0.4) {
      if (y > -0.4 && x > 4.1) continue;
      if (Math.abs(y + 1.5) < 0.4 || (Math.abs(x - 4.5) < 0.4 && y < 0.4)) continue;
      n++;
      if (Math.abs(h.heightAt({ x, y }) - truth(x, y)) < 0.3) close++;
    }
    expect(close / n).toBeGreaterThan(0.9);
    // Walls between roofs only on the house's end wall (over the lean-to) and its side wall (over the wing).
    expect(h.steps.length).toBeGreaterThan(0);
    for (let q = 0; q < h.steps.length; q += 12) {
      const xs = [h.steps[q], h.steps[q + 3]];
      const ys = [h.steps[q + 1], h.steps[q + 4]];
      const onEnd = ys.every((y) => Math.abs(y + 1.5) < 0.45) && xs.every((x) => x > -4.9 && x < 4.9);
      const onSide = xs.every((x) => Math.abs(x - 4.5) < 0.45) && ys.every((y) => y > -2 && y < 0.5);
      expect(onEnd || onSide).toBe(true);
    }
    expect(h.seams.filter((s) => s.kind === 'hip')).toHaveLength(4);
  });

  it('is the same house whichever way it faces', () => {
    const d0 = drawnFrom(outline, planes);
    const h0 = buildHouse(d0.ring, d0.roofs, { angle: d0.angle });
    const by = 27;
    const turned = planes.map((p) => {
      const g = turn({ x: p.plane.a, y: p.plane.b }, by);
      return { outer: p.outer.map((q) => turn(q, by)), plane: { a: g.x, b: g.y, c: p.plane.c } };
    });
    const d1 = drawnFrom(outline.map((p) => turn(p, by)), turned);
    expect((d1.angle - d0.angle) / DEG).toBeCloseTo(by, 6);
    const h1 = buildHouse(d1.ring, d1.roofs, { angle: d1.angle });
    expect(h1.steps.length).toBe(h0.steps.length);
    for (const p of [{ x: 0, y: 5 }, { x: -3, y: 2 }, { x: 3, y: 8 }, { x: 0, y: 9.5 }, { x: -2, y: -3 }, { x: 8, y: -3 }, { x: 8, y: -1 }]) expect(h1.heightAt(turn(p, by))).toBeCloseTo(h0.heightAt(p), 6);
  });

  it('an outline of fewer than three points comes back as given', () => {
    const two = [{ x: 0, y: 0 }, { x: 1, y: 0 }];
    const d = drawnFrom(two, planes);
    expect(d.ring).toBe(two);
    expect(d.roofs).toBe(planes);
  });
});
