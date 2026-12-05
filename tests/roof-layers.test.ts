import { afterEach, describe, expect, it, vi } from 'vitest';
import { toUtm } from '@/lib/estimator/utm';

vi.mock('server-only', () => ({}));
// Google's layers stand in as small in-memory rasters: the analysis reads them through geotiff's fromArrayBuffer, faked here.
const rasters = new Map<string, Float32Array>();
vi.mock('geotiff', () => ({
  fromArrayBuffer: async (ab: ArrayBuffer) => {
    const name = new TextDecoder().decode(ab);
    const data = rasters.get(name)!;
    return {
      getImage: async () => ({
        getGeoKeys: () => ({ ProjectedCSTypeGeoKey: 32600 + zone }),
        getOrigin: () => [e0, n0, 0],
        getResolution: () => [PX, -PX, 0],
        getWidth: () => SIDE,
        getHeight: () => SIDE,
        readRasters: async () => [data],
      }),
    };
  },
}));

/**
 * The whole roof analysis, end to end, on a made-up house: Google's data layers are faked as GeoTIFFs in UTM (a 10 m × 7 m gable roof,
 * ridge east-west, 35 degrees, eaves 5 m up, with a chimney), so any slip in the analysis shows here and not on a preview.
 */
const centre = { lat: 51.585, lng: -2.72 };
const zone = 30;
const PX = 0.25;
const SIDE = 240; // 60 m
const t = Math.tan((35 * Math.PI) / 180);
const u = toUtm(centre.lat, centre.lng, zone);
const e0 = u.e - (SIDE * PX) / 2;
const n0 = u.n + (SIDE * PX) / 2;

function layer(name: string, f: (x: number, y: number) => number) {
  const v = new Float32Array(SIDE * SIDE);
  for (let r = 0; r < SIDE; r++) for (let c = 0; c < SIDE; c++) v[r * SIDE + c] = f(e0 + (c + 0.5) * PX - u.e, n0 - (r + 0.5) * PX - u.n);
  rasters.set(name, v);
  return new TextEncoder().encode(name).buffer as ArrayBuffer;
}
const onHouse = (x: number, y: number) => Math.abs(x) <= 5 && Math.abs(y) <= 3.5;
const dsm = layer('dsm', (x, y) => (onHouse(x, y) ? 25 + (3.5 - Math.abs(y)) * t + (Math.abs(x - 2.5) <= 0.45 && Math.abs(y - 1) <= 0.45 ? 1.4 : 0) : 20));
const mask = layer('mask', (x, y) => (onHouse(x, y) ? 1 : 0));
const flux = layer('flux', (x, y) => (onHouse(x, y) ? (y < 0 ? 1100 : 600) : 0));

afterEach(() => vi.unstubAllGlobals());

describe('analyseRoof end to end', () => {
  it('reads the layers, finds both planes and the chimney, the storeys, and panels on the sunny side', async () => {
    vi.stubGlobal('fetch', async (req: string | URL) => {
      const url = String(req);
      if (url.includes('dataLayers:get')) return new Response(JSON.stringify({ dsmUrl: 'https://x/dsm', maskUrl: 'https://x/mask', annualFluxUrl: 'https://x/flux', imageryQuality: 'HIGH' }));
      const buf = url.includes('/dsm') ? dsm : url.includes('/mask') ? mask : url.includes('/flux') ? flux : null;
      return buf ? new Response(buf) : new Response('', { status: 404 });
    });
    const { analyseRoof } = await import('@/lib/estimator/layers');
    const out = await analyseRoof(centre, null, 'k', 'https://heliaxis.co.uk');
    if (!out.ok) throw new Error(out.why);
    const roof = out.roof;
    expect(roof.planes.length).toBe(2);
    expect(roof.planes[0].bearing).toBe(180);
    expect(roof.planes[0].panels).toBeGreaterThan(4);
    expect(roof.planes[0].plane).toBeDefined();
    expect(roof.objects.map((o) => o.kind)).toContain('chimney');
    expect(roof.storeys).toBe(2);
    expect(roof.panels.length).toBe(roof.planes.reduce((a, p) => a + p.panels, 0));
  });
});

describe('analyseRoof with the admin’s own panel', () => {
  it('a bigger panel fits fewer on the same roof, and the map says its size', async () => {
    vi.stubGlobal('fetch', async (req: string | URL) => {
      const url = String(req);
      if (url.includes('dataLayers:get')) return new Response(JSON.stringify({ dsmUrl: 'https://x/dsm', maskUrl: 'https://x/mask', annualFluxUrl: 'https://x/flux', imageryQuality: 'HIGH' }));
      const buf = url.includes('/dsm') ? dsm : url.includes('/mask') ? mask : url.includes('/flux') ? flux : null;
      return buf ? new Response(buf) : new Response('', { status: 404 });
    });
    const { analyseRoof } = await import('@/lib/estimator/layers');
    const small = await analyseRoof(centre, null, 'k', 'https://heliaxis.co.uk');
    const big = await analyseRoof(centre, null, 'k', 'https://heliaxis.co.uk', { panel: { w: 1.3, h: 2.4 } });
    if (!small.ok || !big.ok) throw new Error('analysis failed');
    expect(big.roof.panels.length).toBeLessThan(small.roof.panels.length);
    expect([big.roof.panelW, big.roof.panelH]).toEqual([1.3, 2.4]);
  });
});

describe('analyseRoof on a semi', () => {
  it('finds the other half as a neighbour, with its roof, and keeps our panels on our half', async () => {
    vi.stubGlobal('fetch', async (req: string | URL) => {
      const url = String(req);
      if (url.includes('dataLayers:get')) return new Response(JSON.stringify({ dsmUrl: 'https://x/dsm', maskUrl: 'https://x/mask', annualFluxUrl: 'https://x/flux', imageryQuality: 'HIGH' }));
      const buf = url.includes('/dsm') ? dsm : url.includes('/mask') ? mask : url.includes('/flux') ? flux : null;
      return buf ? new Response(buf) : new Response('', { status: 404 });
    });
    const { analyseRoof } = await import('@/lib/estimator/layers');
    // Our half: the west 5 m of the 10 m building (x from -5 to 0), as an outline in latitude and longitude.
    const mLat = 111320;
    const mLng = 111320 * Math.cos((centre.lat * Math.PI) / 180);
    const ll = (x: number, y: number) => ({ lat: centre.lat + y / mLat, lng: centre.lng + x / mLng });
    const outline = [ll(-5, -3.5), ll(0, -3.5), ll(0, 3.5), ll(-5, 3.5)];
    const out = await analyseRoof(centre, outline, 'k', 'https://heliaxis.co.uk');
    if (!out.ok) throw new Error(out.why);
    expect(out.roof.neighbours).toHaveLength(1);
    expect(out.roof.neighbours[0].planes.length).toBeGreaterThanOrEqual(1);
    for (const p of out.roof.panels) expect((p.lng - centre.lng) * mLng).toBeLessThan(0.1);
  });
  it('with the outline round the whole pair, the Land Registry plot splits it: our half, next door as a neighbour, a party wall', async () => {
    vi.stubGlobal('fetch', async (req: string | URL) => {
      const url = String(req);
      if (url.includes('dataLayers:get')) return new Response(JSON.stringify({ dsmUrl: 'https://x/dsm', maskUrl: 'https://x/mask', annualFluxUrl: 'https://x/flux', imageryQuality: 'HIGH' }));
      const buf = url.includes('/dsm') ? dsm : url.includes('/mask') ? mask : url.includes('/flux') ? flux : null;
      return buf ? new Response(buf) : new Response('', { status: 404 });
    });
    const { analyseRoof } = await import('@/lib/estimator/layers');
    const mLat = 111320;
    const mLng = 111320 * Math.cos((centre.lat * Math.PI) / 180);
    const ll = (x: number, y: number) => ({ lat: centre.lat + y / mLat, lng: centre.lng + x / mLng });
    // The building outline is the whole pair; our plot is the west half and its garden.
    const pair = [ll(-5, -3.5), ll(5, -3.5), ll(5, 3.5), ll(-5, 3.5)];
    const plot = [ll(-12, -15), ll(0, -15), ll(0, 15), ll(-12, 15), ll(-12, -15)];
    const out = await analyseRoof(centre, pair, 'k', 'https://heliaxis.co.uk', { plot });
    if (!out.ok) throw new Error(out.why);
    expect(out.roof.plot?.length).toBe(5);
    expect(out.roof.neighbours).toHaveLength(1);
    // Panels stay on our half, the party wall's gap from the middle.
    expect(out.roof.panels.length).toBeGreaterThan(0);
    for (const p of out.roof.panels) expect((p.lng - centre.lng) * mLng).toBeLessThan(0);
  });
});

describe('ground the mask takes in', () => {
  it('is no house joined on, and no party wall for the panels to keep clear of', async () => {
    // Google's mask spills 4 m over the garden at the east end of the house, where the heights are the ground's.
    const wide = layer('mask-wide', (x, y) => (onHouse(x, y) || (x > 5 && x <= 9 && Math.abs(y) <= 3.5) ? 1 : 0));
    const serve = (maskBuf: ArrayBuffer) => async (req: string | URL) => {
      const url = String(req);
      if (url.includes('dataLayers:get')) return new Response(JSON.stringify({ dsmUrl: 'https://x/dsm', maskUrl: 'https://x/mask', annualFluxUrl: 'https://x/flux', imageryQuality: 'HIGH' }));
      const buf = url.includes('/dsm') ? dsm : url.includes('/mask') ? maskBuf : url.includes('/flux') ? flux : null;
      return buf ? new Response(buf) : new Response('', { status: 404 });
    };
    const { analyseRoof } = await import('@/lib/estimator/layers');
    const mLat = 111320;
    const mLng = 111320 * Math.cos((centre.lat * Math.PI) / 180);
    const ll = (x: number, y: number) => ({ lat: centre.lat + y / mLat, lng: centre.lng + x / mLng });
    const outline = [ll(-5, -3.5), ll(5, -3.5), ll(5, 3.5), ll(-5, 3.5)];
    vi.stubGlobal('fetch', serve(mask));
    const plain = await analyseRoof(centre, outline, 'k', 'https://heliaxis.co.uk');
    vi.stubGlobal('fetch', serve(wide));
    const out = await analyseRoof(centre, outline, 'k', 'https://heliaxis.co.uk');
    if (!out.ok || !plain.ok) throw new Error('analysis failed');
    expect(out.roof.neighbours).toHaveLength(0);
    expect(out.roof.panels.length).toBe(plain.roof.panels.length);
    expect(out.roof.panels.length).toBeGreaterThan(4);
  });
});

describe('lining the map up with the picture', () => {
  it('slides a semi’s outline 4 m back onto the building when the map and picture disagree', async () => {
    vi.stubGlobal('fetch', async (req: string | URL) => {
      const url = String(req);
      if (url.includes('dataLayers:get')) return new Response(JSON.stringify({ dsmUrl: 'https://x/dsm', maskUrl: 'https://x/mask', annualFluxUrl: 'https://x/flux', imageryQuality: 'HIGH' }));
      const buf = url.includes('/dsm') ? dsm : url.includes('/mask') ? mask : url.includes('/flux') ? flux : null;
      return buf ? new Response(buf) : new Response('', { status: 404 });
    });
    const { analyseRoof } = await import('@/lib/estimator/layers');
    const mLat = 111320;
    const mLng = 111320 * Math.cos((centre.lat * Math.PI) / 180);
    // The map has the pair 4 m further east than the picture does.
    const ll = (x: number, y: number) => ({ lat: centre.lat + y / mLat, lng: centre.lng + (x + 4) / mLng });
    const ours = [ll(-5, -3.5), ll(0, -3.5), ll(0, 3.5), ll(-5, 3.5)];
    const theirs = [ll(0, -3.5), ll(5, -3.5), ll(5, 3.5), ll(0, 3.5)];
    const out = await analyseRoof(centre, ours, 'k', 'https://heliaxis.co.uk', { block: [ours, theirs] });
    if (!out.ok) throw new Error(out.why);
    expect(out.roof.shift?.x).toBeCloseTo(-4, 0);
    // Our panels end up on our half of the picture (west of the middle).
    for (const p of out.roof.panels) expect((p.lng - centre.lng) * mLng).toBeLessThan(0.1);
  });
});

describe('party walls', () => {
  it('keeps the panels on a mid-terrace the set gap from each party wall', async () => {
    vi.stubGlobal('fetch', async (req: string | URL) => {
      const url = String(req);
      if (url.includes('dataLayers:get')) return new Response(JSON.stringify({ dsmUrl: 'https://x/dsm', maskUrl: 'https://x/mask', annualFluxUrl: 'https://x/flux', imageryQuality: 'HIGH' }));
      const buf = url.includes('/dsm') ? dsm : url.includes('/mask') ? mask : url.includes('/flux') ? flux : null;
      return buf ? new Response(buf) : new Response('', { status: 404 });
    });
    const { analyseRoof } = await import('@/lib/estimator/layers');
    const mLat = 111320;
    const mLng = 111320 * Math.cos((centre.lat * Math.PI) / 180);
    const ll = (x: number, y: number) => ({ lat: centre.lat + y / mLat, lng: centre.lng + x / mLng });
    // The middle house of three: 6.86 m between its party walls, with next door both sides.
    const W = 3.43;
    const outline = [ll(-W, -3.5), ll(W, -3.5), ll(W, 3.5), ll(-W, 3.5)];
    const out = await analyseRoof(centre, outline, 'k', 'https://heliaxis.co.uk', { partyGap: 0.5 });
    if (!out.ok) throw new Error(out.why);
    expect(out.roof.panels.length).toBeGreaterThan(0);
    // Every panel's side edge (half its width across the slope, upright or on its side) is at least 0.5 m inside the party walls.
    for (const p of out.roof.panels) {
      const half = (p.o === 'p' ? 1.05 : 1.76) / 2;
      expect(Math.abs((p.lng - centre.lng) * mLng) + half).toBeLessThanOrEqual(W - 0.5 + 0.01);
    }
    // A bigger gap never fits more.
    const wide = await analyseRoof(centre, outline, 'k', 'https://heliaxis.co.uk', { partyGap: 1.2 });
    if (!wide.ok) throw new Error(wide.why);
    expect(wide.roof.panels.length).toBeLessThan(out.roof.panels.length);
  });
});

describe('faces square to the walls', () => {
  it('turns a face measured 3 degrees off the wall to look straight off it, keeping its pitch and middle height', async () => {
    const { squareToWalls } = await import('@/lib/estimator/layers');
    // A wall running 20 degrees north of east: its face looks 160 degrees (south-south-east).
    const th = (20 * Math.PI) / 180;
    const ring = [{ x: 0, y: 0 }, { x: 8 * Math.cos(th), y: 8 * Math.sin(th) }, { x: 8 * Math.cos(th) - 6 * Math.sin(th), y: 8 * Math.sin(th) + 6 * Math.cos(th) }, { x: -6 * Math.sin(th), y: 6 * Math.cos(th) }];
    const g = Math.tan((36 * Math.PI) / 180);
    const b0 = (157 * Math.PI) / 180;
    const face = { cells: [0], plane: { a: -g * Math.sin(b0), b: -g * Math.cos(b0), c: 5 }, bearing: 157, pitch: 36 };
    squareToWalls([face], ring, () => ({ x: 2, y: 3 }));
    expect(face.bearing).toBeCloseTo(160, 6);
    expect(Math.hypot(face.plane.a, face.plane.b)).toBeCloseTo(g, 6);
    expect(face.plane.a * 2 + face.plane.b * 3 + face.plane.c).toBeCloseTo(-g * Math.sin(b0) * 2 - g * Math.cos(b0) * 3 + 5, 6);
  });
});
