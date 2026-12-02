import 'server-only';
import { inside, type LngLat } from './overlay';

/**
 * The outline of the building at a point from Ordnance Survey's OS Features API (building polygons, free OpenData plan; the
 * page credits OS). Needs OS_DATAHUB_KEY. Null when there is no key, no building or the service is busy, and the caller then
 * tries OpenStreetMap. Asked in Web Mercator metres (x, y), which has no axis-order ambiguity.
 */
const R = 6378137;
const toMerc = (p: LngLat) => ({ x: (p.lng * Math.PI * R) / 180, y: R * Math.log(Math.tan(Math.PI / 4 + (p.lat * Math.PI) / 360)) });
const fromMerc = (x: number, y: number): LngLat => ({ lng: (x / R) * (180 / Math.PI), lat: (2 * Math.atan(Math.exp(y / R)) - Math.PI / 2) * (180 / Math.PI) });

/** The nearest of some rings: the one the point is inside, else the one with the closest corner. */
function pick(rings: LngLat[][], p: LngLat): LngLat[] | null {
  if (!rings.length) return null;
  const containing = rings.find((ring) => inside(p, ring));
  if (containing) return containing;
  const dist = (ring: LngLat[]) => Math.min(...ring.map((g) => (g.lat - p.lat) ** 2 + ((g.lng - p.lng) * Math.cos((p.lat * Math.PI) / 180)) ** 2));
  return rings.reduce((a, b) => (dist(b) < dist(a) ? b : a));
}

/**
 * Individual buildings from OS's NGD Buildings (premium data: it splits terraces at the party walls, so one house is one outline).
 * Needs the Premium plan; null when the plan, layer or area is not available, and the free outline is used instead.
 */
async function ngdRings(p: LngLat, key: string): Promise<LngLat[][] | string> {
  const d = 0.0002;
  const u = new URL(`https://api.os.uk/features/ngd/ofa/v1/collections/${process.env.OS_NGD_LAYER || 'bld-fts-buildingpart'}/items`);
  u.searchParams.set('key', key);
  u.searchParams.set('bbox', `${p.lng - d},${p.lat - d},${p.lng + d},${p.lat + d}`);
  u.searchParams.set('limit', '20');
  try {
    const r = await fetch(u, { signal: AbortSignal.timeout(5000) });
    if (!r.ok) return `NGD returned ${r.status}`;
    const j = (await r.json()) as { features?: { geometry?: { type?: string; coordinates?: unknown } }[] };
    const rings: LngLat[][] = [];
    for (const f of j.features ?? []) {
      const g = f.geometry;
      const polys = g?.type === 'Polygon' ? [g.coordinates as number[][][]] : g?.type === 'MultiPolygon' ? (g.coordinates as number[][][][]) : [];
      for (const poly of polys) if (poly?.[0]?.length >= 4) rings.push(poly[0].map(([lng, lat]) => ({ lat, lng })));
    }
    return rings;
  } catch (e) {
    return `NGD failed: ${String(e).slice(0, 80)}`;
  }
}

async function ngdOutline(p: LngLat, key: string): Promise<LngLat[] | null> {
  const rings = await ngdRings(p, key);
  // Only trust a ring that actually contains the point: a near miss could be the neighbour.
  return typeof rings === 'string' ? null : (rings.find((ring) => inside(p, ring)) ?? null);
}

/**
 * The house's outline and the block it belongs to: every OS NGD building that touches it, and those touching them (a semi's pair, a
 * terrace's whole row), for lining the map up with Google's picture. The block is just the outline when NGD is not available.
 */
export async function osBuildingBlock(p: LngLat): Promise<{ outline: LngLat[]; block: LngLat[][] } | null> {
  const key = process.env.OS_DATAHUB_KEY;
  if (!key) return null;
  const rings = await ngdRings(p, key);
  if (typeof rings !== 'string') {
    const own = rings.find((ring) => inside(p, ring));
    if (own) {
      // Joined when two outlines share a corner (to about 30 cm).
      const m = 111320;
      const k = Math.cos((p.lat * Math.PI) / 180);
      const touch = (a: LngLat[], b: LngLat[]) => a.some((x) => b.some((y) => Math.hypot((x.lat - y.lat) * m, (x.lng - y.lng) * m * k) < 0.3));
      const block = [own];
      for (let q = 0; q < block.length; q++) for (const r of rings) if (!block.includes(r) && touch(block[q], r)) block.push(r);
      return { outline: own, block };
    }
  }
  const outline = await osBuildingOutline(p);
  return outline ? { outline, block: [outline] } : null;
}

export async function osBuildingOutline(p: LngLat): Promise<LngLat[] | null> {
  const key = process.env.OS_DATAHUB_KEY;
  if (!key) return null;
  const detailed = await ngdOutline(p, key);
  if (detailed) return detailed;
  const rings = await zoomstackRings(p, key);
  return typeof rings === 'string' ? null : pick(rings, p);
}

/** What each OS layer has near a point, for the preview-only ?debug=where view. */
export async function osDebug(p: LngLat): Promise<{ ngd: LngLat[][] | string; zoomstack: LngLat[][] | string }> {
  const key = process.env.OS_DATAHUB_KEY;
  if (!key) return { ngd: 'no OS_DATAHUB_KEY', zoomstack: 'no OS_DATAHUB_KEY' };
  return { ngd: await ngdRings(p, key), zoomstack: await zoomstackRings(p, key) };
}

async function zoomstackRings(p: LngLat, key: string): Promise<LngLat[][] | string> {
  const c = toMerc(p);
  const pad = 25;
  const u = new URL('https://api.os.uk/features/v1/wfs');
  u.searchParams.set('key', key);
  u.searchParams.set('service', 'WFS');
  u.searchParams.set('version', '2.0.0');
  u.searchParams.set('request', 'GetFeature');
  u.searchParams.set('typeNames', process.env.OS_BUILDINGS_LAYER || 'Zoomstack_LocalBuildings');
  u.searchParams.set('outputFormat', 'GEOJSON');
  u.searchParams.set('srsName', 'EPSG:3857');
  u.searchParams.set('bbox', `${c.x - pad},${c.y - pad},${c.x + pad},${c.y + pad},EPSG:3857`);
  u.searchParams.set('count', '40');
  try {
    const r = await fetch(u, { signal: AbortSignal.timeout(7000) });
    if (!r.ok) return `Zoomstack returned ${r.status}`;
    const d = (await r.json()) as { features?: { geometry?: { type?: string; coordinates?: unknown } }[] };
    const rings: LngLat[][] = [];
    for (const f of d.features ?? []) {
      const g = f.geometry;
      const polys = g?.type === 'Polygon' ? [g.coordinates as number[][][]] : g?.type === 'MultiPolygon' ? (g.coordinates as number[][][][]) : [];
      for (const poly of polys) if (poly?.[0]?.length >= 4) rings.push(poly[0].map(([x, y]) => fromMerc(x, y)));
    }
    return rings;
  } catch (e) {
    return `Zoomstack failed: ${String(e).slice(0, 80)}`;
  }
}
