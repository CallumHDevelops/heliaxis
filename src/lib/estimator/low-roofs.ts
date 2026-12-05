/**
 * Low roofs for the 3D view. A small flat-roofed extension or a lean-to can be too small, or too ragged at its edges, to be found as
 * a roof face, and the roof built from the faces then carries the house's own roof on over it, metres too high. Here the heights
 * under the built roof are checked: each part of the building at least a metre across and 2 m² in area whose heights are well under
 * it gets a roof of its own (a rectangle along the house's walls, at the best fit to its heights or flat at their middle), kept only
 * when it brings the 3D roof closer to the heights. For the 3D view only: these are not roof faces, so they take no panels and get
 * no letter.
 *
 * Where the building is comes from its surveyed outline, not from the roof cells the faces were found in: those leave out parts the
 * picture's own building mask misses (a flat-roofed extension in shadow, a lean-to, a glazed roof), and it is over just those parts
 * that the house's roof would otherwise be carried on.
 */
import { buildHouse, pointIn, type HouseMesh, type RoofIn, type V2 } from './house-mesh';
import { cellXY, fitPlane, xyCell, type Grid } from './planes';
import { drawnFrom } from './roof-tidy';

/** How far under the built roof the heights must be (m), and how high a roof is at least (m above the ground). */
const DROP_M = 0.8;
const ROOF_MIN_M = 1.8;
/** The smallest low roof (m²), and the narrowest (m): a narrower strip is the blur along a wall or an edge, not a roof. */
const MIN_AREA_M2 = 2;
const MIN_WIDTH_M = 1;
/** A sloping fit is used when the heights lie this close to it (rms, m), clearly closer than to a flat roof, and it is no steeper. */
const FIT_RMS_M = 0.2;
const MAX_PITCH = 45;
/**
 * And only when the roof runs at least this far (m) down its slope. The heights blur for half a metre at every edge, so a strip a
 * metre or two deep between the house's wall and the ground reads as one even slope from one to the other, which no roof is.
 */
const MIN_RUN_M = 2.5;

/**
 * `ring` is the building's outline and `planes` the roof planes the 3D view is built from, in metres east and north of the grid's
 * middle, heights from `ground` (the grid's heights are above sea level). `within` marks the cells that are this building's by its
 * outline (and its plot, where that cuts next door off); without it the grid's own roof cells are used. Returns the low roofs to
 * add after the planes, the same way.
 */
export function lowRoofs(g: Grid, ring: V2[], planes: RoofIn[], ground: number, within?: Uint8Array): RoofIn[] {
  const { n, cell } = g;
  if (!planes.length || ring.length < 3) return [];
  const ours = within ?? g.ok;
  // The building's cells inside the outline, with their heights above the ground.
  const xs = ring.map((p) => p.x);
  const ys = ring.map((p) => p.y);
  const i0 = Math.max(0, Math.floor(Math.min(...xs) / cell + n / 2) - 1);
  const i1 = Math.min(n - 1, Math.ceil(Math.max(...xs) / cell + n / 2) + 1);
  const j0 = Math.max(0, Math.floor(n / 2 - Math.max(...ys) / cell) - 1);
  const j1 = Math.min(n - 1, Math.ceil(n / 2 - Math.min(...ys) / cell) + 1);
  const cells: { k: number; p: V2; z: number }[] = [];
  for (let j = j0; j <= j1; j++) {
    for (let i = i0; i <= i1; i++) {
      const k = j * n + i;
      if (!ours[k] || !Number.isFinite(g.z[k])) continue;
      const p = cellXY(g, i, j);
      if (pointIn(p, ring)) cells.push({ k, p, z: g.z[k] - ground });
    }
  }
  if (!cells.length) return [];
  // The house as it will be drawn (its walls squared, its planes tidy), so a low roof is judged against the roof the visitor sees.
  const build = (roofs: RoofIn[]) => { const d = drawnFrom(ring, roofs); return buildHouse(d.ring, d.roofs, { angle: d.angle }); };
  const house = build(planes);
  const low = new Uint8Array(n * n);
  for (const c of cells) if (c.z >= ROOF_MIN_M && house.heightAt(c.p) - c.z >= DROP_M) low[c.k] = 1;
  // Opened: what is left of the low cells after taking half the narrowest width off every side and putting it back, so strips go.
  const r = Math.max(1, Math.floor(MIN_WIDTH_M / cell / 2));
  const shrunk = new Uint8Array(n * n);
  for (let j = j0; j <= j1; j++) {
    for (let i = i0; i <= i1; i++) {
      if (!low[j * n + i]) continue;
      let all = true;
      for (let dj = -r; dj <= r && all; dj++) {
        for (let di = -r; di <= r; di++) {
          const ii = i + di;
          const jj = j + dj;
          if (ii < 0 || jj < 0 || ii >= n || jj >= n || !low[jj * n + ii]) { all = false; break; }
        }
      }
      if (all) shrunk[j * n + i] = 1;
    }
  }
  const open = new Uint8Array(n * n);
  for (let j = j0; j <= j1; j++) {
    for (let i = i0; i <= i1; i++) {
      if (!shrunk[j * n + i]) continue;
      for (let dj = -r; dj <= r; dj++) {
        for (let di = -r; di <= r; di++) {
          const m = (j + dj) * n + i + di;
          if (low[m]) open[m] = 1;
        }
      }
    }
  }
  // The pieces left.
  const seen = new Uint8Array(n * n);
  const pieces: number[][] = [];
  for (let j = j0; j <= j1; j++) {
    for (let i = i0; i <= i1; i++) {
      const s = j * n + i;
      if (!open[s] || seen[s]) continue;
      const comp = [s];
      seen[s] = 1;
      for (let q = 0; q < comp.length; q++) {
        const k = comp[q];
        const ki = k % n;
        const kj = (k - ki) / n;
        for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const ni = ki + di;
          const nj = kj + dj;
          if (ni < i0 || nj < j0 || ni > i1 || nj > j1) continue;
          const m = nj * n + ni;
          if (open[m] && !seen[m]) { seen[m] = 1; comp.push(m); }
        }
      }
      if (comp.length * cell * cell >= MIN_AREA_M2) pieces.push(comp);
    }
  }
  if (!pieces.length) return [];
  // Each piece as one or two rectangles along the house's walls, the way the 3D roof's own steps run: the rectangle that takes in
  // the most of the piece and the least of the roof round it, its sides on the outline's lines where they are close.
  const th = house.angle ?? 0;
  const co = Math.cos(th);
  const si = Math.sin(th);
  const into = (p: V2): V2 => ({ x: p.x * co + p.y * si, y: -p.x * si + p.y * co });
  const back = (p: V2): V2 => ({ x: p.x * co - p.y * si, y: p.x * si + p.y * co });
  const snapU = [...new Set(ring.map((q) => into(q).x))];
  const snapV = [...new Set(ring.map((q) => into(q).y))];
  const snap = (v: number, to: number[]) => to.reduce((b, w) => (Math.abs(w - v) < Math.abs(b - v) ? w : b), v);
  const cellAt = (p: V2) => {
    const c = xyCell(g, p.x, p.y);
    return c.i >= 0 && c.j >= 0 && c.i < n && c.j < n ? c.j * n + c.i : -1;
  };
  const found: { cells: number[]; roof: RoofIn }[] = [];
  for (const piece of pieces) {
    let left = new Set(piece);
    for (let round = 0; round < 2 && left.size * cell * cell >= MIN_AREA_M2; round++) {
      const pts = [...left].map((k) => into(cellXY(g, k % n, (k - (k % n)) / n)));
      const u0 = Math.min(...pts.map((p) => p.x)) - 0.6;
      const v0 = Math.min(...pts.map((p) => p.y)) - 0.6;
      const spanU = Math.max(...pts.map((p) => p.x)) + 0.6 - u0;
      const spanV = Math.max(...pts.map((p) => p.y)) + 0.6 - v0;
      const step = (spanU / 0.1) * (spanV / 0.1) > 8000 ? 0.2 : 0.1;
      const nu = Math.ceil(spanU / step);
      const nv = Math.ceil(spanV / step);
      // Prefix sums of each point's score: the piece's own cells for, the rest of the building's roof inside the outline against.
      const pre = new Float64Array((nu + 1) * (nv + 1));
      for (let b = 0; b < nv; b++) {
        for (let a = 0; a < nu; a++) {
          const p = back({ x: u0 + (a + 0.5) * step, y: v0 + (b + 0.5) * step });
          const k = cellAt(p);
          const w = k < 0 ? 0 : left.has(k) ? 1 : low[k] ? 0 : ours[k] && pointIn(p, ring) ? -1 : 0;
          pre[(b + 1) * (nu + 1) + a + 1] = w + pre[b * (nu + 1) + a + 1] + pre[(b + 1) * (nu + 1) + a] - pre[b * (nu + 1) + a];
        }
      }
      const sum = (a0: number, a1: number, b0: number, b1: number) => pre[(b1 + 1) * (nu + 1) + a1 + 1] - pre[b0 * (nu + 1) + a1 + 1] - pre[(b1 + 1) * (nu + 1) + a0] + pre[b0 * (nu + 1) + a0];
      let best = { v: 0, a0: 0, a1: -1, b0: 0, b1: -1 };
      for (let b0 = 0; b0 < nv; b0++) for (let b1 = b0; b1 < nv; b1++) for (let a0 = 0; a0 < nu; a0++) for (let a1 = a0; a1 < nu; a1++) {
        const v = sum(a0, a1, b0, b1);
        if (v > best.v) best = { v, a0, a1, b0, b1 };
      }
      if (best.a1 < best.a0) break;
      const rect = { u0: u0 + best.a0 * step, u1: u0 + (best.a1 + 1) * step, v0: v0 + best.b0 * step, v1: v0 + (best.b1 + 1) * step };
      for (const key of ['u0', 'u1'] as const) { const v = snap(rect[key], snapU); if (Math.abs(v - rect[key]) <= 0.3) rect[key] = v; }
      for (const key of ['v0', 'v1'] as const) { const v = snap(rect[key], snapV); if (Math.abs(v - rect[key]) <= 0.3) rect[key] = v; }
      const inside = [...left].filter((k) => {
        const q = into(cellXY(g, k % n, (k - (k % n)) / n));
        return q.x > rect.u0 && q.x < rect.u1 && q.y > rect.v0 && q.y < rect.v1;
      });
      if (inside.length * cell * cell < MIN_AREA_M2 || rect.u1 - rect.u0 < MIN_WIDTH_M || rect.v1 - rect.v0 < MIN_WIDTH_M) break;
      for (const k of inside) left.delete(k);
      left = new Set(left);
      const outer = [back({ x: rect.u0, y: rect.v0 }), back({ x: rect.u1, y: rect.v0 }), back({ x: rect.u1, y: rect.v1 }), back({ x: rect.u0, y: rect.v1 })];
      found.push({ cells: inside, roof: { outer, plane: planeOver(g, inside, ground), bounded: true } });
    }
  }
  found.sort((a, b) => b.cells.length - a.cells.length);
  // Kept only when the roof built with it puts most of its own cells right, and does not put more wrong elsewhere.
  const right = (h: HouseMesh) => cells.reduce((s, c) => s + (Math.abs(h.heightAt(c.p) - c.z) <= 0.4 ? 1 : 0), 0);
  let score = right(house);
  const out: RoofIn[] = [];
  for (const f of found.slice(0, 4)) {
    const v = right(build([...planes, ...out, f.roof]));
    if (v - score < 0.4 * f.cells.length) continue;
    out.push(f.roof);
    score = v;
  }
  return out;
}

/** A plane for some cells: the best fit to their heights away from their edges (where the heights blur), or flat at their middle. */
function planeOver(g0: Grid, cells: number[], ground: number): RoofIn['plane'] {
  const { n } = g0;
  const set = new Set(cells);
  const inner = cells.filter((k) => [1, -1, n, -n].every((d) => set.has(k + d)));
  let pts = (inner.length >= 12 ? inner : cells).map((k) => ({ ...cellXY(g0, k % n, (k - (k % n)) / n), z: g0.z[k] - ground }));
  let plane = fitPlane(pts.map((p) => p.x), pts.map((p) => p.y), pts.map((p) => p.z));
  let rms = Infinity;
  // Twice: fit, then leave out the heights well off the fit (the edge of the roof beside it, a vent) and fit again.
  for (let pass = 0; pass < 2 && plane; pass++) {
    const pl = plane;
    const off = pts.map((p) => p.z - (pl.a * p.x + pl.b * p.y + pl.c));
    rms = Math.sqrt(off.reduce((s, v) => s + v * v, 0) / off.length);
    const keep = pts.filter((_, q) => Math.abs(off[q]) <= Math.max(0.1, 2.5 * rms));
    if (pass === 1 || keep.length < 12 || keep.length === pts.length) break;
    pts = keep;
    plane = fitPlane(pts.map((p) => p.x), pts.map((p) => p.y), pts.map((p) => p.z));
  }
  const zs = pts.map((p) => p.z).sort((p, q) => p - q);
  const mean = zs.reduce((s, v) => s + v, 0) / zs.length;
  const rmsFlat = Math.sqrt(zs.reduce((s, v) => s + (v - mean) ** 2, 0) / zs.length);
  const r3 = (v: number) => Math.round(v * 1000) / 1000;
  if (plane && rms <= FIT_RMS_M && rms <= 0.75 * rmsFlat && Math.hypot(plane.a, plane.b) <= Math.tan((MAX_PITCH * Math.PI) / 180)) {
    // How far the cells reach down the slope.
    const g = Math.hypot(plane.a, plane.b);
    let lo = Infinity;
    let hi = -Infinity;
    for (const k of cells) {
      const p = cellXY(g0, k % n, (k - (k % n)) / n);
      const t = g > 1e-6 ? (p.x * plane.a + p.y * plane.b) / g : 0;
      lo = Math.min(lo, t);
      hi = Math.max(hi, t);
    }
    if (g <= 1e-6 || hi - lo >= MIN_RUN_M) return { a: r3(plane.a), b: r3(plane.b), c: r3(plane.c) };
  }
  return { a: 0, b: 0, c: r3(zs[Math.floor(zs.length / 2)]) };
}
