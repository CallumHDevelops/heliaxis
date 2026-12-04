import { afterEach, describe, expect, it, vi } from 'vitest';
import { toUtm } from '@/lib/estimator/utm';
import { buildHouse, pointIn, type V2 } from '@/lib/estimator/house-mesh';

vi.mock('server-only', () => ({}));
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
 * The 3D roof for many shapes of house, end to end: a made-up height map goes through the roof analysis, and the 3D roof built
 * from the planes it finds must match the true roof (within 30 cm over nearly all of the footprint), with no spikes, and with
 * walls between roofs only where the house really steps down (onto an extension, a porch, a garage).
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

function house(name: string, ring: V2[], roof: (x: number, y: number) => number) {
  const on = (x: number, y: number) => pointIn({ x, y }, ring);
  rasters.set(`${name}-dsm`, [grid((x, y) => (on(x, y) ? 20 + roof(x, y) : 20))]);
  rasters.set(`${name}-mask`, [grid((x, y) => (on(x, y) ? 1 : 0))]);
  rasters.set(`${name}-flux`, [grid((x, y) => (on(x, y) ? (y < 0 ? 1100 : 650) : 0))]);
  vi.stubGlobal('fetch', async (req: string | URL) => {
    const url = String(req);
    if (url.includes('dataLayers:get')) return new Response(JSON.stringify({ dsmUrl: `https://x/${name}-dsm`, maskUrl: `https://x/${name}-mask`, annualFluxUrl: `https://x/${name}-flux`, imageryQuality: 'HIGH' }));
    const m = url.match(/https:\/\/x\/([\w-]+)/);
    return m && rasters.has(m[1]) ? new Response(new TextEncoder().encode(m[1]).buffer as ArrayBuffer) : new Response('', { status: 404 });
  });
}

afterEach(() => vi.unstubAllGlobals());

/** Builds the 3D house from what the analysis finds, and compares it with the true roof. */
async function build(name: string, ring: V2[], roof: (x: number, y: number) => number) {
  house(name, ring, roof);
  const { analyseRoof } = await import('@/lib/estimator/layers');
  const out = await analyseRoof(centre, ring.map((p) => ({ lat: centre.lat + p.y / mLat, lng: centre.lng + p.x / mLng })), 'k', 'https://heliaxis.co.uk');
  if (!out.ok) throw new Error(out.why);
  // As the page builds it: the planes, then the low roofs the faces missed.
  const planes = [...out.roof.planes.map((p) => ({ outer: p.outer.map(local), plane: p.plane! })), ...out.roof.fillers.map((f) => ({ outer: f.outer.map(local), plane: f.plane }))];
  const h = buildHouse(ring, planes);
  // Points over the footprint, kept 0.4 m in from its walls (the height map is blurred at the edge of a roof).
  let n = 0;
  let close = 0;
  let spike = 0;
  for (let x = -15; x <= 15; x += 0.25) {
    for (let y = -15; y <= 15; y += 0.25) {
      const p = { x, y };
      if (!pointIn(p, ring)) continue;
      let edge = Infinity;
      for (let k = 0; k < ring.length; k++) {
        const a = ring[k];
        const b = ring[(k + 1) % ring.length];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / (dx * dx + dy * dy)));
        edge = Math.min(edge, Math.hypot(x - a.x - t * dx, y - a.y - t * dy));
      }
      if (edge < 0.4) continue;
      const d = h.heightAt(p) - roof(x, y);
      n++;
      if (Math.abs(d) <= 0.3) close++;
      spike = Math.max(spike, d);
    }
  }
  return { h, planes: out.roof.planes, fillers: out.roof.fillers, close: close / n, spike };
}

const t = (deg: number) => Math.tan((deg * Math.PI) / 180);
const box = (x0: number, y0: number, x1: number, y1: number): V2[] => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];

describe('the 3D roof matches the house', () => {
  it('a plain gable: two slopes, one ridge, no steps', async () => {
    const ring = box(-4.5, -3.5, 4.5, 3.5);
    const r = await build('gable', ring, (x, y) => 5 + t(35) * (3.5 - Math.abs(y)));
    expect(r.close).toBeGreaterThan(0.95);
    expect(r.spike).toBeLessThan(0.4);
    expect(r.h.steps).toHaveLength(0);
    expect(r.h.seams.filter((s) => s.kind === 'ridge')).toHaveLength(1);
    expect(r.fillers).toHaveLength(0);
  });

  it('an L-shaped hipped house: the wing runs into the main roof in a valley, all one roof', async () => {
    // Main block 10 × 7 hipped at 30 degrees; a wing 5 m wide running 5 m north from its east end, hipped at its far end. The wing's
    // east slope and the main roof's east hip are one plane.
    const ring = [{ x: -6, y: -3.5 }, { x: 4, y: -3.5 }, { x: 4, y: 8.5 }, { x: -1, y: 8.5 }, { x: -1, y: 3.5 }, { x: -6, y: 3.5 }];
    const k = t(30);
    const main = (x: number, y: number) => 5 + k * Math.min(3.5 + y, 3.5 - y, x + 6, 4 - x);
    const wing = (x: number, y: number) => Math.min(5 + k * Math.min(2.5 - Math.abs(x - 1.5), 8.5 - y), 5 + k * (3.5 + y));
    const roof = (x: number, y: number) => Math.max(y <= 3.5 ? main(x, y) : -Infinity, wing(x, y));
    const r = await build('l-hip', ring, roof);
    expect(r.close).toBeGreaterThan(0.9);
    expect(r.spike).toBeLessThan(0.5);
    expect(r.h.steps).toHaveLength(0);
    expect(r.h.seams.some((s) => s.kind === 'valley')).toBe(true);
  });

  it('a two-storey back outrigger with a lower ridge: its roof runs into the main slope, no steps', async () => {
    // Main gable 9 × 7 at 35 degrees (ridge 7.45 m); behind its west half a 4 m wide outrigger, 6 m deep, ridge 6.4 m, gable end.
    const ring = [{ x: -4.5, y: -3.5 }, { x: 4.5, y: -3.5 }, { x: 4.5, y: 3.5 }, { x: -0.5, y: 3.5 }, { x: -0.5, y: 9.5 }, { x: -4.5, y: 9.5 }];
    const k = t(35);
    const main = (y: number) => 5 + k * (3.5 - Math.abs(y));
    const out = (x: number, y: number) => Math.min(5 + k * (2 - Math.abs(x + 2.5)), 5 + k * (3.5 + y));
    const roof = (x: number, y: number) => Math.max(y <= 3.5 ? main(y) : -Infinity, x <= -0.5 ? out(x, y) : -Infinity);
    const r = await build('outrigger', ring, roof);
    expect(r.close).toBeGreaterThan(0.9);
    expect(r.spike).toBeLessThan(0.5);
    expect(r.h.steps).toHaveLength(0);
    expect(r.h.seams.filter((s) => s.kind === 'valley').length).toBeGreaterThanOrEqual(2);
  });

  it('a single-storey lean-to on the back: a straight wall up to the main roof, and each roof at its own height', async () => {
    const ring = [{ x: -4.5, y: -3.5 }, { x: 4.5, y: -3.5 }, { x: 4.5, y: 3.5 }, { x: 2, y: 3.5 }, { x: 2, y: 7.5 }, { x: -4.5, y: 7.5 }];
    const k = t(35);
    const roof = (x: number, y: number) => (y <= 3.5 ? 5 + k * (3.5 - Math.abs(y)) : 3.6 - 0.3 * (y - 3.5));
    const r = await build('lean-to', ring, roof);
    expect(r.close).toBeGreaterThan(0.9);
    expect(r.spike).toBeLessThan(0.5);
    expect(r.h.steps.length).toBeGreaterThan(0);
    // The step wall runs along the back wall of the house (y = 3.5), straight.
    for (let q = 0; q < r.h.steps.length; q += 3) expect(Math.abs(r.h.steps[q + 1] - 3.5)).toBeLessThan(0.45);
  });

  it('a pitched single-storey extension at the back, its ridge running back from the house (like 4 Pollard Close)', async () => {
    const ring = [{ x: -4.5, y: -3.5 }, { x: 4.5, y: -3.5 }, { x: 4.5, y: 3.5 }, { x: 0.5, y: 3.5 }, { x: 0.5, y: 6.5 }, { x: -4.5, y: 6.5 }];
    const k = t(35);
    const roof = (x: number, y: number) => (y <= 3.5 ? 5 + k * (3.5 - Math.abs(y)) : 2.6 + t(28) * (2.5 - Math.abs(x + 2)));
    const r = await build('ext-pitched', ring, roof);
    expect(r.close).toBeGreaterThan(0.9);
    expect(r.spike).toBeLessThan(0.5);
    expect(r.h.steps.length).toBeGreaterThan(0);
  });

  it('a flat-roofed garage on the side: a step down from the gable wall', async () => {
    const ring = [{ x: -4.5, y: -3.5 }, { x: 7.5, y: -3.5 }, { x: 7.5, y: 2.5 }, { x: 4.5, y: 2.5 }, { x: 4.5, y: 3.5 }, { x: -4.5, y: 3.5 }];
    const k = t(35);
    const roof = (x: number, y: number) => (x <= 4.5 ? 5 + k * (3.5 - Math.abs(y)) : 2.7);
    const r = await build('garage', ring, roof);
    expect(r.close).toBeGreaterThan(0.9);
    expect(r.spike).toBeLessThan(0.5);
    expect(r.h.steps.length).toBeGreaterThan(0);
    for (let q = 0; q < r.h.steps.length; q += 3) expect(Math.abs(r.h.steps[q] - 4.5)).toBeLessThan(0.45);
  });

  it('a small flat-roofed extension at the back, too small to be found as a roof face (like 4 Pollard Close): drawn low, not under the main roof', async () => {
    // Main gable 10 × 8 at 35 degrees, eaves 5 m; behind its east half a flat roof 3 m wide and 1.6 m deep at 2.8 m.
    const ring = [{ x: -5, y: -4 }, { x: 5, y: -4 }, { x: 5, y: 4 }, { x: 4.5, y: 4 }, { x: 4.5, y: 5.6 }, { x: 1.5, y: 5.6 }, { x: 1.5, y: 4 }, { x: -5, y: 4 }];
    const roof = (x: number, y: number) => (y <= 4 ? 5 + t(35) * (4 - Math.abs(y)) : 2.8);
    const r = await build('flat-ext', ring, roof);
    // The analysis does not find it as a face, so it is a low roof for the 3D only, at its own height.
    expect(r.planes.some((p) => p.pitch < 8)).toBe(false);
    expect(r.fillers).toHaveLength(1);
    const f = r.fillers[0];
    const mid = { x: 3, y: 4.8 };
    expect(Math.abs(f.plane.a * mid.x + f.plane.b * mid.y + f.plane.c - 2.8)).toBeLessThan(0.25);
    expect(Math.abs(r.h.heightAt(mid) - 2.8)).toBeLessThan(0.3);
    expect(r.close).toBeGreaterThan(0.92);
    // A wall up from it to the main roof, along the back of the house.
    expect(r.h.steps.length).toBeGreaterThan(0);
    // Without it the main roof would be drawn on over the extension, far too high.
    const planesOnly = r.planes.map((p) => ({ outer: p.outer.map(local), plane: p.plane! }));
    expect(buildHouse(ring, planesOnly).heightAt(mid)).toBeGreaterThan(2.8 + 1);
  });

  it('a hipped bungalow: four slopes down to low eaves all round, no steps', async () => {
    const ring = box(-6, -4, 6, 4);
    const r = await build('bungalow', ring, (x, y) => 2.6 + t(25) * Math.min(6 - Math.abs(x), 4 - Math.abs(y)));
    expect(r.close).toBeGreaterThan(0.93);
    expect(r.spike).toBeLessThan(0.4);
    expect(r.h.steps).toHaveLength(0);
    expect(r.h.seams.filter((s) => s.kind === 'hip')).toHaveLength(4);
    expect(r.fillers).toHaveLength(0);
  });

  it('a cross-gable at the front with a lean-to porch beside it (4 Pollard Close)', async () => {
    // 9 m × 11 m: main ridge east-west at 31 degrees, eaves 5 m over the front wall at y = -4.5; a front gable 4 m wide (x 0.5 to 4.5)
    // standing 1.2 m forward of that wall, its ridge north-south; beside it, a lean-to porch 1.2 m deep across the rest of the front.
    const ring = box(-4.5, -5.7, 4.5, 5.3);
    const k = t(31);
    const main = (y: number) => 5 + k * Math.min(y + 4.5, 5.3 - y);
    const gable = (x: number, y: number) => Math.min(5 + t(36) * (2 - Math.abs(x - 2.5)), 5 + k * (5.3 - y));
    const roof = (x: number, y: number) => {
      if (y < -4.5 && x < 0.5) return 3.4 - t(40) * (-4.5 - y);
      return Math.max(y >= -4.5 ? main(y) : -Infinity, x >= 0.5 ? gable(x, y) : -Infinity);
    };
    const r = await build('pollard-like', ring, roof);
    expect(r.close).toBeGreaterThan(0.88);
    expect(r.spike).toBeLessThan(0.6);
    // The gable is part of the main roof (valleys, no walls round it); the porch is the only step.
    expect(r.h.seams.filter((s) => s.kind === 'valley').length).toBeGreaterThanOrEqual(2);
    for (let q = 0; q < r.h.steps.length; q += 12) {
      const xs = [r.h.steps[q], r.h.steps[q + 3]];
      const ys = [r.h.steps[q + 1], r.h.steps[q + 4]];
      // Every step wall is on the porch's back or its side next to the gable.
      expect(Math.max(...ys) < -4.0 || Math.abs(xs[0] - 0.5) < 0.5).toBe(true);
    }
  });
});
