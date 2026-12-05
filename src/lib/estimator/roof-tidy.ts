/**
 * The measured roof, made tidy for drawing. Every roof plane is measured on its own, so each comes out a few degrees off the
 * house's walls (a ridge then runs downhill, eaves creep up a wall), one real slope can be found as two or three planes that do not
 * quite line up (drawn as they are, a wall of a few centimetres stands between them), and the two halves of a small hip end point
 * apart. A builder sets a roof out square to the walls, so here:
 *
 *  - the walls are put on one pair of axes (the outline squared, where that moves it little);
 *  - each plane's fall is turned onto those axes where it is close (a small plane's direction is rough, so it is turned further);
 *  - planes that fall the same way, lie next to each other and are nearly one surface are given one equation.
 *
 * The planes keep their own outlines and their order: only their equations change, each by as little as fits (the best fit to the
 * plane as measured, over its own patch). For the drawing only: panels, areas and yields come from the planes as measured.
 * Pure maths in metres (x east, y north), tested without a browser.
 */
import { pointIn, ringArea, ringDist, type PlaneEq, type RoofIn, type V2 } from './house-mesh';

const DEG = Math.PI / 180;
/** A wall this close to the house's axes is put on them (degrees). */
const WALL_TOL = 8;
/** A plane of at least BIG_M2 is turned onto the axes when within BIG_TOL of them; one of SMALL_M2 or less, within SMALL_TOL. */
const BIG_M2 = 6;
const BIG_TOL = 9;
const SMALL_M2 = 3;
const SMALL_TOL = 30;
/** A roof this flat has no direction worth keeping: its fall goes onto the nearest axis. */
const FLAT_PITCH = 10;
/**
 * Two planes side by side on a slope (each runs up it over much the same stretch) are one slope when their heights lie no further
 * than this from one plane on average, and this at worst, over their patches (m): a wall between them would be a wedge of a few
 * centimetres, which no roof has. Their pitches may differ: the one plane is the best fit to both.
 */
const JOIN_MEAN_M = 0.25;
const JOIN_MAX_M = 0.7;
/**
 * One above the other is another matter: a slope that changes pitch part-way down (a cat-slide, a bellcast) is two planes that
 * meet in a fold, and stays two. Only planes of nearly one pitch, nearly in line, are one slope found in two parts.
 */
const ABOVE_PITCH = 4;
const ABOVE_MEAN_M = 0.15;
/** Side by side: the stretch up the slope the two share is at least this share of the shorter one's. */
const BESIDE = 0.5;
/** ...and their patches are no further apart than this (m). */
const JOIN_GAP_M = 0.8;
/**
 * A plane is clearly below (or above) the plane of one next to it when it is so over all but this share of its own patch; joined
 * to others, it may come out the other side of that plane over this much more of its patch, and no more.
 */
const FOOT_CLEAR = 0.15;
const FOOT_SLIP = 0.2;

/** An angle brought to within 45° of zero by quarter turns. */
const quarter = (a: number) => {
  const q = Math.PI / 2;
  const d = a - Math.round(a / q) * q;
  return d;
};

/**
 * The direction of the house's walls (radians from east): that of its longest wall, trued up with all the walls that run along or
 * across it, each by its length.
 */
export function houseAxis(ring: V2[]): number {
  let th = 0;
  let longest = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    const l = Math.hypot(b.x - a.x, b.y - a.y);
    if (l > longest) { longest = l; th = Math.atan2(b.y - a.y, b.x - a.x); }
  }
  let sw = 0;
  let sd = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    const l = Math.hypot(b.x - a.x, b.y - a.y);
    if (l < 0.8) continue;
    const d = quarter(Math.atan2(b.y - a.y, b.x - a.x) - th);
    if (Math.abs(d) > WALL_TOL * DEG) continue;
    sw += l;
    sd += l * d;
  }
  return sw > 0 ? th + sd / sw : th;
}

function crosses(a: V2, b: V2, c: V2, d: V2): boolean {
  const o = (p: V2, q: V2, r: V2) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  return o(a, b, c) * o(a, b, d) < -1e-12 && o(c, d, a) * o(c, d, b) < -1e-12;
}

/**
 * A ring with its walls put on the axes at `th`: each wall within WALL_TOL of them is turned onto them about its middle, walls in
 * one line (a wall drawn as two or three that differ by a hand's width) become one, and the corners are where the walls then meet.
 * A wall at any other angle stays as it is. The ring comes back unchanged where squaring it would move a corner more than `reach`
 * or change its area by more than a tenth: a house that is not square is drawn as it is.
 */
export function squareRing(ring: V2[], th: number, reach = 0.6): V2[] {
  const co = Math.cos(th);
  const si = Math.sin(th);
  const into = (p: V2): V2 => ({ x: p.x * co + p.y * si, y: -p.x * si + p.y * co });
  const back = (p: V2): V2 => ({ x: p.x * co - p.y * si, y: p.x * si + p.y * co });
  // Corners a few centimetres apart are one corner.
  const pts: V2[] = [];
  for (const p of ring.map(into)) {
    const q = pts[pts.length - 1];
    if (!q || Math.hypot(p.x - q.x, p.y - q.y) > 0.05) pts.push(p);
  }
  while (pts.length > 3 && Math.hypot(pts[0].x - pts[pts.length - 1].x, pts[0].y - pts[pts.length - 1].y) <= 0.05) pts.pop();
  const n = pts.length;
  if (n < 4) return ring;
  // Each wall's line: along x (y = v), along y (x = v), or as it is (through its two ends).
  type Line = { kind: 'x' | 'y' | 'free'; v: number; len: number; a: V2; b: V2 };
  const lines: Line[] = pts.map((a, i) => {
    const b = pts[(i + 1) % n];
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    const ang = Math.atan2(b.y - a.y, b.x - a.x);
    if (Math.abs(quarter(ang)) > WALL_TOL * DEG) return { kind: 'free', v: 0, len, a, b };
    const alongX = Math.abs(Math.cos(ang)) > Math.abs(Math.sin(ang));
    return alongX ? { kind: 'x', v: (a.y + b.y) / 2, len, a, b } : { kind: 'y', v: (a.x + b.x) / 2, len, a, b };
  });
  // Walls one after the other in one line (within 35 cm): one wall, at their middle by length.
  const start = lines.findIndex((l, i) => { const p = lines[(i + n - 1) % n]; return !(l.kind !== 'free' && p.kind === l.kind && Math.abs(p.v - l.v) <= 0.35); });
  if (start < 0) return ring;
  const runs: Line[] = [];
  for (let s = 0; s < n; s++) {
    const l = lines[(start + s) % n];
    const last = runs[runs.length - 1];
    if (last && l.kind !== 'free' && last.kind === l.kind && Math.abs(last.v - l.v) <= 0.35) {
      last.v = (last.v * last.len + l.v * l.len) / (last.len + l.len);
      last.len += l.len;
      last.b = l.b;
    } else runs.push({ ...l });
  }
  const m = runs.length;
  if (m < 3) return ring;
  // The corners: where each wall's line meets the next one's. Two walls side by side (a step in a wall too small to have a wall
  // of its own drawn across it) get that short wall, square, where the corner between them was.
  const out: V2[] = [];
  for (let i = 0; i < m; i++) {
    const p = runs[i];
    const q = runs[(i + 1) % m];
    const corner = p.b;
    if (p.kind !== 'free' && q.kind === p.kind) {
      if (p.kind === 'x') out.push({ x: corner.x, y: p.v }, { x: corner.x, y: q.v });
      else out.push({ x: p.v, y: corner.y }, { x: q.v, y: corner.y });
      continue;
    }
    // A line as a point and a direction.
    const of = (l: Line) => (l.kind === 'x' ? { o: { x: 0, y: l.v }, d: { x: 1, y: 0 } } : l.kind === 'y' ? { o: { x: l.v, y: 0 }, d: { x: 0, y: 1 } } : { o: l.a, d: { x: l.b.x - l.a.x, y: l.b.y - l.a.y } });
    const A = of(p);
    const B = of(q);
    const den = A.d.x * B.d.y - A.d.y * B.d.x;
    if (Math.abs(den) < 1e-9) { out.push(corner); continue; }
    const t = ((B.o.x - A.o.x) * B.d.y - (B.o.y - A.o.y) * B.d.x) / den;
    out.push({ x: A.o.x + A.d.x * t, y: A.o.y + A.d.y * t });
  }
  // Still the same house: every corner it had is close to the new ring, its area is about the same, and no wall crosses another.
  if (out.length < 4) return ring;
  for (const p of pts) if (ringDist(p, out) > reach) return ring;
  for (const p of out) if (ringDist(p, pts) > reach) return ring;
  const a0 = Math.abs(ringArea(pts));
  if (Math.abs(Math.abs(ringArea(out)) - a0) > 0.1 * a0 || ringArea(out) * ringArea(pts) <= 0) return ring;
  for (let i = 0; i < out.length; i++) {
    for (let j = i + 2; j < out.length; j++) {
      if (i === 0 && j === out.length - 1) continue;
      if (crosses(out[i], out[(i + 1) % out.length], out[j], out[(j + 1) % out.length])) return ring;
    }
  }
  return out.map(back);
}

/** Points over a patch, `step` apart (its middle when it is too small to hold one). */
function samples(r: V2[], step: number): V2[] {
  const xs = r.map((q) => q.x);
  const ys = r.map((q) => q.y);
  const out: V2[] = [];
  for (let x = Math.min(...xs) + step / 2; x < Math.max(...xs); x += step) {
    for (let y = Math.min(...ys) + step / 2; y < Math.max(...ys); y += step) if (pointIn({ x, y }, r)) out.push({ x, y });
  }
  if (!out.length) out.push({ x: xs.reduce((s, v) => s + v, 0) / xs.length, y: ys.reduce((s, v) => s + v, 0) / ys.length });
  return out;
}

const zOf = (e: PlaneEq, p: V2) => e.a * p.x + e.b * p.y + e.c;

/** The plane rising along the unit direction `u` that best fits the heights `z` at the points `pts`. */
function fitAlong(u: V2, pts: V2[], z: number[]): PlaneEq | null {
  const n = pts.length;
  if (n < 2) return null;
  let mt = 0;
  let mz = 0;
  const t = pts.map((p) => p.x * u.x + p.y * u.y);
  for (let k = 0; k < n; k++) { mt += t[k] / n; mz += z[k] / n; }
  let stt = 0;
  let stz = 0;
  for (let k = 0; k < n; k++) { stt += (t[k] - mt) ** 2; stz += (t[k] - mt) * (z[k] - mz); }
  if (stt < 1e-6 * n) return null;
  const s = stz / stt;
  return { a: s * u.x, b: s * u.y, c: mz - s * mt };
}

/**
 * The roof planes with their equations made tidy: `th` is the direction of the house's walls. See the top of this file.
 * Worked out in the house's own frame (x along its walls), so the same house comes out the same whichever way it faces.
 */
export function tidyPlanes(roofs: RoofIn[], th: number): RoofIn[] {
  const co = Math.cos(th);
  const si = Math.sin(th);
  const into = (p: V2): V2 => ({ x: p.x * co + p.y * si, y: -p.x * si + p.y * co });
  const eq = tidyFrame(roofs.map((r) => ({ outer: r.outer.map(into), plane: { a: r.plane.a * co + r.plane.b * si, b: -r.plane.a * si + r.plane.b * co, c: r.plane.c } })));
  // A plane left as it was keeps its own equation, to the last digit.
  return roofs.map((r, i) => { const e = eq[i]; return { ...r, plane: e ? { a: e.a * co - e.b * si, b: e.a * si + e.b * co, c: e.c } : r.plane }; });
}

/** The tidy equations of roofs given in the house's frame (walls along x and y): null for a plane that keeps its own. */
function tidyFrame(roofs: RoofIn[]): (PlaneEq | null)[] {
  const th = 0;
  const changed = roofs.map(() => false);
  const area = roofs.map((r) => Math.abs(ringArea(r.outer)));
  const pts = roofs.map((r, i) => (r.outer.length >= 3 ? samples(r.outer, Math.max(0.1, Math.min(0.3, Math.sqrt(area[i]) / 12))) : []));
  const eq: PlaneEq[] = roofs.map((r) => ({ ...r.plane }));
  // 1. Onto the axes. `dir` is the quarter turn each plane rises along (0..3 from the house's direction), -1 where it keeps its own.
  const dir = roofs.map(() => -1);
  for (let i = 0; i < roofs.length; i++) {
    if (pts[i].length < 2) continue;
    const g = Math.hypot(eq[i].a, eq[i].b);
    if (g < 1e-4) continue;
    const up = Math.atan2(eq[i].b, eq[i].a) - th;
    const off = Math.abs(quarter(up)) / DEG;
    const pitch = Math.atan(g) / DEG;
    const tol = pitch < FLAT_PITCH ? 45 : area[i] >= BIG_M2 ? BIG_TOL : area[i] <= SMALL_M2 ? SMALL_TOL : BIG_TOL + ((BIG_M2 - area[i]) / (BIG_M2 - SMALL_M2)) * (SMALL_TOL - BIG_TOL);
    if (off > tol) continue;
    const q = ((Math.round(up / (Math.PI / 2)) % 4) + 4) % 4;
    const u = { x: Math.cos(th + (q * Math.PI) / 2), y: Math.sin(th + (q * Math.PI) / 2) };
    const fit = fitAlong(u, pts[i], pts[i].map((p) => zOf(eq[i], p)));
    // A plane turned so far that it would run the other way, or lie flat, keeps its own direction.
    if (!fit || fit.a * u.x + fit.b * u.y <= 0) continue;
    eq[i] = fit;
    dir[i] = q;
    changed[i] = true;
  }
  // 2. One slope found as two or three: planes on the same axis, side by side, nearly one surface. Joined a pair at a time, the
  //    closest first, and a set stays joined only while every plane in it lies close to the one equation.
  const parent = roofs.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const gap = (i: number, j: number) => {
    let d = Infinity;
    for (const [a, b] of [[i, j], [j, i]]) for (const p of roofs[a].outer) d = Math.min(d, pointIn(p, roofs[b].outer) ? 0 : ringDist(p, roofs[b].outer));
    return d;
  };
  // How far a plane's patch lies from an equation: the mean and the most, over its points.
  const apart = (i: number, e: PlaneEq) => {
    let sum = 0;
    let most = 0;
    for (const p of pts[i]) { const d = Math.abs(zOf(eq[i], p) - zOf(e, p)); sum += d; most = Math.max(most, d); }
    return { mean: sum / pts[i].length, most };
  };
  const joint = (set: number[]): PlaneEq | null => {
    const u = { x: Math.cos(th + (dir[set[0]] * Math.PI) / 2), y: Math.sin(th + (dir[set[0]] * Math.PI) / 2) };
    // Every plane's points at one spacing, so each counts by its area.
    const P: V2[] = [];
    const Z: number[] = [];
    for (const i of set) for (const p of samples(roofs[i].outer, 0.25)) { P.push(p); Z.push(zOf(eq[i], p)); }
    const fit = fitAlong(u, P, Z);
    return fit && fit.a * u.x + fit.b * u.y > 0 ? fit : null;
  };
  // A join must leave each plane on the footing it had with the planes round it. One that lay below another's plane over its
  // own patch (the two meet in a ridge or a hip), or above it (in a valley), must still do so on the one equation: a narrow plane
  // along a ridge is moved a hand's width by a join, which is enough to put that ridge down the middle of it, and the roof is
  // then drawn with a wall there.
  const gaps = new Map<number, number>();
  const gapOf = (i: number, j: number) => {
    const key = Math.min(i, j) * roofs.length + Math.max(i, j);
    let d = gaps.get(key);
    if (d === undefined) gaps.set(key, (d = gap(i, j)));
    return d;
  };
  const above = (i: number, e: PlaneEq, k: number) => pts[i].filter((p) => zOf(e, p) > zOf(eq[k], p)).length / pts[i].length;
  const footing = (i: number, e: PlaneEq, k: number) => {
    const was = above(i, eq[i], k);
    // Neither clearly below nor clearly above it: the two are much the same surface, with no fold between them to keep.
    if (was > FOOT_CLEAR && was < 1 - FOOT_CLEAR) return true;
    const now = above(i, e, k);
    return was <= FOOT_CLEAR ? now <= FOOT_CLEAR + FOOT_SLIP : now >= 1 - FOOT_CLEAR - FOOT_SLIP;
  };
  const keeps = (set: number[], e: PlaneEq) => set.every((i) => roofs.every((_, k) => set.includes(k) || pts[k].length < 2 || gapOf(i, k) > JOIN_GAP_M || footing(i, e, k)));
  const close = (set: number[], e: PlaneEq, mean = JOIN_MEAN_M) => set.every((i) => { const d = apart(i, e); return d.mean <= mean && d.most <= JOIN_MAX_M; }) && keeps(set, e);
  // The stretch each plane runs up its slope: where the middle four fifths of its points lie along the way it rises.
  const run = roofs.map((_, i) => {
    if (dir[i] < 0 || !pts[i].length) return [0, 0];
    const u = { x: Math.cos(th + (dir[i] * Math.PI) / 2), y: Math.sin(th + (dir[i] * Math.PI) / 2) };
    const t = pts[i].map((p) => p.x * u.x + p.y * u.y).sort((p, q) => p - q);
    return [t[Math.floor(0.1 * (t.length - 1))], t[Math.ceil(0.9 * (t.length - 1))]];
  });
  const beside = (i: number, j: number) => {
    const shared = Math.min(run[i][1], run[j][1]) - Math.max(run[i][0], run[j][0]);
    const shorter = Math.min(run[i][1] - run[i][0], run[j][1] - run[j][0]);
    return shorter > 1e-6 ? shared / shorter >= BESIDE : shared >= 0;
  };
  const pitchOf = (e: PlaneEq) => Math.atan(Math.hypot(e.a, e.b)) / DEG;
  // Whether two planes may be one slope, and how well.
  const may = (i: number, j: number): number | null => {
    if (dir[i] < 0 || dir[i] !== dir[j] || pts[i].length < 2 || pts[j].length < 2) return null;
    const side = beside(i, j);
    if (!side && Math.abs(pitchOf(eq[i]) - pitchOf(eq[j])) > ABOVE_PITCH) return null;
    if (gap(i, j) > JOIN_GAP_M) return null;
    const e = joint([i, j]);
    if (!e || !close([i, j], e, side ? JOIN_MEAN_M : ABOVE_MEAN_M)) return null;
    return Math.max(apart(i, e).mean, apart(j, e).mean);
  };
  const pairs: { i: number; j: number; d: number }[] = [];
  for (let i = 0; i < roofs.length; i++) {
    for (let j = i + 1; j < roofs.length; j++) {
      const d = may(i, j);
      if (d !== null) pairs.push({ i, j, d });
    }
  }
  pairs.sort((p, q) => p.d - q.d);
  const members = (r: number) => roofs.map((_, k) => k).filter((k) => find(k) === r);
  for (const { i, j } of pairs) {
    const a = find(i);
    const b = find(j);
    if (a === b) continue;
    // Every plane of the one set must be able to go with some plane of the other, and all of them lie close to the one plane.
    const A = members(a);
    const B = members(b);
    if (!A.every((p) => B.some((q) => may(p, q) !== null)) && !B.every((q) => A.some((p) => may(p, q) !== null))) continue;
    const set = [...A, ...B];
    const e = joint(set);
    if (e && close(set, e)) parent[a] = b;
  }
  const done = new Set<number>();
  for (let i = 0; i < roofs.length; i++) {
    const r = find(i);
    if (done.has(r)) continue;
    done.add(r);
    const set = members(r);
    if (set.length < 2) continue;
    const e = joint(set);
    if (e) for (const k of set) { eq[k] = { ...e }; changed[k] = true; }
  }
  return eq.map((e, i) => (changed[i] ? e : null));
}

/**
 * The outline and the planes as the house is drawn: the walls squared, the planes tidy, and the direction they share (pass all
 * three to `buildHouse`). Everything that builds the drawn house goes through here, so it is one house wherever it is built.
 */
export function drawnFrom(outline: V2[], roofs: RoofIn[]): { ring: V2[]; roofs: RoofIn[]; angle: number } {
  if (outline.length < 3) return { ring: outline, roofs, angle: 0 };
  const angle = houseAxis(outline);
  return { ring: squareRing(outline, angle), roofs: tidyPlanes(roofs, angle), angle };
}
