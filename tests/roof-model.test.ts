import { describe, expect, it } from 'vitest';
import { cellXY, detectFaces, packFaces, type Grid } from '@/lib/estimator/planes';
import { buildRoofModel } from '@/lib/estimator/roof-model';
import { usableAspect } from '@/lib/estimator/roof';

/** A made-up house: a 10 m × 7 m gable roof (ridge east-west, 35°), eaves 5 m above ground at 20 m, with an optional chimney and skylight. */
function house(opts: { chimney?: boolean; skylight?: boolean } = {}) {
  const n = 120;
  const cell = 0.2;
  const g: Grid = { n, cell, z: new Float32Array(n * n), ok: new Uint8Array(n * n), flux: new Float32Array(n * n).fill(1000) };
  const rgb = new Uint8Array(n * n * 3).fill(90);
  const t = Math.tan((35 * Math.PI) / 180);
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const k = j * n + i;
      const { x, y } = cellXY(g, i, j);
      if (Math.abs(x) <= 5 && Math.abs(y) <= 3.5) {
        g.ok[k] = 1;
        g.z[k] = 25 + (3.5 - Math.abs(y)) * t;
        if (opts.chimney && Math.abs(x - 2.5) <= 0.45 && Math.abs(y - 1) <= 0.45) g.z[k] += 1.4;
        if (opts.skylight && Math.abs(x + 2) <= 0.5 && Math.abs(y + 1.5) <= 0.6) rgb.fill(200, k * 3, k * 3 + 3);
      } else g.z[k] = 20;
    }
  }
  return { g, rgb };
}

describe('the roof model', () => {
  it('finds the two planes of a gable roof, its eaves and two storeys', () => {
    const { g } = house();
    const faces = detectFaces(g);
    const m = buildRoofModel(g, faces);
    expect(m.planes).toHaveLength(2);
    expect(m.planes.map((p) => p.bearing).sort((a, b) => a - b)).toEqual([0, 180]);
    for (const p of m.planes) expect(p.pitch).toBeGreaterThanOrEqual(33);
    expect(m.groundZ).toBeCloseTo(20, 0);
    expect(m.eaveM).toBeGreaterThan(4.5);
    expect(m.storeys).toBe(2);
    expect(m.objects).toHaveLength(0);
  });
  it('finds a chimney, says how tall it is, and keeps panels clear of it', () => {
    const { g } = house({ chimney: true });
    const faces = detectFaces(g);
    const m = buildRoofModel(g, faces, { clearance: 0.3 });
    const ch = m.objects.filter((o) => o.kind === 'chimney');
    expect(ch).toHaveLength(1);
    expect(ch[0].heightM).toBeGreaterThan(1);
    expect(ch[0].areaM2).toBeGreaterThan(0.5);
    const placed = packFaces(g, faces.map((f) => ({ ...f, cells: f.cells.filter((k) => !m.keepOut[k]) })), { panelW: 1.05, panelH: 1.76, clearance: 0.4, gap: 0.02 });
    for (const p of placed) expect(Math.hypot(p.x - 2.5, p.y - 1)).toBeGreaterThan(0.8);
  });
  it('finds a skylight from the picture', () => {
    const { g, rgb } = house({ skylight: true });
    const m = buildRoofModel(g, detectFaces(g), { rgb });
    expect(m.objects.map((o) => o.kind)).toContain('skylight');
  });
  it('a shallow roof facing west-north-west still counts; a steep one does not', () => {
    expect(usableAspect(286, 23)).toBe(true);
    expect(usableAspect(286, 40)).toBe(false);
    expect(usableAspect(180)).toBe(true);
    expect(usableAspect(0, 20)).toBe(false);
  });
});

describe('panel packing', () => {
  it('fills a 10 m × 4.3 m (on the slope) south face with two rows of eight upright panels at a 30 cm clearance', () => {
    const { g } = house();
    const placed = packFaces(g, detectFaces(g), { panelW: 1.05, panelH: 1.76, clearance: 0.3, gap: 0.02 });
    const south = placed.filter((p) => Math.round(p.az) === 180);
    expect(south.length).toBe(16);
    // Every panel stays 30 cm (on the roof) clear of the gable ends: its centre at least 0.3 + half a panel from x = ±5.
    for (const p of south) expect(Math.abs(p.x)).toBeLessThanOrEqual(5 - 0.3 - 1.05 / 2 + 0.11);
  });
});
