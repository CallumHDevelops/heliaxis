import 'server-only';
import { fromArrayBuffer } from 'geotiff';
import { convergence, toUtm } from './utm';
import { cellXY, detectFaces, hull, packFaces, xyCell, type Grid, type WallLine } from './planes';
import { inside, type LngLat } from './overlay';
import { usableAspect, type MapFiller, type MapNeighbour, type MapObject, type MapPanel, type MapPlane } from './roof';
import { closeSeams, outlineOf } from './outline';
import { buildRoofModel, keepOutOf, type RoofObject, type RoofObjectKind, type RoofPlane } from './roof-model';
import { encodePng } from './png';
import { lowRoofs } from './low-roofs';
import { fitOutline } from './outline-fit';
import { timed, type Timings } from './timing';

/**
 * The roof from Google's height maps (Solar API "data layers"): a height map of the area at 10 cm, a mask of buildings and the
 * yearly sun on every point, all as GeoTIFFs. We cut out this house (with the building outline, so a terrace is not taken as
 * one roof), find its faces from the heights and pack panels on them. Null whenever any step fails: the caller then uses
 * Google's own panel layout.
 */
const RADIUS_M = 25;
const CELL_M = 0.2;
/** The panel the layout packs when the admin has not set one: 1.05 m by 1.76 m. */
const PANEL_W = 1.05;
const PANEL_H = 1.76;
/** Panels stay this far (on the roof surface) from every edge of their plane: eaves, ridge, verges, hips and party walls. */
const EDGE_CLEARANCE_M = 0.3;
/**
 * Turn each sloping face to look square off the nearest wall of the outline, when it is within `maxDeg` of it: the bearing, and the
 * plane's slope direction with it (same pitch, same height at the face's middle).
 */
export function squareToWalls(faces: { cells: number[]; plane: { a: number; b: number; c: number }; bearing: number; pitch: number }[], ring: { x: number; y: number }[], xy: (k: number) => { x: number; y: number }, maxDeg = 8): void {
  const normals: number[] = [];
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    if (Math.hypot(b.x - a.x, b.y - a.y) < 2) continue;
    // The compass bearing of the edge's normal (either side).
    const nb = (Math.atan2(b.y - a.y, -(b.x - a.x)) * 180) / Math.PI;
    normals.push(nb, nb + 180);
  }
  for (const f of faces) {
    if (f.pitch < 8 || !f.cells.length) continue;
    let best: number | null = null;
    let bd = maxDeg;
    for (const nb of normals) {
      const d = Math.abs(((((f.bearing - nb) % 360) + 540) % 360) - 180);
      if (d < bd) { bd = d; best = nb; }
    }
    if (best === null || bd < 0.05) continue;
    const nbr = (((best % 360) + 360) % 360);
    const g = Math.hypot(f.plane.a, f.plane.b);
    const r = (nbr * Math.PI) / 180;
    // Height rises up the slope, against the direction the face looks.
    const a2 = -g * Math.sin(r);
    const b2 = -g * Math.cos(r);
    let x0 = 0;
    let y0 = 0;
    for (const k of f.cells) { const p = xy(k); x0 += p.x; y0 += p.y; }
    x0 /= f.cells.length;
    y0 /= f.cells.length;
    const z0 = f.plane.a * x0 + f.plane.b * y0 + f.plane.c;
    f.plane = { a: a2, b: b2, c: z0 - a2 * x0 - b2 * y0 };
    f.bearing = nbr;
  }
}

/** The gap from a party wall when the admin has not set one. */
const PARTY_GAP_M = 0.5;

/**
 * The edges of our outline that are party walls: where, a metre outside the edge, the mask shows building along most of its
 * length. Panels keep `gap` from these lines (measured from the line itself, so the outline's own fit decides it, not the cells).
 */
function partyWalls(ring: { x: number; y: number }[], g: Grid, built: Uint8Array, gap: number): WallLine[] {
  const { n } = g;
  let area = 0;
  for (let k = 0; k < ring.length; k++) area += ring[k].x * ring[(k + 1) % ring.length].y - ring[(k + 1) % ring.length].x * ring[k].y;
  const ccw = area > 0;
  const out: WallLine[] = [];
  for (let k = 0; k < ring.length; k++) {
    const a = ring[k];
    const b = ring[(k + 1) % ring.length];
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (len < 1.5) continue;
    // Outward normal: to the right of the edge when the ring runs anticlockwise.
    const nx = ((ccw ? 1 : -1) * (b.y - a.y)) / len;
    const ny = ((ccw ? -1 : 1) * (b.x - a.x)) / len;
    let hits = 0;
    let tries = 0;
    for (let t = 0.15; t <= 0.851; t += 0.1) {
      const x = a.x + (b.x - a.x) * t + nx;
      const y = a.y + (b.y - a.y) * t + ny;
      const { i, j } = xyCell(g, x, y);
      if (i < 0 || j < 0 || i >= n || j >= n) continue;
      tries++;
      if (built[j * n + i]) hits++;
    }
    if (tries && hits / tries >= 0.6) out.push({ a, b, gap });
  }
  return out;
}

/** A point inside a ring (even-odd), in metres. */
function pointInRing(p: { x: number; y: number }, r: { x: number; y: number }[]): boolean {
  let inside = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    if (r[i].y > p.y !== r[j].y > p.y && p.x < ((r[j].x - r[i].x) * (p.y - r[i].y)) / (r[j].y - r[i].y) + r[i].x) inside = !inside;
  }
  return inside;
}

/** Plot lines with building a metre either side along most of their length: party walls between two homes under one roof. */
function plotWalls(plot: { x: number; y: number }[], g: Grid, built: Uint8Array, gap: number): WallLine[] {
  const { n } = g;
  const on = (x: number, y: number) => { const { i, j } = xyCell(g, x, y); return i >= 0 && j >= 0 && i < n && j < n && !!built[j * n + i]; };
  const out: WallLine[] = [];
  for (let k = 0; k < plot.length - 1; k++) {
    const a = plot[k];
    const b = plot[k + 1];
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (len < 1.5) continue;
    const nx = -(b.y - a.y) / len;
    const ny = (b.x - a.x) / len;
    let hits = 0;
    let tries = 0;
    for (let t = 0.15; t <= 0.851; t += 0.1) {
      const x = a.x + (b.x - a.x) * t;
      const y = a.y + (b.y - a.y) * t;
      tries++;
      if (on(x + nx, y + ny) && on(x - nx, y - ny)) hits++;
    }
    if (hits / tries >= 0.6) out.push({ a, b, gap });
  }
  return out;
}

type Layer = { w: number; h: number; e0: number; n0: number; sx: number; sy: number; zone: number; data: ArrayLike<number> };

async function readLayer(url: string, key: string, referer: string): Promise<Layer | null> {
  const r = await fetch(`${url}${url.includes('?') ? '&' : '?'}key=${key}`, { headers: { Referer: referer }, signal: AbortSignal.timeout(12000) }).catch(() => null);
  if (!r || !r.ok) return null;
  const tiff = await fromArrayBuffer(await r.arrayBuffer());
  const img = await tiff.getImage();
  const epsg = Number(img.getGeoKeys().ProjectedCSTypeGeoKey);
  if (!(epsg >= 32601 && epsg <= 32660)) return null;
  const [e0, n0] = img.getOrigin();
  const [sx, sy] = img.getResolution();
  const bands = (await img.readRasters({ interleave: false })) as unknown as ArrayLike<number>[];
  return { w: img.getWidth(), h: img.getHeight(), e0, n0, sx, sy: Math.abs(sy), zone: epsg - 32600, data: bands[0] };
}

type Rgb = { w: number; h: number; e0: number; n0: number; sx: number; sy: number; bands: ArrayLike<number>[] };

/**
 * Google's layers for a point as they come (height, building mask, yearly sun, picture) at the finest size asked for, so the roof
 * analysis can be re-run offline on a real house while it is being improved. Used only by preview builds (see the roof route).
 */
export async function rawLayers(centre: LngLat, key: string, referer: string, pixel = 0.1) {
  const u = new URL('https://solar.googleapis.com/v1/dataLayers:get');
  u.searchParams.set('location.latitude', String(centre.lat));
  u.searchParams.set('location.longitude', String(centre.lng));
  u.searchParams.set('radiusMeters', String(RADIUS_M + 5));
  u.searchParams.set('view', 'IMAGERY_AND_ANNUAL_FLUX_LAYERS');
  u.searchParams.set('requiredQuality', 'MEDIUM');
  u.searchParams.set('pixelSizeMeters', String(pixel));
  u.searchParams.set('key', key);
  const r = await fetch(u, { headers: { Referer: referer }, signal: AbortSignal.timeout(15000) });
  if (!r.ok) return null;
  const d = (await r.json()) as { dsmUrl?: string; maskUrl?: string; annualFluxUrl?: string; rgbUrl?: string; imageryQuality?: string; imageryDate?: unknown };
  if (!d.dsmUrl) return null;
  const [dsm, mask, flux, rgb] = await Promise.all([readLayer(d.dsmUrl, key, referer), d.maskUrl ? readLayer(d.maskUrl, key, referer) : null, d.annualFluxUrl ? readLayer(d.annualFluxUrl, key, referer) : null, d.rgbUrl ? readRgb(d.rgbUrl, key, referer).catch(() => null) : null]);
  const pack = (l: Layer | null) => (l ? { w: l.w, h: l.h, e0: l.e0, n0: l.n0, sx: l.sx, sy: l.sy, zone: l.zone, data: Buffer.from(new Float32Array(Array.from(l.data)).buffer).toString('base64') } : null);
  return {
    quality: d.imageryQuality ?? null,
    imageryDate: d.imageryDate ?? null,
    dsm: pack(dsm),
    mask: pack(mask),
    flux: pack(flux),
    rgb: rgb ? { w: rgb.w, h: rgb.h, e0: rgb.e0, n0: rgb.n0, sx: rgb.sx, sy: rgb.sy, bands: rgb.bands.slice(0, 3).map((b) => Buffer.from(Uint8Array.from(Array.from(b))).toString('base64')) } : null,
  };
}

/** The aerial picture as three colour bands (skylights and panels already fitted are found from it). */
async function readRgb(url: string, key: string, referer: string): Promise<Rgb | null> {
  const r = await fetch(`${url}${url.includes('?') ? '&' : '?'}key=${key}`, { headers: { Referer: referer }, signal: AbortSignal.timeout(12000) }).catch(() => null);
  if (!r || !r.ok) return null;
  const img = await (await fromArrayBuffer(await r.arrayBuffer())).getImage();
  const [e0, n0] = img.getOrigin();
  const [sx, sy] = img.getResolution();
  const bands = (await img.readRasters({ interleave: false })) as unknown as ArrayLike<number>[];
  return bands.length >= 3 ? { w: img.getWidth(), h: img.getHeight(), e0, n0, sx, sy: Math.abs(sy), bands } : null;
}
const rgbAt = (l: Rgb, e: number, n: number): [number, number, number] => {
  const col = Math.floor((e - l.e0) / l.sx);
  const row = Math.floor((l.n0 - n) / l.sy);
  if (col < 0 || row < 0 || col >= l.w || row >= l.h) return [0, 0, 0];
  const k = row * l.w + col;
  return [l.bands[0][k], l.bands[1][k], l.bands[2][k]];
};

const at = (l: Layer, e: number, n: number): number => {
  const col = Math.floor((e - l.e0) / l.sx);
  const row = Math.floor((l.n0 - n) / l.sy);
  return col < 0 || row < 0 || col >= l.w || row >= l.h ? NaN : l.data[row * l.w + col];
};

/** Height at a point, blended between the four nearest samples. */
const heightAt = (l: Layer, e: number, n: number): number => {
  const fc = (e - l.e0) / l.sx - 0.5;
  const fr = (l.n0 - n) / l.sy - 0.5;
  const c0 = Math.floor(fc);
  const r0 = Math.floor(fr);
  const tc = fc - c0;
  const tr = fr - r0;
  const v = (c: number, r: number) => (c < 0 || r < 0 || c >= l.w || r >= l.h ? NaN : l.data[r * l.w + c]);
  const a = [v(c0, r0), v(c0 + 1, r0), v(c0, r0 + 1), v(c0 + 1, r0 + 1)];
  if (a.some((x) => !(x > -1000))) return NaN;
  return a[0] * (1 - tc) * (1 - tr) + a[1] * tc * (1 - tr) + a[2] * (1 - tc) * tr + a[3] * tc * tr;
};

/**
 * The house's own patch of the aerial picture, for the AI check: north up, `metresPerPixel` across, with what the analysis found
 * on it in the picture's pixels (each object's box, each plane's middle) so the check can confirm or correct them.
 */
export type RoofPicture = {
  png: Uint8Array;
  width: number;
  height: number;
  metresPerPixel: number;
  objects: { id: number; kind: RoofObjectKind; box: [number, number, number, number]; heightM: number }[];
  planes: { letter: string; bearing: number; pitch: number; at: [number, number] }[];
};
/** What the AI check of the picture said. Boxes are in the picture's pixels: [left, top, right, bottom]. */
export type RoofReview = {
  material: 'slate' | 'concrete_tile' | 'clay_tile' | 'metal' | 'felt' | 'other' | null;
  colour: string | null;
  checked: { id: number; verdict: 'confirmed' | 'not_there' | 'different'; kind?: RoofObjectKind | null }[];
  found: { kind: RoofObjectKind; box: [number, number, number, number] }[];
  confidence: 'low' | 'medium' | 'high';
  notes: string;
};
/** What the AI check changed, for the page and the 3D view. */
export type ReviewSummary = { material: RoofReview['material']; colour: string | null; confidence: RoofReview['confidence']; notes: string; confirmed: number; added: number; removed: number };

export type RoofAnalysis = {
  panels: MapPanel[];
  faces: LngLat[][];
  planes: MapPlane[];
  objects: MapObject[];
  eaveM: number | null;
  storeys: number | null;
  neighbours: MapNeighbour[];
  /** Low roofs the faces missed (a small flat-roofed extension, a lean-to), for the 3D view only; heights from the ground. */
  fillers: MapFiller[];
  main: { bearing: number; pitch: number; areaM2: number } | null;
  /** The building outline moved (up to 2 m) to sit on the building in the picture, or null when none was given. */
  outline: LngLat[] | null;
  /** The registered plot (Land Registry), moved with the outline, or null when none is known. */
  plot: LngLat[] | null;
  /** How far the outline was moved to sit on the picture, in metres east and north. */
  shift: { x: number; y: number } | null;
  panelW: number;
  panelH: number;
  /** Yearly sun per kW (shade included) averaged over the panels laid. */
  fluxMean: number | null;
  /** What the AI check of the picture found and changed (null when it did not run). */
  review: ReviewSummary | null;
};

/** A building stands at least this far over the ground (m). Google's mask also takes in ground beside a house, which is no building. */
const STANDS_M = 1.8;
/**
 * A house joined on is more than twice this wide (m) wherever it runs. The mask is drawn at the roof and the outline at the walls,
 * so our own roof's edge past our walls is left over round the outline as a strip of building: narrower than this, it is no house.
 */
const SLIVER_M = 0.8;

/**
 * The houses joined on to this one (a semi's other half, the next houses in a terrace): building that stands (`stands`: the mask where
 * the heights are a storey over the ground) and touches ours but lies outside our outline (`ours`), within 16 m. Each is drawn in 3D
 * as plain context, so ours is the only house in colour. Their roof planes come from the same plane finding as ours; heights are
 * from the ground. Strips too narrow to be a house are left out, and no house's outline is drawn round ours.
 */
export function joinedOn(g: Grid, stands: Uint8Array, ground: number, ours: { x: number; y: number }[] = []): { outline: { x: number; y: number }[]; planes: { outer: { x: number; y: number }[]; plane: { a: number; b: number; c: number } }[] }[] {
  const { n, cell } = g;
  const near = Math.round(16 / cell);
  // Our house's own lines (along its longest wall, and across): next door's row is cut off square to them, REACH_M past our walls
  // each way, as a builder's section would cut it, and not on the slant where the picture's north happens to fall.
  let far = { len: 0, ux: 1, uy: 0 };
  for (let k = 0; k < ours.length; k++) {
    const a = ours[k];
    const b = ours[(k + 1) % ours.length];
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (len > far.len) far = { len, ux: (b.x - a.x) / len, uy: (b.y - a.y) / len };
  }
  const along = (p: { x: number; y: number }) => p.x * far.ux + p.y * far.uy;
  const across = (p: { x: number; y: number }) => -p.x * far.uy + p.y * far.ux;
  const box = ours.length >= 3 ? { u0: Math.min(...ours.map(along)), u1: Math.max(...ours.map(along)), v0: Math.min(...ours.map(across)), v1: Math.max(...ours.map(across)) } : null;
  const REACH_M = 12;
  const inReach = (i: number, j: number) => {
    if (!box) return Math.abs(i - n / 2) <= near && Math.abs(j - n / 2) <= near;
    const p = cellXY(g, i, j);
    const u = along(p);
    const v = across(p);
    return u >= box.u0 - REACH_M && u <= box.u1 + REACH_M && v >= box.v0 - REACH_M && v <= box.v1 + REACH_M;
  };
  const seen = new Uint8Array(n * n);
  const queue: number[] = [];
  for (let k = 0; k < n * n; k++) if (g.ok[k]) { seen[k] = 1; queue.push(k); }
  const touching: number[] = [];
  for (let q = 0; q < queue.length; q++) {
    const k = queue[q];
    const i = k % n;
    const j = (k - i) / n;
    for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const ni = i + di;
      const nj = j + dj;
      if (ni < 0 || nj < 0 || ni >= n || nj >= n) continue;
      const m = nj * n + ni;
      if (seen[m] || !stands[m] || !inReach(ni, nj)) continue;
      seen[m] = 1;
      queue.push(m);
      touching.push(m);
    }
  }
  if (!touching.length) return [];
  // Only what a disc of SLIVER_M fits inside: a strip along our walls goes, a house (and the corners of it) stays.
  const mine = new Uint8Array(n * n);
  for (const k of touching) mine[k] = 1;
  const r = Math.max(1, Math.round(SLIVER_M / cell));
  const disc: [number, number][] = [];
  for (let dj = -r; dj <= r; dj++) for (let di = -r; di <= r; di++) if (di * di + dj * dj <= r * r) disc.push([di, dj]);
  const wide = new Uint8Array(n * n);
  for (const k of touching) {
    const i = k % n;
    const j = (k - i) / n;
    if (!disc.every(([di, dj]) => i + di >= 0 && j + dj >= 0 && i + di < n && j + dj < n && mine[(j + dj) * n + i + di])) continue;
    for (const [di, dj] of disc) wide[(j + dj) * n + i + di] = 1;
  }
  const theirs = touching.filter((k) => wide[k]);
  for (const k of touching) if (!wide[k]) mine[k] = 0;
  /** The cells of `from` in pieces that hold together (edge to edge), each of 12 m² or more. `same` says which cells may join. */
  const pieces = (from: number[], same: (a: number, b: number) => boolean = () => true) => {
    const inSet = new Uint8Array(n * n);
    for (const k of from) inSet[k] = 1;
    const done = new Uint8Array(n * n);
    const out: number[][] = [];
    for (const s of from) {
      if (done[s]) continue;
      const grp = [s];
      done[s] = 1;
      for (let q = 0; q < grp.length; q++) {
        const k = grp[q];
        const i = k % n;
        const j = (k - i) / n;
        for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const m = (j + dj) * n + i + di;
          if (i + di >= 0 && j + dj >= 0 && i + di < n && j + dj < n && inSet[m] && !done[m] && same(k, m)) { done[m] = 1; grp.push(m); }
        }
      }
      if (grp.length * cell * cell >= 12) out.push(grp);
    }
    return out;
  };
  // Split into separate houses where they do not touch each other (the two sides of a mid-terrace).
  let groups = pieces(theirs);
  // A building that runs all round ours (ours is one part of it) would be drawn as one outline with our house inside it. It is cut
  // along the lines of our two end walls instead: the building to each side of us, and what stands before and behind us.
  if (box) {
    const mid = { x: ours.reduce((t, p) => t + p.x, 0) / ours.length, y: ours.reduce((t, p) => t + p.y, 0) / ours.length };
    const probes = [mid, ...ours.map((p) => ({ x: p.x + (mid.x - p.x) * 0.2, y: p.y + (mid.y - p.y) * 0.2 }))];
    const side = (k: number) => { const u = along(cellXY(g, k % n, (k - (k % n)) / n)); return u < box.u0 ? 0 : u > box.u1 ? 1 : 2; };
    groups = groups.flatMap((grp) => {
      const round = outlineOf(grp, n, cell, { tol: 0.45 })?.outer ?? [];
      if (round.length < 3 || probes.filter((p) => pointInRing(p, round)).length * 2 < probes.length) return [grp];
      return pieces(grp, (a, b) => side(a) === side(b));
    });
  }
  return groups.sort((p, q) => q.length - p.length).slice(0, 4).map((grp) => {
    const ok = new Uint8Array(n * n);
    for (const k of grp) ok[k] = 1;
    const faces = detectFaces({ ...g, ok });
    // The footprint squared to the house's own lines (its biggest plane's eaves), so its walls run straight.
    const main = faces.reduce<(typeof faces)[number] | null>((a, f) => (!a || f.areaM2 > a.areaM2 ? f : a), null);
    const outline = outlineOf(grp, n, cell, { tol: 0.45, ...(main ? { mainDeg: -main.bearing } : {}) })?.outer ?? [];
    const planes = closeSeams(
      faces
        .filter((f) => f.areaM2 >= 3)
        .map((f) => ({ outer: outlineOf(f.cells, n, cell, { tol: 0.3, mainDeg: -f.bearing })?.outer ?? [], plane: { a: Math.round(f.plane.a * 1000) / 1000, b: Math.round(f.plane.b * 1000) / 1000, c: Math.round((f.plane.c - ground) * 1000) / 1000 } }))
        .filter((p) => p.outer.length >= 3),
    );
    return { outline, planes };
  }).filter((nb) => nb.outline.length >= 3);
}

export async function analyseRoof(centre: LngLat, outline: LngLat[] | null, key: string, referer: string, opts: { panel?: { w: number; h: number }; block?: LngLat[][]; partyGap?: number; review?: (pic: RoofPicture) => Promise<RoofReview | null>; /** The registered plot (Land Registry), when one is known. */ plot?: LngLat[] | null; /** Filled with how long the slow steps took, when given. */ timings?: Timings } = {}): Promise<{ ok: true; roof: RoofAnalysis } | { ok: false; why: string }> {
  if (process.env.SOLAR_DATA_LAYERS === 'off') return { ok: false, why: 'data layers switched off' };
  try {
    const u = new URL('https://solar.googleapis.com/v1/dataLayers:get');
    u.searchParams.set('location.latitude', String(centre.lat));
    u.searchParams.set('location.longitude', String(centre.lng));
    u.searchParams.set('radiusMeters', String(RADIUS_M + 5));
    u.searchParams.set('view', 'IMAGERY_AND_ANNUAL_FLUX_LAYERS');
    u.searchParams.set('requiredQuality', 'MEDIUM');
    // The finest Google gives (10 cm): a narrow slope, a small extension or the step between two roofs is only a few cells across.
    u.searchParams.set('pixelSizeMeters', '0.1');
    u.searchParams.set('key', key);
    const r = await timed(opts.timings, 'layers_list', () => fetch(u, { headers: { Referer: referer }, signal: AbortSignal.timeout(10000) }).catch(() => null));
    if (!r) return { ok: false, why: 'data layers did not answer' };
    if (!r.ok) return { ok: false, why: `data layers returned ${r.status}: ${(await r.text().catch(() => '')).replace(/key=[A-Za-z0-9_-]+/g, 'key=…').replace(/AIza[0-9A-Za-z_-]{20,}/g, '…').slice(0, 200)}` };
    const panelW = opts.panel?.w ?? PANEL_W;
    const panelH = opts.panel?.h ?? PANEL_H;
    const d = (await r.json()) as { dsmUrl?: string; maskUrl?: string; annualFluxUrl?: string; rgbUrl?: string; imageryQuality?: string };
    if (!d.dsmUrl) return { ok: false, why: 'data layers gave no height map' };
    const [dsm, mask, flux, rgb] = await timed(opts.timings, 'layers_files', () => Promise.all([readLayer(d.dsmUrl!, key, referer), d.maskUrl ? readLayer(d.maskUrl, key, referer) : null, d.annualFluxUrl ? readLayer(d.annualFluxUrl, key, referer) : null, d.rgbUrl ? readRgb(d.rgbUrl, key, referer).catch(() => null) : null]));
    if (!dsm) return { ok: false, why: 'could not read the height map' };

    // Our grid: true north up, centred on the building, so every layer is sampled where it really is.
    const zone = dsm.zone;
    const c = toUtm(centre.lat, centre.lng, zone);
    const gam = convergence(centre.lat, centre.lng, zone);
    const n = Math.round((RADIUS_M * 2) / CELL_M);
    const g: Grid = { n, cell: CELL_M, z: new Float32Array(n * n).fill(NaN), ok: new Uint8Array(n * n), flux: new Float32Array(n * n).fill(NaN) };
    const mPerLat = 111320;
    const mPerLng = 111320 * Math.cos((centre.lat * Math.PI) / 180);
    let poly = outline;
    // Every building cell in the mask, ours or not: the houses joined on to this one are found from it.
    const built = new Uint8Array(n * n);
    // Cells inside our building's outline whatever the mask says of them: where the 3D view's low roofs are looked for.
    const within = new Uint8Array(n * n);
    let shift: { x: number; y: number } | null = null;
    const inOutline = (x: number, y: number) => {
      const area = poly;
      if (!area) return true;
      // A little give each way (30 cm): the outline and the picture never line up exactly, but a party wall is a hard limit.
      return [[0, 0], [0.3, 0], [-0.3, 0], [0, 0.3], [0, -0.3]].some(([dx, dy]) => inside({ lat: centre.lat + (y + dy) / mPerLat, lng: centre.lng + (x + dx) / mPerLng }, area));
    };
    // The outline is surveyed at the eaves and the picture is taken from above at an angle, so they can sit a metre or two apart, and
    // Google's older pictures can be several metres off the map. Slide the outline until it sits on the building in the picture. With
    // the whole block it belongs to (a semi's pair, a terrace's row) that fit is clear-cut, so it may move up to 6 m; alone, 2 m.
    const block = opts.block && opts.block.length > 1 ? opts.block : null;
    if (outline && mask) {
      const mk = new Uint8Array(n * n);
      const inside0: number[] = [];
      for (let j = 0; j < n; j++) {
        for (let i = 0; i < n; i++) {
          const { x, y } = cellXY(g, i, j);
          const e = c.e + x * Math.cos(gam) - y * Math.sin(gam);
          const nn = c.n + x * Math.sin(gam) + y * Math.cos(gam);
          if (at(mask, e, nn) > 0) mk[j * n + i] = 1;
          const ll = { lat: centre.lat + y / mPerLat, lng: centre.lng + x / mPerLng };
          if (block ? block.some((r) => inside(ll, r)) : inside(ll, outline)) inside0.push(j * n + i);
        }
      }
      const R = Math.round((block ? 6 : 2) / CELL_M);
      // Building cells covered, less half for each cell of the outline that lands off the building.
      const score = (si: number, sj: number) => {
        let hit = 0;
        let miss = 0;
        for (const k of inside0) {
          const i = (k % n) + si;
          const j = (k - (k % n)) / n + sj;
          if (i >= 0 && j >= 0 && i < n && j < n && mk[j * n + i]) hit++;
          else miss++;
        }
        return hit - (block ? 0.5 * miss : 0);
      };
      const base = score(0, 0);
      let best = { si: 0, sj: 0, v: base - 0 };
      const tryAt = (si: number, sj: number) => {
        const v = score(si, sj) - 0.6 * Math.hypot(si, sj);
        if (v > best.v) best = { si, sj, v };
      };
      // Every other cell first, then the cells round the best of those.
      for (let sj = -R; sj <= R; sj += 2) for (let si = -R; si <= R; si += 2) tryAt(si, sj);
      const c0 = { ...best };
      for (let sj = c0.sj - 1; sj <= c0.sj + 1; sj++) for (let si = c0.si - 1; si <= c0.si + 1; si++) tryAt(si, sj);
      // Only worth moving for a real improvement (3% of the outline's area or more).
      if ((best.si || best.sj) && score(best.si, best.sj) - base >= inside0.length * 0.03) {
        const dx = best.si * CELL_M;
        const dy = -best.sj * CELL_M;
        // Cells move by (si, sj) from the outline to the mask; so the outline moves the same way.
        poly = outline.map((p) => ({ lat: p.lat + dy / mPerLat, lng: p.lng + dx / mPerLng }));
        shift = { x: Math.round(dx * 100) / 100, y: Math.round(dy * 100) / 100 };
      }
    }
    // Then finely, on the heights themselves: every wall of the outline belongs on a drop in the height map (roof inside, ground
    // outside), which places it far more closely than the mask's coarse edge does. The mask fit can also carry a block off to the
    // wrong place altogether, further than this step reaches: so the outline is tried from where the map has it as well, and that is
    // taken when it ends somewhere else with clearly more of its wall on a drop.
    if (outline && poly) {
      const zAt = (x: number, y: number) => heightAt(dsm, c.e + x * Math.cos(gam) - y * Math.sin(gam), c.n + x * Math.sin(gam) + y * Math.cos(gam));
      const local = (r: LngLat[]) => r.map((p) => ({ x: (p.lng - centre.lng) * mPerLng, y: (p.lat - centre.lat) * mPerLat }));
      const fitted = fitOutline(local(poly), zAt);
      let move = { x: (shift?.x ?? 0) + fitted.x, y: (shift?.y ?? 0) + fitted.y };
      if (shift) {
        const own = fitOutline(local(outline), zAt);
        if (Math.hypot(own.x - move.x, own.y - move.y) >= 0.8 && own.after >= fitted.after * 1.25 + 1.5) move = { x: own.x, y: own.y };
      }
      if (move.x !== (shift?.x ?? 0) || move.y !== (shift?.y ?? 0)) {
        poly = outline.map((p) => ({ lat: p.lat + move.y / mPerLat, lng: p.lng + move.x / mPerLng }));
        shift = move.x || move.y ? { x: Math.round(move.x * 100) / 100, y: Math.round(move.y * 100) / 100 } : null;
      }
    }
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        const { x, y } = cellXY(g, i, j);
        const e = c.e + x * Math.cos(gam) - y * Math.sin(gam);
        const nn = c.n + x * Math.sin(gam) + y * Math.cos(gam);
        const z = heightAt(dsm, e, nn);
        if (!Number.isFinite(z)) continue;
        g.z[j * n + i] = z;
        const m = mask ? at(mask, e, nn) : 1;
        if (m > 0) built[j * n + i] = 1;
        if (inOutline(x, y)) {
          within[j * n + i] = 1;
          if (m > 0) g.ok[j * n + i] = 1;
        }
        if (flux) {
          const f = at(flux, e, nn);
          if (f > 0) g.flux[j * n + i] = f;
        }
      }
    }
    // The registered plot: moved with the outline (both are surveyed on the same map), it says where a semi's or terrace's party wall
    // runs. Roof outside it is next door's: when the outline spills over the plot line (a semi's pair drawn as one building), those
    // cells are left out, so they are found as the house joined on. Only trusted when it holds most of the roof we have.
    const plot = opts.plot && opts.plot.length >= 4 ? opts.plot.map((p) => ({ x: (p.lng - centre.lng) * mPerLng + (shift?.x ?? 0), y: (p.lat - centre.lat) * mPerLat + (shift?.y ?? 0) })) : null;
    let plotUsed = false;
    if (plot) {
      const inPlot = (x: number, y: number) => pointInRing({ x, y }, plot);
      const ours: number[] = [];
      for (let k = 0; k < n * n; k++) if (g.ok[k]) ours.push(k);
      const beyond = (k: number) => { const { x, y } = cellXY(g, k % n, (k - (k % n)) / n); return ![[0, 0], [0.3, 0], [-0.3, 0], [0, 0.3], [0, -0.3]].some(([dx, dy]) => inPlot(x + dx, y + dy)); };
      const out = ours.filter(beyond);
      if (ours.length && out.length < ours.length * 0.7) {
        plotUsed = true;
        for (const k of out) g.ok[k] = 0;
        for (let k = 0; k < n * n; k++) if (within[k] && beyond(k)) within[k] = 0;
      }
    }
    if (!poly) {
      // Without an outline, keep only the building the point is on (a connected patch of mask within a few metres).
      const start = g.ok.findIndex((v, k) => v === 1 && Math.hypot(cellXY(g, k % n, (k - (k % n)) / n).x, cellXY(g, k % n, (k - (k % n)) / n).y) < 6);
      if (start < 0) return { ok: false, why: 'no building at that point' };
      const keep = new Uint8Array(n * n);
      const stack = [start];
      keep[start] = 1;
      while (stack.length) {
        const k = stack.pop()!;
        const ki = k % n;
        const kj = (k - ki) / n;
        for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const ni = ki + di;
          const nj = kj + dj;
          if (ni < 0 || nj < 0 || ni >= n || nj >= n) continue;
          const m = nj * n + ni;
          if (g.ok[m] === 1 && !keep[m]) { keep[m] = 1; stack.push(m); }
        }
      }
      g.ok = keep;
    }
    // The picture's colour on our grid: skylights and panels already fitted are flush with the roof, so only the picture shows them.
    let col: Uint8Array | null = null;
    if (rgb) {
      col = new Uint8Array(n * n * 3);
      for (let k = 0; k < n * n; k++) {
        const { x, y } = cellXY(g, k % n, (k - (k % n)) / n);
        const e = c.e + x * Math.cos(gam) - y * Math.sin(gam);
        const nn = c.n + x * Math.sin(gam) + y * Math.cos(gam);
        const px = rgbAt(rgb, e, nn);
        col[k * 3] = px[0];
        col[k * 3 + 1] = px[1];
        col[k * 3 + 2] = px[2];
      }
    }
    const faces = detectFaces(g);
    if (!faces.length) return { ok: false, why: 'no roof faces found in the height map' };
    // A roof's eaves run along its walls: a face measured a few degrees off them is turned square to them, so the panels' rows
    // follow the eaves (and the ridge in 3D runs parallel to the walls).
    if (poly) squareToWalls(faces, poly.map((p) => ({ x: (p.lng - centre.lng) * mPerLng, y: (p.lat - centre.lat) * mPerLat })), (k) => cellXY(g, k % n, (k - (k % n)) / n));
    const isUsable = (f: (typeof faces)[number]) => usableAspect(f.bearing, f.pitch) && f.pitch >= 3 && f.pitch <= 65;
    // Every plane as an outline with holes, the objects on the roof, and the eaves; panels are kept 30 cm clear of every object. (The
    // strip of a slope between a row of dormers joins that slope, in `faces` too.)
    const model = buildRoofModel(g, faces, { rgb: col, clearance: 0.3 });
    // Heights in the 3D view are from the ground (or, without one, from five metres under the lowest eaves).
    const zs = faces.flatMap((f) => f.cells.map((k) => g.z[k])).filter(Number.isFinite).sort((p, q) => p - q);
    const ground = model.groundZ ?? (zs[0] ?? 0) - 5;
    // Building that stands: the mask where the heights are a storey or more over the ground. The mask alone also takes in ground
    // beside a house (a hedge, a shadow), which is neither a party wall's other side nor a house joined on.
    const stands = new Uint8Array(n * n);
    for (let k = 0; k < n * n; k++) if (built[k] && g.z[k] - ground >= STANDS_M) stands[k] = 1;
    // The party walls: edges of our outline with next door's building straight the other side of them.
    const walls: WallLine[] = poly ? partyWalls(poly.map((p) => ({ x: (p.lng - centre.lng) * mPerLng, y: (p.lat - centre.lat) * mPerLat })), g, stands, opts.partyGap ?? PARTY_GAP_M) : [];
    // And the plot's own lines that run across a building (building both sides of them): a party wall the outline may not show.
    if (plot && plotUsed) walls.push(...plotWalls(plot, g, stands, opts.partyGap ?? PARTY_GAP_M));
    // The AI check of the picture: it confirms, corrects or adds to what is on the roof before the panels are laid.
    let found = model.objects;
    let keepOut = model.keepOut;
    let review: ReviewSummary | null = null;
    if (opts.review && rgb) {
      const pic = housePicture(g, rgb, (x, y) => ({ e: c.e + x * Math.cos(gam) - y * Math.sin(gam), n: c.n + x * Math.sin(gam) + y * Math.cos(gam) }), model.objects, model.planes);
      const check = opts.review;
      const rv = pic ? await timed(opts.timings, 'picture_check', () => check(pic.picture).catch(() => null)) : null;
      if (pic && rv) {
        const merged = applyReview(g, model.objects, rv, pic.toLocal);
        found = merged.objects;
        keepOut = keepOutOf(found, n, CELL_M, 0.3);
        review = { material: rv.material, colour: rv.colour && /^#[0-9a-f]{6}$/i.test(rv.colour) ? rv.colour : null, confidence: rv.confidence, notes: rv.notes.slice(0, 300), confirmed: merged.confirmed, added: merged.added, removed: merged.removed };
      }
    }
    const placed = packFaces(g, faces.map((f) => ({ ...f, cells: f.cells.filter((k) => !keepOut[k]) })), { panelW, panelH, clearance: EDGE_CLEARANCE_M, gap: 0.02, walls });
    const toLL = (x: number, y: number): LngLat => ({ lat: centre.lat + y / mPerLat, lng: centre.lng + x / mPerLng });
    const ring = (r: { x: number; y: number }[]) => r.map((p) => toLL(p.x, p.y));
    // Planes meet along their ridges, hips and valleys instead of stopping short of them.
    const seamed = closeSeams(model.planes);
    const planes: MapPlane[] = seamed
      .filter((p) => p.areaM2 >= 1.5)
      .map((p) => {
        const f = faces.find((x) => x.id === p.id)!;
        const r3 = (v: number) => Math.round(v * 1000) / 1000;
        return { outer: ring(p.outer), holes: p.holes.map(ring), pitch: p.pitch, bearing: p.bearing, areaM2: p.areaM2, panels: placed.filter((x) => x.face === p.id).length, usable: isUsable(f), plane: { a: r3(p.plane.a), b: r3(p.plane.b), c: r3(p.plane.c - ground) } };
      })
      .sort((a, b) => b.panels - a.panels || b.areaM2 - a.areaM2);
    const objects: MapObject[] = found.map((o) => ({ kind: o.kind, outline: ring(o.outline), areaM2: o.areaM2, heightM: o.heightM, ...(o.kind === 'dormer' && o.top ? { top: o.top } : {}), ...((o as AiMarked).ai ? { ai: (o as AiMarked).ai } : {}) }));
    const neighbours: MapNeighbour[] = poly && mask ? joinedOn(g, stands, ground, poly.map((p) => ({ x: (p.lng - centre.lng) * mPerLng, y: (p.lat - centre.lat) * mPerLat }))).map((nb) => ({ outline: ring(nb.outline), planes: nb.planes.map((p) => ({ outer: ring(p.outer), plane: p.plane })) })) : [];
    // The 3D view's low roofs: parts of the building the faces missed (a small flat-roofed extension, a lean-to), where the roof built
    // from the faces would stand metres above the heights. Never allowed to stop the analysis.
    let fillers: MapFiller[] = [];
    if (poly) {
      try {
        const local = (p: LngLat) => ({ x: (p.lng - centre.lng) * mPerLng, y: (p.lat - centre.lat) * mPerLat });
        const ours = planes.filter((p) => p.plane).map((p) => ({ outer: p.outer.map(local), plane: p.plane! }));
        fillers = lowRoofs(g, poly.map(local), ours, ground, within).map((f) => ({ outer: ring(f.outer), plane: f.plane }));
      } catch {
        fillers = [];
      }
    }
    const usable = faces.filter(isUsable);
    const mainFace = (usable.length ? usable : faces).reduce((a, b) => (b.areaM2 > a.areaM2 ? b : a));
    const flat = placed.filter((p) => p.flux > 0);
    return {
      ok: true,
      roof: {
        panels: placed.slice(0, 120).map((p) => ({ ...toLL(p.x, p.y), o: p.o, az: p.az, pt: p.pt })),
        faces: faces.filter((f) => f.areaM2 >= 4).map((f) => hull(g, f.cells).map((h) => toLL(h.x, h.y))),
        planes,
        objects,
        eaveM: model.eaveM,
        storeys: model.storeys,
        neighbours,
        fillers,
        outline: poly,
        plot: plot ? ring(plot) : null,
        shift,
        main: { bearing: Math.round(mainFace.bearing), pitch: Math.round(mainFace.pitch), areaM2: Math.round(mainFace.areaM2) },
        panelW,
        panelH,
        fluxMean: flat.length ? flat.reduce((a, p) => a + p.flux, 0) / flat.length : null,
        review,
      },
    };
  } catch (e) {
    return { ok: false, why: `roof analysis failed: ${String(e).slice(0, 120)}` };
  }
}

type AiMarked = RoofObject & { ai?: 'found' | 'confirmed' };
const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

/**
 * The house cut out of the aerial picture: its building cells' extent and 3 m round it, at 10 cm a pixel (coarser for a big
 * building, at most 560 pixels across), north up. With the objects and planes placed on it, and the way back to the grid's metres.
 */
export function housePicture(g: Grid, rgb: { w: number; h: number; e0: number; n0: number; sx: number; sy: number; bands: ArrayLike<number>[] }, toUtm: (x: number, y: number) => { e: number; n: number }, objects: RoofObject[], planes: RoofPlane[]): { picture: RoofPicture; toLocal: (px: number, py: number) => { x: number; y: number } } | null {
  const { n } = g;
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (let k = 0; k < n * n; k++) {
    if (!g.ok[k]) continue;
    const p = cellXY(g, k % n, (k - (k % n)) / n);
    x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y);
  }
  if (!Number.isFinite(x0)) return null;
  x0 -= 3; x1 += 3; y0 -= 3; y1 += 3;
  const s = Math.max(0.1, Math.max(x1 - x0, y1 - y0) / 560);
  const w = Math.ceil((x1 - x0) / s);
  const h = Math.ceil((y1 - y0) / s);
  const px = new Uint8Array(w * h * 3);
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      const u = toUtm(x0 + (i + 0.5) * s, y1 - (j + 0.5) * s);
      const col = Math.floor((u.e - rgb.e0) / rgb.sx);
      const row = Math.floor((rgb.n0 - u.n) / rgb.sy);
      if (col < 0 || row < 0 || col >= rgb.w || row >= rgb.h) continue;
      const k = row * rgb.w + col;
      const o = (j * w + i) * 3;
      px[o] = rgb.bands[0][k];
      px[o + 1] = rgb.bands[1][k];
      px[o + 2] = rgb.bands[2][k];
    }
  }
  const toPx = (p: { x: number; y: number }): [number, number] => [Math.round((p.x - x0) / s), Math.round((y1 - p.y) / s)];
  const box = (pts: { x: number; y: number }[]): [number, number, number, number] => {
    const a = pts.map(toPx);
    return [Math.min(...a.map((q) => q[0])), Math.min(...a.map((q) => q[1])), Math.max(...a.map((q) => q[0])), Math.max(...a.map((q) => q[1]))];
  };
  const mid = (r: { x: number; y: number }[]) => toPx(r.reduce((a, q) => ({ x: a.x + q.x / r.length, y: a.y + q.y / r.length }), { x: 0, y: 0 }));
  return {
    picture: {
      png: encodePng(px, w, h),
      width: w,
      height: h,
      metresPerPixel: Math.round(s * 1000) / 1000,
      objects: objects.map((o, id) => ({ id, kind: o.kind, box: box(o.outline), heightM: o.heightM })),
      planes: planes.map((p, i) => ({ letter: LETTERS[i] ?? String(i), bearing: p.bearing, pitch: p.pitch, at: mid(p.outer) })),
    },
    toLocal: (pX, pY) => ({ x: x0 + pX * s, y: y1 - pY * s }),
  };
}

/**
 * The AI check folded into the objects. Something the height map measured standing up is kept whatever the picture seems to
 * show (the heights are measured; a picture can mislead); only flat things found from the picture can be taken away. A new
 * object is the building cells inside its box, unless it is mostly an object we already have.
 */
export function applyReview(g: Grid, objects: RoofObject[], rv: RoofReview, toLocal: (px: number, py: number) => { x: number; y: number }): { objects: AiMarked[]; confirmed: number; added: number; removed: number } {
  const { n, cell } = g;
  let confirmed = 0;
  let removed = 0;
  const out: AiMarked[] = [];
  objects.forEach((o, id) => {
    const c = rv.checked.find((x) => x.id === id);
    if (c?.verdict === 'not_there' && o.heightM === 0) { removed++; return; }
    if (c?.verdict === 'different' && c.kind) { out.push({ ...o, kind: c.kind, ai: 'confirmed' }); confirmed++; return; }
    if (c?.verdict === 'confirmed') { out.push({ ...o, ai: 'confirmed' }); confirmed++; return; }
    out.push(o);
  });
  const taken = new Set(out.flatMap((o) => o.cells));
  let added = 0;
  for (const f of rv.found.slice(0, 12)) {
    const [l, t, r, b] = f.box;
    if (!(r > l && b > t)) continue;
    const a = toLocal(l, t);
    const z = toLocal(r, b);
    const lo = { x: Math.min(a.x, z.x), y: Math.min(a.y, z.y) };
    const hi = { x: Math.max(a.x, z.x), y: Math.max(a.y, z.y) };
    // Nothing bigger than a large dormer, and no specks.
    const area = (hi.x - lo.x) * (hi.y - lo.y);
    if (area > 25 || area < 0.04) continue;
    const cells: number[] = [];
    for (let k = 0; k < n * n; k++) {
      if (!g.ok[k]) continue;
      const p = cellXY(g, k % n, (k - (k % n)) / n);
      if (p.x >= lo.x - cell / 2 && p.x <= hi.x + cell / 2 && p.y >= lo.y - cell / 2 && p.y <= hi.y + cell / 2) cells.push(k);
    }
    if (!cells.length) continue;
    if (cells.filter((k) => taken.has(k)).length > cells.length * 0.3) continue;
    cells.forEach((k) => taken.add(k));
    out.push({ kind: f.kind, outline: [{ x: lo.x, y: lo.y }, { x: hi.x, y: lo.y }, { x: hi.x, y: hi.y }, { x: lo.x, y: hi.y }], areaM2: Math.round(cells.length * cell * cell * 100) / 100, heightM: 0, plane: null, cells, ai: 'found' });
    added++;
  }
  return { objects: out, confirmed, added, removed };
}
