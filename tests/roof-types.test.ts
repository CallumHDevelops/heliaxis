import { writeFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { toUtm } from '@/lib/estimator/utm';
import { buildHouse } from '@/lib/estimator/house-mesh';

vi.mock('server-only', () => ({}));
// Google's layers as small in-memory rasters, read through geotiff's fromArrayBuffer (faked). A name with three parts is the
// colour picture: three bands.
const rasters = new Map<string, Float32Array[]>();
vi.mock('geotiff', () => ({
  fromArrayBuffer: async (ab: ArrayBuffer) => {
    const name = new TextDecoder().decode(ab);
    const bands = rasters.get(name)!;
    return {
      getImage: async () => ({
        getGeoKeys: () => ({ ProjectedCSTypeGeoKey: 32600 + zone }),
        getOrigin: () => [e0, n0, 0],
        getResolution: () => [PX, -PX, 0],
        getWidth: () => SIDE,
        getHeight: () => SIDE,
        readRasters: async () => bands,
      }),
    };
  },
}));

/**
 * More kinds of roof, end to end through the analysis on made-up height maps (and a made-up picture): a hipped detached house, a gable
 * with a box dormer, and a roof that already has panels. Each checks what the page and the 3D view rely on.
 */
const centre = { lat: 51.585, lng: -2.72 };
const zone = 30;
const PX = 0.25;
const SIDE = 240;
const u = toUtm(centre.lat, centre.lng, zone);
const e0 = u.e - (SIDE * PX) / 2;
const n0 = u.n + (SIDE * PX) / 2;
const mLat = 111320;
const mLng = 111320 * Math.cos((centre.lat * Math.PI) / 180);
const local = (p: { lat: number; lng: number }) => ({ x: (p.lng - centre.lng) * mLng, y: (p.lat - centre.lat) * mLat });

function grid(f: (x: number, y: number) => number) {
  const v = new Float32Array(SIDE * SIDE);
  for (let r = 0; r < SIDE; r++) for (let c = 0; c < SIDE; c++) v[r * SIDE + c] = f(e0 + (c + 0.5) * PX - u.e, n0 - (r + 0.5) * PX - u.n);
  return v;
}

/** A house from a height function and a footprint test: its layers registered under a name, and fetch answering for them. */
function house(name: string, onHouse: (x: number, y: number) => boolean, roof: (x: number, y: number) => number, colour?: (x: number, y: number) => [number, number, number]) {
  rasters.set(`${name}-dsm`, [grid((x, y) => (onHouse(x, y) ? 20 + roof(x, y) : 20))]);
  rasters.set(`${name}-mask`, [grid((x, y) => (onHouse(x, y) ? 1 : 0))]);
  // Sun: the south half of the roof gets more.
  rasters.set(`${name}-flux`, [grid((x, y) => (onHouse(x, y) ? (y < 0 ? 1100 : 650) : 0))]);
  if (colour) rasters.set(`${name}-rgb`, [0, 1, 2].map((b) => grid((x, y) => (onHouse(x, y) ? colour(x, y)[b] : 90))));
  vi.stubGlobal('fetch', async (req: string | URL) => {
    const url = String(req);
    if (url.includes('dataLayers:get')) return new Response(JSON.stringify({ dsmUrl: `https://x/${name}-dsm`, maskUrl: `https://x/${name}-mask`, annualFluxUrl: `https://x/${name}-flux`, ...(colour ? { rgbUrl: `https://x/${name}-rgb` } : {}), imageryQuality: 'HIGH' }));
    const m = url.match(/https:\/\/x\/([\w-]+)/);
    return m && rasters.has(m[1]) ? new Response(new TextEncoder().encode(m[1]).buffer as ArrayBuffer) : new Response('', { status: 404 });
  });
}

afterEach(() => vi.unstubAllGlobals());

/** With DUMP_ROOFS set to a folder: each analysis written as the estimator's answer, to look at in 3D. */
function dump(name: string, r: Awaited<ReturnType<typeof import('@/lib/estimator/layers').analyseRoof>>) {
  const dir = process.env.DUMP_ROOFS;
  if (!dir || !r.ok) return;
  const m = r.roof;
  const best = m.planes[0];
  const found = { found: true, address: `Test ${name}`, roof: { aspect: best.bearing, bearing: best.bearing, angle: best.pitch, areaM2: best.areaM2, maxPanels: m.panels.length, direction: 'south', shade: 'none', segments: m.planes.length, quality: 'HIGH' }, kwhPerKwp: 950, monthly: null, imageryDate: null, map: { centre, panels: m.panels, panelW: m.panelW, panelH: m.panelH, faces: m.faces, planes: m.planes, objects: m.objects, eaveM: m.eaveM, storeys: m.storeys, neighbours: m.neighbours, outline: m.outline, imageUrl: `/api/solar/image?fake=${name}` } };
  writeFileSync(`${dir}/${name}-found.json`, JSON.stringify(found));
}

const t30 = Math.tan((30 * Math.PI) / 180);
const t35 = Math.tan((35 * Math.PI) / 180);

describe('a hipped detached house', () => {
  // 10 m × 8 m, eaves 5 m up, every side sloping in at 30 degrees to a short ridge east-west.
  const on = (x: number, y: number) => Math.abs(x) <= 5 && Math.abs(y) <= 4;
  const roof = (x: number, y: number) => 5 + t30 * Math.min(5 - Math.abs(x), 4 - Math.abs(y));

  it('finds the four slopes facing four ways, panels on the south one, no neighbours, two storeys', async () => {
    house('hip', on, roof);
    const { analyseRoof } = await import('@/lib/estimator/layers');
    const out = await analyseRoof(centre, null, 'k', 'https://heliaxis.co.uk');
    if (!out.ok) throw new Error(out.why);
    const r = out.roof;
    dump('hip', out);
    expect(r.planes.length).toBe(4);
    const bearings = r.planes.map((p) => p.bearing).sort((a, b) => a - b);
    for (const [want, got] of [0, 90, 180, 270].map((b, i) => [b, bearings[i]])) expect(Math.min(Math.abs(got - want), 360 - Math.abs(got - want))).toBeLessThanOrEqual(4);
    for (const p of r.planes) expect(Math.abs(p.pitch - 30)).toBeLessThanOrEqual(3);
    const south = r.planes.find((p) => Math.abs(p.bearing - 180) <= 4)!;
    expect(south.panels).toBeGreaterThanOrEqual(4);
    expect(r.planes.find((p) => p.bearing <= 4 || p.bearing >= 356)!.panels).toBe(0);
    expect(r.neighbours).toHaveLength(0);
    expect(r.storeys).toBe(2);
  });

  it('builds into a closed 3D roof: the whole footprint covered, the hips meeting, the walls at the eaves all round', async () => {
    house('hip', on, roof);
    const { analyseRoof } = await import('@/lib/estimator/layers');
    const out = await analyseRoof(centre, null, 'k', 'https://heliaxis.co.uk');
    if (!out.ok) throw new Error(out.why);
    const planes = out.roof.planes.map((p) => ({ outer: p.outer.map(local), plane: p.plane! }));
    const outline = [{ x: -5, y: -4 }, { x: 5, y: -4 }, { x: 5, y: 4 }, { x: -5, y: 4 }];
    const h = buildHouse(outline, planes);
    let area = 0;
    for (const tri of h.roof) for (let k = 0; k < tri.length; k += 9) area += Math.abs((tri[k + 3] - tri[k]) * (tri[k + 7] - tri[k + 1]) - (tri[k + 6] - tri[k]) * (tri[k + 4] - tri[k + 1])) / 2;
    expect(area).toBeCloseTo(80, 0);
    // A hipped roof comes down to the eaves on every side: no gable to fill.
    for (const w of h.walls) for (const p of w.tops) expect(p.h).toBeLessThan(5 + 0.6);
    // The middle of the roof is the ridge height (above the ground).
    expect(h.heightAt({ x: 0, y: 0 })).toBeCloseTo(5 + 4 * t30, 0);
  });
});

describe('a gable roof with a box dormer', () => {
  // 10 m × 7 m, ridge east-west at 35 degrees, eaves 5 m. On the south slope a dormer 3 m wide, its flat roof level with the ridge less 0.4 m.
  const on = (x: number, y: number) => Math.abs(x) <= 5 && Math.abs(y) <= 3.5;
  const inDormer = (x: number, y: number) => Math.abs(x) <= 1.5 && y >= -2.8 && y <= 0;
  const ridge = 5 + 3.5 * t35;
  const roof = (x: number, y: number) => (inDormer(x, y) ? ridge - 0.4 : 5 + (3.5 - Math.abs(y)) * t35);

  it('finds the dormer as an object and keeps the panels off it', async () => {
    house('dormer', on, roof);
    const { analyseRoof } = await import('@/lib/estimator/layers');
    const out = await analyseRoof(centre, null, 'k', 'https://heliaxis.co.uk');
    if (!out.ok) throw new Error(out.why);
    const r = out.roof;
    dump('dormer', out);
    const kinds = r.objects.map((o) => o.kind);
    // The box is a dormer on the roof, not a plane of the house, and nothing else is made of its edges.
    expect(kinds).toEqual(['dormer']);
    expect(r.objects[0].heightM).toBeGreaterThan(0.5);
    expect(r.planes.every((p) => p.pitch > 20)).toBe(true);
    expect(r.panels.length).toBeGreaterThan(0);
    for (const p of r.panels) {
      const q = local(p);
      expect(inDormer(q.x, q.y)).toBe(false);
    }
  });
});

describe('a roof that already has panels', () => {
  // The gable roof again, red tiles, with a dark block of old panels on the west half of the south slope.
  const on = (x: number, y: number) => Math.abs(x) <= 5 && Math.abs(y) <= 3.5;
  const roof = (x: number, y: number) => 5 + (3.5 - Math.abs(y)) * t35;
  const old = (x: number, y: number) => x >= -4.6 && x <= -1 && y >= -3.1 && y <= -1;
  const colour = (x: number, y: number): [number, number, number] => (old(x, y) ? [28, 32, 48] : [168, 92, 78]);

  it('finds the old panels from the picture and lays new ones only beside them', async () => {
    house('existing', on, roof, colour);
    const { analyseRoof } = await import('@/lib/estimator/layers');
    const out = await analyseRoof(centre, null, 'k', 'https://heliaxis.co.uk');
    if (!out.ok) throw new Error(out.why);
    const r = out.roof;
    dump('existing', out);
    const found = r.objects.find((o) => o.kind === 'panels');
    expect(found).toBeDefined();
    expect(found!.areaM2).toBeGreaterThan(4);
    expect(r.panels.length).toBeGreaterThan(0);
    // Every new panel's centre is clear of the old block (with room for half a panel and the clearance).
    for (const p of r.panels) {
      const q = local(p);
      expect(q.x).toBeGreaterThan(-1 + 0.3);
    }
  });
});

describe('the AI check of the picture', () => {
  // The plain gable roof with a chimney on the north slope (measured) and a skylight on the south one (from the picture).
  const on = (x: number, y: number) => Math.abs(x) <= 5 && Math.abs(y) <= 3.5;
  const chim = (x: number, y: number) => Math.abs(x - 2.5) <= 0.45 && Math.abs(y - 1.5) <= 0.45;
  const roof = (x: number, y: number) => 5 + (3.5 - Math.abs(y)) * t35 + (chim(x, y) ? 1.3 : 0);
  const sky = (x: number, y: number) => Math.abs(x + 3) <= 0.5 && Math.abs(y + 2) <= 0.4;
  const colour = (x: number, y: number): [number, number, number] => (sky(x, y) ? [230, 235, 245] : [110, 108, 112]);

  it('gets a picture of the house with what was found on it, and folds the answer in before the panels are laid', async () => {
    house('ai', on, roof, colour);
    const { analyseRoof } = await import('@/lib/estimator/layers');
    const plain = await analyseRoof(centre, null, 'k', 'https://heliaxis.co.uk');
    if (!plain.ok) throw new Error(plain.why);
    let seen: import('@/lib/estimator/layers').RoofPicture | null = null;
    const out = await analyseRoof(centre, null, 'k', 'https://heliaxis.co.uk', {
      review: async (pic) => {
        seen = pic;
        const chimney = pic.objects.find((o) => o.kind === 'chimney')!;
        const skylight = pic.objects.find((o) => o.kind === 'skylight')!;
        // A vent the height map missed, in the middle of the south slope (x 0, y -2), about 40 cm square.
        const px = (x: number, y: number) => [Math.round((x - (-8)) / pic.metresPerPixel), Math.round((6.5 - y) / pic.metresPerPixel)];
        const [vx, vy] = px(0, -2);
        const r = Math.round(0.2 / pic.metresPerPixel);
        return {
          material: 'slate',
          colour: '#5a5c60',
          // It wrongly says the measured chimney is not there (kept: it was measured), and the skylight is really a roof window (a skylight).
          checked: [{ id: chimney.id, verdict: 'not_there', kind: null }, { id: skylight.id, verdict: 'confirmed', kind: null }],
          found: [{ kind: 'vent', box: [vx - r, vy - r, vx + r, vy + r] }],
          confidence: 'high',
          notes: 'A vent on the south slope.',
        };
      },
    });
    if (!out.ok) throw new Error(out.why);
    const pic = seen as unknown as import('@/lib/estimator/layers').RoofPicture;
    expect(pic).not.toBeNull();
    // The picture is a real PNG of the house and 3 m round it (16 m × 13 m at 10 cm a pixel).
    expect(Buffer.from(pic.png.slice(1, 4)).toString()).toBe('PNG');
    expect(pic.width).toBeGreaterThan(150);
    expect(pic.planes.length).toBe(2);
    const r = out.roof;
    expect(r.objects.map((o) => o.kind).sort()).toEqual(['chimney', 'skylight', 'vent']);
    expect(r.objects.find((o) => o.kind === 'vent')!.ai).toBe('found');
    expect(r.review).toMatchObject({ material: 'slate', colour: '#5a5c60', confidence: 'high', added: 1, removed: 0, confirmed: 1 });
    // The vent costs panels on the south slope, and none sits on it.
    expect(r.panels.length).toBeLessThan(plain.roof.panels.length);
    for (const p of r.panels) {
      const q = local(p);
      expect(Math.abs(q.x) < 0.2 + 0.55 && Math.abs(q.y + 2) < 0.2 + 0.4).toBe(false);
    }
  });
});

describe('dormers, chimneys and higher parts of the roof (a house like Hollyberry House)', () => {
  // A 14 m × 9 m gable, ridge east-west at 40 degrees, eaves 5 m. On the north slope two flat-roofed dormers side by side
  // (2.4 m wide, 2 m deep, 0.8 m apart, joined by a low strip of raised roof); on the south slope one small dormer (1.4 m × 1.6 m)
  // and a chimney stack (0.7 m square, standing 1.6 m clear of the ridge line).
  const t40 = Math.tan((40 * Math.PI) / 180);
  const on = (x: number, y: number) => Math.abs(x) <= 7 && Math.abs(y) <= 4.5;
  const slope = (y: number) => 5 + (4.5 - Math.abs(y)) * t40;
  const ridge = slope(0);
  const rearL = (x: number, y: number) => x >= -4 && x <= -1.6 && y >= 1 && y <= 3;
  const rearR = (x: number, y: number) => x >= -0.8 && x <= 1.6 && y >= 1 && y <= 3;
  const strip = (x: number, y: number) => x > -1.6 && x < -0.8 && y >= 1 && y <= 1.6;
  const front = (x: number, y: number) => x >= 2.6 && x <= 4 && y >= -3 && y <= -1.4;
  const stack = (x: number, y: number) => Math.abs(x + 5) <= 0.35 && Math.abs(y + 0.6) <= 0.35;
  const roof = (x: number, y: number) =>
    rearL(x, y) || rearR(x, y) ? ridge - 0.3 : front(x, y) ? slope(-1.4) + 0.2 : strip(x, y) ? slope(y) + 0.4 : stack(x, y) ? ridge + 1.6 : slope(y);

  it('finds two dormers at the back, one at the front, and the chimney', async () => {
    house('holly', on, roof);
    const { analyseRoof } = await import('@/lib/estimator/layers');
    const out = await analyseRoof(centre, null, 'k', 'https://heliaxis.co.uk');
    if (!out.ok) throw new Error(out.why);
    dump('holly', out);
    const objs = out.roof.objects.map((o) => ({ kind: o.kind, at: local(o.outline.reduce((a, q) => ({ lat: a.lat + q.lat / o.outline.length, lng: a.lng + q.lng / o.outline.length }), { lat: 0, lng: 0 })) }));
    const dormers = objs.filter((o) => o.kind === 'dormer');
    expect(dormers.filter((o) => o.at.y > 0)).toHaveLength(2);
    expect(dormers.filter((o) => o.at.y < 0)).toHaveLength(1);
    expect(objs.filter((o) => o.kind === 'chimney')).toHaveLength(1);
    expect(objs.some((o) => o.kind === 'raised')).toBe(false);
    // Dormers are drawn as tidy rectangles.
    for (const o of out.roof.objects.filter((x) => x.kind === 'dormer')) expect(o.outline).toHaveLength(4);
    // No panel on the front dormer.
    for (const p of out.roof.panels) {
      const q = local(p);
      expect(front(q.x, q.y)).toBe(false);
    }
  });

  it('a taller wing is a roof plane of its own, and its edges are not taken for dormers', async () => {
    const wing = (x: number, y: number) => x >= -6 && x <= 0 && y >= -4 && y <= 0.5;
    house('wing', on, (x, y) => (wing(x, y) ? slope(y) + 4.8 : slope(y)));
    const { analyseRoof } = await import('@/lib/estimator/layers');
    const out = await analyseRoof(centre, null, 'k', 'https://heliaxis.co.uk');
    if (!out.ok) throw new Error(out.why);
    expect(out.roof.objects.map((o) => o.kind)).not.toContain('dormer');
    expect(out.roof.planes.length).toBeGreaterThanOrEqual(3);
  });
});

describe('a cross-gable (a house like 4 Pollard Close)', () => {
  // 11 m × 8.5 m, main ridge east-west at 31 degrees, eaves 5 m. On the right of the front, a gable 4.4 m wide (x 1.1 to 5.5) with
  // its own ridge north-south, the same pitch, running back into the main south slope: valleys either side, its gable end over
  // the front wall. Seen from above: four roof faces, south, north, east and west.
  const t31 = Math.tan((31 * Math.PI) / 180);
  const on = (x: number, y: number) => Math.abs(x) <= 5.5 && Math.abs(y) <= 4.25;
  const main = (y: number) => 5 + (4.25 - Math.abs(y)) * t31;
  const gable = (x: number) => 5 + (2.2 - Math.abs(x - 3.3)) * t31;
  const roof = (x: number, y: number) => (x >= 1.1 && x <= 5.5 && y < 0 ? Math.max(main(y), gable(x)) : main(y));

  it('finds all four faces, the gable’s two included, and does not take the gable for something on the roof', async () => {
    house('pollard', on, roof);
    const { analyseRoof } = await import('@/lib/estimator/layers');
    const out = await analyseRoof(centre, null, 'k', 'https://heliaxis.co.uk');
    if (!out.ok) throw new Error(out.why);
    dump('pollard', out);
    const r = out.roof;
    const near = (b: number, want: number) => Math.min(Math.abs(b - want), 360 - Math.abs(b - want)) <= 8;
    for (const want of [180, 0, 90, 270]) expect(r.planes.some((p) => near(p.bearing, want) && Math.abs(p.pitch - 31) <= 4)).toBe(true);
    expect(r.objects.map((o) => o.kind)).not.toContain('raised');
    expect(r.objects.map((o) => o.kind)).not.toContain('dormer');
    // In 3D the gable stands up: its ridge over the front wall (5 + 2.2 × tan 31° = 6.3 m) is well above the main slope's eaves there.
    const planes = r.planes.map((p) => ({ outer: p.outer.map(local), plane: p.plane! }));
    const h = buildHouse([{ x: -5.5, y: -4.25 }, { x: 5.5, y: -4.25 }, { x: 5.5, y: 4.25 }, { x: -5.5, y: 4.25 }], planes);
    expect(h.heightAt({ x: 3.3, y: -4 })).toBeGreaterThan(5 + 1.0);
    expect(h.heightAt({ x: -3, y: -4 })).toBeLessThan(5 + 0.5);
  });
});
