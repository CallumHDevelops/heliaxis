/**
 * A clean 3D house from what we measured. The measured roof planes are ragged at their edges and stop short of each other (the
 * heights round off along every ridge), so drawn as they are they leave gaps, notches and see-through slivers. Here the roof is
 * built over the whole building outline instead: every point takes the height of the plane that owns it there, and where two
 * planes meet (a ridge, a hip, a valley) the line is where their heights cross, so neighbouring planes share an exact edge. The
 * walls then rise from the ground to exactly the roof's edge, and a step between two roofs (a house over its extension) gets a
 * wall of its own. Pure maths in metres (x east, y north), so it is tested without a browser.
 */

export type V2 = { x: number; y: number };
export type V3 = { x: number; y: number; z: number };
export type PlaneEq = { a: number; b: number; c: number };
/**
 * A roof plane and the patch it was measured over. `bounded` is for a roof whose patch is all of it (a low roof found from the
 * heights, which were looked through everywhere inside the outline): it is drawn there only, never carried on to what lies beside it.
 */
export type RoofIn = { outer: V2[]; plane: PlaneEq; bounded?: boolean };

export type HouseMesh = {
  /** Triangles per plane (x, y, z for each corner), in the same order as the planes given. */
  roof: number[][];
  /** The outside walls: one strip per outline edge, as (distance along, roof height) points from the edge's start to its end. */
  walls: { a: V2; b: V2; out: V2; tops: { t: number; h: number }[] }[];
  /** Walls inside the outline where one roof steps down to another: quads (x, y, z × 4). */
  steps: number[];
  /** The lines of the roof: where two of its planes meet, as a ridge (level), a hip or a valley. */
  seams: { a: V3; b: V3; kind: 'ridge' | 'hip' | 'valley' }[];
  /**
   * The roof's edge all round, where the roof stands out past the walls (its eaves and verges): strips like `walls`, along the
   * edge. Not given for a roof that stops at the walls.
   */
  edge?: { a: V2; b: V2; out: V2; tops: { t: number; h: number }[] }[];
  /** The roof height over a point inside the outline (or under the eaves). */
  heightAt: (p: V2) => number;
  /** The direction of the house's walls (radians from east) the roof was worked out along. */
  angle?: number;
};

const EPS = 1e-6;
/** How far inside a wall (m) the roof standing on it is looked up, for the roof's edge out past that wall. */
const JUST_IN_M = 0.05;
/** Two walls are as near a point as each other when their distances from it differ by no more than this (m). */
const AS_NEAR_M = 0.02;
const zOf = (p: PlaneEq, x: number, y: number) => p.a * x + p.b * y + p.c;

export function ringArea(r: V2[]): number {
  let s = 0;
  for (let i = 0; i < r.length; i++) {
    const p = r[i];
    const q = r[(i + 1) % r.length];
    s += p.x * q.y - q.x * p.y;
  }
  return s / 2;
}

export function pointIn(p: V2, r: V2[]): boolean {
  let c = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    if (r[i].y > p.y !== r[j].y > p.y && p.x < ((r[j].x - r[i].x) * (p.y - r[i].y)) / (r[j].y - r[i].y) + r[i].x) c = !c;
  }
  return c;
}

/**
 * A ring with a convex piece added where the piece stands over its edge (a dormer built out past the wall the outline gives), as
 * one ring, counter-clockwise. The ring itself where the piece is all inside it; null where the two do not overlap, where they only
 * touch at a corner or along an edge, or where adding it would leave a hole.
 */
export function unionRing(ring: V2[], piece: V2[]): V2[] | null {
  const P = ringArea(ring) < 0 ? [...ring].reverse() : ring;
  const R = ringArea(piece) < 0 ? [...piece].reverse() : piece;
  type X = { p: V2; i: number; s: number; j: number; u: number; into: boolean };
  const xs: X[] = [];
  for (let i = 0; i < P.length; i++) {
    const a = P[i];
    const d = { x: P[(i + 1) % P.length].x - a.x, y: P[(i + 1) % P.length].y - a.y };
    for (let j = 0; j < R.length; j++) {
      const c = R[j];
      const e = { x: R[(j + 1) % R.length].x - c.x, y: R[(j + 1) % R.length].y - c.y };
      const den = d.x * e.y - d.y * e.x;
      const dd = d.x * d.x + d.y * d.y;
      if (Math.abs(den) < 1e-12 * Math.max(1, dd)) {
        // Parallel: lying along each other (on one line, overlapping) is a case this does not handle.
        const t0 = ((c.x - a.x) * d.x + (c.y - a.y) * d.y) / dd;
        const t1 = t0 + (e.x * d.x + e.y * d.y) / dd;
        if (Math.abs((c.x - a.x) * d.y - (c.y - a.y) * d.x) < 1e-9 * Math.sqrt(dd) && Math.max(t0, t1) > 0 && Math.min(t0, t1) < 1) return null;
        continue;
      }
      const s = ((c.x - a.x) * e.y - (c.y - a.y) * e.x) / den;
      const u = ((c.x - a.x) * d.y - (c.y - a.y) * d.x) / den;
      if (s < -1e-9 || s > 1 + 1e-9 || u < -1e-9 || u > 1 + 1e-9) continue;
      if (s < 1e-9 || s > 1 - 1e-9 || u < 1e-9 || u > 1 - 1e-9) return null;
      // The ring's edge runs into the piece where it crosses the piece's edge from its right (outside) to its left (inside).
      xs.push({ p: { x: a.x + d.x * s, y: a.y + d.y * s }, i, s, j, u, into: e.x * d.y - e.y * d.x > 0 });
    }
  }
  if (!xs.length) return R.every((q) => pointIn(q, P)) ? P : null;
  const alongP = [...xs].sort((p, q) => p.i - q.i || p.s - q.s);
  const alongR = [...xs].sort((p, q) => p.j - q.j || p.u - q.u);
  const next = (xs2: X[], x: X) => xs2[(xs2.indexOf(x) + 1) % xs2.length];
  // The corners of a ring met going on from one crossing (on edge `from` at `t0`) to the next (on edge `to` at `t1`).
  const walk = (r: V2[], from: number, t0: number, to: number, t1: number) => {
    const pts: V2[] = [];
    if (from === to && t1 > t0) return pts;
    for (let k = (from + 1) % r.length, g = 0; g <= r.length; g++, k = (k + 1) % r.length) {
      pts.push(r[k]);
      if (k === to) break;
    }
    return pts;
  };
  // Round the outside: along the ring from where it leaves the piece to where it runs into it again, then round the piece's edge
  // (outside the ring) to where the ring comes out of it next.
  const start = alongP.find((x) => !x.into);
  if (!start) return null;
  const out: V2[] = [];
  const seen = new Set<X>();
  let cur = start;
  do {
    if (seen.has(cur) || cur.into) return null;
    seen.add(cur);
    const inn = next(alongP, cur);
    if (!inn.into || seen.has(inn)) return null;
    seen.add(inn);
    out.push(cur.p, ...walk(P, cur.i, cur.s, inn.i, inn.s), inn.p);
    const back = next(alongR, inn);
    out.push(...walk(R, inn.j, inn.u, back.j, back.u));
    cur = back;
  } while (cur !== start);
  if (seen.size !== xs.length) return null;
  return dedupe(out);
}

function segDist(p: V2, a: V2, b: V2): { d: number; t: number } {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
  return { d: Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy), t };
}

/** How far a point is from a ring's edge. (Called for every cell of the house against every roof plane: nothing is allocated.) */
export function ringDist(p: V2, r: V2[]): number {
  let best = Infinity;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const ax = r[j].x;
    const ay = r[j].y;
    const dx = r[i].x - ax;
    const dy = r[i].y - ay;
    const l2 = dx * dx + dy * dy;
    let t = l2 > 0 ? ((p.x - ax) * dx + (p.y - ay) * dy) / l2 : 0;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const ex = p.x - ax - t * dx;
    const ey = p.y - ay - t * dy;
    const d2 = ex * ex + ey * ey;
    if (d2 < best) best = d2;
  }
  return Math.sqrt(best);
}

/** Sutherland-Hodgman: the part of a polygon where f(p) <= 0, for f linear. */
function clipLinear(poly: V2[], f: (p: V2) => number): V2[] {
  const out: V2[] = [];
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i];
    const q = poly[(i + 1) % poly.length];
    const fp = f(p);
    const fq = f(q);
    if (fp <= 0) out.push(p);
    if ((fp < 0 && fq > 0) || (fp > 0 && fq < 0)) {
      const t = fp / (fp - fq);
      out.push({ x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t });
    }
  }
  return out;
}

/** Ear clipping for a simple polygon (the small pieces here are nearly always convex; this copes when they are not). */
export function triangulate(poly: V2[]): [V2, V2, V2][] {
  const pts = dedupe(poly);
  if (pts.length < 3) return [];
  const ccw = ringArea(pts) > 0;
  const idx = pts.map((_, i) => i);
  const tris: [V2, V2, V2][] = [];
  const cr = (o: V2, a: V2, b: V2) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  let guard = 0;
  while (idx.length > 3 && guard++ < 500) {
    let cut = false;
    for (let k = 0; k < idx.length; k++) {
      const a = pts[idx[(k + idx.length - 1) % idx.length]];
      const b = pts[idx[k]];
      const c = pts[idx[(k + 1) % idx.length]];
      const turn = cr(a, b, c);
      if (ccw ? turn <= EPS : turn >= -EPS) continue;
      const tri = [a, b, c];
      const blocked = idx.some((m) => {
        const p = pts[m];
        if (p === a || p === b || p === c) return false;
        return pointIn(p, tri);
      });
      if (blocked) continue;
      tris.push([a, b, c]);
      idx.splice(k, 1);
      cut = true;
      break;
    }
    if (!cut) break;
  }
  if (idx.length === 3) tris.push([pts[idx[0]], pts[idx[1]], pts[idx[2]]]);
  return tris;
}

function dedupe(poly: V2[]): V2[] {
  const out: V2[] = [];
  for (const p of poly) {
    const q = out[out.length - 1];
    if (!q || Math.hypot(p.x - q.x, p.y - q.y) > 1e-7) out.push(p);
  }
  while (out.length > 1 && Math.hypot(out[0].x - out[out.length - 1].x, out[0].y - out[out.length - 1].y) <= 1e-7) out.pop();
  return out;
}

/**
 * The house: `outline` is the building's footprint, `planes` the measured roof planes (their outlines and plane equations,
 * heights from the ground). `angle` puts the house in a given direction (the houses in a row share one). `eaves` is how far the
 * roof stands out past the walls (m): one distance all round, or one for each edge of the outline (from each point to the next;
 * none along a party wall).
 */
export function buildHouse(outline: V2[], planes: RoofIn[], opts: { angle?: number; eaves?: number | number[] } = {}): HouseMesh {
  // Work in the house's own frame (x along its longest wall), so a step between two roofs runs along its walls, straight; everything
  // comes back in the real frame.
  let th = 0;
  let longest = 0;
  for (let i = 0; i < outline.length; i++) {
    const a = outline[i];
    const b = outline[(i + 1) % outline.length];
    const l = Math.hypot(b.x - a.x, b.y - a.y);
    if (l > longest) { longest = l; th = Math.atan2(b.y - a.y, b.x - a.x); }
  }
  if (opts.angle !== undefined) th = opts.angle;
  const co = Math.cos(th);
  const si = Math.sin(th);
  const into = (p: V2): V2 => ({ x: p.x * co + p.y * si, y: -p.x * si + p.y * co });
  const back = (p: V2): V2 => ({ x: p.x * co - p.y * si, y: p.x * si + p.y * co });
  const eaves = typeof opts.eaves === 'number' ? outline.map(() => opts.eaves as number) : opts.eaves && opts.eaves.length === outline.length ? opts.eaves : null;
  const inner = buildFrame(outline.map(into), planes.map((p) => ({ ...p, outer: p.outer.map(into), plane: { a: p.plane.a * co + p.plane.b * si, b: -p.plane.a * si + p.plane.b * co, c: p.plane.c } })), eaves);
  const xyz = (arr: number[]) => {
    const out = arr.slice();
    for (let k = 0; k < out.length; k += 3) {
      const q = back({ x: arr[k], y: arr[k + 1] });
      out[k] = q.x;
      out[k + 1] = q.y;
    }
    return out;
  };
  const back3 = (p: V3): V3 => ({ ...back(p), z: p.z });
  return {
    roof: inner.roof.map(xyz),
    steps: xyz(inner.steps),
    walls: inner.walls.map((w) => ({ ...w, a: back(w.a), b: back(w.b), out: back(w.out) })),
    ...(inner.edge ? { edge: inner.edge.map((w) => ({ ...w, a: back(w.a), b: back(w.b), out: back(w.out) })) } : {}),
    seams: inner.seams.map((s) => ({ ...s, a: back3(s.a), b: back3(s.b) })),
    heightAt: (p: V2) => inner.heightAt(into(p)),
    angle: th,
  };
}

/** One roof that is all of a piece: its height is the highest of a few "lowest of these planes" (a max of mins), so it has no breaks. */
type Section = { planes: number[]; terms: number[][] };

function topOf(E: PlaneEq[], s: Section, x: number, y: number): { h: number; k: number } {
  let h = -Infinity;
  let k = s.planes[0];
  for (const t of s.terms) {
    let lo = Infinity;
    let lk = t[0];
    for (const j of t) {
      const z = zOf(E[j], x, y);
      if (z < lo) { lo = z; lk = j; }
    }
    if (lo > h) { h = lo; k = lk; }
  }
  return { h, k };
}

function nearestOn(p: V2, r: V2[]): { q: V2; d: number } {
  let best = { q: r[0], d: Infinity };
  for (let k = 0; k < r.length; k++) {
    const a = r[k];
    const b = r[(k + 1) % r.length];
    const s = segDist(p, a, b);
    if (s.d < best.d) best = { q: { x: a.x + (b.x - a.x) * s.t, y: a.y + (b.y - a.y) * s.t }, d: s.d };
  }
  return best;
}

/** Points every `step` metres round a ring. */
function alongRing(r: V2[], step: number): V2[] {
  const out: V2[] = [];
  for (let k = 0; k < r.length; k++) {
    const a = r[k];
    const b = r[(k + 1) % r.length];
    const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / step));
    for (let s = 0; s < n; s++) out.push({ x: a.x + ((b.x - a.x) * s) / n, y: a.y + ((b.y - a.y) * s) / n });
  }
  return out;
}

const centroidOf = (r: V2[]) => r.reduce((s, q) => ({ x: s.x + q.x / r.length, y: s.y + q.y / r.length }), { x: 0, y: 0 });

/** The parts of the segment a-b inside a ring, as distances along it. */
function insideParts(a: V2, b: V2, ring: V2[]): [number, number][] {
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  if (len < 1e-9) return [];
  const ts = [0, len];
  for (let k = 0; k < ring.length; k++) {
    const p = ring[k];
    const q = ring[(k + 1) % ring.length];
    const d = { x: b.x - a.x, y: b.y - a.y };
    const e = { x: q.x - p.x, y: q.y - p.y };
    const den = d.x * e.y - d.y * e.x;
    if (Math.abs(den) < 1e-12) continue;
    const s = ((p.x - a.x) * e.y - (p.y - a.y) * e.x) / den;
    const u = ((p.x - a.x) * d.y - (p.y - a.y) * d.x) / den;
    if (s > 0 && s < 1 && u >= -1e-9 && u <= 1 + 1e-9) ts.push(s * len);
  }
  ts.sort((p, q) => p - q);
  const out: [number, number][] = [];
  for (let k = 0; k < ts.length - 1; k++) {
    const t0 = ts[k];
    const t1 = ts[k + 1];
    if (t1 - t0 < 1e-6) continue;
    const m = (t0 + t1) / 2 / len;
    if (!pointIn({ x: a.x + (b.x - a.x) * m, y: a.y + (b.y - a.y) * m }, ring)) continue;
    const last = out[out.length - 1];
    if (last && Math.abs(last[1] - t0) < 1e-6) last[1] = t1;
    else out.push([t0, t1]);
  }
  return out;
}

/**
 * A ring (counter-clockwise) with each edge moved out by its own distance, the corners where the moved edges meet. The ring itself
 * where that would not leave a sound ring.
 */
function grow(ring: V2[], by: number[]): V2[] {
  const n = ring.length;
  const most = Math.max(...by);
  if (!(most > 1e-6)) return ring;
  const line = (i: number) => {
    const a = ring[i];
    const b = ring[(i + 1) % n];
    const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const d = { x: (b.x - a.x) / len, y: (b.y - a.y) / len };
    return { o: { x: a.x + d.y * by[i], y: a.y - d.x * by[i] }, d };
  };
  const out: V2[] = [];
  for (let i = 0; i < n; i++) {
    const P = line((i + n - 1) % n);
    const Q = line(i);
    const den = P.d.x * Q.d.y - P.d.y * Q.d.x;
    if (Math.abs(den) < 1e-6) {
      // Two edges in one line: the corner moved out with each (one point when they move out alike).
      const p = { x: ring[i].x + P.d.y * by[(i + n - 1) % n], y: ring[i].y - P.d.x * by[(i + n - 1) % n] };
      const q = { x: ring[i].x + Q.d.y * by[i], y: ring[i].y - Q.d.x * by[i] };
      out.push(p);
      if (Math.hypot(p.x - q.x, p.y - q.y) > 1e-6) out.push(q);
      continue;
    }
    const t = ((Q.o.x - P.o.x) * Q.d.y - (Q.o.y - P.o.y) * Q.d.x) / den;
    const c = { x: P.o.x + P.d.x * t, y: P.o.y + P.d.y * t };
    // A sharp corner would send the point far out: keep it within reach.
    const far = Math.hypot(c.x - ring[i].x, c.y - ring[i].y);
    out.push(far > 3 * most ? { x: ring[i].x + ((c.x - ring[i].x) * 3 * most) / far, y: ring[i].y + ((c.y - ring[i].y) * 3 * most) / far } : c);
  }
  const r = dedupe(out);
  if (r.length < 3 || ringArea(r) < ringArea(ring) - 1e-9) return ring;
  // No edge may cross another (a narrow yard between two wings closing up).
  const o = (p: V2, q: V2, w: V2) => (q.x - p.x) * (w.y - p.y) - (q.y - p.y) * (w.x - p.x);
  for (let i = 0; i < r.length; i++) {
    for (let j = i + 2; j < r.length; j++) {
      if (i === 0 && j === r.length - 1) continue;
      const a = r[i], b = r[(i + 1) % r.length], c = r[j], d = r[(j + 1) % r.length];
      if (o(a, b, c) * o(a, b, d) < -1e-12 && o(c, d, a) * o(c, d, b) < -1e-12) return ring;
    }
  }
  return r;
}

function buildFrame(outline: V2[], planes: RoofIn[], eaves: number[] | null = null): Omit<HouseMesh, 'angle'> {
  // The walls stand on the outline; the roof covers it and, where it has eaves, stands out past it.
  const flip = ringArea(outline) < 0;
  const wallRing = flip ? [...outline].reverse() : outline;
  const by = eaves && (flip ? eaves.map((_, k) => eaves[(2 * eaves.length - 2 - k) % eaves.length]) : eaves);
  const ring = by ? grow(wallRing, by) : wallRing;
  const drop = ring === wallRing || !by ? 0 : Math.max(...by);
  const E = planes.map((p) => p.plane);
  const outer = planes.map((p) => (ringArea(p.outer) < 0 ? [...p.outer].reverse() : p.outer));
  const areaOf = outer.map((r) => Math.abs(ringArea(r)));
  const roof: number[][] = planes.map(() => []);
  const use = planes.map((_, i) => i).filter((i) => outer[i].length >= 3 && areaOf[i] >= 0.25);
  const edgeWall = (a: V2, b: V2, tops: { t: number; h: number }[]) => {
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    return { a, b, out: { x: (b.y - a.y) / len, y: -(b.x - a.x) / len }, tops };
  };
  if (!use.length) {
    const walls = wallRing.map((a, e) => ({ a, b: wallRing[(e + 1) % wallRing.length] })).filter((w) => Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y) > 1e-3).map((w) => edgeWall(w.a, w.b, [{ t: 0, h: 3 }, { t: Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y), h: 3 }]));
    return { roof, walls, steps: [], seams: [], heightAt: () => 3 };
  }
  const corners = use.flatMap((i) => outer[i].map((q) => zOf(E[i], q.x, q.y)));
  // The lowest the roof goes: a little under the lowest measured corner (and, with eaves, as far again as they run on down).
  const floorH = Math.max(1.8, Math.min(...corners) - 0.3 - drop);
  const capH = Math.max(...corners) + 0.8;
  const clampH = (h: number) => Math.max(floorH, Math.min(capH, h));

  // How far a point is from the box round each plane's patch: no nearer the patch than that, which saves most of the measuring.
  const boxOf = outer.map((r) => {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const q of r) { x0 = Math.min(x0, q.x); y0 = Math.min(y0, q.y); x1 = Math.max(x1, q.x); y1 = Math.max(y1, q.y); }
    return { x0, y0, x1, y1 };
  });
  const boxDist = (p: V2, m: number) => {
    const b = boxOf[m];
    const dx = p.x < b.x0 ? b.x0 - p.x : p.x > b.x1 ? p.x - b.x1 : 0;
    const dy = p.y < b.y0 ? b.y0 - p.y : p.y > b.y1 ? p.y - b.y1 : 0;
    return Math.sqrt(dx * dx + dy * dy);
  };

  // 1. Where each plane was measured: points over its outline, and those well inside it (its ragged edge left out).
  const core = new Map<number, V2[]>();
  for (const i of use) {
    const r = outer[i];
    const xs = r.map((q) => q.x);
    const ys = r.map((q) => q.y);
    const pts: { p: V2; d: number }[] = [];
    const st = Math.max(0.12, Math.min(0.25, Math.sqrt(areaOf[i]) / 12));
    for (let x = Math.min(...xs) + st / 2; x < Math.max(...xs); x += st) {
      for (let y = Math.min(...ys) + st / 2; y < Math.max(...ys); y += st) {
        const p = { x, y };
        if (!pointIn(p, r)) continue;
        // Its distance to its own edge, or to another plane's patch (where two measured patches overlap, neither counts).
        let d = ringDist(p, r);
        for (const k of use) if (k !== i && d > 0 && boxDist(p, k) < d) d = pointIn(p, outer[k]) ? 0 : Math.min(d, ringDist(p, outer[k]));
        pts.push({ p, d });
      }
    }
    let keep = pts.map((q) => q.p);
    for (const e of [0.35, 0.2, 0.1]) {
      const k = pts.filter((q) => q.d >= e);
      if (k.length >= Math.max(6, pts.length * 0.3)) { keep = k.map((q) => q.p); break; }
    }
    core.set(i, keep.length ? keep : [centroidOf(r)]);
  }

  // The outline on a 20 cm grid: each cell with the measured patch nearest to it (and the patch it lies in, if any).
  const G = 0.2;
  const BOUND_M = 0.3;
  const rx = ring.map((q) => q.x);
  const ry = ring.map((q) => q.y);
  const gx0 = Math.min(...rx) - 0.4;
  const gy0 = Math.min(...ry) - 0.4;
  const gnx = Math.ceil((Math.max(...rx) + 0.4 - gx0) / G);
  const gny = Math.ceil((Math.max(...ry) + 0.4 - gy0) / G);
  const cellAt = (k: number): V2 => ({ x: gx0 + ((k % gnx) + 0.5) * G, y: gy0 + (Math.floor(k / gnx) + 0.5) * G });
  const inR = new Uint8Array(gnx * gny);
  const nearP = new Int16Array(gnx * gny).fill(-1);
  const own = new Int16Array(gnx * gny).fill(-1);
  for (let k = 0; k < gnx * gny; k++) {
    const c = cellAt(k);
    if (!pointIn(c, ring)) continue;
    inR[k] = 1;
    let bd = Infinity;
    let bi = -1;
    for (const m of use) {
      if (boxDist(c, m) > bd) continue;
      const d = pointIn(c, outer[m]) ? 0 : ringDist(c, outer[m]);
      // A bounded roof is the nearest only on its own patch (and the blur of its edge).
      if (planes[m].bounded && d > BOUND_M) continue;
      if (d < bd - 1e-9 || (d === 0 && bd === 0 && areaOf[m] < areaOf[bi])) { bd = d; bi = m; }
    }
    nearP[k] = bi;
    if (bd === 0) own[k] = bi;
  }

  // 2. Which planes meet in a ridge, hip or valley. Two patches that come close meet in a fold when the line where their heights
  //    cross runs along where they touch, and near there each is on the same footing over its own patch: each below the other's
  //    extension (a ridge or hip) or each above it (a valley). Where one is above the other on both patches (a house over its porch
  //    or extension, a dormer on a slope) they meet at a step.
  const edges = new Map<number, V2[]>();
  for (const i of use) edges.set(i, alongRing(outer[i], 0.15));
  const meets = (i: number, j: number) => {
    const dA = E[i].a - E[j].a;
    const dB = E[i].b - E[j].b;
    const g = Math.hypot(dA, dB);
    // Distance (on the ground) from the line where the two are level.
    const off = (p: V2) => (g < 1e-6 ? Infinity : Math.abs(zOf(E[i], p.x, p.y) - zOf(E[j], p.x, p.y)) / g);
    let contact = 0;
    let onLine = 0;
    for (const [a, b] of [[i, j], [j, i]]) {
      for (const p of edges.get(a)!) {
        const d = pointIn(p, outer[b]) ? 0 : nearestOn(p, outer[b]).d;
        if (d > 1.0) continue;
        contact++;
        if (off(p) <= 0.8) onLine++;
      }
    }
    // One slope found as two patches (they have one equation): one roof where they touch.
    if (g < 1e-6 && Math.abs(E[i].c - E[j].c) < 0.02) return contact >= 3;
    if (contact < 6 || onLine < 0.3 * contact) return false;
    // Each one's footing near the other: the share of its patch (within 2 m of the other) where it is the higher of the two.
    const footing = (a: number, b: number) => {
      const pts = core.get(a)!;
      let near = pts.filter((p) => (pointIn(p, outer[b]) ? 0 : ringDist(p, outer[b])) <= 2);
      if (near.length < 4) near = [...pts].sort((p, q) => ringDist(p, outer[b]) - ringDist(q, outer[b])).slice(0, 10);
      return near.filter((p) => zOf(E[a], p.x, p.y) > zOf(E[b], p.x, p.y)).length / near.length;
    };
    const fi = footing(i, j);
    const fj = footing(j, i);
    const pure = (f: number) => Math.max(f, 1 - f) >= 0.7;
    return pure(fi) && pure(fj) && fi >= 0.5 === fj >= 0.5;
  };
  const parent = new Map<number, number>(use.map((i) => [i, i]));
  const find = (i: number): number => (parent.get(i) === i ? i : find(parent.get(i)!));
  const met = new Set<number>();
  for (let a = 0; a < use.length; a++) {
    for (let b = a + 1; b < use.length; b++) {
      if (!meets(use[a], use[b])) continue;
      met.add(use[a] * 65536 + use[b]);
      parent.set(find(use[a]), find(use[b]));
    }
  }
  let groups: number[][] = [];
  for (const i of use) {
    const g = groups.find((x) => find(x[0]) === find(i));
    if (g) g.push(i);
    else groups.push([i]);
  }

  // 3. Each roof's shape: plane i's group is the planes that stay above it over all of its own patch; the roof is the highest of
  //    the groups' lowest planes. A ridge or hip (each plane below the other past the line) and a valley (each above) then come out
  //    right by themselves.
  const made = new Map<string, number[][]>();
  const formula = (L: number[]): Section => {
    const key = [...L].sort((p, q) => p - q).join(',');
    let kept = made.get(key);
    if (!kept) {
      const terms: number[][] = [];
      // The near things: a plane that stays above another over most of that one's patch, but not over all of it (see 3b).
      const near: [number, number][] = [];
      for (const i of L) {
        const pts = core.get(i)!;
        const S = [i];
        for (const j of L) {
          if (j === i) continue;
          let ok = 0;
          for (const p of pts) if (zOf(E[j], p.x, p.y) >= zOf(E[i], p.x, p.y) - 0.08) ok++;
          if (ok >= 0.88 * pts.length) S.push(j);
          else if (ok >= 0.5 * pts.length) near.push([i, j]);
        }
        terms.push(S);
      }
      if (L.length >= 3) prune(L, terms, near);
      const sorted = terms.map((t) => [...t].sort((p, q) => p - q));
      // A group that holds all of another's planes is never the highest: leave it out (and any repeat).
      kept = sorted.filter((t, k) => !sorted.some((u, m) => m !== k && u.every((x) => t.includes(x)) && (u.length < t.length || m < k)));
      made.set(key, kept);
    }
    return { planes: L, terms: kept };
  };
  // How far apart two measured patches are (0 where they touch or overlap).
  const gaps = new Map<number, number>();
  const gap = (i: number, j: number) => {
    const key = Math.min(i, j) * 65536 + Math.max(i, j);
    let d = gaps.get(key);
    if (d === undefined) {
      d = Infinity;
      for (const [a, b] of [[i, j], [j, i]]) for (const p of edges.get(a)!) d = Math.min(d, pointIn(p, outer[b]) ? 0 : ringDist(p, outer[b]));
      gaps.set(key, d);
    }
    return d;
  };
  // 3b. A plane comes out on top only where its own group reaches. A plane in another's group (it stays above that one over its
  //     patch) can still come out on top far from where it was measured, where its own group is lower: the side of a wing at the
  //     front cutting a trough into the roof at the back, or the back roof's slope cutting the end off a gable at the front. Such
  //     a plane is taken out of the other's group, when the two do not meet and the roof then fits the measured planes better.
  //     And a near thing is settled the same way, by which roof fits better. A slope can stay above the next one over most of
  //     that one's patch but not all of it (the next one runs on past the hip between them, over a lower end of the house). Left
  //     out of its group, the next slope is drawn on past the hip, high over the whole of this one's own patch; and in or out
  //     hung on a few points at the patch's edge. `near` holds those pairs: [the plane whose group it is, the plane to put in].
  //     S holds each plane's group, in the order of L; it is changed in place.
  const prune = (L: number[], S: number[][], near: [number, number][]) => {
    const n = L.length;
    const at = new Map(L.map((i, k) => [i, k]));
    const inL = new Set(L);
    // Every other cell each way (40 cm apart) of the part of the outline nearest these planes.
    const cells: number[] = [];
    for (let k = 0; k < nearP.length; k++) if (nearP[k] >= 0 && inL.has(nearP[k]) && (k % gnx) % 2 === 0 && Math.floor(k / gnx) % 2 === 0) cells.push(k);
    if (!cells.length) return;
    const Z = L.map((i) => cells.map((k) => { const p = cellAt(k); return zOf(E[i], p.x, p.y); }));
    // The height there of the patch nearest each cell: what the roof should be close to.
    const ref = cells.map((k, c) => Z[at.get(nearP[k])!][c]);
    const local = S.map((s) => s.map((j) => at.get(j)!));
    const score = (T: number[][]) => {
      let fit = 0;
      const out = new Map<number, number>();
      const lo = new Float64Array(n);
      const lk = new Int32Array(n);
      for (let c = 0; c < cells.length; c++) {
        let h = -Infinity;
        for (let t = 0; t < n; t++) {
          let m = Infinity;
          let mk = t;
          for (const j of T[t]) { const z = Z[j][c]; if (z < m) { m = z; mk = j; } }
          lo[t] = m;
          lk[t] = mk;
          if (m > h) h = m;
        }
        fit += Math.min(1, Math.abs(h - ref[c]));
        let ownTop = false;
        for (let t = 0; t < n && !ownTop; t++) if (lo[t] >= h - 0.02 && lk[t] === t) ownTop = true;
        if (ownTop) continue;
        // On top here only through other planes' groups: count it against each of them.
        for (let t = 0; t < n; t++) if (lo[t] >= h - 1e-9 && gap(L[t], L[lk[t]]) > 1) { const key = t * 65536 + lk[t]; out.set(key, (out.get(key) ?? 0) + 1); }
      }
      return { fit, out };
    };
    let cur = score(local);
    for (const [i, j] of near) {
      const t = at.get(i)!;
      const next = local.map((s, m) => (m === t ? [...s, at.get(j)!] : s));
      const e = score(next);
      if (e.fit < cur.fit - 0.1) { local[t] = next[t]; cur = e; }
    }
    const tried = new Set<number>();
    for (let pass = 0; pass < 2 * n; pass++) {
      const cands = [...cur.out.entries()].filter(([key, c]) => c >= 3 && !tried.has(key)).sort((p, q) => q[1] - p[1]);
      let done = false;
      for (const [key] of cands) {
        tried.add(key);
        const t = Math.floor(key / 65536);
        const k = key % 65536;
        const next = local.map((s, m) => (m === t ? s.filter((j) => j !== k) : s));
        const e = score(next);
        if (e.fit < cur.fit - 0.1) { local[t] = next[t]; cur = e; done = true; break; }
      }
      if (!done) break;
    }
    local.forEach((s, t) => { S[t] = s.map((j) => L[j]); });
  };
  // 3c. Which planes make one roof. To begin with every plane is in one roof with those it meets, which is wrong where a lower roof
  //     runs up to a wall of the house: the house's roof, carried on over it, buries it. So the roofs are chosen by what they cost:
  //     how far the roof drawn from them lies from the measured planes (m³: each cell's height against the plane measured nearest
  //     it), plus the walls they put between roofs (m², each counted as STEP_M thick). A plane is taken out of its roof, or two
  //     roofs are made one, while that costs less: so a lower roof deeper than STEP_M gets the wall above it, and a plane its
  //     neighbours only trim at its ragged edge stays in its roof (a wall round it would cost more than the trim).
  const STEP_M = 0.3;
  const coarse: number[] = [];
  for (let k = 0; k < nearP.length; k++) if (nearP[k] >= 0 && (k % gnx) % 2 === 0 && Math.floor(k / gnx) % 2 === 0) coarse.push(k);
  const refZ = coarse.map((k) => { const c = cellAt(k); return zOf(E[nearP[k]], c.x, c.y); });
  const cost = (parts: number[][]) => {
    const F = parts.map(formula);
    const of = new Map<number, number>();
    parts.forEach((g, n) => g.forEach((i) => of.set(i, n)));
    let off = 0;
    let wall = 0;
    for (let c = 0; c < coarse.length; c++) {
      const k = coarse[c];
      const p = cellAt(k);
      const n = of.get(nearP[k])!;
      off += Math.min(3, Math.abs(clampH(topOf(E, F[n], p.x, p.y).h) - refZ[c])) * 4 * G * G;
      // The wall between this cell and the next one along, and the next one up, where they are in different roofs.
      for (const d of [2, 2 * gnx]) {
        const k2 = k + d;
        if ((d === 2 && (k % gnx) + 2 >= gnx) || k2 >= nearP.length || nearP[k2] < 0) continue;
        const n2 = of.get(nearP[k2])!;
        if (n2 === n) continue;
        const q = cellAt(k2);
        const m = { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 };
        wall += 2 * G * Math.abs(clampH(topOf(E, F[n], m.x, m.y).h) - clampH(topOf(E, F[n2], m.x, m.y).h));
      }
    }
    return off + STEP_M * wall;
  };
  if (use.length >= 2 && coarse.length) {
    let cur = cost(groups);
    for (let pass = 0; pass < 3 * use.length; pass++) {
      let best: { parts: number[][]; c: number } | null = null;
      // A plane out of its roof: tried for each plane its roof does not reproduce over its patch, and for what buries or cuts it.
      for (const L of groups) {
        if (L.length < 2) continue;
        const sec = formula(L);
        const cand = new Set<number>();
        for (const i of L) {
          const pts = core.get(i)!;
          let ok = 0;
          const by = new Map<number, number>();
          for (const p of pts) {
            const t = topOf(E, sec, p.x, p.y);
            if (Math.abs(t.h - zOf(E[i], p.x, p.y)) <= 0.2) ok++;
            else by.set(t.k, (by.get(t.k) ?? 0) + 1);
          }
          if (ok >= 0.8 * pts.length) continue;
          cand.add(i);
          const culprit = [...by.entries()].sort((p, q) => q[1] - p[1])[0]?.[0];
          if (culprit !== undefined) cand.add(culprit);
        }
        for (const i of cand) {
          const parts = groups.map((g) => (g === L ? g.filter((x) => x !== i) : g)).concat([[i]]);
          const c = cost(parts);
          if (c < cur - 0.05 && (!best || c < best.c)) best = { parts, c };
        }
      }
      // Two roofs as one, where planes of theirs meet: taken when it costs no more (so two halves of one lower roof, each taken
      // out of the house's roof, come together again).
      if (!best) {
        for (let a = 0; a < groups.length && !best; a++) {
          for (let b = a + 1; b < groups.length; b++) {
            if (!groups[a].some((i) => groups[b].some((j) => met.has(Math.min(i, j) * 65536 + Math.max(i, j))))) continue;
            const parts = groups.filter((_, n) => n !== a && n !== b).concat([[...groups[a], ...groups[b]]]);
            const c = cost(parts);
            if (c <= cur + 1e-6) { best = { parts, c }; break; }
          }
        }
      }
      if (!best) break;
      groups = best.parts;
      cur = best.c;
    }
  }
  const secs = groups.map(formula);
  const secOf = new Map<number, number>();
  secs.forEach((s, k) => s.planes.forEach((i) => secOf.set(i, k)));

  // 4. Where each roof is. Every point of the outline goes with the nearest measured patch; the biggest roof is the main one, and
  //    each other roof gets the rectangle (along the house's walls) that best covers its points without taking in the patches of
  //    another: so the step between two roofs is a straight wall.
  const vor = new Int16Array(gnx * gny).fill(-1);
  for (let k = 0; k < vor.length; k++) if (nearP[k] >= 0) vor[k] = secOf.get(nearP[k])!;
  const count = secs.map(() => 0);
  for (let k = 0; k < vor.length; k++) if (vor[k] >= 0) count[vor[k]]++;
  const main = count.indexOf(Math.max(...count));
  type Rect = { s: number; x0: number; x1: number; y0: number; y1: number };
  const rects: Rect[] = [];
  // The outline's walls that run along the frame's axes, as lines a step between two roofs can lie on: where each is (its x or y)
  // and the stretch it covers. A roof standing over a lower one overhangs the wall between them, so its measured patch runs on
  // past the wall by its eaves: the line between the two roofs is the wall's own where the outline has one within SNAP_M that
  // the line runs along or carries on from (not the line of some wall at the far end of the house).
  type WallLine = { v: number; lo: number; hi: number; reach: number };
  const wallsX: WallLine[] = [];
  const wallsY: WallLine[] = [];
  for (let k = 0; k < wallRing.length; k++) {
    const a = wallRing[k];
    const b = wallRing[(k + 1) % wallRing.length];
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (len < 0.3) continue;
    // A wall's line carries on about as far again as the wall is long.
    const reach = Math.max(1, len);
    if (Math.abs(b.x - a.x) <= 0.035 * len) wallsX.push({ v: (a.x + b.x) / 2, lo: Math.min(a.y, b.y), hi: Math.max(a.y, b.y), reach });
    else if (Math.abs(b.y - a.y) <= 0.035 * len) wallsY.push({ v: (a.y + b.y) / 2, lo: Math.min(a.x, b.x), hi: Math.max(a.x, b.x), reach });
  }
  const SNAP_M = 0.7;
  // The nearest such line to a side at `v` that covers `lo` to `hi` (far off when there is none).
  const snap = (v: number, lo: number, hi: number, to: WallLine[]) => {
    let best = Infinity;
    for (const w of to) if (Math.max(lo, w.lo) - Math.min(hi, w.hi) <= w.reach && Math.abs(w.v - v) < Math.abs(best - v)) best = w.v;
    return best;
  };
  for (let s = 0; s < secs.length; s++) {
    if (s === main || !count[s]) continue;
    // How far this roof stands from the main one over each cell: where they are one height (one slope found as two patches, one
    // of them in this roof) it does not matter whose the cell is, and no wall is wanted there.
    const apart = new Float32Array(gnx * gny);
    for (let k = 0; k < apart.length; k++) {
      if (!inR[k]) continue;
      const c = cellAt(k);
      apart[k] = Math.min(1, Math.abs(clampH(topOf(E, secs[s], c.x, c.y).h) - clampH(topOf(E, secs[main], c.x, c.y).h)) / 0.5);
    }
    // Score of a cell for roof s: its own points count for it, the main roof's nearer points against it (both by how far apart the
    // two roofs are there), another roof's nearer points against it, and another roof's measured patch strongly against it;
    // outside the outline costs nothing (the footprint is the rectangle within the outline).
    const covered = new Uint8Array(gnx * gny);
    for (let round = 0; round < 3; round++) {
      const w = new Float64Array(gnx * gny);
      let left = 0;
      for (let k = 0; k < w.length; k++) {
        if (!inR[k]) continue;
        if (own[k] >= 0 && secOf.get(own[k]) !== s) w[k] = -8;
        else if (vor[k] === s) { w[k] = covered[k] ? 0 : apart[k] - 0.01; if (!covered[k] && apart[k] > 0.3) left++; }
        else if (vor[k] === main) w[k] = -apart[k] - 0.01;
        else w[k] = -1;
      }
      if (left < Math.max(8, round ? 50 : 0)) break;
      // The best rectangle, searched near this roof's points (prefix sums make each rectangle's score quick).
      let i0 = gnx, i1 = -1, j0 = gny, j1 = -1;
      for (let j = 0; j < gny; j++) for (let i = 0; i < gnx; i++) if (vor[j * gnx + i] === s && !covered[j * gnx + i] && inR[j * gnx + i]) { i0 = Math.min(i0, i); i1 = Math.max(i1, i); j0 = Math.min(j0, j); j1 = Math.max(j1, j); }
      i0 = Math.max(0, i0 - 5); i1 = Math.min(gnx - 1, i1 + 5); j0 = Math.max(0, j0 - 5); j1 = Math.min(gny - 1, j1 + 5);
      const W = i1 - i0 + 2;
      const pre = new Float64Array(W * (j1 - j0 + 2));
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) pre[(j - j0 + 1) * W + (i - i0 + 1)] = w[j * gnx + i] + pre[(j - j0) * W + (i - i0 + 1)] + pre[(j - j0 + 1) * W + (i - i0)] - pre[(j - j0) * W + (i - i0)];
      const sum = (a: number, b: number, c: number, d: number) => pre[(d - j0 + 1) * W + (b - i0 + 1)] - pre[(c - j0) * W + (b - i0 + 1)] - pre[(d - j0 + 1) * W + (a - i0)] + pre[(c - j0) * W + (a - i0)];
      let best = { v: 0, a: 0, b: -1, c: 0, d: -1 };
      for (let c = j0; c <= j1; c++) for (let d = c; d <= j1; d++) for (let a = i0; a <= i1; a++) for (let b = a; b <= i1; b++) {
        const v = sum(a, b, c, d);
        if (v > best.v) best = { v, a, b, c, d };
      }
      if (best.b < best.a || best.v < Math.max(6, left * 0.2)) break;
      for (let j = best.c; j <= best.d; j++) for (let i = best.a; i <= best.b; i++) covered[j * gnx + i] = 1;
      // A side with roof beyond it goes on the outline's own lines where they are close (an extension's side wall carries on the
      // house's); a side at the roof's edge goes well past it, so the eaves there are this roof's too.
      const r: Rect = { s, x0: gx0 + best.a * G, x1: gx0 + (best.b + 1) * G, y0: gy0 + best.c * G, y1: gy0 + (best.d + 1) * G };
      const roofPast = (i0: number, i1: number, j0: number, j1: number) => {
        for (let j = Math.max(0, j0); j <= Math.min(gny - 1, j1); j++) for (let i = Math.max(0, i0); i <= Math.min(gnx - 1, i1); i++) if (inR[j * gnx + i]) return true;
        return false;
      };
      const was = { ...r };
      const sides = [
        ['x0', wallsX, was.y0, was.y1, roofPast(best.a - 1, best.a - 1, best.c, best.d), -0.5],
        ['x1', wallsX, was.y0, was.y1, roofPast(best.b + 1, best.b + 1, best.c, best.d), 0.5],
        ['y0', wallsY, was.x0, was.x1, roofPast(best.a, best.b, best.c - 1, best.c - 1), -0.5],
        ['y1', wallsY, was.x0, was.x1, roofPast(best.a, best.b, best.d + 1, best.d + 1), 0.5],
      ] as const;
      for (const [key, to, lo, hi, inside, out] of sides) {
        if (!inside) { r[key] += out; continue; }
        const v = snap(r[key], lo, hi, to);
        if (Math.abs(v - r[key]) <= SNAP_M) r[key] = v;
      }
      // A strip under a metre wide that stands little clear of the main roof is the ragged edge of a patch, not a roof.
      let clear = 0;
      let cells = 0;
      for (let j = best.c; j <= best.d; j++) for (let i = best.a; i <= best.b; i++) if (inR[j * gnx + i]) { clear += apart[j * gnx + i] * 0.5; cells++; }
      const strip = Math.min(r.x1 - r.x0, r.y1 - r.y0) < 1 && clear < 0.6 * cells;
      if (r.x1 - r.x0 > 0.3 && r.y1 - r.y0 > 0.3 && !strip) rects.push(r);
    }
  }
  // Where two rectangles overlap the smaller has the say (so they are looked through smallest first).
  rects.sort((p, q) => (p.x1 - p.x0) * (p.y1 - p.y0) - (q.x1 - q.x0) * (q.y1 - q.y0));
  // 4b. The strips between. A rectangle seldom ends exactly where the next lower roof's begins, or at the building's edge, and what
  //     is left between them would be drawn as the main roof carried on: a fin or a slot up to a metre or so wide beside the lower
  //     roof. Such a strip (no deeper than GAP_M, a rectangle on one side of it and another, or one of the outline's walls, on the
  //     other) goes to the lower roof most of it is nearest, unless the main roof was measured there or most of it is nearest that.
  //     (Never to a bounded roof: that one is where it was found and nowhere else.) The strips come after every rectangle, so they
  //     take only what no rectangle has.
  const GAP_M = 1.2;
  {
    const bands: Omit<Rect, 's'>[] = [];
    // Whether the building carries on past a wall's line (then a strip stops at the line; at the building's edge it takes the eaves too).
    const past = (x0: number, x1: number, y0: number, y1: number) => {
      for (let k = 0; k < inR.length; k++) {
        if (!inR[k]) continue;
        const c = cellAt(k);
        if (c.x > x0 && c.x < x1 && c.y > y0 && c.y < y1) return true;
      }
      return false;
    };
    for (const r of rects) {
      for (const q of rects) {
        if (q === r) continue;
        if (q.y0 - r.y1 > 0.02 && q.y0 - r.y1 <= GAP_M && Math.min(r.x1, q.x1) - Math.max(r.x0, q.x0) >= 0.4) bands.push({ x0: Math.max(r.x0, q.x0), x1: Math.min(r.x1, q.x1), y0: r.y1, y1: q.y0 });
        if (q.x0 - r.x1 > 0.02 && q.x0 - r.x1 <= GAP_M && Math.min(r.y1, q.y1) - Math.max(r.y0, q.y0) >= 0.4) bands.push({ x0: r.x1, x1: q.x0, y0: Math.max(r.y0, q.y0), y1: Math.min(r.y1, q.y1) });
      }
      for (const w of wallsY) {
        const lo = Math.max(r.x0, w.lo);
        const hi = Math.min(r.x1, w.hi);
        if (hi - lo < 0.4) continue;
        if (w.v - r.y1 > 0.02 && w.v - r.y1 <= GAP_M) bands.push({ x0: lo, x1: hi, y0: r.y1, y1: past(lo, hi, w.v + 0.3, w.v + 0.7) ? w.v : w.v + 0.5 });
        if (r.y0 - w.v > 0.02 && r.y0 - w.v <= GAP_M) bands.push({ x0: lo, x1: hi, y0: past(lo, hi, w.v - 0.7, w.v - 0.3) ? w.v : w.v - 0.5, y1: r.y0 });
      }
      for (const w of wallsX) {
        const lo = Math.max(r.y0, w.lo);
        const hi = Math.min(r.y1, w.hi);
        if (hi - lo < 0.4) continue;
        if (w.v - r.x1 > 0.02 && w.v - r.x1 <= GAP_M) bands.push({ x0: r.x1, x1: past(w.v + 0.3, w.v + 0.7, lo, hi) ? w.v : w.v + 0.5, y0: lo, y1: hi });
        if (r.x0 - w.v > 0.02 && r.x0 - w.v <= GAP_M) bands.push({ x0: past(w.v - 0.7, w.v - 0.3, lo, hi) ? w.v : w.v - 0.5, x1: r.x0, y0: lo, y1: hi });
      }
    }
    for (const b of bands) {
      let free = 0;
      let mains = 0;
      let measured = 0;
      const near = new Map<number, number>();
      for (let k = 0; k < inR.length; k++) {
        if (!inR[k]) continue;
        const c = cellAt(k);
        if (!(c.x > b.x0 && c.x < b.x1 && c.y > b.y0 && c.y < b.y1)) continue;
        // Cells a rectangle has already (one of the first, or a strip given before this one) are not this strip's to give.
        if (rects.some((r) => c.x > r.x0 && c.x < r.x1 && c.y > r.y0 && c.y < r.y1)) continue;
        free++;
        if (vor[k] === main) mains++;
        else if (!secs[vor[k]].planes.every((i) => planes[i].bounded)) near.set(vor[k], (near.get(vor[k]) ?? 0) + 1);
        if (own[k] >= 0 && secOf.get(own[k]) === main) measured++;
      }
      const to = [...near.entries()].sort((p, q) => q[1] - p[1])[0];
      if (!free || !to || mains > 0.5 * free || measured > 0.3 * free) continue;
      rects.push({ s: to[0], ...b });
    }
  }
  /** The roof over a point within the walls: a lower roof's where one of their rectangles holds the point, else the main one. */
  const within = (p: V2) => {
    for (const r of rects) if (p.x > r.x0 && p.x < r.x1 && p.y > r.y0 && p.y < r.y1) return r.s;
    return main;
  };
  const heightOfSec = (s: number, p: V2) => clampH(topOf(E, secs[s], p.x, p.y).h);
  // 4c. The roof is worked out in cells along the frame, cut at the rectangles' sides, the walls' own lines and the roof's edge,
  //     one roof to a cell.
  const lines = (vals: number[], extra: number[]) => {
    const v = [...new Set([...vals, ...extra.filter((x) => x > Math.min(...vals) && x < Math.max(...vals))])].sort((p, q) => p - q);
    const out: number[] = [v[0]];
    for (let k = 1; k < v.length; k++) {
      const n = Math.max(1, Math.ceil((v[k] - v[k - 1]) / 0.6 - 1e-9));
      for (let s = 1; s <= n; s++) out.push(v[k - 1] + ((v[k] - v[k - 1]) * s) / n);
    }
    return out.filter((x, k) => k === 0 || x - out[k - 1] > 1e-6);
  };
  const XS = lines(rx, [...rects.flatMap((r) => [r.x0, r.x1]), ...wallRing.map((q) => q.x)]);
  const YS = lines(ry, [...rects.flatMap((r) => [r.y0, r.y1]), ...wallRing.map((q) => q.y)]);
  /**
   * The roof over the cell with its middle at `c`. A cell outside the walls is roof standing out past a wall (its eaves, or the
   * verge of a gable): the edge of the roof that stands on that wall, so it is the roof just inside the wall nearest it. Left to the
   * rectangles, the eaves of a lower roof's wall can fall outside its rectangle and be drawn as the main roof carried on: a slab
   * as high as the house, standing on the lower roof's wall. Where two walls are as near as each other (the inside corner where a
   * lower roof's wall meets the house's), the higher roof's edge is drawn: it is the one seen from above.
   */
  const roofOver = (c: V2) => {
    if (pointIn(c, wallRing)) return within(c);
    const near: { d: number; s: number }[] = [];
    for (let k = 0; k < wallRing.length; k++) {
      const a = wallRing[k];
      const b = wallRing[(k + 1) % wallRing.length];
      const len = Math.hypot(b.x - a.x, b.y - a.y);
      if (len < 1e-6) continue;
      const { d, t } = segDist(c, a, b);
      const q = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
      // Just inside the wall: on from the cell through the nearest point of the wall (square in from a cell on the wall's own line).
      const on = d > 1e-6 ? { x: (q.x - c.x) / d, y: (q.y - c.y) / d } : { x: -(b.y - a.y) / len, y: (b.x - a.x) / len };
      const inn = { x: q.x + on.x * JUST_IN_M, y: q.y + on.y * JUST_IN_M };
      if (pointIn(inn, wallRing)) near.push({ d, s: within(inn) });
    }
    if (!near.length) return within(c);
    const least = Math.min(...near.map((w) => w.d));
    return near.filter((w) => w.d <= least + AS_NEAR_M).reduce((p, w) => (heightOfSec(w.s, c) > heightOfSec(p.s, c) ? w : p)).s;
  };
  const nx = XS.length - 1;
  const ny = YS.length - 1;
  const roofOf = new Int16Array(Math.max(0, nx * ny)).fill(-1);
  /** Which of the strips between a list of lines a value lies in (the first or the last for a value outside them all). */
  const stripOf = (ls: number[], v: number) => {
    let lo = 0;
    let hi = ls.length - 2;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (ls[mid] <= v) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  };
  const secAt = (p: V2) => {
    if (nx < 1 || ny < 1) return within(p);
    const a = stripOf(XS, p.x);
    const b = stripOf(YS, p.y);
    const k = b * nx + a;
    if (roofOf[k] < 0) roofOf[k] = roofOver({ x: (XS[a] + XS[a + 1]) / 2, y: (YS[b] + YS[b + 1]) / 2 });
    return roofOf[k];
  };
  const heightAt = (p: V2) => heightOfSec(secAt(p), p);
  const pairs = secs.map((s) => {
    const out: [number, number][] = [];
    for (let a = 0; a < s.planes.length; a++) for (let b = a + 1; b < s.planes.length; b++) out.push([s.planes[a], s.planes[b]]);
    return out;
  });

  // 5. The roof itself: the outline cut into those cells, each cell cut again wherever two of its roof's planes cross; every piece
  //    then lies under one plane, which is the roof there. So the pieces meet exactly at every ridge, hip and valley, and the roof
  //    has no gaps and no breaks except the steps between roofs.
  const cut = (poly: V2[], pr: [number, number][]): V2[][] => {
    let pieces = [poly];
    for (const [i, j] of pr) {
      const f = (p: V2) => zOf(E[i], p.x, p.y) - zOf(E[j], p.x, p.y);
      const next: V2[][] = [];
      for (const pc of pieces) {
        let lo = Infinity;
        let hi = -Infinity;
        for (const q of pc) { const v = f(q); lo = Math.min(lo, v); hi = Math.max(hi, v); }
        if (lo >= -1e-9 || hi <= 1e-9) { next.push(pc); continue; }
        const A = clipLinear(pc, f);
        const B = clipLinear(pc, (p) => -f(p));
        if (A.length >= 3 && Math.abs(ringArea(A)) > 1e-9) next.push(A);
        if (B.length >= 3 && Math.abs(ringArea(B)) > 1e-9) next.push(B);
      }
      pieces = next;
    }
    return pieces;
  };
  for (let b = 0; b < YS.length - 1; b++) {
    for (let a = 0; a < XS.length - 1; a++) {
      let piece = ring;
      piece = clipLinear(piece, (p) => XS[a] - p.x);
      piece = clipLinear(piece, (p) => p.x - XS[a + 1]);
      piece = clipLinear(piece, (p) => YS[b] - p.y);
      piece = clipLinear(piece, (p) => p.y - YS[b + 1]);
      if (piece.length < 3 || Math.abs(ringArea(piece)) < 1e-7) continue;
      const s = secAt({ x: (XS[a] + XS[a + 1]) / 2, y: (YS[b] + YS[b + 1]) / 2 });
      for (const tri of triangulate(piece)) {
        for (const pc of cut(tri, pairs[s])) {
          const c = centroidOf(pc);
          const k = topOf(E, secs[s], c.x, c.y).k;
          for (let m = 1; m < pc.length - 1; m++) for (const q of [pc[0], pc[m], pc[m + 1]]) roof[k].push(q.x, q.y, clampH(zOf(E[k], q.x, q.y)));
        }
      }
    }
  }

  // 6. Along a line on the roof: the height of roof s at the points where it bends (where two of its planes cross).
  const profile = (a: V2, b: V2, t0: number, t1: number, s: number) => {
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    const at = (t: number) => ({ x: a.x + ((b.x - a.x) * t) / len, y: a.y + ((b.y - a.y) * t) / len });
    const ts = [t0, t1];
    for (const [i, j] of pairs[s]) {
      const f = (t: number) => { const p = at(t); return zOf(E[i], p.x, p.y) - zOf(E[j], p.x, p.y); };
      const f0 = f(t0);
      const f1 = f(t1);
      if (f0 * f1 < 0) ts.push(t0 + ((t1 - t0) * f0) / (f0 - f1));
    }
    ts.sort((p, q) => p - q);
    return ts.map((t) => ({ t, h: clampH(topOf(E, secs[s], at(t).x, at(t).y).h) }));
  };
  // Where a line crosses the cell lines (the only places the roof under it can change).
  const crossings = (a: V2, b: V2) => {
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    const ts = [0, len];
    for (const x of XS) if ((a.x - x) * (b.x - x) < 0) ts.push((len * (x - a.x)) / (b.x - a.x));
    for (const y of YS) if ((a.y - y) * (b.y - y) < 0) ts.push((len * (y - a.y)) / (b.y - a.y));
    return [...new Set(ts)].sort((p, q) => p - q);
  };

  // The outside walls: their tops follow the roof's edge; where one roof gives way to another on the wall line, straight up or down.
  const along = (r: V2[]) => {
    const out: HouseMesh['walls'] = [];
    for (let e = 0; e < r.length; e++) {
      const a = r[e];
      const b = r[(e + 1) % r.length];
      const len = Math.hypot(b.x - a.x, b.y - a.y);
      if (len < 1e-3) continue;
      const inward = { x: -(b.y - a.y) / len, y: (b.x - a.x) / len };
      const T = crossings(a, b);
      const tops: { t: number; h: number }[] = [];
      for (let k = 0; k < T.length - 1; k++) {
        if (T[k + 1] - T[k] < 1e-7) continue;
        const tm = (T[k] + T[k + 1]) / 2;
        const s = secAt({ x: a.x + ((b.x - a.x) * tm) / len + inward.x * 1e-4, y: a.y + ((b.y - a.y) * tm) / len + inward.y * 1e-4 });
        for (const p of profile(a, b, T[k], T[k + 1], s)) {
          const last = tops[tops.length - 1];
          if (last && Math.abs(last.t - p.t) < 1e-7 && Math.abs(last.h - p.h) < 1e-7) continue;
          tops.push(p);
        }
      }
      out.push(edgeWall(a, b, tops));
    }
    return out;
  };
  const walls = along(wallRing);
  const edge = ring === wallRing ? undefined : along(ring);

  // The steps between two roofs: a wall from the lower roof up to the higher along the line between them, within the walls.
  const steps: number[] = [];
  const stepAlong = (a: V2, b: V2, s1: number, s2: number) => {
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    const n = { x: -(b.y - a.y) / len, y: (b.x - a.x) / len };
    for (const [t0, t1] of insideParts(a, b, wallRing)) {
      // Only where there is building on both sides. Out past the walls a change of roof is one roof's edge over another in the
      // air (the eaves of the house ending over a lean-to's), with no wall under it; and along a wall's own line the wall is
      // already drawn up to the roof it carries. A step drawn there is a fin of wall standing on the eaves.
      const tm = (t0 + t1) / 2;
      const m = { x: a.x + ((b.x - a.x) * tm) / len, y: a.y + ((b.y - a.y) * tm) / len };
      if (!pointIn({ x: m.x + n.x * 0.01, y: m.y + n.y * 0.01 }, wallRing) || !pointIn({ x: m.x - n.x * 0.01, y: m.y - n.y * 0.01 }, wallRing)) continue;
      const ts = [...new Set([...profile(a, b, t0, t1, s1), ...profile(a, b, t0, t1, s2)].map((p) => p.t))].sort((p, q) => p - q);
      const at = (t: number) => ({ x: a.x + ((b.x - a.x) * t) / len, y: a.y + ((b.y - a.y) * t) / len });
      const hs = (t: number) => { const p = at(t); return [heightOfSec(s1, p), heightOfSec(s2, p)]; };
      // Where the two roofs cross along the line, the wall pinches to nothing.
      const all: number[] = [];
      for (let k = 0; k < ts.length; k++) {
        all.push(ts[k]);
        if (k < ts.length - 1) {
          const [p1, p2] = hs(ts[k]);
          const [q1, q2] = hs(ts[k + 1]);
          const d0 = p1 - p2;
          const d1 = q1 - q2;
          if (d0 * d1 < 0) all.push(ts[k] + ((ts[k + 1] - ts[k]) * d0) / (d0 - d1));
        }
      }
      all.sort((p, q) => p - q);
      for (let k = 0; k < all.length - 1; k++) {
        const p = at(all[k]);
        const q = at(all[k + 1]);
        const [p1, p2] = hs(all[k]);
        const [q1, q2] = hs(all[k + 1]);
        if (Math.max(Math.abs(p1 - p2), Math.abs(q1 - q2)) < 0.03) continue;
        steps.push(p.x, p.y, Math.min(p1, p2), q.x, q.y, Math.min(q1, q2), q.x, q.y, Math.max(q1, q2), p.x, p.y, Math.max(p1, p2));
      }
    }
  };
  for (let b = 0; b < YS.length - 1; b++) {
    for (let a = 0; a < XS.length - 1; a++) {
      const here = secAt({ x: (XS[a] + XS[a + 1]) / 2, y: (YS[b] + YS[b + 1]) / 2 });
      if (a + 1 < XS.length - 1) {
        const east = secAt({ x: (XS[a + 1] + XS[a + 2]) / 2, y: (YS[b] + YS[b + 1]) / 2 });
        if (east !== here) stepAlong({ x: XS[a + 1], y: YS[b] }, { x: XS[a + 1], y: YS[b + 1] }, here, east);
      }
      if (b + 1 < YS.length - 1) {
        const north = secAt({ x: (XS[a] + XS[a + 1]) / 2, y: (YS[b + 1] + YS[b + 2]) / 2 });
        if (north !== here) stepAlong({ x: XS[a], y: YS[b + 1] }, { x: XS[a + 1], y: YS[b + 1] }, here, north);
      }
    }
  }

  // 7. The lines of the roof to draw: where two planes of one roof meet, a ridge (level), a hip (sloping, the roof falls away on
  //    both sides) or a valley (the roof rises on both sides).
  const seams: HouseMesh['seams'] = [];
  for (let s = 0; s < secs.length; s++) {
    for (const [i, j] of pairs[s]) {
      // The line where planes i and j are level, across the outline's box.
      const dA = E[i].a - E[j].a;
      const dB = E[i].b - E[j].b;
      const dC = E[i].c - E[j].c;
      const g = Math.hypot(dA, dB);
      if (g < 1e-6) continue;
      const o = { x: (-dA * dC) / (g * g), y: (-dB * dC) / (g * g) };
      const dir = { x: -dB / g, y: dA / g };
      const mid = { x: gx0 + (gnx * G) / 2, y: gy0 + (gny * G) / 2 };
      const half = Math.hypot(gnx * G, gny * G) / 2 + 1;
      const tc = (mid.x - o.x) * dir.x + (mid.y - o.y) * dir.y;
      const a = { x: o.x + dir.x * (tc - half), y: o.y + dir.y * (tc - half) };
      const b = { x: o.x + dir.x * (tc + half), y: o.y + dir.y * (tc + half) };
      const nrm = { x: dA / g, y: dB / g };
      for (const [t0, t1] of insideParts(a, b, ring)) {
        // Cut where the line crosses cell lines (the roof can change there) and the other planes' lines.
        const ts = crossings(a, b).filter((t) => t > t0 && t < t1);
        ts.push(t0, t1);
        for (const [p, q] of pairs[s]) {
          if ((p === i && q === j) || (p === j && q === i)) continue;
          const f = (t: number) => { const m = { x: a.x + (dir.x * t), y: a.y + (dir.y * t) }; return zOf(E[p], m.x, m.y) - zOf(E[q], m.x, m.y); };
          const f0 = f(t0);
          const f1 = f(t1);
          if (f0 * f1 < 0) ts.push(t0 + ((t1 - t0) * f0) / (f0 - f1));
        }
        ts.sort((p, q) => p - q);
        let run: { a: V3; b: V3; kind: 'ridge' | 'hip' | 'valley' } | null = null;
        for (let k = 0; k < ts.length - 1; k++) {
          if (ts[k + 1] - ts[k] < 1e-6) continue;
          const tm = (ts[k] + ts[k + 1]) / 2;
          const m = { x: a.x + dir.x * tm, y: a.y + dir.y * tm };
          const e = 0.02;
          const pi = { x: m.x + nrm.x * e, y: m.y + nrm.y * e };
          const pj = { x: m.x - nrm.x * e, y: m.y - nrm.y * e };
          let ok = secAt(pi) === s && secAt(pj) === s;
          let kind: 'ridge' | 'hip' | 'valley' = 'ridge';
          if (ok) {
            const ki = topOf(E, secs[s], pi.x, pi.y).k;
            const kj = topOf(E, secs[s], pj.x, pj.y).k;
            const h = topOf(E, secs[s], m.x, m.y).h;
            ok = ((ki === i && kj === j) || (ki === j && kj === i)) && Math.abs(h - zOf(E[i], m.x, m.y)) < 1e-6;
            if (ok) {
              // On plane ki's side, the other plane is above it (a ridge or hip) or below it (a valley).
              const other = ki === i ? j : i;
              const convex = zOf(E[other], pi.x, pi.y) > zOf(E[ki], pi.x, pi.y);
              const p0 = { x: a.x + dir.x * ts[k], y: a.y + dir.y * ts[k] };
              const p1 = { x: a.x + dir.x * ts[k + 1], y: a.y + dir.y * ts[k + 1] };
              const level = Math.abs(zOf(E[i], p1.x, p1.y) - zOf(E[i], p0.x, p0.y)) / Math.max(1e-6, ts[k + 1] - ts[k]) < 0.05;
              kind = !convex ? 'valley' : level ? 'ridge' : 'hip';
            }
          }
          const p0 = { x: a.x + dir.x * ts[k], y: a.y + dir.y * ts[k] };
          const p1 = { x: a.x + dir.x * ts[k + 1], y: a.y + dir.y * ts[k + 1] };
          if (ok && run && run.kind === kind && Math.hypot(run.b.x - p0.x, run.b.y - p0.y) < 1e-6) {
            run.b = { ...p1, z: clampH(zOf(E[i], p1.x, p1.y)) };
          } else {
            if (run && Math.hypot(run.b.x - run.a.x, run.b.y - run.a.y) > 0.25) seams.push(run);
            run = ok ? { a: { ...p0, z: clampH(zOf(E[i], p0.x, p0.y)) }, b: { ...p1, z: clampH(zOf(E[i], p1.x, p1.y)) }, kind } : null;
          }
        }
        if (run && Math.hypot(run.b.x - run.a.x, run.b.y - run.a.y) > 0.25) seams.push(run);
      }
    }
  }
  return { roof, walls, steps, seams, heightAt, ...(edge ? { edge } : {}) };
}

/** The lowest the roof comes along a wall (or along the part of it from `t0` to `t1` metres): windows and doors stay under it. */
export function wallClear(w: HouseMesh['walls'][number], t0 = -Infinity, t1 = Infinity): number {
  const tops = w.tops;
  let m = Infinity;
  for (const p of tops) if (p.t >= t0 && p.t <= t1) m = Math.min(m, p.h);
  // And where the part starts and ends, between the points round it.
  for (const t of [t0, t1]) {
    for (let k = 0; k < tops.length - 1; k++) {
      const p = tops[k];
      const q = tops[k + 1];
      if (q.t - p.t > 1e-9 && t >= p.t && t <= q.t) m = Math.min(m, p.h + ((q.h - p.h) * (t - p.t)) / (q.t - p.t));
    }
  }
  return Number.isFinite(m) ? m : Math.min(...tops.map((p) => p.h));
}

/** The shortest wall (m) that takes a window or a door: one opening with a brick's length and a bit of wall either side of it. */
const OPEN_MIN_M = 1.7;

/**
 * Windows and a door for one wall: evenly spaced, at each place a row per storey that fits under the roof there (`clear` is the
 * roof's lowest over a part of the wall, or one height for all of it). `door` puts the front door on the ground floor in place of
 * one window. Positions are distances along the wall and heights of the opening's middle.
 */
export function openings(len: number, clear: number | ((t0: number, t1: number) => number), door: boolean): { t: number; h: number; w: number; tall: number; kind: 'window' | 'door' }[] {
  const out: { t: number; h: number; w: number; tall: number; kind: 'window' | 'door' }[] = [];
  if (len < OPEN_MIN_M) return out;
  const clearOver = typeof clear === 'number' ? () => clear : clear;
  const rows = (c: number) => {
    let s = 0;
    while (s < 3 && s * 2.6 + 2.1 <= c - 0.15) s++;
    return s;
  };
  const across = Math.max(1, Math.floor((len - 0.6) / 2.3));
  const w = Math.min(1.1, len / across - 0.6);
  // Each place along the wall, and the storeys that fit under the roof over it (a porch roof or a lean-to leaves room for fewer).
  const places = Array.from({ length: across }, (_, k) => {
    const t = (len * (k + 0.5)) / across;
    return { t, storeys: rows(clearOver(Math.max(0, t - w / 2 - 0.25), Math.min(len, t + w / 2 + 0.25))) };
  });
  for (let s = 0; s < 3; s++) {
    for (const pl of places) if (s < pl.storeys) out.push({ t: pl.t, h: s * 2.6 + 1.45, w, tall: 1.15, kind: 'window' });
  }
  const first = out.findIndex((o) => o.h < 2);
  if (door && first >= 0) {
    // The door goes where the first ground-floor window was (or beside it, on a wall with only one, when there is room under the roof).
    const beside = Math.min(len - 0.8, len / 2 + 1.1);
    if (across > 1 || len < 3.4 || rows(clearOver(Math.max(0, beside - 0.6), Math.min(len, beside + 0.6))) < 1) {
      const t = out[first].t;
      out.splice(first, 1);
      out.push({ t, h: 1.05, w: 0.95, tall: 2.1, kind: 'door' });
    } else {
      out.push({ t: beside, h: 1.05, w: 0.95, tall: 2.1, kind: 'door' });
    }
  }
  return out;
}

/**
 * The wall the door goes on: the longest of `walls` with room for one (long enough, and a storey fits under the roof where the
 * door would stand), not simply the longest: under a porch roof or a low lean-to that one may have no room. None when no wall has.
 */
export function doorWall<W>(walls: W[], lenOf: (w: W) => number, clearOf: (w: W, t0: number, t1: number) => number): W | undefined {
  return [...walls].sort((p, q) => lenOf(q) - lenOf(p)).find((w) => openings(lenOf(w), (t0, t1) => clearOf(w, t0, t1), true).some((o) => o.kind === 'door'));
}

/**
 * A footprint traced from picture cells, made tidy enough to build: points within `reach` of another building's outline are moved
 * onto it (so a party wall is one straight line, not a staircase beside it), then the ring is straightened to `tol` and short
 * edges and spikes are dropped.
 */
export function tidyRing(ring: V2[], opts: { tol?: number; snapTo?: V2[]; reach?: number } = {}): V2[] {
  const tol = opts.tol ?? 0.5;
  let r = ring.map((p) => ({ ...p }));
  if (opts.snapTo && opts.snapTo.length >= 3) {
    const s = opts.snapTo;
    r = r.map((p) => {
      let best = { d: opts.reach ?? 0.9, q: p };
      for (let i = 0; i < s.length; i++) {
        const a = s[i];
        const b = s[(i + 1) % s.length];
        const { d, t } = segDist(p, a, b);
        if (d < best.d) best = { d, q: { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t } };
      }
      return best.q;
    });
  }
  // Straighten: drop any point within `tol` of the line through its neighbours, again until nothing changes.
  for (let pass = 0; pass < 6; pass++) {
    let changed = false;
    for (let i = 0; i < r.length && r.length > 3; i++) {
      const a = r[(i + r.length - 1) % r.length];
      const p = r[i];
      const b = r[(i + 1) % r.length];
      const near = Math.hypot(p.x - a.x, p.y - a.y) < 0.35;
      if (near || segDist(p, a, b).d < tol * (pass === 0 ? 0.5 : 1)) {
        r.splice(i, 1);
        i--;
        changed = true;
      }
    }
    if (!changed) break;
  }
  return r.length >= 3 && Math.abs(ringArea(r)) > 1 ? r : ring;
}

/**
 * Next door's walls that carry on from ours, put in line with them. Their footprint is traced at the roof and ours is surveyed at the
 * walls, so their front stands a little proud of ours where the two are really one straight frontage: an edge of `ring` lying
 * within `within` of the line of one of `ours` walls (near enough parallel to it, and not past `reach` from that wall) is moved
 * onto that line. A real step in a terrace is bigger than `within`, and stays.
 */
export function inLineWith(ring: V2[], ours: V2[], opts: { within?: number; reach?: number } = {}): V2[] {
  const within = opts.within ?? 0.6;
  const reach = opts.reach ?? 20;
  if (ring.length < 3 || ours.length < 3) return ring;
  const out = ring.map((p) => ({ ...p }));
  const moved = out.map(() => false);
  const walls = ours
    .map((a, i) => {
      const b = ours[(i + 1) % ours.length];
      const len = Math.hypot(b.x - a.x, b.y - a.y);
      return { a, len, d: { x: (b.x - a.x) / (len || 1), y: (b.y - a.y) / (len || 1) } };
    })
    .filter((w) => w.len >= 1.5)
    .sort((p, q) => q.len - p.len);
  for (let i = 0; i < out.length; i++) {
    const j = (i + 1) % out.length;
    const p = out[i];
    const q = out[j];
    const len = Math.hypot(q.x - p.x, q.y - p.y);
    if (len < 1) continue;
    for (const w of walls) {
      const off = (v: V2) => (v.x - w.a.x) * -w.d.y + (v.y - w.a.y) * w.d.x;
      const run = (v: V2) => (v.x - w.a.x) * w.d.x + (v.y - w.a.y) * w.d.y;
      const sp = off(p);
      const sq = off(q);
      if (Math.abs(sp) > within || Math.abs(sq) > within || Math.abs(sp - sq) > 0.21 * len) continue;
      // Beside the wall itself it is our own wall's line already (or a party wall); this is for what runs on past its ends.
      const beyond = (t: number) => (t < 0 ? -t : t > w.len ? t - w.len : 0);
      if (Math.min(beyond(run(p)), beyond(run(q))) > reach || (beyond(run(p)) === 0 && beyond(run(q)) === 0)) continue;
      for (const [k, s] of [[i, sp], [j, sq]] as const) {
        if (moved[k] || Math.abs(s) < 1e-9) continue;
        out[k] = { x: out[k].x + w.d.y * s, y: out[k].y - w.d.x * s };
        moved[k] = true;
      }
      break;
    }
  }
  return Math.abs(ringArea(out)) > 1 ? out : ring;
}

/**
 * A ring with what lies over another ring taken off it: next door's footprint, traced from the picture, may never stand inside our
 * walls (a grey wall through ours, flickering where the two lie in one plane). Its corners inside `keep` are moved out to the edge
 * of it, and where one of its edges would still cut across `keep` it goes round the edge of it instead (the way that lies inside
 * the ring). The ring itself when none of it is inside; null when too little is left to draw, or when `keep` lies wholly inside
 * the ring (which would leave a hole).
 */
export function clearOf(ring: V2[], keep: V2[]): V2[] | null {
  if (ring.length < 3 || keep.length < 3) return ring;
  const DEEP = 0.02;
  const inside = (p: V2) => pointIn(p, keep) && ringDist(p, keep) > DEEP;
  // 1. Every crossing of the two rings is a corner of ours.
  const cut: V2[] = [];
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    const d = { x: b.x - a.x, y: b.y - a.y };
    const ts: number[] = [];
    for (let k = 0; k < keep.length; k++) {
      const p = keep[k];
      const q = keep[(k + 1) % keep.length];
      const e = { x: q.x - p.x, y: q.y - p.y };
      const den = d.x * e.y - d.y * e.x;
      if (Math.abs(den) < 1e-12) continue;
      const s = ((p.x - a.x) * e.y - (p.y - a.y) * e.x) / den;
      const u = ((p.x - a.x) * d.y - (p.y - a.y) * d.x) / den;
      if (s > 1e-9 && s < 1 - 1e-9 && u >= -1e-9 && u <= 1 + 1e-9) ts.push(s);
    }
    cut.push(a);
    for (const s of ts.sort((x, y) => x - y)) cut.push({ x: a.x + d.x * s, y: a.y + d.y * s });
  }
  const pts = dedupe(cut);
  const mids = pts.map((p, i) => { const q = pts[(i + 1) % pts.length]; return { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 }; });
  if (!pts.some(inside) && !mids.some(inside)) {
    // Nothing of it is inside: unless ours is wholly inside it.
    return keep.every((p) => pointIn(p, ring) && ringDist(p, ring) > DEEP) ? null : ring;
  }
  // All of it is inside.
  const outside = (p: V2) => !pointIn(p, keep) && ringDist(p, keep) > DEEP;
  if (!pts.some(outside) && !mids.some(outside)) return null;
  // 2. Its corners inside are moved out to the edge.
  const moved = pts.map((p) => (inside(p) ? nearestOn(p, keep).q : p));
  // 3. An edge that still cuts across goes round the edge instead.
  /** Where a point on the edge of `keep` is: which edge, and how far along it. */
  const place = (p: V2) => {
    let best = { k: 0, t: 0, d: Infinity };
    for (let k = 0; k < keep.length; k++) {
      const s = segDist(p, keep[k], keep[(k + 1) % keep.length]);
      if (s.d < best.d) best = { k, t: s.t, d: s.d };
    }
    return best;
  };
  const lenOf = (path: V2[]) => path.reduce((s, p, i) => (i ? s + Math.hypot(p.x - path[i - 1].x, p.y - path[i - 1].y) : 0), 0);
  const round = (p: V2, q: V2): V2[] | null => {
    const a = place(p);
    const b = place(q);
    if (a.d > 0.05 || b.d > 0.05) return null;
    const n = keep.length;
    // Forwards: the corners after a's edge up to b's edge's first corner. Backwards: the other way.
    const fwd: V2[] = [p];
    if (!(a.k === b.k && b.t >= a.t)) for (let k = (a.k + 1) % n, g = 0; g < n; g++, k = (k + 1) % n) { fwd.push(keep[k]); if (k === b.k) break; }
    fwd.push(q);
    const back: V2[] = [p];
    if (!(a.k === b.k && b.t <= a.t)) for (let k = a.k, g = 0; g < n; g++, k = (k + n - 1) % n) { back.push(keep[k]); if (k === (b.k + 1) % n) break; }
    back.push(q);
    const within = (path: V2[]) => {
      let hit = 0;
      let all = 0;
      for (let i = 0; i + 1 < path.length; i++) {
        const m = { x: (path[i].x + path[i + 1].x) / 2, y: (path[i].y + path[i + 1].y) / 2 };
        if (Math.hypot(path[i + 1].x - path[i].x, path[i + 1].y - path[i].y) < 1e-6) continue;
        all++;
        if (pointIn(m, ring)) hit++;
      }
      return all ? hit / all : 0;
    };
    const wf = within(fwd);
    const wb = within(back);
    const way = Math.abs(wf - wb) > 0.25 ? (wf > wb ? fwd : back) : lenOf(fwd) <= lenOf(back) ? fwd : back;
    return way.slice(1, -1);
  };
  const out: V2[] = [];
  for (let i = 0; i < moved.length; i++) {
    const p = moved[i];
    const q = moved[(i + 1) % moved.length];
    out.push(p);
    if (inside({ x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 })) out.push(...(round(p, q) ?? []));
  }
  // 4. Corners that now lie on one another, and spikes that run out along our wall and back, are dropped.
  let r = dedupe(out);
  for (let pass = 0; pass < 8 && r.length > 3; pass++) {
    let changed = false;
    for (let i = 0; i < r.length && r.length > 3; i++) {
      const a = r[(i + r.length - 1) % r.length];
      const p = r[i];
      const b = r[(i + 1) % r.length];
      const cross = (p.x - a.x) * (b.y - p.y) - (p.y - a.y) * (b.x - p.x);
      const dot = (p.x - a.x) * (b.x - p.x) + (p.y - a.y) * (b.y - p.y);
      const tiny = Math.hypot(p.x - a.x, p.y - a.y) < 0.01;
      if (tiny || (Math.abs(cross) < 1e-6 * (1 + Math.hypot(p.x - a.x, p.y - a.y) * Math.hypot(b.x - p.x, b.y - p.y)) + 1e-9) || (dot < 0 && Math.abs(cross) < 0.02 * Math.hypot(p.x - a.x, p.y - a.y) * Math.hypot(b.x - p.x, b.y - p.y))) {
        r.splice(i, 1);
        i--;
        changed = true;
      }
    }
    if (!changed) break;
  }
  r = dedupe(r);
  return r.length >= 3 && Math.abs(ringArea(r)) > 1 ? r : null;
}
