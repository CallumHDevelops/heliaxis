/**
 * Turning a patch of grid cells (one roof plane, one chimney) into a clean outline: trace the edge between the cells that are in and
 * those that are out, walk it into closed rings (the outside, and a ring for every hole), then straighten the staircase into a few long
 * edges. Pure maths on the same grid as planes.ts, so it can be tested with made-up shapes.
 */

export type Pt = { x: number; y: number };
/** One region's outline: the outer ring, and the holes in it (both as points in metres, x east, y north). */
export type Rings = { outer: Pt[]; holes: Pt[][] };

/** Area of a ring (positive when it runs anticlockwise with y north). */
export function ringArea(r: Pt[]): number {
  let a = 0;
  for (let k = 0; k < r.length; k++) {
    const p = r[k];
    const q = r[(k + 1) % r.length];
    a += p.x * q.y - q.x * p.y;
  }
  return a / 2;
}

/**
 * The closed rings round the cells marked in `on` (n × n, row j from the north, column i from the west). Corners are in grid units:
 * corner (i, j) is the north-west corner of cell (i, j). Each ring keeps the region on its left, so outer rings run anticlockwise
 * and holes clockwise (with y pointing north).
 */
export function traceRings(on: Uint8Array, n: number): { i: number; j: number }[][] {
  const at = (i: number, j: number) => i >= 0 && j >= 0 && i < n && j < n && on[j * n + i] === 1;
  // Directed edges with the region on the left, in corner coordinates where j grows southwards: so "left" with y north.
  const out = new Map<number, number[]>();
  const W = n + 1;
  const key = (i: number, j: number) => j * W + i;
  const add = (a: number, b: number) => {
    const l = out.get(a);
    if (l) l.push(b);
    else out.set(a, [b]);
  };
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      if (!at(i, j)) continue;
      // North edge (cell above is out): runs west, from the north-east corner to the north-west corner.
      if (!at(i, j - 1)) add(key(i + 1, j), key(i, j));
      // South edge: runs east.
      if (!at(i, j + 1)) add(key(i, j + 1), key(i + 1, j + 1));
      // West edge: runs south.
      if (!at(i - 1, j)) add(key(i, j), key(i, j + 1));
      // East edge: runs north.
      if (!at(i + 1, j)) add(key(i + 1, j + 1), key(i + 1, j));
    }
  }
  const rings: { i: number; j: number }[][] = [];
  const dirOf = (a: number, b: number) => ({ di: (b % W) - (a % W), dj: Math.floor(b / W) - Math.floor(a / W) });
  while (out.size) {
    const [start, nexts] = out.entries().next().value as [number, number[]];
    const ring: { i: number; j: number }[] = [];
    let a = start;
    let b = nexts[0];
    for (let guard = 0; guard < 4 * W * W; guard++) {
      const l = out.get(a)!;
      l.splice(l.indexOf(b), 1);
      if (!l.length) out.delete(a);
      ring.push({ i: a % W, j: Math.floor(a / W) });
      if (b === start && !out.has(start)) break;
      if (b === start) {
        // Two rings touch at the start corner: close this one here.
        break;
      }
      const choices = out.get(b);
      if (!choices || !choices.length) break;
      // Where two cells meet only at a corner, turn left (keep the region tight) so the rings stay simple.
      const d = dirOf(a, b);
      let pick = choices[0];
      if (choices.length > 1) {
        const left = { di: d.dj, dj: -d.di };
        pick = choices.find((c) => {
          const e = dirOf(b, c);
          return e.di === left.di && e.dj === left.dj;
        }) ?? choices[0];
      }
      a = b;
      b = pick;
    }
    if (ring.length >= 4) rings.push(ring);
  }
  return rings;
}

/** Douglas-Peucker on a closed ring: drop points within `tol` of the straight line between those kept. */
export function simplifyRing(r: Pt[], tol: number): Pt[] {
  if (r.length <= 4) return r;
  // Start from the two points furthest apart, so the result does not depend on where the trace began.
  let a = 0;
  let b = 0;
  let best = -1;
  for (let k = 0; k < r.length; k += Math.max(1, Math.floor(r.length / 60))) {
    for (let m = 0; m < r.length; m++) {
      const d = (r[k].x - r[m].x) ** 2 + (r[k].y - r[m].y) ** 2;
      if (d > best) { best = d; a = k; b = m; }
    }
  }
  if (a > b) [a, b] = [b, a];
  const keep = new Uint8Array(r.length);
  keep[a] = keep[b] = 1;
  const seg = (s: number, e: number) => {
    const stack: [number, number][] = [[s, e]];
    while (stack.length) {
      const [p, q] = stack.pop()!;
      const P = r[p % r.length];
      const Q = r[q % r.length];
      const dx = Q.x - P.x;
      const dy = Q.y - P.y;
      const len = Math.hypot(dx, dy) || 1e-9;
      let far = -1;
      let fd = tol;
      for (let k = p + 1; k < q; k++) {
        const R = r[k % r.length];
        const d = Math.abs((R.x - P.x) * dy - (R.y - P.y) * dx) / len;
        if (d > fd) { fd = d; far = k; }
      }
      if (far >= 0) {
        keep[far % r.length] = 1;
        stack.push([p, far], [far, q]);
      }
    }
  };
  seg(a, b);
  seg(b, a + r.length);
  return r.filter((_, k) => keep[k]);
}

/**
 * Square a simplified ring up to the roof's own lines: an edge within `maxDeg` of the main direction (or at right angles to it) is
 * turned onto it, and each corner is then the meeting point of its two edges. Hips and valleys at other angles stay as they are.
 */
export function squareRing(r: Pt[], mainDeg: number, maxDeg = 12): Pt[] {
  if (r.length < 3) return r;
  const m = (mainDeg * Math.PI) / 180;
  const lines = r.map((p, k) => {
    const q = r[(k + 1) % r.length];
    let ang = Math.atan2(q.y - p.y, q.x - p.x);
    for (const t of [m, m + Math.PI / 2, m + Math.PI, m - Math.PI / 2, m + (3 * Math.PI) / 2, m - Math.PI]) {
      let d = ang - t;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      if (Math.abs(d) <= (maxDeg * Math.PI) / 180) { ang = t; break; }
    }
    const mx = (p.x + q.x) / 2;
    const my = (p.y + q.y) / 2;
    return { mx, my, dx: Math.cos(ang), dy: Math.sin(ang) };
  });
  const out: Pt[] = [];
  for (let k = 0; k < lines.length; k++) {
    const A = lines[(k - 1 + lines.length) % lines.length];
    const B = lines[k];
    const den = A.dx * B.dy - A.dy * B.dx;
    if (Math.abs(den) < 1e-6) {
      out.push(r[k]);
      continue;
    }
    const t = ((B.mx - A.mx) * B.dy - (B.my - A.my) * B.dx) / den;
    const p = { x: A.mx + A.dx * t, y: A.my + A.dy * t };
    // A corner that runs off a long way means two nearly parallel edges: keep the traced point instead.
    out.push(Math.hypot(p.x - r[k].x, p.y - r[k].y) > 1.5 ? r[k] : p);
  }
  return out;
}

/** The outline of some cells in metres: traced, straightened to `tol`, squared to `mainDeg` when given; holes under `minHoleM2` dropped. */
export function outlineOf(cells: number[], n: number, cell: number, opts: { tol?: number; mainDeg?: number; minHoleM2?: number } = {}): Rings | null {
  if (!cells.length) return null;
  const on = new Uint8Array(n * n);
  for (const k of cells) on[k] = 1;
  const toM = (c: { i: number; j: number }): Pt => ({ x: (c.i - n / 2) * cell, y: (n / 2 - c.j) * cell });
  const tol = opts.tol ?? cell * 1.2;
  const rings = traceRings(on, n).map((r) => {
    let pts = simplifyRing(r.map(toM), tol);
    if (opts.mainDeg !== undefined) pts = squareRing(pts, opts.mainDeg);
    return pts;
  });
  const withArea = rings.map((r) => ({ r, a: ringArea(r) })).filter((x) => x.r.length >= 3);
  const outers = withArea.filter((x) => x.a > 0).sort((p, q) => q.a - p.a);
  if (!outers.length) return null;
  const minHole = opts.minHoleM2 ?? 0.3;
  return { outer: outers[0].r, holes: withArea.filter((x) => x.a < 0 && -x.a >= minHole).map((x) => x.r) };
}

type Plane = { a: number; b: number; c: number };

/**
 * Make neighbouring roof planes meet. The plane finding leaves a strip along every ridge, hip and valley that belongs to neither
 * plane (the heights there are rounded off), so drawn as they are the planes stop short of each other. Where two planes' outlines run
 * side by side (within `reach` metres), every corner of each that lies near the line where the two planes cross is moved onto it, so
 * the planes share that edge and the same height along it.
 */
export function closeSeams<T extends { outer: Pt[]; plane: Plane }>(planes: T[], reach = 0.9): T[] {
  const out = planes.map((p) => ({ ...p, outer: p.outer.map((q) => ({ ...q })) }));
  for (let i = 0; i < out.length; i++) {
    for (let j = 0; j < out.length; j++) {
      if (i === j) continue;
      const A = out[i];
      const B = out[j];
      // Where the two planes are at the same height: (aA − aB)x + (bA − bB)y + (cA − cB) = 0.
      const dx = A.plane.a - B.plane.a;
      const dy = A.plane.b - B.plane.b;
      const dc = A.plane.c - B.plane.c;
      const len = Math.hypot(dx, dy);
      if (len < 0.05) continue; // nearly parallel: no seam between them
      const off = (q: Pt) => (dx * q.x + dy * q.y + dc) / len;
      const nearB = (q: Pt) => B.outer.some((r, k) => segDist(q, r, B.outer[(k + 1) % B.outer.length]) <= reach);
      for (const q of A.outer) {
        const d = off(q);
        if (Math.abs(d) > reach || !nearB(q)) continue;
        q.x -= (d * dx) / len;
        q.y -= (d * dy) / len;
      }
    }
  }
  return out;
}

function segDist(p: Pt, a: Pt, b: Pt): number {
  const vx = b.x - a.x;
  const vy = b.y - a.y;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * vx + (p.y - a.y) * vy) / (vx * vx + vy * vy || 1)));
  return Math.hypot(p.x - a.x - t * vx, p.y - a.y - t * vy);
}
