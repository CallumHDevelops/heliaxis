import { builtOut } from './dormer';
import { buildHouse, unionRing, type HouseMesh, type RoofIn, type V2 } from './house-mesh';
import type { MapData, MapPlane } from './roof';

type LL = { lat: number; lng: number };
type MapIn = Pick<MapData, 'centre' | 'planes' | 'fillers' | 'objects'> & { outline?: LL[] | null };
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
  /** The planes with a height (the ones the 3D draws), in the map's order, and each as a roof in metres. */
  planes: (MapPlane & { plane: NonNullable<MapPlane['plane']> })[];
  P: RoofIn[];
  /** P, then the low roofs the planes missed (3D only). */
  roofs: RoofIn[];
  /** Our outline (or, without one, the hull of the planes) in metres, drawn out under any dormer built out past it. */
  ring: V2[];
  house: HouseMesh;
};
const built = new WeakMap<object, Built>();

/**
 * Our house as the 3D view builds it from the map data: the measured roof planes over the building's outline (or, without one,
 * over the planes' hull), the low roofs they missed after them. Where a dormer on the roof stands past the outline at its front
 * (built out over the wall below it, or over a corner of the roof the outline cuts off), the house is drawn out under it, so the
 * dormer stands where it was found. Built once per map: the 3D view, the roof from above and the legend all draw the same house.
 */
export function mapHouse(map: MapIn): Built {
  const had = built.get(map);
  if (had) return had;
  const { loc, unloc } = localFrame(map.centre);
  const planes = (map.planes ?? []).filter((p): p is MapPlane & { plane: NonNullable<MapPlane['plane']> } => !!p.plane);
  const P: RoofIn[] = planes.map((p) => ({ outer: p.outer.map(loc), plane: p.plane }));
  const roofs: RoofIn[] = [...P, ...(map.fillers ?? []).map((f) => ({ outer: f.outer.map(loc), plane: f.plane }))];
  const drawn = map.outline?.length ? map.outline.map(loc) : hull(P.flatMap((p) => p.outer));
  let ring = drawn;
  let house = buildHouse(ring, roofs);
  for (const o of map.objects ?? []) {
    if (o.kind !== 'dormer') continue;
    const under = builtOut(drawn, o.outline.map(loc), house.heightAt);
    ring = (under && unionRing(ring, under)) || ring;
  }
  if (ring !== drawn) house = buildHouse(ring, roofs);
  const out: Built = { loc, unloc, planes, P, roofs, ring, house };
  built.set(map, out);
  return out;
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

const lined = new WeakMap<object, RoofLine[]>();

/**
 * The lines of our roof seen from above: its ridges, hips and valleys, in latitude and longitude. None when it cannot be built.
 * Worked out once per map, so a page can ask on every render.
 */
export function roofLines(map: MapIn): RoofLine[] {
  const had = lined.get(map);
  if (had) return had;
  let out: RoofLine[] = [];
  if ((map.planes ?? []).some((p) => p.plane)) {
    try {
      const { house, unloc } = mapHouse(map);
      out = drawnSeams(house).map((s) => ({ a: unloc(s.a), b: unloc(s.b), kind: s.kind }));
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
