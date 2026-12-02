/**
 * A clean 3D house from what we measured. The measured roof planes are ragged at their edges and stop short of each other (the
 * heights round off along every ridge), so drawn as they are they leave gaps, notches and see-through slivers. Here the roof is
 * built over the whole building outline instead: every point takes the height of the plane that owns it there, and where two
 * planes meet (a ridge, a hip, a valley) the line is where their heights cross, so neighbouring planes share an exact edge. The
 * walls then rise from the ground to exactly the roof's edge, and a step between two roofs (a house over its extension) gets a
 * wall of its own. Pure maths in metres (x east, y north), so it is tested without a browser.
 */

export type V2 = { x: number; y: number };
export type PlaneEq = { a: number; b: number; c: number };
export type RoofIn = { outer: V2[]; plane: PlaneEq };

export type HouseMesh = {
  /** Triangles per plane (x, y, z for each corner), in the same order as the planes given. */
  roof: number[][];
  /** The outside walls: one strip per outline edge, as (distance along, roof height) points from the edge's start to its end. */
  walls: { a: V2; b: V2; out: V2; tops: { t: number; h: number }[] }[];
  /** Walls inside the outline where one roof steps down to another: quads (x, y, z × 4). */
  steps: number[];
  /** The roof height over a point inside the outline. */
  heightAt: (p: V2) => number;
  /** The direction of the house's walls (radians from east) the roof was worked out along. */
  angle?: number;
};

const EPS = 1e-6;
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

function segDist(p: V2, a: V2, b: V2): { d: number; t: number } {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
  return { d: Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy), t };
}

function ringDist(p: V2, r: V2[]): number {
  let d = Infinity;
  for (let i = 0; i < r.length; i++) d = Math.min(d, segDist(p, r[i], r[(i + 1) % r.length]).d);
  return d;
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
 * heights from the ground). `cell` is the size of the squares the roof is worked out in (the seams themselves are exact).
 */
export function buildHouse(outline: V2[], planes: RoofIn[], opts: { cell?: number; reach?: number; step?: number; angle?: number } = {}): HouseMesh {
  // Work in the house's own frame (x along its longest wall), so the squares line up with its walls and any step between two roofs
  // runs straight, not as a staircase; everything comes back in the real frame.
  let th = 0;
  let longest = 0;
  for (let i = 0; i < outline.length; i++) {
    const a = outline[i];
    const b = outline[(i + 1) % outline.length];
    const l = Math.hypot(b.x - a.x, b.y - a.y);
    if (l > longest) { longest = l; th = Math.atan2(b.y - a.y, b.x - a.x); }
  }
  // The houses in a row share one direction: next door can be given ours.
  if (opts.angle !== undefined) th = opts.angle;
  const co = Math.cos(th);
  const si = Math.sin(th);
  const into = (p: V2): V2 => ({ x: p.x * co + p.y * si, y: -p.x * si + p.y * co });
  const back = (p: V2): V2 => ({ x: p.x * co - p.y * si, y: p.x * si + p.y * co });
  const inner = buildFrame(outline.map(into), planes.map((p) => ({ outer: p.outer.map(into), plane: { a: p.plane.a * co + p.plane.b * si, b: -p.plane.a * si + p.plane.b * co, c: p.plane.c } })), opts);
  const xyz = (arr: number[]) => {
    const out = arr.slice();
    for (let k = 0; k < out.length; k += 3) {
      const q = back({ x: arr[k], y: arr[k + 1] });
      out[k] = q.x;
      out[k + 1] = q.y;
    }
    return out;
  };
  return {
    roof: inner.roof.map(xyz),
    steps: xyz(inner.steps),
    walls: inner.walls.map((w) => ({ ...w, a: back(w.a), b: back(w.b), out: back(w.out) })),
    heightAt: (p: V2) => inner.heightAt(into(p)),
    angle: th,
  };
}

function buildFrame(outline: V2[], planes: RoofIn[], opts: { cell?: number; reach?: number; step?: number }): HouseMesh {
  const cell = opts.cell ?? 0.25;
  // A plane can own a point up to `reach` metres from its own outline, and may take over from the plane that owns it only where
  // their heights are within `step` metres (a ridge, a hip, a valley); bigger differences are a step between two roofs.
  const reach = opts.reach ?? 1.6;
  const step = opts.step ?? 1.1;
  const ring = ringArea(outline) < 0 ? [...outline].reverse() : outline;
  const P = planes.filter((p) => p.outer.length >= 3);
  const centroid = (r: V2[]) => r.reduce((s, q) => ({ x: s.x + q.x / r.length, y: s.y + q.y / r.length }), { x: 0, y: 0 });
  const cen = P.map((p) => centroid(p.outer));
  // Two planes meet convexly (a ridge or hip: the lower one wins) when each lies below the other's extension at its own middle;
  // otherwise it is a valley, and the higher one wins.
  const convex = (i: number, j: number) => zOf(P[j].plane, cen[i].x, cen[i].y) >= zOf(P[i].plane, cen[i].x, cen[i].y) - 0.05 && zOf(P[i].plane, cen[j].x, cen[j].y) >= zOf(P[j].plane, cen[j].x, cen[j].y) - 0.05;
  const lowest = P.length ? Math.min(...P.flatMap((p) => p.outer.map((q) => zOf(p.plane, q.x, q.y)))) : 2.5;
  // The measured planes stop a little short of the ridge, so the true top is a bit above their highest corner; the cap only stops a
  // plane running away where it is stretched far past its own outline.
  const highest = (P.length ? Math.max(...P.flatMap((p) => p.outer.map((q) => zOf(p.plane, q.x, q.y)))) : 5) + 0.8;
  const floorH = Math.max(1.8, lowest - 0.2);

  /** The planes that compete over a point, owner first. */
  const candidates = (c: V2): number[] => {
    if (!P.length) return [];
    const d = P.map((p) => (pointIn(c, p.outer) ? 0 : ringDist(c, p.outer)));
    let own = 0;
    for (let i = 1; i < P.length; i++) {
      // The nearest outline owns the point; where two overlap, the lower plane (the one on top of the other is a separate roof).
      if (d[i] < d[own] - 0.05 || (Math.abs(d[i] - d[own]) <= 0.05 && zOf(P[i].plane, c.x, c.y) < zOf(P[own].plane, c.x, c.y))) own = i;
    }
    // A point outside every outline (a gap left where something on the roof was cut out, or the strip along a ridge): of the planes
    // nearly as near, the lowest. A plane carried on past its ridge only ever rises, so the lower one is the roof there.
    if (d[own] > 0.05) {
      for (let i = 0; i < P.length; i++) {
        if (i !== own && d[i] <= Math.min(reach, d[own] + 0.8) && zOf(P[i].plane, c.x, c.y) < zOf(P[own].plane, c.x, c.y)) own = i;
      }
    }
    const h0 = zOf(P[own].plane, c.x, c.y);
    const out = [own];
    for (let i = 0; i < P.length; i++) {
      if (i === own || d[i] > reach) continue;
      if (Math.abs(zOf(P[i].plane, c.x, c.y) - h0) <= step) out.push(i);
    }
    return out;
  };
  /** Which of the candidates wins at a point, and the height there. */
  const winner = (cands: number[], p: V2): { i: number; h: number } => {
    let i = cands[0];
    let h = zOf(P[i].plane, p.x, p.y);
    for (const j of cands.slice(1)) {
      const hj = zOf(P[j].plane, p.x, p.y);
      if (convex(i, j) ? hj < h : hj > h) { i = j; h = hj; }
    }
    return { i, h: Math.max(floorH, Math.min(highest, h)) };
  };
  const heightAt = (p: V2) => (P.length ? winner(candidates(p), p).h : 3);

  const roof: number[][] = P.map(() => []);
  // Remember the candidates of each square, for the steps between squares.
  const xs = ring.map((q) => q.x);
  const ys = ring.map((q) => q.y);
  const x0 = Math.floor(Math.min(...xs) / cell) * cell;
  const y0 = Math.floor(Math.min(...ys) / cell) * cell;
  const nx = Math.ceil((Math.max(...xs) - x0) / cell);
  const ny = Math.ceil((Math.max(...ys) - y0) / cell);
  const sq: (number[] | null)[] = new Array(nx * ny).fill(null);
  const flat = (h: number) => Math.max(floorH, Math.min(highest, h));
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const xa = x0 + i * cell;
      const ya = y0 + j * cell;
      let piece = ring;
      piece = clipLinear(piece, (p) => xa - p.x);
      piece = clipLinear(piece, (p) => p.x - (xa + cell));
      piece = clipLinear(piece, (p) => ya - p.y);
      piece = clipLinear(piece, (p) => p.y - (ya + cell));
      if (piece.length < 3 || Math.abs(ringArea(piece)) < 1e-6) continue;
      if (!P.length) continue;
      const c = centroid(piece);
      const cands = candidates(c);
      sq[j * nx + i] = cands;
      for (const k of cands) {
        // Where plane k wins against every other candidate: one half-plane per rival.
        let sub = piece;
        for (const m of cands) {
          if (m === k) continue;
          const conv = convex(k, m);
          const pk = P[k].plane;
          const pm = P[m].plane;
          // Keep the side where k beats m: lower for a ridge, higher for a valley.
          sub = clipLinear(sub, (p) => (conv ? 1 : -1) * (zOf(pk, p.x, p.y) - zOf(pm, p.x, p.y)));
          if (sub.length < 3) break;
        }
        if (sub.length < 3 || Math.abs(ringArea(sub)) < 1e-7) continue;
        for (const t of triangulate(sub)) for (const q of t) roof[k].push(q.x, q.y, flat(zOf(P[k].plane, q.x, q.y)));
      }
    }
  }

  // Steps: along each shared side of two squares, where the roof on one side is well above the roof on the other.
  const steps: number[] = [];
  const hWith = (cands: number[], p: V2) => winner(cands, p).h;
  const sideInside = (a: V2, b: V2): [V2, V2] | null => {
    // The part of the side inside the outline (the outline is crossed at most once by a side this short, near enough).
    const ia = pointIn(a, ring);
    const ib = pointIn(b, ring);
    if (!ia && !ib) return null;
    if (ia && ib) return [a, b];
    let lo = 0;
    let hi = 1;
    for (let k = 0; k < 20; k++) {
      const m = (lo + hi) / 2;
      const pm = { x: a.x + (b.x - a.x) * m, y: a.y + (b.y - a.y) * m };
      if (pointIn(pm, ring) === ia) lo = m; else hi = m;
    }
    const cut = { x: a.x + (b.x - a.x) * lo, y: a.y + (b.y - a.y) * lo };
    return ia ? [a, cut] : [cut, b];
  };
  const addStep = (A: number[], B: number[], a: V2, b: V2) => {
    const seg = sideInside(a, b);
    if (!seg) return;
    const [p, q] = seg;
    const pa = hWith(A, p), pb = hWith(B, p), qa = hWith(A, q), qb = hWith(B, q);
    if (Math.max(Math.abs(pa - pb), Math.abs(qa - qb)) < 0.12) return;
    const lo = [Math.min(pa, pb), Math.min(qa, qb)];
    const hi = [Math.max(pa, pb), Math.max(qa, qb)];
    steps.push(p.x, p.y, lo[0], q.x, q.y, lo[1], q.x, q.y, hi[1], p.x, p.y, hi[0]);
  };
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const A = sq[j * nx + i];
      if (!A) continue;
      const xa = x0 + i * cell;
      const ya = y0 + j * cell;
      const E = i + 1 < nx ? sq[j * nx + i + 1] : null;
      if (E) addStep(A, E, { x: xa + cell, y: ya }, { x: xa + cell, y: ya + cell });
      const N = j + 1 < ny ? sq[(j + 1) * nx + i] : null;
      if (N) addStep(A, N, { x: xa, y: ya + cell }, { x: xa + cell, y: ya + cell });
    }
  }

  // The outside walls: their tops are the roof's own edge points on each outline edge, so wall and roof meet exactly.
  const walls: HouseMesh['walls'] = [];
  const roofPts: { x: number; y: number; h: number }[] = [];
  for (const tris of roof) for (let k = 0; k < tris.length; k += 3) roofPts.push({ x: tris[k], y: tris[k + 1], h: tris[k + 2] });
  for (let e = 0; e < ring.length; e++) {
    const a = ring[e];
    const b = ring[(e + 1) % ring.length];
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (len < 1e-3) continue;
    const tops: { t: number; h: number }[] = [];
    for (const p of roofPts) {
      const s = segDist(p, a, b);
      if (s.d < 1e-5) tops.push({ t: s.t * len, h: p.h });
    }
    if (!P.length || tops.length < 2) {
      // No roof reached this wall: a flat top at the eaves.
      const h = P.length ? heightAt({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }) : 3;
      tops.length = 0;
      tops.push({ t: 0, h }, { t: len, h });
    }
    tops.sort((p, q) => p.t - q.t || p.h - q.h);
    // One height per point along the wall: the highest roof there (a step on the wall line rises straight up).
    const merged: { t: number; h: number }[] = [];
    for (const p of tops) {
      const last = merged[merged.length - 1];
      if (last && p.t - last.t < 1e-4) {
        if (p.h > last.h + 1e-4) {
          // Keep the lower point too, so the wall top drops straight down at a step and does not slope across it.
          merged.push({ t: last.t, h: p.h });
        }
        continue;
      }
      merged.push(p);
    }
    // The ends of the edge, in case the roof's corner points were not exactly on them.
    if (merged[0].t > 1e-4) merged.unshift({ t: 0, h: merged[0].h });
    if (merged[merged.length - 1].t < len - 1e-4) merged.push({ t: len, h: merged[merged.length - 1].h });
    const out = { x: (b.y - a.y) / len, y: -(b.x - a.x) / len };
    walls.push({ a, b, out, tops: merged });
  }
  return { roof, walls, steps, heightAt };
}

/** The lowest the roof comes along a wall: windows and doors stay under it. */
export function wallClear(w: HouseMesh['walls'][number]): number {
  return Math.min(...w.tops.map((p) => p.h));
}

/**
 * Windows and a door for one wall: evenly spaced, a row per storey that fits under the roof. `door` puts the front door on the
 * ground floor in place of one window. Positions are distances along the wall and heights of the opening's middle.
 */
export function openings(len: number, clear: number, door: boolean): { t: number; h: number; w: number; tall: number; kind: 'window' | 'door' }[] {
  const out: { t: number; h: number; w: number; tall: number; kind: 'window' | 'door' }[] = [];
  if (len < 2.2) return out;
  let storeys = 0;
  while (storeys < 3 && storeys * 2.6 + 2.1 <= clear - 0.15) storeys++;
  const across = Math.max(1, Math.floor((len - 0.6) / 2.3));
  for (let s = 0; s < storeys; s++) {
    for (let k = 0; k < across; k++) {
      const t = (len * (k + 0.5)) / across;
      out.push({ t, h: s * 2.6 + 1.45, w: Math.min(1.1, len / across - 0.6), tall: 1.15, kind: 'window' });
    }
  }
  if (door && storeys >= 1 && len >= 2.4) {
    // The door goes where the first ground-floor window was (or beside it, on a wall with only one).
    const first = out.findIndex((o) => o.h < 2);
    const t = across === 1 ? Math.min(len - 0.8, len / 2 + 1.1) : out[first].t;
    if (across > 1 && first >= 0) out.splice(first, 1);
    else if (across === 1 && len < 3.4) out.splice(first, 1);
    out.push({ t: across === 1 && len < 3.4 ? len / 2 : t, h: 1.05, w: 0.95, tall: 2.1, kind: 'door' });
  }
  return out;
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
