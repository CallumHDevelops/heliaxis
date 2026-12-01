import 'server-only';
import { fromArrayBuffer } from 'geotiff';
import { convergence, toUtm } from './utm';
import { cellXY, detectFaces, hull, packFaces, xyCell, type Grid, type WallLine } from './planes';
import { inside, type LngLat } from './overlay';
import { usableAspect, type MapNeighbour, type MapObject, type MapPanel, type MapPlane } from './roof';
import { closeSeams, outlineOf } from './outline';
import { buildRoofModel } from './roof-model';

/**
 * The roof from Google's height maps (Solar API "data layers"): a height map of the area at 25 cm, a mask of buildings and the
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

/** The aerial picture as three colour bands, for the raw export. */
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

export type RoofAnalysis = {
  panels: MapPanel[];
  faces: LngLat[][];
  planes: MapPlane[];
  objects: MapObject[];
  eaveM: number | null;
  storeys: number | null;
  neighbours: MapNeighbour[];
  main: { bearing: number; pitch: number; areaM2: number } | null;
  /** The building outline moved (up to 2 m) to sit on the building in the picture, or null when none was given. */
  outline: LngLat[] | null;
  /** How far the outline was moved, in metres east and north (for the ?debug view). */
  shift: { x: number; y: number } | null;
  panelW: number;
  panelH: number;
  /** Yearly sun per kW (shade included) averaged over the panels laid. */
  fluxMean: number | null;
  /** What the analysis saw, for the ?debug view: each face found and how many panels it took. */
  /** The grid itself, for working on the analysis away from the site (previews only, with ?debug=raw): heights in cm (Int16), the
   * building cells (Uint8), yearly sun (Uint16) and the picture's colour (RGB, 3 bytes a cell), each base64, row by row from the north-west. */
  raw?: { n: number; cell: number; z: string; ok: string; flux: string; rgb: string | null; built?: string };
  info: { imageryQuality?: string; okCells: number; faces: { bearing: number; pitch: number; areaM2: number; cells: number; panels: number; usable: boolean; fluxMedian: number | null; centre: { x: number; y: number }; /** The face seen from above in its own frame, 40 cm squares: # on the face and sunny enough, ~ on the face but too shaded for panels, . not on it (only with ?debug, for the biggest usable face). */ plan?: string[] }[] };
};

const b64 = (a: ArrayBufferView) => Buffer.from(a.buffer, a.byteOffset, a.byteLength).toString('base64');

/**
 * The houses joined on to this one (a semi's other half, the next houses in a terrace): building cells that touch ours but lie outside
 * our outline, within 16 m. Each is drawn in 3D as plain context, so ours is the only house in colour. Their roof planes come from the
 * same plane finding as ours; heights are from the ground.
 */
function joinedOn(g: Grid, built: Uint8Array, ground: number): { outline: { x: number; y: number }[]; planes: { outer: { x: number; y: number }[]; plane: { a: number; b: number; c: number } }[] }[] {
  const { n, cell } = g;
  const near = Math.round(16 / cell);
  const seen = new Uint8Array(n * n);
  const queue: number[] = [];
  for (let k = 0; k < n * n; k++) if (g.ok[k]) { seen[k] = 1; queue.push(k); }
  const theirs: number[] = [];
  for (let q = 0; q < queue.length; q++) {
    const k = queue[q];
    const i = k % n;
    const j = (k - i) / n;
    for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const ni = i + di;
      const nj = j + dj;
      if (ni < 0 || nj < 0 || ni >= n || nj >= n) continue;
      const m = nj * n + ni;
      if (seen[m] || !built[m] || Math.abs(ni - n / 2) > near || Math.abs(nj - n / 2) > near) continue;
      seen[m] = 1;
      queue.push(m);
      theirs.push(m);
    }
  }
  if (!theirs.length) return [];
  // Split into separate houses where they do not touch each other (the two sides of a mid-terrace).
  const mine = new Uint8Array(n * n);
  for (const k of theirs) mine[k] = 1;
  const groups: number[][] = [];
  const done = new Uint8Array(n * n);
  for (const s of theirs) {
    if (done[s]) continue;
    const grp = [s];
    done[s] = 1;
    for (let q = 0; q < grp.length; q++) {
      const k = grp[q];
      const i = k % n;
      const j = (k - i) / n;
      for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const m = (j + dj) * n + i + di;
        if (i + di >= 0 && j + dj >= 0 && i + di < n && j + dj < n && mine[m] && !done[m]) { done[m] = 1; grp.push(m); }
      }
    }
    if (grp.length * cell * cell >= 12) groups.push(grp);
  }
  return groups.slice(0, 4).map((grp) => {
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

export async function analyseRoof(centre: LngLat, outline: LngLat[] | null, key: string, referer: string, opts: { raw?: boolean; panel?: { w: number; h: number }; block?: LngLat[][]; partyGap?: number } = {}): Promise<{ ok: true; roof: RoofAnalysis } | { ok: false; why: string }> {
  if (process.env.SOLAR_DATA_LAYERS === 'off') return { ok: false, why: 'data layers switched off' };
  try {
    const u = new URL('https://solar.googleapis.com/v1/dataLayers:get');
    u.searchParams.set('location.latitude', String(centre.lat));
    u.searchParams.set('location.longitude', String(centre.lng));
    u.searchParams.set('radiusMeters', String(RADIUS_M + 5));
    u.searchParams.set('view', 'IMAGERY_AND_ANNUAL_FLUX_LAYERS');
    u.searchParams.set('requiredQuality', 'MEDIUM');
    u.searchParams.set('pixelSizeMeters', '0.25');
    u.searchParams.set('key', key);
    const r = await fetch(u, { headers: { Referer: referer }, signal: AbortSignal.timeout(10000) }).catch(() => null);
    if (!r) return { ok: false, why: 'data layers did not answer' };
    if (!r.ok) return { ok: false, why: `data layers returned ${r.status}: ${(await r.text().catch(() => '')).replace(/key=[A-Za-z0-9_-]+/g, 'key=…').replace(/AIza[0-9A-Za-z_-]{20,}/g, '…').slice(0, 200)}` };
    const panelW = opts.panel?.w ?? PANEL_W;
    const panelH = opts.panel?.h ?? PANEL_H;
    const d = (await r.json()) as { dsmUrl?: string; maskUrl?: string; annualFluxUrl?: string; rgbUrl?: string; imageryQuality?: string };
    if (!d.dsmUrl) return { ok: false, why: 'data layers gave no height map' };
    const [dsm, mask, flux, rgb] = await Promise.all([readLayer(d.dsmUrl, key, referer), d.maskUrl ? readLayer(d.maskUrl, key, referer) : null, d.annualFluxUrl ? readLayer(d.annualFluxUrl, key, referer) : null, d.rgbUrl ? readRgb(d.rgbUrl, key, referer).catch(() => null) : null]);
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
        if (m > 0 && inOutline(x, y)) g.ok[j * n + i] = 1;
        if (flux) {
          const f = at(flux, e, nn);
          if (f > 0) g.flux[j * n + i] = f;
        }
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
    let raw: RoofAnalysis['raw'];
    if (opts.raw) {
      const zc = new Int16Array(n * n);
      const fl = new Uint16Array(n * n);
      for (let k = 0; k < n * n; k++) {
        zc[k] = Number.isFinite(g.z[k]) ? Math.max(-32000, Math.min(32000, Math.round(g.z[k] * 100))) : -32768;
        fl[k] = Number.isFinite(g.flux[k]) ? Math.min(65535, Math.round(g.flux[k])) : 0;
      }
      raw = { n, cell: CELL_M, z: b64(zc), ok: b64(g.ok), flux: b64(fl), rgb: col ? b64(col) : null, built: b64(built) };
    }
    const faces = detectFaces(g);
    if (!faces.length) return { ok: false, why: 'no roof faces found in the height map' };
    // A roof's eaves run along its walls: a face measured a few degrees off them is turned square to them, so the panels' rows
    // follow the eaves (and the ridge in 3D runs parallel to the walls).
    if (poly) squareToWalls(faces, poly.map((p) => ({ x: (p.lng - centre.lng) * mPerLng, y: (p.lat - centre.lat) * mPerLat })), (k) => cellXY(g, k % n, (k - (k % n)) / n));
    const isUsable = (f: (typeof faces)[number]) => usableAspect(f.bearing, f.pitch) && f.pitch >= 3 && f.pitch <= 65;
    // Every plane as an outline with holes, the objects on the roof, and the eaves; panels are kept 30 cm clear of every object.
    const model = buildRoofModel(g, faces, { rgb: col, clearance: 0.3 });
    // The party walls: edges of our outline with next door's building straight the other side of them.
    const walls: WallLine[] = poly ? partyWalls(poly.map((p) => ({ x: (p.lng - centre.lng) * mPerLng, y: (p.lat - centre.lat) * mPerLat })), g, built, opts.partyGap ?? PARTY_GAP_M) : [];
    const placed = packFaces(g, faces.map((f) => ({ ...f, cells: f.cells.filter((k) => !model.keepOut[k]) })), { panelW, panelH, clearance: EDGE_CLEARANCE_M, gap: 0.02, walls });
    const toLL = (x: number, y: number): LngLat => ({ lat: centre.lat + y / mPerLat, lng: centre.lng + x / mPerLng });
    const ring = (r: { x: number; y: number }[]) => r.map((p) => toLL(p.x, p.y));
    // Heights in the 3D view are from the ground (or, without one, from five metres under the lowest eaves).
    const zs = faces.flatMap((f) => f.cells.map((k) => g.z[k])).filter(Number.isFinite).sort((p, q) => p - q);
    const ground = model.groundZ ?? (zs[0] ?? 0) - 5;
    // Planes meet along their ridges, hips and valleys instead of stopping short of them.
    const seamed = closeSeams(model.planes);
    const planes: MapPlane[] = seamed
      .filter((p) => p.areaM2 >= 3)
      .map((p) => {
        const f = faces.find((x) => x.id === p.id)!;
        const r3 = (v: number) => Math.round(v * 1000) / 1000;
        return { outer: ring(p.outer), holes: p.holes.map(ring), pitch: p.pitch, bearing: p.bearing, areaM2: p.areaM2, panels: placed.filter((x) => x.face === p.id).length, usable: isUsable(f), plane: { a: r3(p.plane.a), b: r3(p.plane.b), c: r3(p.plane.c - ground) } };
      })
      .sort((a, b) => b.panels - a.panels || b.areaM2 - a.areaM2);
    const objects: MapObject[] = model.objects.map((o) => ({ kind: o.kind, outline: ring(o.outline), areaM2: o.areaM2, heightM: o.heightM }));
    const neighbours: MapNeighbour[] = poly && mask ? joinedOn(g, built, ground).map((nb) => ({ outline: ring(nb.outline), planes: nb.planes.map((p) => ({ outer: ring(p.outer), plane: p.plane })) })) : [];
    // For ?debug: the biggest usable face drawn square-on in its own frame (rows run along the eaves), so holes and edges show.
    const planFace = faces.filter(isUsable).reduce<(typeof faces)[number] | null>((a, b) => (!a || b.areaM2 > a.areaM2 ? b : a), null);
    const planOf = (f: (typeof faces)[number]) => {
      const bt = (f.bearing * Math.PI) / 180;
      const d = { x: Math.sin(bt), y: Math.cos(bt) };
      const a = { x: Math.cos(bt), y: -Math.sin(bt) };
      const on = new Set(f.cells);
      // The same cut-off the packing uses: 70% of the sunniest tenth of the usable faces' cells.
      const all = faces.filter(isUsable).flatMap((x) => x.cells.map((k) => g.flux[k]).filter((v) => Number.isFinite(v) && v > 0)).sort((p, q) => p - q);
      const minF = (all.length ? all[Math.floor(all.length * 0.9)] : 0) * 0.7;
      const us: number[] = [];
      const vs: number[] = [];
      for (const k of f.cells) {
        const { x, y } = cellXY(g, k % n, (k - (k % n)) / n);
        us.push(x * a.x + y * a.y);
        vs.push(x * d.x + y * d.y);
      }
      const u0 = Math.min(...us), u1 = Math.max(...us), v0 = Math.min(...vs), v1 = Math.max(...vs);
      const rows: string[] = [];
      for (let v = v1; v >= v0 - 0.2; v -= 0.4) {
        let row = '';
        for (let u = u0; u <= u1 + 0.2; u += 0.4) {
          const { i, j } = xyCell(g, u * a.x + v * d.x, u * a.y + v * d.y);
          const k = j * n + i;
          const hit = i >= 0 && j >= 0 && i < n && j < n && on.has(k);
          row += !hit ? '.' : Number.isFinite(g.flux[k]) && g.flux[k] >= minF ? '#' : '~';
        }
        rows.push(row);
      }
      return rows;
    };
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
        outline: poly,
        shift,
        main: { bearing: Math.round(mainFace.bearing), pitch: Math.round(mainFace.pitch), areaM2: Math.round(mainFace.areaM2) },
        panelW,
        panelH,
        info: {
          imageryQuality: d.imageryQuality,
          okCells: g.ok.reduce((a, v) => a + v, 0),
          faces: faces.map((f) => {
            const fl = f.cells.map((k) => g.flux[k]).filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
            const xy = f.cells.map((k) => cellXY(g, k % n, (k - (k % n)) / n));
            return {
              bearing: Math.round(f.bearing),
              pitch: Math.round(f.pitch),
              areaM2: Math.round(f.areaM2),
              cells: f.cells.length,
              panels: placed.filter((p) => p.face === f.id).length,
              usable: isUsable(f),
              fluxMedian: fl.length ? Math.round(fl[Math.floor(fl.length / 2)]) : null,
              centre: { x: Math.round((xy.reduce((a, p) => a + p.x, 0) / xy.length) * 10) / 10, y: Math.round((xy.reduce((a, p) => a + p.y, 0) / xy.length) * 10) / 10 },
              ...(f === planFace ? { plan: planOf(f) } : {}),
            };
          }),
        },
        fluxMean: flat.length ? flat.reduce((a, p) => a + p.flux, 0) / flat.length : null,
        ...(raw ? { raw } : {}),
      },
    };
  } catch (e) {
    return { ok: false, why: `roof analysis failed: ${String(e).slice(0, 120)}` };
  }
}
