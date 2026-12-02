/**
 * The roof as a survey would draw it, from the faces planes.ts found: every plane as an outline with its holes, the objects on the roof
 * (chimneys, vents and flues, dormers, skylights, panels already fitted), the height of the eaves above the ground and so the number of
 * storeys. Pure maths on the grid, so it can be tested with made-up roofs; the colour picture is optional (skylights and old panels are
 * flush with the roof, so only the picture shows them).
 */
import { cellXY, type Face, type Grid } from './planes';
import { outlineOf, type Pt } from './outline';

/** What can sit on a roof. The height map finds chimneys, vents and dormers; the picture skylights and old panels; the AI check can add aerials and overhanging trees. */
export type RoofObjectKind = 'chimney' | 'vent' | 'dormer' | 'skylight' | 'panels' | 'aerial' | 'tree' | 'raised';
export type RoofObject = {
  kind: RoofObjectKind;
  /** Outline from above, metres east and north of the grid centre. */
  outline: Pt[];
  areaM2: number;
  /** How far it stands above the roof around it (0 for flush ones). */
  heightM: number;
  /** The plane it sits on, or null. */
  plane: number | null;
  cells: number[];
};
export type RoofPlane = {
  id: number;
  pitch: number;
  bearing: number;
  areaM2: number;
  outer: Pt[];
  holes: Pt[][];
  /** Lowest and highest points of the plane above the ground (metres). */
  eaveM: number;
  ridgeM: number;
  /** The plane's height: z = a·x + b·y + c (metres above sea level, x east and y north of the grid centre). */
  plane: { a: number; b: number; c: number };
};
export type RoofModel = {
  planes: RoofPlane[];
  objects: RoofObject[];
  /** The ground beside the building, height above sea level. */
  groundZ: number | null;
  /** Height of the lowest eaves above the ground, and the storeys that suggests (for scaffolding). */
  eaveM: number | null;
  storeys: number | null;
  /** Every cell that holds an object, grown by the clearance: panels stay off these. */
  keepOut: Uint8Array;
};

/** Colour picture on the same grid as the heights: 3 bytes a cell, row by row from the north-west. */
export type Rgb = Uint8Array;

const RAISED_M = 0.3;
const STOREY_M = 2.6;

const planeZ = (f: Face, x: number, y: number) => f.plane.a * x + f.plane.b * y + f.plane.c;

/** Connected groups (8-way) of the cells marked in `on`. */
function components(on: Uint8Array, n: number): number[][] {
  const seen = new Uint8Array(n * n);
  const out: number[][] = [];
  for (let s = 0; s < n * n; s++) {
    if (!on[s] || seen[s]) continue;
    const comp = [s];
    seen[s] = 1;
    for (let q = 0; q < comp.length; q++) {
      const k = comp[q];
      const ki = k % n;
      const kj = (k - ki) / n;
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
        const ni = ki + di;
        const nj = kj + dj;
        if (ni < 0 || nj < 0 || ni >= n || nj >= n) continue;
        const m = nj * n + ni;
        if (on[m] && !seen[m]) { seen[m] = 1; comp.push(m); }
      }
    }
    out.push(comp);
  }
  return out;
}

/** How full a group is of its own bounding box (1 for a rectangle lined up with the grid; a turned rectangle scores a little less). */
function fill(cells: number[], n: number): number {
  let i0 = Infinity, i1 = -Infinity, j0 = Infinity, j1 = -Infinity;
  for (const k of cells) {
    const i = k % n;
    const j = (k - i) / n;
    i0 = Math.min(i0, i); i1 = Math.max(i1, i); j0 = Math.min(j0, j); j1 = Math.max(j1, j);
  }
  return cells.length / ((i1 - i0 + 1) * (j1 - j0 + 1));
}

export function buildRoofModel(g: Grid, faces: Face[], opts: { rgb?: Rgb | null; clearance?: number } = {}): RoofModel {
  const { n, cell } = g;
  const N = n * n;
  const label = new Int32Array(N).fill(-1);
  for (const f of faces) for (const k of f.cells) label[k] = f.id;
  const byId = new Map(faces.map((f) => [f.id, f]));

  // The face each roof cell belongs with: its own, or the nearest face within 1.4 m for the cells no face claimed (ridges, chimneys).
  const R = Math.round(1.4 / cell);
  const near = new Int32Array(N).fill(-1);
  for (let k = 0; k < N; k++) {
    if (!g.ok[k]) continue;
    if (label[k] >= 0) { near[k] = label[k]; continue; }
    const i = k % n;
    const j = (k - i) / n;
    let best = -1;
    let bd = Infinity;
    for (let dj = -R; dj <= R; dj++) for (let di = -R; di <= R; di++) {
      const ni = i + di;
      const nj = j + dj;
      if (ni < 0 || nj < 0 || ni >= n || nj >= n) continue;
      const l = label[nj * n + ni];
      if (l < 0) continue;
      const d = di * di + dj * dj;
      if (d < bd) { bd = d; best = l; }
    }
    near[k] = best;
  }

  // 0. Dormers built as faces of their own: a small, nearly flat face standing well above the roof all round it (a box dormer on a
  //    loft conversion). It is a dormer on the roof, not a roof plane of the house.
  const dormerFaces = new Set<number>();
  const nearDormer = new Uint8Array(N);
  const objects: RoofObject[] = [];
  for (const f of faces) {
    if (f.areaM2 > 15 || f.pitch > 15) continue;
    const mine = new Set(f.cells);
    const rises: number[] = [];
    const votes = new Map<number, number>();
    for (const k of f.cells) {
      const i = k % n;
      const j = (k - i) / n;
      for (const [di, dj] of [[2, 0], [-2, 0], [0, 2], [0, -2]]) {
        const ni = i + di;
        const nj = j + dj;
        if (ni < 0 || nj < 0 || ni >= n || nj >= n) continue;
        const m = nj * n + ni;
        if (mine.has(m) || label[m] < 0 || !Number.isFinite(g.z[m])) continue;
        const { x, y } = cellXY(g, ni, nj);
        rises.push(planeZ(f, x, y) - g.z[m]);
        votes.set(label[m], (votes.get(label[m]) ?? 0) + 1);
      }
    }
    if (rises.length < 10) continue;
    rises.sort((p, q) => p - q);
    // A box dormer meets the roof level at its back and stands proud at its front: so the upper quarter of the edge stands well
    // above the slope, and little of it is below (a flat-roofed extension, lower than the house it joins, never is).
    const rise = rises[Math.floor(rises.length * 0.75)];
    const low = rises[Math.floor(rises.length * 0.25)];
    if (rise < 0.6 || low < -0.6) continue;
    dormerFaces.add(f.id);
    const o = outlineOf(f.cells, n, cell, { tol: cell * 0.9 });
    if (o) objects.push({ kind: 'dormer', outline: o.outer, areaM2: Math.round(f.areaM2 * 100) / 100, heightM: Math.round(rise * 10) / 10, plane: [...votes.entries()].sort((p, q) => q[1] - p[1])[0]?.[0] ?? null, cells: f.cells });
    // Its sides and edges stand up from the slope too: not separate objects.
    const r2 = Math.round(0.8 / cell);
    for (const k of f.cells) {
      const i = k % n;
      const j = (k - i) / n;
      for (let dj = -r2; dj <= r2; dj++) for (let di = -r2; di <= r2; di++) {
        const ni = i + di;
        const nj = j + dj;
        if (ni >= 0 && nj >= 0 && ni < n && nj < n) nearDormer[nj * n + ni] = 1;
      }
    }
  }

  // 1. Raised objects: roof cells standing well above the plane they belong with.
  const raised = new Uint8Array(N);
  const rise = new Float32Array(N);
  for (let k = 0; k < N; k++) {
    if (!g.ok[k] || near[k] < 0 || !Number.isFinite(g.z[k])) continue;
    const f = byId.get(near[k])!;
    const { x, y } = cellXY(g, k % n, (k - (k % n)) / n);
    const r = g.z[k] - planeZ(f, x, y);
    rise[k] = r;
    if (r > RAISED_M && !nearDormer[k] && !dormerFaces.has(near[k])) raised[k] = 1;
  }
  const area = (cells: number[]) => cells.length * cell * cell;
  for (const comp of components(raised, n)) {
    const a = area(comp);
    if (a < 0.1) continue;
    const h = Math.max(...comp.map((k) => rise[k]));
    // Planes of their own inside the group mean a dormer or a part of the house built up higher, not a chimney.
    const ownFaces = new Set(comp.map((k) => label[k]).filter((l) => l >= 0));
    let kind: RoofObjectKind = a >= 3.5 || ownFaces.size > 0 && a >= 2 ? 'dormer' : a >= 0.35 && h >= 0.45 ? 'chimney' : 'vent';
    // Too tall, too big or too ragged to be a chimney or a dormer: a higher part of the roof the plane finding did not take as a
    // plane of its own (a taller wing, a gable). Panels still keep off it; it is not drawn as a box.
    const f = fill(comp, n);
    if (h > 3 || (kind === 'chimney' && (a > 3 || h > 2.5)) || (kind === 'dormer' && (a > 12 || f < 0.5))) kind = 'raised';
    const votes = new Map<number, number>();
    for (const k of comp) votes.set(near[k], (votes.get(near[k]) ?? 0) + 1);
    const plane = [...votes.entries()].sort((p, q) => q[1] - p[1])[0]?.[0] ?? null;
    const o = outlineOf(comp, n, cell, { tol: cell * 0.9 });
    if (o) objects.push({ kind, outline: o.outer, areaM2: Math.round(a * 100) / 100, heightM: Math.round(h * 10) / 10, plane, cells: comp });
  }

  // 2. Flush objects from the picture: a patch on a plane clearly unlike the plane around it. Bright or blue-grey and small: a skylight.
  //    Dark, large and nearly rectangular: panels already fitted.
  if (opts.rgb) {
    const rgb = opts.rgb;
    const lum = (k: number) => 0.299 * rgb[k * 3] + 0.587 * rgb[k * 3 + 1] + 0.114 * rgb[k * 3 + 2];
    const odd = new Uint8Array(N);
    const kindOf = new Int8Array(N);
    for (const f of faces) {
      const ls = f.cells.map(lum).sort((p, q) => p - q);
      const med = ls[Math.floor(ls.length / 2)] ?? 0;
      for (const k of f.cells) {
        if (raised[k]) continue;
        const d = lum(k) - med;
        const blue = rgb[k * 3 + 2] - (rgb[k * 3] + rgb[k * 3 + 1]) / 2;
        if (d > 40 || (d > 22 && blue > 12)) { odd[k] = 1; kindOf[k] = 1; }
        else if (d < -45 && med > 70) { odd[k] = 1; kindOf[k] = 2; }
      }
    }
    for (const comp of components(odd, n)) {
      const a = area(comp);
      const bright = comp.filter((k) => kindOf[k] === 1).length >= comp.length / 2;
      const f = fill(comp, n);
      const kind: RoofObjectKind | null = bright && a >= 0.3 && a <= 3 && f >= 0.45 ? 'skylight' : !bright && a >= 1.5 && f >= 0.5 ? 'panels' : null;
      if (!kind) continue;
      const o = outlineOf(comp, n, cell, { tol: cell * 0.9 });
      if (o) objects.push({ kind, outline: o.outer, areaM2: Math.round(a * 100) / 100, heightM: 0, plane: label[comp[0]] >= 0 ? label[comp[0]] : null, cells: comp });
    }
  }

  // 3. Keep panels clear of every object by the clearance (30 cm unless told otherwise).
  const keepOut = keepOutOf(objects, n, cell, opts.clearance ?? 0.3);

  // 4. The ground: the lower part of the heights just outside the building (2 to 8 m off it).
  const outside: number[] = [];
  const isRoof = (i: number, j: number) => i >= 0 && j >= 0 && i < n && j < n && g.ok[j * n + i] === 1;
  const g2 = Math.round(2 / cell);
  const g8 = Math.round(8 / cell);
  for (let j = 0; j < n; j += 2) {
    for (let i = 0; i < n; i += 2) {
      const k = j * n + i;
      if (g.ok[k] || !Number.isFinite(g.z[k])) continue;
      let dmin = Infinity;
      for (let dj = -g8; dj <= g8 && dmin > g2; dj += 2) for (let di = -g8; di <= g8; di += 2) if (isRoof(i + di, j + dj)) dmin = Math.min(dmin, Math.hypot(di, dj));
      if (dmin >= g2 && dmin <= g8) outside.push(g.z[k]);
    }
  }
  outside.sort((p, q) => p - q);
  const groundZ = outside.length >= 20 ? outside[Math.floor(outside.length * 0.25)] : null;

  // 5. Each plane as an outline with holes, squared to its own eaves, and its eaves and ridge above the ground.
  const planes: RoofPlane[] = [];
  for (const f of faces) {
    if (dormerFaces.has(f.id)) continue;
    const cells = f.cells.filter((k) => !objects.some((o) => o.kind !== 'vent' && o.cells.includes(k)));
    const o = outlineOf(cells.length ? cells : f.cells, n, cell, { tol: 0.25, mainDeg: -f.bearing, minHoleM2: 0.2 });
    if (!o) continue;
    const zs = f.cells.map((k) => g.z[k]).filter(Number.isFinite).sort((p, q) => p - q);
    const lo = zs[Math.floor(zs.length * 0.03)] ?? NaN;
    const hi = zs[Math.floor(zs.length * 0.97)] ?? NaN;
    planes.push({
      id: f.id,
      pitch: Math.round(f.pitch),
      bearing: Math.round(f.bearing),
      areaM2: Math.round(f.areaM2),
      outer: o.outer,
      holes: o.holes,
      eaveM: groundZ !== null ? Math.round((lo - groundZ) * 10) / 10 : NaN,
      ridgeM: groundZ !== null ? Math.round((hi - groundZ) * 10) / 10 : NaN,
      plane: f.plane,
    });
  }
  const sloped = planes.filter((p) => p.pitch >= 10 && Number.isFinite(p.eaveM));
  const eaveM = sloped.length ? Math.max(...sloped.map((p) => p.eaveM)) : planes.length && Number.isFinite(planes[0].eaveM) ? planes[0].eaveM : null;
  const storeys = eaveM !== null && eaveM > 1.5 ? Math.max(1, Math.min(4, Math.round(eaveM / STOREY_M))) : null;
  return { planes, objects: objects.map((o) => ({ ...o })), groundZ, eaveM, storeys, keepOut };
}

/** The cells panels must keep off: every object's cells and `clearance` metres round them. */
export function keepOutOf(objects: { cells: number[] }[], n: number, cell: number, clearance: number): Uint8Array {
  const keepOut = new Uint8Array(n * n);
  const c = Math.max(0, Math.round(clearance / cell));
  for (const o of objects) {
    for (const k of o.cells) {
      const i = k % n;
      const j = (k - i) / n;
      for (let dj = -c; dj <= c; dj++) for (let di = -c; di <= c; di++) {
        const ni = i + di;
        const nj = j + dj;
        if (ni >= 0 && nj >= 0 && ni < n && nj < n) keepOut[nj * n + ni] = 1;
      }
    }
  }
  return keepOut;
}
