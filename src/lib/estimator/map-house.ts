import { builtOut } from './dormer';
import { buildHouse, clearOf, inLineWith, pointIn, ringArea, ringDist, tidyRing, unionRing, type HouseMesh, type RoofIn, type V2 } from './house-mesh';
import { drawnFrom } from './roof-tidy';
import type { MapData, MapPlane } from './roof';

type LL = { lat: number; lng: number };
type MapIn = Pick<MapData, 'centre' | 'planes' | 'fillers' | 'objects' | 'neighbours'> & { outline?: LL[] | null };
/** How far our roof stands out past our walls (m): its eaves, and the verges at its gable ends. */
const EAVES_M = 0.22;
export type RoofLine = { a: LL; b: LL; kind: HouseMesh['seams'][number]['kind'] };

/** Metres east (x) and north (y) of the map's centre, and back to latitude and longitude. */
export function localFrame(centre: LL) {
  const mLat = 111320;
  const mLng = 111320 * Math.cos((centre.lat * Math.PI) / 180);
  return {
    loc: (g: LL): V2 => ({ x: (g.lng - centre.lng) * mLng, y: (g.lat - centre.lat) * mLat }),
    unloc: (p: V2): LL => ({ lat: centre.lat + p.y / mLat, lng: centre.lng + p.x / mLng }),
  };
}

/** The convex hull of some points. */
export function hull(pts: V2[]): V2[] {
  const s = [...pts].sort((a, b) => a.x - b.x || a.y - b.y);
  const cr = (o: V2, a: V2, b: V2) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lo: V2[] = [];
  for (const q of s) {
    while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop();
    lo.push(q);
  }
  const up: V2[] = [];
  for (const q of [...s].reverse()) {
    while (up.length >= 2 && cr(up[up.length - 2], up[up.length - 1], q) <= 0) up.pop();
    up.push(q);
  }
  return lo.slice(0, -1).concat(up.slice(0, -1));
}

type Built = {
  loc: (g: LL) => V2;
  unloc: (p: V2) => LL;
  /** The planes with a height (the ones the 3D draws), in the map's order, and each as measured, as a roof in metres. */
  planes: (MapPlane & { plane: NonNullable<MapPlane['plane']> })[];
  P: RoofIn[];
  /** The roofs as drawn: P, then the low roofs the planes missed (3D only), their equations made tidy (see roof-tidy). */
  roofs: RoofIn[];
  /** Our outline (or, without one, the hull of the planes) in metres, its walls squared, drawn out under any dormer built out past it. */
  ring: V2[];
  house: HouseMesh;
};
const built = new WeakMap<object, Built>();

/**
 * Our house as the 3D view builds it from the map data: the measured roof planes, made tidy, over the building's outline (or,
 * without one, over the planes' hull), the low roofs they missed after them. Where a dormer on the roof stands past the outline at its front
 * (built out over the wall below it, or over a corner of the roof the outline cuts off), the house is drawn out under it, so the
 * dormer stands where it was found. Built once per map: the 3D view, the roof from above and the legend all draw the same house.
 */
export function mapHouse(map: MapIn): Built {
  const had = built.get(map);
  if (had) return had;
  const { loc, unloc } = localFrame(map.centre);
  const planes = (map.planes ?? []).filter((p): p is MapPlane & { plane: NonNullable<MapPlane['plane']> } => !!p.plane);
  const P: RoofIn[] = planes.map((p) => ({ outer: p.outer.map(loc), plane: p.plane }));
  // The low roofs were found from the heights, which were looked through all over the building: each is drawn where it was found only.
  const measured: RoofIn[] = [...P, ...(map.fillers ?? []).map((f) => ({ outer: f.outer.map(loc), plane: f.plane, bounded: true }))];
  // The house is drawn square: its walls on one pair of axes, and the roof planes set out along them (as a builder sets them out).
  const given = map.outline?.length ? map.outline.map(loc) : hull(P.flatMap((p) => p.outer));
  const { ring: drawn, roofs, angle: axis } = drawnFrom(given, measured);
  // The roof stands out past the walls, except along a party wall (the next building right behind it: the roof runs on into the
  // neighbour's) and round a dormer built out over the wall (its front and cheeks stand straight up from it).
  const nextDoor = (map.neighbours ?? []).map((nb) => nb.outline.map(loc)).filter((r) => r.length >= 3);
  const eaves = (r: V2[]) => {
    const turn = ringArea(r) < 0 ? -1 : 1;
    return r.map((a, i) => {
      const b = r[(i + 1) % r.length];
      const len = Math.hypot(b.x - a.x, b.y - a.y);
      if (len < 1e-6) return 0;
      const out = { x: (turn * (b.y - a.y)) / len, y: (-turn * (b.x - a.x)) / len };
      const at = (t: number) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
      if (r !== drawn && ringDist(at(0.5), drawn) > 1e-3) return 0;
      const behind = [0.25, 0.5, 0.75].filter((t) => { const q = at(t); return nextDoor.some((n) => pointIn({ x: q.x + out.x * 0.6, y: q.y + out.y * 0.6 }, n)); });
      return behind.length >= 2 ? 0 : EAVES_M;
    });
  };
  let ring = drawn;
  let house = buildHouse(ring, roofs, { angle: axis, eaves: eaves(ring) });
  for (const o of map.objects ?? []) {
    if (o.kind !== 'dormer') continue;
    const under = builtOut(drawn, o.outline.map(loc), house.heightAt);
    ring = (under && unionRing(ring, under)) || ring;
  }
  if (ring !== drawn) house = buildHouse(ring, roofs, { angle: axis, eaves: eaves(ring) });
  const out: Built = { loc, unloc, planes, P, roofs, ring, house };
  built.set(map, out);
  return out;
}

/**
 * The houses joined on, as the 3D view draws them beside ours (`ours` is our outline as drawn, `loc` the map's metres). Each
 * footprint is traced from the picture, so it is made fit to build: straightened, its side against ours put exactly on our wall,
 * its walls that carry on from ours put in line with them, and nothing of it left standing inside our walls. One with nothing left
 * to draw is left out.
 */
export function nextDoor(map: Pick<MapData, 'neighbours'>, ours: V2[], loc: (g: LL) => V2): { ring: V2[]; planes: RoofIn[] }[] {
  return (map.neighbours ?? [])
    .map((nb) => {
      const tidy = inLineWith(tidyRing(nb.outline.map(loc), { snapTo: ours, tol: 0.7 }), ours);
      return { ring: clearOf(tidy, ours) ?? [], planes: nb.planes.map((p) => ({ outer: p.outer.map(loc), plane: p.plane })) };
    })
    .filter((nb) => nb.ring.length >= 3 && nb.planes.length > 0);
}

/** A patch of a roof drawn more than this (m) over the highest point it was measured at has been carried on past itself, rising. */
const SPIKE_M = 1;

/** How far over the highest point it was measured at each plane of a built roof is drawn (m; none for a plane that is not drawn). */
export function overdrawn(house: HouseMesh, planes: RoofIn[]): number[] {
  return planes.map((p, k) => {
    const tri = house.roof[k] ?? [];
    if (!tri.length || p.outer.length < 3) return 0;
    let top = -Infinity;
    for (let i = 2; i < tri.length; i += 3) top = Math.max(top, tri[i]);
    return Math.max(0, top - Math.max(...p.outer.map((q) => p.plane.a * q.x + p.plane.b * q.y + p.plane.c)));
  });
}

/**
 * A house joined on, built for the 3D view. Its footprint is cut off short and its roof is taken as it was measured (not made tidy,
 * as ours is), so a patch of it can lie nearest to a corner that no patch covers and be carried on to there, rising all the way: a
 * spike metres over the roof. A patch drawn more than SPIKE_M over the highest point it was measured at is therefore kept to
 * where it was found and the house built again, and one that still stands up like that is left out. The biggest patch is always
 * carried on: every part of the footprint needs a roof. The planes keep their order, so the roof's triangles match them.
 */
export function buildNextDoor(nb: { ring: V2[]; planes: RoofIn[] }, angle?: number): HouseMesh {
  let planes = nb.planes;
  let house = buildHouse(nb.ring, planes, { angle });
  const area = planes.map((p) => Math.abs(ringArea(p.outer)));
  const biggest = area.indexOf(Math.max(...area));
  for (let pass = 0; pass < 3; pass++) {
    const over = overdrawn(house, planes);
    if (!over.some((o, k) => o > SPIKE_M && k !== biggest)) break;
    planes = planes.map((p, k) => (!(over[k] > SPIKE_M) || k === biggest ? p : p.bounded ? { ...p, outer: [] } : { ...p, bounded: true }));
    house = buildHouse(nb.ring, planes, { angle });
  }
  return house;
}

/**
 * The seams of a roof worth drawing as its lines: where two planes meet at a real angle. Two near-flat planes of one flat roof can
 * cross too, but there is no ridge there.
 */
export function drawnSeams(h: HouseMesh): HouseMesh['seams'] {
  return h.seams.filter((s) => {
    const dx = s.b.x - s.a.x;
    const dy = s.b.y - s.a.y;
    const len = Math.hypot(dx, dy);
    if (len < 0.3) return false;
    const n = { x: -dy / len, y: dx / len };
    const m = { x: (s.a.x + s.b.x) / 2, y: (s.a.y + s.b.y) / 2 };
    const z = (s.a.z + s.b.z) / 2;
    // Half a metre either side, a roof pitched more than about 9° is 8 cm off the seam's height.
    return [1, -1].some((k) => Math.abs(h.heightAt({ x: m.x + n.x * 0.5 * k, y: m.y + n.y * 0.5 * k }) - z) > 0.08);
  });
}

/** The parts of the line from a to b that lie over a ring, each run in one piece. */
function over(a: V2, b: V2, ring: V2[]): [V2, V2][] {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const cuts = [0, 1];
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i];
    const q = ring[(i + 1) % ring.length];
    const ex = q.x - p.x;
    const ey = q.y - p.y;
    const den = dx * ey - dy * ex;
    if (Math.abs(den) < 1e-12) continue;
    const t = ((p.x - a.x) * ey - (p.y - a.y) * ex) / den;
    const u = ((p.x - a.x) * dy - (p.y - a.y) * dx) / den;
    if (t > 0 && t < 1 && u > -1e-9 && u < 1 + 1e-9) cuts.push(t);
  }
  cuts.sort((x, y) => x - y);
  const at = (t: number): V2 => ({ x: a.x + dx * t, y: a.y + dy * t });
  const runs: [number, number][] = [];
  for (let i = 0; i + 1 < cuts.length; i++) {
    if (cuts[i + 1] - cuts[i] < 1e-9) continue;
    const m = at((cuts[i] + cuts[i + 1]) / 2);
    if (!pointIn(m, ring) && ringDist(m, ring) > 1e-6) continue;
    const last = runs[runs.length - 1];
    if (last && cuts[i] - last[1] < 1e-9) last[1] = cuts[i + 1];
    else runs.push([cuts[i], cuts[i + 1]]);
  }
  return runs.map(([s, e]) => [at(s), at(e)]);
}

const lined = new WeakMap<object, RoofLine[]>();

/**
 * The lines of our roof seen from above: its ridges, hips and valleys, in latitude and longitude. None when it cannot be built.
 * They are drawn over the picture from above inside the building's outline, so they stop at it (the 3D roof carries on to its eaves).
 * Worked out once per map, so a page can ask on every render.
 */
export function roofLines(map: MapIn): RoofLine[] {
  const had = lined.get(map);
  if (had) return had;
  let out: RoofLine[] = [];
  if ((map.planes ?? []).some((p) => p.plane)) {
    try {
      const { house, ring, unloc } = mapHouse(map);
      out = drawnSeams(house).flatMap((s) => over(s.a, s.b, ring).map(([a, b]) => ({ a: unloc(a), b: unloc(b), kind: s.kind })));
    } catch {
      out = [];
    }
  }
  lined.set(map, out);
  return out;
}

/** What the lines are, for a key: "Ridge, hips and valley". */
export function roofLinesLabel(lines: RoofLine[]): string {
  const n = (k: RoofLine['kind']) => lines.filter((l) => l.kind === k).length;
  const words = (
    [
      ['ridge', 'ridges'],
      ['hip', 'hips'],
      ['valley', 'valleys'],
    ] as const
  )
    .map(([one, many]) => (n(one) === 0 ? null : n(one) === 1 ? one : many))
    .filter((w): w is NonNullable<typeof w> => !!w);
  if (!words.length) return '';
  const s = words.length === 1 ? words[0] : `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`;
  return s[0].toUpperCase() + s.slice(1);
}
