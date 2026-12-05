import { describe, expect, it, vi } from 'vitest';
import type { Grid } from '@/lib/estimator/planes';

vi.mock('server-only', () => ({}));
vi.mock('geotiff', () => ({ fromArrayBuffer: async () => null }));

type P = { x: number; y: number };
const CELL = 0.2;
const N = 240; // 48 m
const inRing = (p: P, r: P[]) => {
  let inside = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    if (r[i].y > p.y !== r[j].y > p.y && p.x < ((r[j].x - r[i].x) * (p.y - r[i].y)) / (r[j].y - r[i].y) + r[i].x) inside = !inside;
  }
  return inside;
};
const turned = (r: P[], deg: number): P[] => {
  const c = Math.cos((deg * Math.PI) / 180);
  const s = Math.sin((deg * Math.PI) / 180);
  return r.map((p) => ({ x: p.x * c - p.y * s, y: p.x * s + p.y * c }));
};
const box = (x0: number, y0: number, x1: number, y1: number): P[] => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
const areaOf = (r: P[]) => Math.abs(r.reduce((s, p, i) => s + p.x * r[(i + 1) % r.length].y - r[(i + 1) % r.length].x * p.y, 0) / 2);
/**
 * A grid of heights: `ours` is our outline (its cells are our roof), `building` says where building stands (6 m up, the ground at
 * 20 m). The roof is flat: next door's planes are not what is tested here.
 */
function scene(ours: P[], building: (p: P) => boolean) {
  const g: Grid = { n: N, cell: CELL, z: new Float32Array(N * N).fill(20), ok: new Uint8Array(N * N), flux: new Float32Array(N * N) };
  const stands = new Uint8Array(N * N);
  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) {
      const p = { x: (i - N / 2 + 0.5) * CELL, y: (N / 2 - j - 0.5) * CELL };
      const mine = inRing(p, ours);
      if (mine || building(p)) { g.z[j * N + i] = 26; stands[j * N + i] = 1; }
      if (mine) g.ok[j * N + i] = 1;
    }
  }
  return { g, stands };
}

describe('the houses joined on', () => {
  it('finds a semi’s other half, and not our own roof’s edge past our walls', async () => {
    const { joinedOn } = await import('@/lib/estimator/layers');
    const ours = box(-4, -3.5, 4, 3.5);
    // The pair's roof stands half a metre out past its walls all round: so the picture shows building in a strip round our outline.
    const roof = box(-4.5, -4, 12.5, 4);
    const { g, stands } = scene(ours, (p) => inRing(p, roof));
    const found = joinedOn(g, stands, 20, ours);
    expect(found).toHaveLength(1);
    const ring = found[0].outline;
    // Their half, east of the party wall: none of it runs back along our front, our back or our far end.
    for (const p of ring) expect(p.x).toBeGreaterThan(3.4);
    // (A footprint is traced a little inside the cells it is made of.)
    expect(Math.max(...ring.map((p) => p.x))).toBeGreaterThan(11.8);
    expect(areaOf(ring)).toBeGreaterThan(52);
    expect(areaOf(ring)).toBeLessThan(72);
  });

  it('finds nothing beside a detached house whose roof stands out past its walls', async () => {
    const { joinedOn } = await import('@/lib/estimator/layers');
    const ours = box(-5, -4, 5, 4);
    const roof = box(-5.6, -4.6, 5.6, 4.6);
    const { g, stands } = scene(ours, (p) => inRing(p, roof));
    expect(joinedOn(g, stands, 20, ours)).toHaveLength(0);
  });

  it('keeps a narrow house in a terrace', async () => {
    const { joinedOn } = await import('@/lib/estimator/layers');
    const ours = box(-2, -4, 2, 4);
    // 3.6 m houses either side of ours.
    const { g, stands } = scene(ours, (p) => inRing(p, box(-5.6, -4, 5.6, 4)));
    const found = joinedOn(g, stands, 20, ours);
    expect(found).toHaveLength(2);
    for (const nb of found) expect(areaOf(nb.outline)).toBeGreaterThan(22);
  });

  it('cuts a building that stands all round ours into the parts beside, before and behind it', async () => {
    const { joinedOn } = await import('@/lib/estimator/layers');
    const ours = box(-3, -3, 3, 3);
    const { g, stands } = scene(ours, (p) => inRing(p, box(-10, -10, 10, 10)));
    const found = joinedOn(g, stands, 20, ours);
    expect(found.length).toBeGreaterThanOrEqual(2);
    // No outline is drawn round our house.
    for (const nb of found) for (const p of [{ x: 0, y: 0 }, { x: 2, y: 2 }, { x: -2, y: -2 }]) expect(inRing(p, nb.outline)).toBe(false);
    // And between them they are still the building round us.
    expect(found.reduce((s, nb) => s + areaOf(nb.outline), 0)).toBeGreaterThan(300);
  });

  it('cuts the row off square to our walls, whichever way the house faces', async () => {
    const { joinedOn } = await import('@/lib/estimator/layers');
    for (const deg of [0, 30, 45]) {
      const ours = turned(box(-3, -4, 3, 4), deg);
      const row = turned(box(-40, -4, 40, 4), deg);
      const { g, stands } = scene(ours, (p) => inRing(p, row));
      const found = joinedOn(g, stands, 20, ours);
      expect(found).toHaveLength(2);
      for (const nb of found) {
        // In the row's own directions: along it (u) and across (v).
        const back = turned(nb.outline, -deg);
        const end = Math.max(...back.map((p) => Math.abs(p.x)));
        // 12 m past our end walls, and square: corners at both the front and the back of the row lie at the cut.
        expect(end).toBeGreaterThan(3 + 12 - 0.7);
        expect(end).toBeLessThan(3 + 12 + 0.7);
        const atEnd = back.filter((p) => Math.abs(p.x) > end - 0.7);
        expect(Math.max(...atEnd.map((p) => p.y)) - Math.min(...atEnd.map((p) => p.y))).toBeGreaterThan(6.5);
      }
    }
  });
});
