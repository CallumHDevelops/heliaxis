/**
 * The roof as a survey would draw it, from the faces planes.ts found: every plane as an outline with its holes, the objects on the roof
 * (chimneys, vents and flues, dormers, skylights, panels already fitted), the height of the eaves above the ground and so the number of
 * storeys. Pure maths on the grid, so it can be tested with made-up roofs; the colour picture is optional (skylights and old panels are
 * flush with the roof, so only the picture shows them).
 */
import { dormerShape } from './dormer';
import { cellXY, xyCell, type Face, type Grid } from './planes';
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
  /** A dormer's own roof: flat (a box dormer) or pitched (a small gable roof running back into the slope). */
  top?: 'flat' | 'pitched';
  /** Roof it covers that the heights do not show standing up (a dormer's roof running back to meet the slope): panels keep off it,
   *  but the plane is not cut round it. */
  hidden?: number[];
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
/** And it stands at least this far (m) over the roof right round it: less, and the patch is the slope itself, swelling off its plane. */
const PROUD_M = 0.15;
/** Something standing up from the roof, not just lifted a little by the blur of what stands beside it, stands this far (m) clear of it. */
const STANDS_M = 0.8;
/** What stands this far (m) over the highest of the slope it is on is on the ridge or the wall at its top, not out of the slope: no
 *  dormer's roof goes over the ridge. (Under a metre, as the heights take a little off the top of a stack.) */
const OVER_RIDGE_M = 0.75;
/** What is too small to be told from a vent by its size is a chimney stack if it stands this far (m) over the top of its slope. */
const OVER_RIDGE_SMALL_M = 0.5;
/** What is this wide (m) both ways and stands less than this clear of its slope is too squat for a chimney stack. */
const SQUAT_M = 1;
/** A chimney stack is drawn no narrower than this (m) either way: a brick and a half. */
const STACK_MIN_M = 0.45;
/** The most (m²) that can stand as high as our part of a shared stack close by it: the rest of the stack, over the party wall. */
const REST_OF_STACK_M2 = 2.5;
/** The heights blur and smear a stack out at its foot by this much (m) a side at most; what spreads further has low parts of its own. */
const FOOT_BLUR_M = 0.6;
/** A stack's sides are taken half way up it, or this far (m) under its top where that is higher: the smear at the foot of a tall
 *  stack reaches further up it. */
const BODY_UNDER_TOP_M = 1;
/**
 * A chimney carries its smoke clear of the roof: its top is as high as the ridge of the slope it stands on (to within `asHigh` m),
 * or stands `clear` m over the slope on its uphill side (the building rules ask a metre; the heights take a little off). What
 * does neither is a low part of the roof. And what stands at the edge of our roof lower than the ridge, where just past the edge
 * the heights carry on about as high (`beyond` of what lies there no more than `carry` m lower), is next door's roof or the wall
 * between us, showing over the edge. Where they drop away past it (to the ground, or a lower roof), it is our own stack on our
 * own outside wall.
 */
const SMOKE = { asHigh: 0.3, clear: 0.75, beyond: 0.5, carry: 0.3 };
/** A dormer's roof runs back level from its front to meet the slope. The heights show it at least this share of that way back. */
const DORMER_BACK = 0.55;
/** The least (m²) of a face found standing over the next slope, past the ridge between them, that is something standing there. */
const PAST_RIDGE_M2 = 0.4;
/** A low strip along the edge of the roof, told apart from a stack that stands on that edge: at least this much (m²) of the patch,
 *  further than `foot` m from what stands up, and `share` of it within `reach` m of the edge. */
const EDGE_STRIP = { area: 0.4, foot: 0.4, share: 0.7, reach: 0.4 };
const STOREY_M = 2.6;
/**
 * Panels already fitted, as the picture shows them: a dark patch of at least `area` m² on one plane, a module's shorter side
 * (`side`, m) or more both along that plane and up it, filling `fill` of a rectangle square to it. A shadow is dark too, but it
 * runs on past the roof's edge: where `past` or more of what lies just round the patch is off the roof and as dark, it is a shadow.
 */
const FITTED = { area: 1.5, side: 0.9, fill: 0.65, past: 0.2 };

const planeZ = (f: Face, x: number, y: number) => f.plane.a * x + f.plane.b * y + f.plane.c;
/** The angle between two compass bearings, 0 to 180 degrees. */
const turnDeg = (p: number, q: number) => { const d = Math.abs(p - q) % 360; return d > 180 ? 360 - d : d; };

/**
 * Whether a dark patch on a roof plane is panels already fitted, and not a shadow (of a tree, of the house next door or of the
 * house's own taller part), which is as dark. `along` and `deep` are how far it runs along the plane's eaves and up its slope
 * on the plan (m), `pitch` the plane's (degrees), `past` the share of what lies just round it that is off the roof and as dark.
 */
export function fittedPanels(p: { areaM2: number; along: number; deep: number; pitch: number; past: number }): boolean {
  const up = p.deep / Math.cos((Math.min(60, Math.max(0, p.pitch)) * Math.PI) / 180);
  return p.areaM2 >= FITTED.area && Math.min(p.along, up) >= FITTED.side && p.areaM2 / (p.along * p.deep) >= FITTED.fill && p.past < FITTED.past;
}

/**
 * A roof window as the picture shows it: a bright patch between `min` and `max` m² on one slope, `side` m or more both along the
 * slope and up it and no more than `long` m, filling `fill` of a rectangle square to the slope, and clearly brighter than the
 * roof: on the whole by `contrast` over the slope's middle brightness, which is what makes one cell of the picture count as
 * bright. Anything smaller is a speck: a white vent cap is as bright as a sun pipe's dome, and the picture cannot tell them
 * apart. A patch of blue-grey glass only a little brighter than the roof is found only with a brighter frame or glint round it:
 * worn or wet slate is a little brighter and bluer than the rest of the roof too.
 * It is set in its slope: `own` or more of what lies just round it is that slope, plain; no more than `past` of it is off the
 * roof, and nothing stands in it (`by`). A ridge's or a hip's pale tiles, a verge, a gutter and the lit side of a chimney or a
 * dormer are as bright, but lie along the edge of a slope or against what stands on it.
 */
const WINDOW = { min: 0.3, max: 3, side: 0.45, long: 2.2, fill: 0.5, contrast: 40, own: 0.6, past: 0.1, by: 0.02 };

/**
 * Whether a bright patch on a roof plane is a roof window. `along` and `deep` are how far it runs along the plane's eaves and up
 * its slope on the plan (m), `pitch` the plane's (degrees), `contrast` how much brighter it is than the plane (0 to 255, a part
 * of it in shadow counting as no brighter); of what lies within two cells round it, `own` is the share that is plain roof of the
 * same plane, `past` the share off the roof and `by` the share taken by things standing on the roof.
 */
export function roofWindow(p: { areaM2: number; along: number; deep: number; pitch: number; contrast: number; own: number; past: number; by: number }): boolean {
  const up = p.deep / Math.cos((Math.min(60, Math.max(0, p.pitch)) * Math.PI) / 180);
  return p.areaM2 >= WINDOW.min && p.areaM2 <= WINDOW.max && Math.min(p.along, up) >= WINDOW.side && Math.max(p.along, up) <= WINDOW.long
    && p.areaM2 / (p.along * p.deep) >= WINDOW.fill && p.contrast >= WINDOW.contrast
    && p.own >= WINDOW.own && p.past <= WINDOW.past && p.by <= WINDOW.by;
}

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

/**
 * The roof model from the grid and its faces. `faces` is changed where a face turns out to be part of another (the strip of a slope
 * between a row of dormers joins that slope) or to run on past its ridge over something standing there (which is taken out of it),
 * so whatever is done with the faces after this, the panels laid on them included, sees the roof as it is.
 */
export function buildRoofModel(g: Grid, faces: Face[], opts: { rgb?: Rgb | null; clearance?: number } = {}): RoofModel {
  const { n, cell } = g;
  const N = n * n;
  const label = new Int32Array(N).fill(-1);
  for (const f of faces) for (const k of f.cells) label[k] = f.id;
  const byId = new Map(faces.map((f) => [f.id, f]));

  // A roof plane stops at its ridge. Where the top of something standing just past the ridge happens to be as high as the plane
  // carried on over it, the plane finding takes it for more of that plane: a stack beside the ridge is half hidden so. Two faces
  // meet at a ridge or a hip where each lies under the other's plane carried on over it; a cell of one that stands well over the
  // other's plane, past the line where they cross, is not roof of either but something standing on the other. Where there is a
  // patch of such cells (the ridge itself, capped and a little rounded, gives only a cell or two), they are taken out of their
  // face, to be measured from the slope they stand on.
  const past = new Map<number, number>();
  {
    const under = new Map<string, boolean>();
    // Nearly all of a face lies under another's plane.
    const liesUnder = (F: Face, G: Face) => {
      const key = `${F.id} under ${G.id}`;
      let u = under.get(key);
      if (u === undefined) {
        let below = 0;
        for (const k of F.cells) { const { x, y } = cellXY(g, k % n, (k - (k % n)) / n); if (planeZ(F, x, y) < planeZ(G, x, y)) below++; }
        u = below >= 0.9 * F.cells.length;
        under.set(key, u);
      }
      return u;
    };
    const r3 = Math.round(0.6 / cell);
    const over = new Int32Array(N).fill(-1);
    const on = new Uint8Array(N);
    for (const F of faces) {
      for (const k of F.cells) {
        if (!Number.isFinite(g.z[k])) continue;
        const i = k % n;
        const j = (k - i) / n;
        const { x, y } = cellXY(g, i, j);
        const zF = planeZ(F, x, y);
        for (let dj = -r3; dj <= r3 && !on[k]; dj++) for (let di = -r3; di <= r3 && !on[k]; di++) {
          const ni = i + di;
          const nj = j + dj;
          if (ni < 0 || nj < 0 || ni >= n || nj >= n) continue;
          const l = label[nj * n + ni];
          if (l < 0 || l === F.id) continue;
          const G = byId.get(l)!;
          const zG = planeZ(G, x, y);
          if (zF - zG > RAISED_M && g.z[k] - zG > RAISED_M && liesUnder(F, G) && liesUnder(G, F)) { on[k] = 1; over[k] = G.id; }
        }
      }
    }
    for (const comp of components(on, n)) {
      if (comp.length * cell * cell >= PAST_RIDGE_M2) for (const k of comp) past.set(k, over[k]);
    }
    for (const F of faces) {
      const kept = F.cells.filter((k) => !past.has(k));
      if (kept.length === F.cells.length) continue;
      F.areaM2 *= kept.length / F.cells.length;
      F.cells = kept;
    }
    for (const k of past.keys()) label[k] = -1;
  }

  // The face each roof cell belongs with: its own, or the nearest face within 1.4 m for the cells no face claimed (ridges, chimneys).
  const R = Math.round(1.4 / cell);
  const near = new Int32Array(N).fill(-1);
  for (let k = 0; k < N; k++) {
    if (!g.ok[k]) continue;
    if (label[k] >= 0) { near[k] = label[k]; continue; }
    if (past.has(k)) { near[k] = past.get(k)!; continue; }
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

  // A dormer's top, from how far its cells (each across it at u, standing r clear of the slope) stand clear across it: flat (a box
  // dormer stands as high all across) or pitched (its own small roof, highest in the middle).
  const topOf = (us: number[], rs: number[], u0: number, wide: number, h: number): 'flat' | 'pitched' => {
    const bins = Math.max(1, Math.round(wide / cell));
    const col = new Array<number>(bins).fill(-Infinity);
    us.forEach((u, m) => { const b = Math.min(bins - 1, Math.max(0, Math.floor((u - u0) / cell))); col[b] = Math.max(col[b], rs[m]); });
    const cols = col.filter(Number.isFinite);
    return cols.filter((r) => r >= 0.8 * h).length >= 0.55 * cols.length ? 'flat' : 'pitched';
  };
  // A face's own directions on the plan: along its eaves, and down its slope.
  const frame = (faceId: number | null) => {
    const f = faceId !== null ? byId.get(faceId) : undefined;
    const b = ((f?.bearing ?? 180) * Math.PI) / 180;
    return { a: { x: Math.cos(b), y: -Math.sin(b) }, d: { x: Math.sin(b), y: Math.cos(b) } };
  };
  const xyOf = (k: number) => cellXY(g, k % n, (k - (k % n)) / n);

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
    if (o) objects.push({ kind: 'dormer', outline: o.outer, areaM2: Math.round(f.areaM2 * 100) / 100, heightM: Math.round(rise * 10) / 10, plane: [...votes.entries()].sort((p, q) => q[1] - p[1])[0]?.[0] ?? null, cells: f.cells, top: 'flat' });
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

  // 0b. Dormers measured as faces of their own: where the heights are sharp, each half of a dormer's own small gable roof is found
  //     as a face, and where they are blurred, a piece of its top can be. Such a face is small, not lying with the bigger face it
  //     sits on (its host: turned well away from it, or much shallower), and stands above the host's slope: a hip end lies below
  //     it, and so does a porch roof below the eaves. The faces on one host that touch are one dormer, with the cells round them
  //     that stand above the host's slope (along its ridge, where neither half's plane fitted); it must come out of the slope
  //     part-way down it, the slope carrying on above it, and not reach out past the host's eaves (a wing of the house, with a
  //     gable roof of its own, does) or, wider than a dormer is, come down to them (a cross gable does).
  const hostOf = new Map<number, Face>();
  for (const f of faces) {
    if (f.areaM2 > 4 || f.pitch < 15 || dormerFaces.has(f.id)) continue;
    const votes = new Map<number, number>();
    for (const k of f.cells) {
      const i = k % n;
      const j = (k - i) / n;
      for (const [di, dj] of [[3, 0], [-3, 0], [0, 3], [0, -3]]) {
        const ni = i + di;
        const nj = j + dj;
        if (ni < 0 || nj < 0 || ni >= n || nj >= n) continue;
        const l = label[nj * n + ni];
        if (l >= 0 && l !== f.id) votes.set(l, (votes.get(l) ?? 0) + 1);
      }
    }
    let host: Face | undefined;
    let best = 0;
    for (const [id, v] of votes) {
      const h = byId.get(id)!;
      const turn = turnDeg(h.bearing, f.bearing);
      if (h.areaM2 < Math.max(6, 2 * f.areaM2) || h.pitch < 20 || (turn < 30 && h.pitch - f.pitch < 12) || v <= best) continue;
      best = v;
      host = h;
    }
    if (!host) continue;
    const hf = host;
    const rs = f.cells.map((k) => { const { x, y } = xyOf(k); return g.z[k] - planeZ(hf, x, y); }).filter(Number.isFinite).sort((p, q) => p - q);
    const at = (p: number) => rs[Math.min(rs.length - 1, Math.floor(rs.length * p))];
    if (rs.length >= 6 && at(0.25) >= -0.1 && at(0.75) >= 0.4 && at(1) <= 3.5) hostOf.set(f.id, hf);
  }
  const groups: { host: Face; faces: Face[] }[] = [];
  for (const f of faces) {
    const host = hostOf.get(f.id);
    if (!host) continue;
    // Two faces touch: a cell of one within two cells (0.4 m) of a cell of the other.
    const near2 = (a: Face, b: Face) => {
      const cs = new Set(b.cells);
      return a.cells.some((k) => {
        const i = k % n;
        const j = (k - i) / n;
        for (let dj = -2; dj <= 2; dj++) for (let di = -2; di <= 2; di++) if (i + di >= 0 && i + di < n && cs.has((j + dj) * n + i + di)) return true;
        return false;
      });
    };
    const joins = groups.filter((gr) => gr.host.id === host.id && gr.faces.some((o) => near2(f, o)));
    const into = joins[0] ?? { host, faces: [] };
    if (!joins.length) groups.push(into);
    into.faces.push(f);
    for (const other of joins.slice(1)) { into.faces.push(...other.faces); groups.splice(groups.indexOf(other), 1); }
  }
  for (const { host, faces: fs } of groups) {
    const cells = new Set(fs.flatMap((f) => f.cells));
    // The cells round the halves that no face took and that stand above the host's slope: the dormer's ridge and edges.
    let edge = [...cells];
    for (let step = 0; step < 4 && edge.length; step++) {
      const next: number[] = [];
      for (const k of edge) {
        const i = k % n;
        const j = (k - i) / n;
        for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const ni = i + di;
          const nj = j + dj;
          if (ni < 0 || nj < 0 || ni >= n || nj >= n) continue;
          const m = nj * n + ni;
          if (cells.has(m) || !g.ok[m] || label[m] >= 0 || !Number.isFinite(g.z[m])) continue;
          const { x, y } = xyOf(m);
          if (g.z[m] - planeZ(host, x, y) > RAISED_M) { cells.add(m); next.push(m); }
        }
      }
      edge = next;
    }
    const all = [...cells];
    const { a: ax, d: dx } = frame(host.id);
    const us = all.map((k) => { const p = xyOf(k); return p.x * ax.x + p.y * ax.y; });
    const vs = all.map((k) => { const p = xyOf(k); return p.x * dx.x + p.y * dx.y; });
    const [u0, u1, v0, v1] = [Math.min(...us) - cell / 2, Math.max(...us) + cell / 2, Math.min(...vs) - cell / 2, Math.max(...vs) + cell / 2];
    const rs = all.map((k) => { const { x, y } = xyOf(k); return g.z[k] - planeZ(host, x, y); });
    const h = Math.max(...rs);
    if (u1 - u0 < 0.9 || v1 - v0 < 0.6 || !(h >= 0.6 && h <= 3.5)) continue;
    // The host's slope carries on above it, and its eaves (just either side of it, and below it) are not far below its front.
    let above = 0;
    let eave = -Infinity;
    for (const k of host.cells) {
      const p = xyOf(k);
      const uu = p.x * ax.x + p.y * ax.y;
      const vv = p.x * dx.x + p.y * dx.y;
      if (uu > u0 && uu < u1 && vv < v0 && vv > v0 - 1) above++;
      if (uu > u0 - 1 && uu < u1 + 1) eave = Math.max(eave, vv);
    }
    if (above * cell * cell < 0.25 * (u1 - u0) || v1 > eave + 0.6) continue;
    // Come down to the eaves and wider than a dormer is: the house's own gable over its front wall (a cross gable), not a dormer.
    if (v1 > eave - 0.3 && u1 - u0 > 2.8) continue;
    for (const f of fs) dormerFaces.add(f.id);
    objects.push({
      kind: 'dormer',
      outline: [[u0, v0], [u1, v0], [u1, v1], [u0, v1]].map(([uu, vv]) => ({ x: uu * ax.x + vv * dx.x, y: uu * ax.y + vv * dx.y })),
      areaM2: Math.round(all.length * cell * cell * 100) / 100,
      heightM: Math.round(h * 10) / 10,
      plane: host.id,
      cells: all,
      top: topOf(us, rs, u0, u1 - u0, h),
    });
    const r2 = Math.round(0.8 / cell);
    for (const k of all) {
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
  // The highest a slope goes (its ridge, or the wall at its top): the height nearly all of its own cells lie under. Not the very
  // highest, which is as likely the foot of whatever stands on it.
  const ridges = new Map<number, number>();
  const ridgeOf = (id: number) => {
    let top = ridges.get(id);
    if (top === undefined) {
      const zs = (byId.get(id)?.cells ?? []).filter((k) => !raised[k] && Number.isFinite(g.z[k])).map((k) => g.z[k]).sort((p, q) => p - q);
      top = zs.length ? zs[Math.floor(zs.length * 0.98)] : Infinity;
      ridges.set(id, top);
    }
    return top;
  };
  // Each raised patch, measured in its roof plane's own directions: across the slope (along the eaves) and down it. Dormers side
  // by side are often joined into one patch by the roof between them; where the patch has gaps along the eaves with nothing
  // standing up, it is split there.
  const majority = (cells: number[]) => {
    const votes = new Map<number, number>();
    for (const k of cells) votes.set(near[k], (votes.get(near[k]) ?? 0) + 1);
    return [...votes.entries()].sort((p, q) => q[1] - p[1])[0]?.[0] ?? null;
  };
  // Along the edge of our roof the heights often show a low strip standing up: the wall between us and next door, or next door's
  // roof a little higher. A stack on that edge is joined to it into one long patch, too long for a stack. So a patch that is both
  // is taken apart: what stands up (with the foot the heights blur round it), and the low strip along the edge away from it.
  const byEdge = (k: number, r: number) => {
    const i = k % n;
    const j = (k - i) / n;
    for (let dj = -r; dj <= r; dj++) for (let di = -r; di <= r; di++) {
      const ni = i + di;
      const nj = j + dj;
      if (ni < 0 || nj < 0 || ni >= n || nj >= n || !g.ok[nj * n + ni]) return true;
    }
    return false;
  };
  /** Of the heights just past our roof's edge beside some cells, the share that stands about as high as the cell beside it (none
   *  where the cells are not at the edge). */
  const carriesOn = (comp: number[]) => {
    let all = 0;
    let high = 0;
    for (const k of comp) {
      const i = k % n;
      const j = (k - i) / n;
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
        const q = (j + dj) * n + i + di;
        if (i + di < 0 || j + dj < 0 || i + di >= n || j + dj >= n || g.ok[q] || !Number.isFinite(g.z[q])) continue;
        all++;
        if (g.z[q] >= g.z[k] - SMOKE.carry) high++;
      }
    }
    return all ? high / all : 0;
  };
  const apart = (comp: number[]): number[][] => {
    // What stands up: at least half as high as the highest of the patch (a strip beside a tall stack is lifted more).
    const most = Math.max(...comp.map((k) => rise[k]));
    const up = comp.filter((k) => rise[k] >= Math.max(STANDS_M, most / 2));
    if (area(up) < 0.2) return [comp];
    const foot = Math.round(EDGE_STRIP.foot / cell);
    const kept = new Uint8Array(N);
    for (const k of up) {
      const i = k % n;
      const j = (k - i) / n;
      for (let dj = -foot; dj <= foot; dj++) for (let di = -foot; di <= foot; di++) {
        if (i + di >= 0 && j + dj >= 0 && i + di < n && j + dj < n) kept[(j + dj) * n + i + di] = 1;
      }
    }
    const strip = comp.filter((k) => !kept[k]);
    const reach = Math.round(EDGE_STRIP.reach / cell);
    if (area(strip) < EDGE_STRIP.area || strip.filter((k) => byEdge(k, reach)).length < EDGE_STRIP.share * strip.length) return [comp];
    const on = new Uint8Array(N);
    for (const k of comp) if (kept[k]) on[k] = 1;
    const stands = components(on, n);
    on.fill(0);
    for (const k of strip) on[k] = 1;
    return [...stands, ...components(on, n)];
  };
  const pieces: number[][] = [];
  for (const comp of components(raised, n).flatMap(apart)) {
    if (area(comp) < 4) { pieces.push(comp); continue; }
    const { a: ax } = frame(majority(comp));
    const u = comp.map((k) => { const p = cellXY(g, k % n, (k - (k % n)) / n); return p.x * ax.x + p.y * ax.y; });
    const u0 = Math.min(...u);
    const bins = Math.floor((Math.max(...u) - u0) / cell) + 1;
    const tall = new Array(bins).fill(0);
    comp.forEach((k, i) => { if (rise[k] >= STANDS_M) tall[Math.floor((u[i] - u0) / cell)]++; });
    // Runs of bins with something standing up; the bins between are gaps.
    const runOf = new Int32Array(bins).fill(-1);
    let run = -1;
    for (let i = 0; i < bins; i++) {
      if (tall[i] > 0) { if (i === 0 || tall[i - 1] === 0) run++; runOf[i] = run; }
    }
    if (run < 1) { pieces.push(comp); continue; }
    const parts: number[][] = Array.from({ length: run + 1 }, () => []);
    comp.forEach((k, i) => { const r = runOf[Math.floor((u[i] - u0) / cell)]; if (r >= 0) parts[r].push(k); });
    // Only a real split: every part big enough to be something on its own.
    if (parts.every((pt) => area(pt) >= 1)) pieces.push(...parts);
    else pieces.push(comp);
  }
  /** How much (m²) of what lies within a metre and a half of some cells, and is not raised from the roof itself, stands at a height or over it. */
  const highAround = (comp: number[], level: number) => {
    const own = new Set(comp);
    const r = Math.ceil(1.5 / cell);
    let i0 = n, i1 = -1, j0 = n, j1 = -1;
    for (const k of comp) {
      const i = k % n, j = (k - i) / n;
      i0 = Math.min(i0, i); i1 = Math.max(i1, i); j0 = Math.min(j0, j); j1 = Math.max(j1, j);
    }
    let count = 0;
    for (let j = Math.max(0, j0 - r); j <= Math.min(n - 1, j1 + r); j++) {
      for (let i = Math.max(0, i0 - r); i <= Math.min(n - 1, i1 + r); i++) {
        const k = j * n + i;
        if (!own.has(k) && !raised[k] && Number.isFinite(g.z[k]) && g.z[k] >= level) count++;
      }
    }
    return count * cell * cell;
  };
  /** How far the roof right round some cells (within 0.4 m of them, and not raised itself) stands over its planes: the middle of it. */
  const riseAround = (comp: number[]) => {
    const own = new Set(comp);
    const ring = new Set<number>();
    for (const k of comp) {
      const i = k % n, j = (k - i) / n;
      for (let dj = -2; dj <= 2; dj++) {
        for (let di = -2; di <= 2; di++) {
          const q = (j + dj) * n + i + di;
          if (i + di >= 0 && j + dj >= 0 && i + di < n && j + dj < n && !own.has(q) && g.ok[q] && !raised[q]) ring.add(q);
        }
      }
    }
    const rs = [...ring].map((q) => rise[q]).sort((p, q) => p - q);
    return rs.length ? rs[Math.floor(rs.length / 2)] : 0;
  };
  for (const comp of pieces) {
    const a = area(comp);
    if (a < 0.1) continue;
    const h = Math.max(...comp.map((k) => rise[k]));
    // Something on the roof stands higher than the roof right round it. A plane is fitted to a whole slope and no slope is quite
    // flat: where one swells to just over what counts as raised, the roof round the patch is nearly as far over the plane as the
    // patch is. That is the slope itself, with nothing standing on it.
    if (h - riseAround(comp) < PROUD_M) continue;
    const plane = majority(comp);
    const { a: ax, d: dx } = frame(plane);
    const us: number[] = [];
    const vs: number[] = [];
    for (const k of comp) {
      const p = cellXY(g, k % n, (k - (k % n)) / n);
      us.push(p.x * ax.x + p.y * ax.y);
      vs.push(p.x * dx.x + p.y * dx.y);
    }
    const u0 = Math.min(...us) - cell / 2, u1 = Math.max(...us) + cell / 2, v0 = Math.min(...vs) - cell / 2, v1 = Math.max(...vs) + cell / 2;
    const wide = u1 - u0;
    const deep = v1 - v0;
    // Planes of their own inside the patch mean a dormer (its own little roof), not a chimney.
    const ownFaces = new Set(comp.map((k) => label[k]).filter((l) => l >= 0));
    // The roof just above it (uphill of its back, across its middle): the same slope carrying on up, as above a dormer part-way up
    // a roof; a stack on the ridge has the ridge, or the other side of the roof, just behind it.
    const f = plane !== null ? byId.get(plane) : undefined;
    let up = 0;
    let same = 0;
    if (f) {
      for (let s = 0.3; s <= 0.7 + 1e-9; s += 0.2) {
        for (let q = 0.2; q <= 0.8 + 1e-9; q += 0.15) {
          const uu = u0 + (u1 - u0) * q;
          const vv = v0 - s;
          const { i, j } = xyCell(g, uu * ax.x + vv * dx.x, uu * ax.y + vv * dx.y);
          if (i < 0 || j < 0 || i >= n || j >= n) continue;
          up++;
          const k = j * n + i;
          const l = label[k] >= 0 ? byId.get(label[k]) : undefined;
          if (g.ok[k] && !raised[k] && l && Math.abs(l.pitch - f.pitch) <= 8 && turnDeg(l.bearing, f.bearing) <= 20) same++;
        }
      }
    }
    const slopeAbove = up > 0 && same >= 0.6 * up;
    // Its body: where it stands at least half as high as its top (what nearly all of it lies under: not a pot, or an aerial's
    // mast, over it), or within a metre of that top if it is taller. The heights blur a stack out at its foot, so where it first
    // rises from the roof it measures up to twice its width; a stack is as big as its body. A patch that spreads much further
    // than its body has low parts of its own (a roof with slopes, a tree's canopy) and is measured whole.
    const peak = Math.max(...comp.map((k) => g.z[k]));
    const zs = comp.map((k) => g.z[k]).sort((p, q) => p - q);
    const topZ = zs[Math.floor((zs.length - 1) * 0.9)];
    const level = Math.max(0.5, 1 - BODY_UNDER_TOP_M / h);
    const core = comp.map((_, m) => m).filter((m) => rise[comp[m]] >= level * (topZ - g.z[comp[m]] + rise[comp[m]]));
    const cu = core.map((m) => us[m]);
    const cv = core.map((m) => vs[m]);
    const blurred = core.length > 0 && wide - (Math.max(...cu) - Math.min(...cu) + cell) <= 2 * FOOT_BLUR_M + 1e-6 && deep - (Math.max(...cv) - Math.min(...cv) + cell) <= 2 * FOOT_BLUR_M + 1e-6;
    const [bw, bd, ba] = blurred ? [Math.max(...cu) - Math.min(...cu) + cell, Math.max(...cv) - Math.min(...cv) + cell, core.length * cell * cell] : [wide, deep, a];
    // A dormer comes out of its slope below the ridge. Something narrow that stands well over the highest of the slope it is on
    // stands on the ridge, or on the wall at the top of the slope: a stack, or (too long for one) a row of them or a parapet.
    // Something that high and wide both ways is left to the rules below: a part of the roof with a top of its own.
    const onRidge = !!f && f.pitch >= 20 && Math.min(bw, bd) <= 1.6 && peak - ridgeOf(f.id) >= OVER_RIDGE_M;
    // A dormer's roof runs back level from its front to where it meets the slope, so it is deep for its height. A stack is not.
    const runsBack = !!f && deep >= (DORMER_BACK * (h - RAISED_M)) / Math.tan((f.pitch * Math.PI) / 180);
    // A chimney stack is small both ways; a dormer is at least a window wide and comes out from the roof; a patch too big or too
    // tall for either is a higher part of the roof the plane finding did not take as a plane.
    // Something small that still stands half a metre over the top of a pitched roof is a stack too: a slender one, or the part
    // of a shared one on our side of the party wall. No vent or flue stands over the ridge.
    // Nothing round it stands as high but the rest of the stack next door: something by a higher wall or roof (at the top of a
    // lean-to, say) is the foot of that, not a stack.
    const overTop = !!f && peak - ridgeOf(f.id) >= OVER_RIDGE_SMALL_M;
    const byHigher = overTop && highAround(comp, peak - 0.25) > REST_OF_STACK_M2;
    const stackTop = !!f && f.pitch >= 20 && a >= 0.2 && a < 0.35 && h >= 0.6 && overTop && !byHigher;
    const small = a < 0.35 || h < 0.45;
    // Nor is the foot of a higher wall or roof a vent or a flue: it is that wall's own face, which the heights smear out over the
    // cells at its foot (along the top of a lean-to, or where a higher roof ends over a lower one). Nothing stands on the roof
    // there, so nothing is listed.
    if (small && byHigher) continue;
    let kind: RoofObjectKind;
    if (stackTop) kind = 'chimney';
    else if (small) kind = 'vent';
    else if (a > 25 || h > 4.5) kind = 'raised';
    // A thin sliver is the edge of a higher part of the roof (its wall seen from above), not a stack or a dormer.
    else if (Math.min(wide, deep) < 0.5) kind = 'raised';
    // A dormer comes out of a pitched roof part-way up it, a window wide and a storey high at most, the slope carrying on above
    // it. What stands clear of the slope can be small (the slope meets its roof at the back, and a pitched one is low at its sides).
    else if (!onRidge && (f?.pitch ?? 0) >= 20 && slopeAbove && runsBack && wide >= 1.35 && deep >= 0.8 && h >= 1 && h <= 3.5) kind = 'dormer';
    // A stack is narrow one way at least, or tall: something a metre wide both ways that stands under a metre clear of a slope
    // carrying on above it is a low, wide part of the roof (a gablet over a window, the housing of a roof window), not a chimney.
    else if (!onRidge && slopeAbove && Math.min(wide, deep) >= SQUAT_M && h < SQUAT_M) kind = 'raised';
    else if (bw <= 1.6 && bd <= 1.6 && ba <= 2.6 && ownFaces.size === 0) kind = 'chimney';
    // A dormer comes out of the roof by a storey at most; much more is a taller part of the house.
    else if (!onRidge && (runsBack || (f?.pitch ?? 0) < 20) && wide >= 1.1 && deep >= 0.9 && a >= 1.5) kind = h > 3.5 ? 'raised' : 'dormer';
    // A stack is small both ways: something long and low (along the eaves, say) is part of the roof, not a chimney. One on the
    // ridge can be longer: a stack shared along a party wall, with a row of pots.
    else kind = ba <= 2.6 && Math.max(bw, bd) <= (onRidge ? 3 : 2) + 1e-6 ? 'chimney' : 'raised';
    // And a chimney carries its smoke clear of the roof (see SMOKE).
    if (kind === 'chimney' && f && core.length && peak - ridgeOf(f.id) < -SMOKE.asHigh) {
      const [um, vUp] = [(Math.min(...cu) + Math.max(...cu)) / 2, Math.min(...cv) - cell / 2];
      const clear = peak - planeZ(f, um * ax.x + vUp * dx.x, um * ax.y + vUp * dx.y);
      if (clear < SMOKE.clear || carriesOn(comp) >= SMOKE.beyond) kind = 'raised';
    }
    const top = kind === 'dormer' ? topOf(us, comp.map((k) => rise[k]), u0, wide, h) : undefined;
    // A chimney is drawn as wide as the stack is: its sides are those of its body. The panels still keep clear of all of it.
    let [bu0, bu1, bv0, bv1] = [u0, u1, v0, v1];
    let tall = h;
    if (kind === 'chimney') {
      if (core.length) {
        const span = (xs: number[], lo: number, hi: number) => {
          const mid = (Math.min(...xs) + Math.max(...xs)) / 2;
          const half = Math.max(STACK_MIN_M, Math.max(...xs) - Math.min(...xs) + cell) / 2;
          return [Math.max(lo, mid - half), Math.min(hi, mid + half)];
        };
        [bu0, bu1] = span(core.map((m) => us[m]), u0, u1);
        [bv0, bv1] = span(core.map((m) => vs[m]), v0, v1);
      }
      // And it is as tall as it stands over the roof under its middle. (The most it stands clear of the slope is at its downhill
      // side: a stack across a ridge stands a metre more over the slope at its ends than over the ridge.)
      const [um, vm] = [(bu0 + bu1) / 2, (bv0 + bv1) / 2];
      const at = { x: um * ax.x + vm * dx.x, y: um * ax.y + vm * dx.y };
      const { i, j } = xyCell(g, at.x, at.y);
      const under = i >= 0 && j >= 0 && i < n && j < n && near[j * n + i] >= 0 ? byId.get(near[j * n + i]) : undefined;
      if (under) tall = Math.min(h, Math.max(STACK_MIN_M, peak - planeZ(under, at.x, at.y)));
    }
    // Chimneys and dormers are drawn as tidy rectangles lined up with the roof; anything else keeps its traced outline.
    const rect = (kind === 'chimney' || kind === 'dormer') && fill(comp, n) >= 0.3
      ? [[bu0, bv0], [bu1, bv0], [bu1, bv1], [bu0, bv1]].map(([uu, vv]) => ({ x: uu * ax.x + vv * dx.x, y: uu * ax.y + vv * dx.y }))
      : null;
    const o = rect ? { outer: rect } : outlineOf(comp, n, cell, { tol: cell * 0.9 });
    if (!o) continue;
    objects.push({ kind, outline: o.outer, areaM2: Math.round(a * 100) / 100, heightM: Math.round(tall * 10) / 10, plane, cells: comp, ...(top ? { top } : {}) });
  }
  // 1b. The strip of a slope between and round a row of dormers can come out as a face of its own: the dormers either side lift
  //     the heights there (the blur of the measurement), so it fits a little above the slope it is part of, and the roof would be
  //     built with a step up onto it. A face with dormers on it, lying the same way as a bigger face it touches (within 8° round and
  //     5° of pitch), above that face's plane and close to it, is part of that face: its cells join it, which keeps its own plane,
  //     and its dormers are on it. The faces given are changed so.
  for (const fid of new Set(objects.filter((o) => o.kind === 'dormer' && o.plane !== null).map((o) => o.plane!))) {
    const f = byId.get(fid);
    if (!f || dormerFaces.has(fid)) continue;
    const touches = new Set<number>();
    for (const k of f.cells) {
      const i = k % n;
      const j = (k - i) / n;
      for (let dj = -2; dj <= 2; dj++) for (let di = -2; di <= 2; di++) {
        const ni = i + di;
        const nj = j + dj;
        if (ni >= 0 && nj >= 0 && ni < n && nj < n && label[nj * n + ni] >= 0 && label[nj * n + ni] !== fid) touches.add(label[nj * n + ni]);
      }
    }
    let into: Face | undefined;
    let best = Infinity;
    for (const id of touches) {
      const F = byId.get(id);
      if (!F || dormerFaces.has(id) || F.areaM2 < f.areaM2 || turnDeg(F.bearing, f.bearing) > 8 || Math.abs(F.pitch - f.pitch) > 5) continue;
      const offs = f.cells.map((k) => { const { x, y } = xyOf(k); return g.z[k] - planeZ(F, x, y); }).filter(Number.isFinite).sort((p, q) => p - q);
      if (offs.length < 10) continue;
      const abs = offs.map(Math.abs).sort((p, q) => p - q);
      const mean = abs.reduce((s, v) => s + v, 0) / abs.length;
      if (offs[Math.floor(offs.length / 2)] < -0.05 || mean > 0.35 || abs[Math.floor(abs.length * 0.9)] > 0.5 || mean >= best) continue;
      best = mean;
      into = F;
    }
    if (!into) continue;
    for (const k of f.cells) label[k] = into.id;
    for (let k = 0; k < N; k++) if (near[k] === fid) near[k] = into.id;
    into.cells = into.cells.concat(f.cells);
    into.areaM2 += f.areaM2;
    for (const o of objects) if (o.plane === fid) o.plane = into.id;
    faces.splice(faces.indexOf(f), 1);
    byId.delete(fid);
  }
  // Dormers in a row on one roof are built alike; what the heights give for each differs by the blur of the measurement. Where two
  // or more on a plane are much the same size, each takes the row's middle width, depth, height and roof (where it is, its front
  // where it was).
  const mid = (xs: number[]) => {
    const s = [...xs].sort((p, q) => p - q);
    const m = (s.length - 1) / 2;
    return (s[Math.floor(m)] + s[Math.ceil(m)]) / 2;
  };
  const rows = new Map<number, { o: RoofObject; uc: number; v1: number; wide: number; deep: number; h: number; ax: Pt; dx: Pt }[]>();
  for (const o of objects) {
    if (o.kind !== 'dormer' || o.plane === null) continue;
    const { a: ax, d: dx } = frame(o.plane);
    const us = o.outline.map((p) => p.x * ax.x + p.y * ax.y);
    const vs = o.outline.map((p) => p.x * dx.x + p.y * dx.y);
    const [u0, u1, v0, v1] = [Math.min(...us), Math.max(...us), Math.min(...vs), Math.max(...vs)];
    rows.set(o.plane, [...(rows.get(o.plane) ?? []), { o, uc: (u0 + u1) / 2, v1, wide: u1 - u0, deep: v1 - v0, h: o.heightM, ax, dx }]);
  }
  for (const all of rows.values()) {
    if (all.length < 2) continue;
    const [W, D, H] = [mid(all.map((r) => r.wide)), mid(all.map((r) => r.deep)), mid(all.map((r) => r.h))];
    const like = (x: number, m: number) => x >= m / 1.5 && x <= m * 1.5;
    const row = all.filter((r) => like(r.wide, W) && like(r.deep, D) && like(r.h, H));
    if (row.length < 2) continue;
    const w = mid(row.map((r) => r.wide));
    const d = mid(row.map((r) => r.deep));
    const hm = Math.round(mid(row.map((r) => r.h)) * 10) / 10;
    const flat = row.filter((r) => r.o.top === 'flat').length * 2 > row.length;
    for (const r of row) {
      r.o.outline = [[r.uc - w / 2, r.v1 - d], [r.uc + w / 2, r.v1 - d], [r.uc + w / 2, r.v1], [r.uc - w / 2, r.v1]].map(([uu, vv]) => ({ x: uu * r.ax.x + vv * r.dx.x, y: uu * r.ax.y + vv * r.dx.y }));
      r.o.heightM = hm;
      r.o.top = flat ? 'flat' : 'pitched';
    }
  }
  // A dormer's roof runs on back up the slope until it meets the main roof, past the part of it that stands well clear of the
  // slope (all the heights show of it): it covers the roof that far back, and panels keep off all of it. Behind its cheeks, a
  // pitched dormer's roof narrows to the end of its ridge, between its two valleys.
  for (const ob of objects) {
    if (ob.kind !== 'dormer' || ob.plane === null) continue;
    const pf = byId.get(ob.plane);
    if (!pf || pf.pitch < 12) continue;
    const { a: ax, d: dx } = frame(ob.plane);
    const us = ob.outline.map((p) => p.x * ax.x + p.y * ax.y);
    const vs = ob.outline.map((p) => p.x * dx.x + p.y * dx.y);
    const [u0, u1, v1] = [Math.min(...us), Math.max(...us), Math.max(...vs)];
    const t = Math.tan((pf.pitch * Math.PI) / 180);
    const { front, reach } = dormerShape(u1 - u0, v1 - Math.min(...vs), t, ob.heightM, ob.top);
    const uc = (u0 + u1) / 2;
    const half = (u1 - u0) / 2 + 0.1;
    const vEave = v1 - front / t;
    const v0 = Math.min(Math.min(...vs), v1 - reach);
    const covers = (uu: number, vv: number) => vv <= v1 && vv >= v0 && Math.abs(uu - uc) <= (vv >= vEave ? half : (half * (vv - v0)) / Math.max(1e-6, vEave - v0));
    const corners = [[uc - half, v0], [uc + half, v0], [uc + half, v1], [uc - half, v1]].map(([uu, vv]) => xyCell(g, uu * ax.x + vv * dx.x, uu * ax.y + vv * dx.y));
    const mine = new Set(ob.cells);
    const hidden: number[] = [];
    for (let j = Math.max(0, Math.min(...corners.map((q) => q.j))); j <= Math.min(n - 1, Math.max(...corners.map((q) => q.j))); j++) {
      for (let i = Math.max(0, Math.min(...corners.map((q) => q.i))); i <= Math.min(n - 1, Math.max(...corners.map((q) => q.i))); i++) {
        const k = j * n + i;
        if (!g.ok[k] || mine.has(k)) continue;
        const p = cellXY(g, i, j);
        if (covers(p.x * ax.x + p.y * ax.y, p.x * dx.x + p.y * dx.y)) hidden.push(k);
      }
    }
    if (hidden.length) ob.hidden = hidden;
  }

  // 2. Flush objects from the picture: a patch on a plane clearly unlike the plane around it. Bright or blue-grey, a window's size
  //    and set in its slope: a roof window. Dark, large and nearly rectangular: panels already fitted.
  if (opts.rgb) {
    const rgb = opts.rgb;
    const lum = (k: number) => 0.299 * rgb[k * 3] + 0.587 * rgb[k * 3 + 1] + 0.114 * rgb[k * 3 + 2];
    const odd = new Uint8Array(N);
    const kindOf = new Int8Array(N);
    const medOf = new Map<number, number>();
    // What stands on the roof, with a lit side or a pale edge of its own.
    const stands = new Uint8Array(N);
    for (const o of objects) for (const k of o.cells) stands[k] = 1;
    for (const f of faces) {
      const ls = f.cells.map(lum).sort((p, q) => p - q);
      const med = ls[Math.floor(ls.length / 2)] ?? 0;
      medOf.set(f.id, med);
      for (const k of f.cells) {
        if (raised[k]) continue;
        const d = lum(k) - med;
        // Glass that mirrors the sky is blue-grey and only a little brighter than the roof: such cells are counted with the
        // bright ones round them (a window's pale frame, its glint), so the window is found whole. On their own they are not
        // clearly brighter than the roof (see WINDOW), as worn or wet slate is not.
        const blue = rgb[k * 3 + 2] - (rgb[k * 3] + rgb[k * 3 + 1]) / 2;
        if (d > WINDOW.contrast || (d > 22 && blue > 12)) { odd[k] = 1; kindOf[k] = 1; }
        else if (d < -45 && med > 70) { odd[k] = 1; kindOf[k] = 2; }
      }
    }
    for (const comp of components(odd, n)) {
      const bright = comp.filter((k) => kindOf[k] === 1).length >= comp.length / 2;
      if (bright) {
        const a = area(comp);
        if (a < WINDOW.min || a > WINDOW.max) continue;
        const fid = majority(comp);
        if (fid === null) continue;
        const { a: ax, d: dx } = frame(fid);
        const us = comp.map((k) => { const p = xyOf(k); return p.x * ax.x + p.y * ax.y; });
        const vs = comp.map((k) => { const p = xyOf(k); return p.x * dx.x + p.y * dx.y; });
        // What lies within two cells round it: its own slope, plain; the ground or next door; something standing on the roof.
        const mine = new Set(comp);
        const ring = new Set<number>();
        for (const k of comp) {
          const i = k % n;
          const j = (k - i) / n;
          for (let dj = -2; dj <= 2; dj++) for (let di = -2; di <= 2; di++) {
            const ni = i + di;
            const nj = j + dj;
            if (ni >= 0 && nj >= 0 && ni < n && nj < n && !mine.has(nj * n + ni)) ring.add(nj * n + ni);
          }
        }
        let own = 0, pastIt = 0, by = 0;
        for (const m of ring) {
          if (!g.ok[m]) pastIt++;
          else if (stands[m]) by++;
          else if (label[m] === fid && !odd[m]) own++;
        }
        // How much brighter than its slope, cell by cell. A part of it in shadow counts as no brighter: the frame of a roof
        // window throws a thin shadow of its own, which says nothing against the glass beside it.
        const roof = medOf.get(fid) ?? 0;
        const contrast = comp.reduce((sum, k) => sum + Math.max(0, lum(k) - roof), 0) / comp.length;
        if (!roofWindow({ areaM2: a, along: Math.max(...us) - Math.min(...us) + cell, deep: Math.max(...vs) - Math.min(...vs) + cell, pitch: byId.get(fid)?.pitch ?? 0, contrast, own: own / ring.size, past: pastIt / ring.size, by: by / ring.size })) continue;
        const o = outlineOf(comp, n, cell, { tol: cell * 0.9 });
        if (o) objects.push({ kind: 'skylight', outline: o.outer, areaM2: Math.round(a * 100) / 100, heightM: 0, plane: fid, cells: comp });
        continue;
      }
      // A dark patch, plane by plane (panels lie on one plane; a shadow falls across whatever is there).
      const parts = new Map<number, number[]>();
      for (const k of comp) parts.set(label[k], [...(parts.get(label[k]) ?? []), k]);
      for (const [fid, cells] of parts) {
        const a = area(cells);
        if (a < FITTED.area) continue;
        const { a: ax, d: dx } = frame(fid >= 0 ? fid : null);
        const us = cells.map((k) => { const p = xyOf(k); return p.x * ax.x + p.y * ax.y; });
        const vs = cells.map((k) => { const p = xyOf(k); return p.x * dx.x + p.y * dx.y; });
        // What lies two and three cells out from the patch, and how much of it is off the roof and as dark as the patch is.
        const mine = new Set(cells);
        const round = (r: number) => {
          const out = new Set<number>();
          for (const k of cells) {
            const i = k % n;
            const j = (k - i) / n;
            for (let dj = -r; dj <= r; dj++) for (let di = -r; di <= r; di++) {
              const ni = i + di;
              const nj = j + dj;
              if (ni >= 0 && nj >= 0 && ni < n && nj < n && !mine.has(nj * n + ni)) out.add(nj * n + ni);
            }
          }
          return out;
        };
        const next = round(1);
        const ring = [...round(3)].filter((m) => !next.has(m));
        const ls = cells.map(lum).sort((p, q) => p - q);
        const dark = ls[Math.floor(ls.length / 2)] + 25;
        const past = ring.length ? ring.filter((m) => !g.ok[m] && lum(m) <= dark).length / ring.length : 0;
        if (!fittedPanels({ areaM2: a, along: Math.max(...us) - Math.min(...us) + cell, deep: Math.max(...vs) - Math.min(...vs) + cell, pitch: byId.get(fid)?.pitch ?? 0, past })) continue;
        const o = outlineOf(cells, n, cell, { tol: cell * 0.9 });
        if (o) objects.push({ kind: 'panels', outline: o.outer, areaM2: Math.round(a * 100) / 100, heightM: 0, plane: fid >= 0 ? fid : null, cells });
      }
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

/** The cells panels must keep off: every object's cells (and the roof it hides) and `clearance` metres round them. */
export function keepOutOf(objects: { cells: number[]; hidden?: number[] }[], n: number, cell: number, clearance: number): Uint8Array {
  const keepOut = new Uint8Array(n * n);
  const c = Math.max(0, Math.round(clearance / cell));
  for (const o of objects) {
    for (const k of o.hidden ? [...o.cells, ...o.hidden] : o.cells) {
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
