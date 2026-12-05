import { describe, expect, it } from 'vitest';
import { cellXY, detectFaces, packFaces, type Grid } from '@/lib/estimator/planes';
import { buildRoofModel, fittedPanels } from '@/lib/estimator/roof-model';
import { usableAspect } from '@/lib/estimator/roof';

/**
 * A made-up house: a 10 m × 7 m gable roof (ridge east-west, 35°), eaves 5 m above ground at 20 m, with an optional chimney and
 * skylight; gabled dormers on the south slope (their fronts 0.9 m up from the eaves unless `front` says where, each `w` wide and
 * standing `tall` clear of the slope at its front, under a 40° roof), the slope round them `lift`ed as the blur of a measurement
 * lifts it; a dormer the heights show only as a smooth bump; a long low strip along the north eaves; a long stack across the ridge;
 * our half of a shared stack on the ridge at the east party wall; a flue the same size part-way down the north slope; a stack a
 * metre square as a measurement shows it, its sides blurred out over 0.3 m either way; a low wide gablet part-way down the north
 * slope; and next door to the east either the same roof carrying on with the rest of that stack, or a house two metres taller.
 */
type Dormer = { x: number; w: number; tall: number; front?: number };
function house(opts: { chimney?: boolean; skylight?: boolean; dormers?: Dormer[]; bump?: boolean; strip?: boolean; lift?: number; stack?: boolean; half?: boolean; flue?: boolean; soft?: boolean; gablet?: boolean; next?: 'same' | 'taller' } = {}) {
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
        // The slope round a row of dormers, lifted by them in the measurement (its blur).
        if (opts.lift && y >= FRONT - 0.6 && y <= FRONT + 1.4 && Math.abs(x) <= 4.4) g.z[k] += opts.lift;
        if (opts.chimney && Math.abs(x - 2.5) <= 0.45 && Math.abs(y - 1) <= 0.45) g.z[k] += 1.4;
        // A stack across the ridge, 1.2 m by 2 m, standing 1.5 m over it under a row of pots.
        if (opts.stack && Math.abs(x - 2.6) <= 0.55 && Math.abs(y) <= 0.95) g.z[k] = 25 + 3.5 * t + 1.5 + 0.3 * ((i + j) % 2);
        // Our half of a shared stack on the party wall: 0.4 m by 0.8 m at the east end of the ridge, standing 0.9 m over it.
        if (opts.half && Math.abs(x - 4.8) <= 0.15 && Math.abs(y) <= 0.45) g.z[k] = 25 + 3.5 * t + 0.9;
        // A flue the same size part-way down the north slope, standing 0.9 m clear of it.
        if (opts.flue && Math.abs(x + 2.4) <= 0.15 && Math.abs(y - 1.8) <= 0.45) g.z[k] += 0.9;
        // A stack a metre square at (-2.5, 1.1), its level top 1.5 m over the roof under its middle, as a measurement shows it:
        // all of its height within 0.2 m of its sides, half of it at them, none 0.3 m outside them.
        if (opts.soft) {
          const d = Math.max(Math.abs(x + 2.5), Math.abs(y - 1.1));
          const top = 25 + (3.5 - 1.1) * t + 1.5;
          g.z[k] += (top - g.z[k]) * Math.min(1, Math.max(0, 0.5 - (d - 0.5) / 0.6));
        }
        // A gablet over a window: 1.4 m by 1.2 m part-way down the north slope, standing 0.8 m clear of it.
        if (opts.gablet && Math.abs(x + 2.5) <= 0.7 && Math.abs(y - 1.7) <= 0.6) g.z[k] += 0.8;
        for (const d of opts.dormers ?? []) {
          const front = d.front ?? FRONT;
          if (y >= front && y < 0 && Math.abs(x - d.x) <= d.w / 2) g.z[k] = Math.max(g.z[k], 25 + (3.5 + front) * t + d.tall - Math.abs(x - d.x) * Math.tan((40 * Math.PI) / 180));
        }
        if (opts.bump && Math.abs(x) <= 0.9 && y >= FRONT && y <= FRONT + 1.6) g.z[k] += 1.5 * (1 - (x / 0.9) ** 2) * ((FRONT + 1.6 - y) / 1.6);
        if (opts.strip && Math.abs(x) <= 2 && y >= 2.9) g.z[k] += 0.9;
        if (opts.skylight && Math.abs(x + 2) <= 0.5 && Math.abs(y + 1.5) <= 0.6) rgb.fill(200, k * 3, k * 3 + 3);
      } else {
        g.z[k] = 20;
        // Next door to the east (not our roof): the same roof carrying on, or a house two metres taller...
        if (opts.next && x > 5 && Math.abs(y) <= 3.5) g.z[k] = 25 + (3.5 - Math.abs(y)) * t + (opts.next === 'taller' ? 2 : 0);
        // ...and the rest of the shared stack, on their side of the party wall.
        if (opts.next === 'same' && x > 5 && x <= 5.9 && Math.abs(y) <= 0.45) g.z[k] = 25 + 3.5 * t + 0.9;
      }
    }
  }
  return { g, rgb };
}

/** Where the dormers' fronts stand on the south slope. */
const FRONT = -2.6;
/** Makes the picture dark (a shadow, or panels) wherever `where` says: x east and y north of the middle of the house, in metres. */
function darken(g: Grid, rgb: Uint8Array, where: (x: number, y: number) => boolean) {
  for (let j = 0; j < g.n; j++) for (let i = 0; i < g.n; i++) {
    const { x, y } = cellXY(g, i, j);
    if (where(x, y)) rgb.fill(30, (j * g.n + i) * 3, (j * g.n + i) * 3 + 3);
  }
}
const three: Dormer[] = [{ x: -3, w: 1.8, tall: 1.4 }, { x: 0, w: 1.8, tall: 1.4 }, { x: 3, w: 1.8, tall: 1.4 }];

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
  it('draws a chimney as wide and as tall as the stack is, not as the blur of the heights makes it', () => {
    const { g } = house({ soft: true });
    const faces = detectFaces(g);
    const m = buildRoofModel(g, faces, { clearance: 0.3 });
    const ch = m.objects.filter((o) => o.kind === 'chimney');
    expect(ch).toHaveLength(1);
    // What stands clear of the roof is 1.4 m each way...
    expect(ch[0].areaM2).toBeGreaterThan(1.7);
    // ...the stack drawn is the metre square it is, where it is...
    const xs = ch[0].outline.map((p) => p.x);
    const ys = ch[0].outline.map((p) => p.y);
    expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(1, 1);
    expect(Math.max(...ys) - Math.min(...ys)).toBeCloseTo(1, 1);
    expect((Math.max(...xs) + Math.min(...xs)) / 2).toBeCloseTo(-2.5, 1);
    expect((Math.max(...ys) + Math.min(...ys)) / 2).toBeCloseTo(1.1, 1);
    // ...as tall as it stands over the roof under its middle, not over the slope at its downhill side...
    expect(ch[0].heightM).toBeCloseTo(1.5, 1);
    // ...and the panels keep clear of all of it.
    const { i, j } = { i: Math.floor((-2.5 + 0.6) / g.cell + g.n / 2), j: Math.floor(g.n / 2 - 1.1 / g.cell) };
    expect(m.keepOut[j * g.n + i]).toBe(1);
  });
  it('does not take a low, wide gablet part-way down a slope for a chimney', () => {
    const { g } = house({ gablet: true });
    const m = buildRoofModel(g, detectFaces(g), { clearance: 0.3 });
    expect(m.objects.filter((o) => o.kind === 'chimney')).toHaveLength(0);
    const up = m.objects.filter((o) => o.kind === 'raised');
    expect(up).toHaveLength(1);
    // The panels keep clear of it all the same.
    const { i, j } = { i: Math.floor(-2.5 / g.cell + g.n / 2), j: Math.floor(g.n / 2 - 1.7 / g.cell) };
    expect(m.keepOut[j * g.n + i]).toBe(1);
  });
  it('finds gabled dormers part-way up a slope as dormers, not as planes of the roof', () => {
    const { g } = house({ dormers: three });
    const faces = detectFaces(g);
    // Sharp heights: each half of each dormer's own roof is found as a face...
    expect(faces.length).toBeGreaterThan(2);
    const m = buildRoofModel(g, faces, { clearance: 0.3 });
    // ...but the roof has only its two planes, and three dormers on it, pitched, in a row, built alike.
    expect(m.planes).toHaveLength(2);
    const ds = m.objects.filter((o) => o.kind === 'dormer');
    expect(ds).toHaveLength(3);
    expect(m.objects.filter((o) => o.kind === 'chimney')).toHaveLength(0);
    const size = (o: (typeof ds)[number]) => {
      const xs = o.outline.map((p) => p.x);
      const ys = o.outline.map((p) => p.y);
      return { x: (Math.min(...xs) + Math.max(...xs)) / 2, w: Math.max(...xs) - Math.min(...xs), front: Math.min(...ys), back: Math.max(...ys) };
    };
    for (const [i, o] of ds.sort((a, b) => size(a).x - size(b).x).entries()) {
      expect(o.top).toBe('pitched');
      expect(o.plane).toBe(m.planes.find((p) => p.bearing === 180)!.id);
      expect(o.heightM).toBeGreaterThanOrEqual(1.1);
      expect(o.heightM).toBeLessThanOrEqual(1.5);
      const s = size(o);
      expect(s.x).toBeCloseTo(three[i].x, 0);
      expect(Math.abs(s.w - 1.8)).toBeLessThanOrEqual(0.25);
      expect(Math.abs(s.front - FRONT)).toBeLessThanOrEqual(0.15);
      expect(s.w).toBeCloseTo(size(ds[0]).w, 9);
      expect(o.heightM).toBe(ds[0].heightM);
    }
    // Panels keep off each dormer, and off its roof where it runs back into the slope (higher than the heights show it standing
    // clear), but the plane is not cut round that part.
    for (const o of ds) {
      expect(o.hidden?.length ?? 0).toBeGreaterThan(0);
      for (const k of o.hidden!) expect(m.keepOut[k]).toBe(1);
    }
    const placed = packFaces(g, faces.map((f) => ({ ...f, cells: f.cells.filter((k) => !m.keepOut[k]) })), { panelW: 1.05, panelH: 1.76, clearance: 0.3, gap: 0.02 });
    for (const p of placed) for (const d of three) expect(Math.abs(p.x - d.x) < 0.9 + 0.3 && p.y > FRONT - 0.3 && p.y < -0.6).toBe(false);
  });
  it('takes the strip of slope round a row of dormers, lifted by them in the heights, as part of that slope', () => {
    const { g } = house({ dormers: three, lift: 0.2 });
    const faces = detectFaces(g);
    const south = () => faces.filter((f) => Math.abs(f.bearing - 180) <= 10 && Math.abs(f.pitch - 35) <= 3 && f.areaM2 > 5);
    // The heights round the dormers stand 20 cm proud of the slope, and come out as a face of their own...
    expect(south().length).toBeGreaterThan(1);
    const m = buildRoofModel(g, faces, { clearance: 0.3 });
    // ...but it is all one slope, with no step up onto the strip: two planes, the dormers on the south one, and the faces say so too.
    expect(m.planes).toHaveLength(2);
    expect(south()).toHaveLength(1);
    const s = m.planes.find((p) => p.bearing === 180)!;
    expect(s.areaM2).toBeGreaterThan(30);
    const ds = m.objects.filter((o) => o.kind === 'dormer');
    expect(ds).toHaveLength(3);
    for (const o of ds) {
      expect(o.top).toBe('pitched');
      expect(o.plane).toBe(s.id);
      expect(o.hidden?.length ?? 0).toBeGreaterThan(0);
      for (const k of o.hidden!) expect(m.keepOut[k]).toBe(1);
    }
  });
  it('finds a dormer whose front stands over the wall, breaking the eaves, as a dormer too', () => {
    const { g } = house({ dormers: [{ x: 0, w: 1.8, tall: 1.4, front: -3.5 }] });
    const m = buildRoofModel(g, detectFaces(g));
    const ds = m.objects.filter((o) => o.kind === 'dormer');
    expect(ds).toHaveLength(1);
    expect(ds[0].top).toBe('pitched');
    expect(m.planes).toHaveLength(2);
  });
  it('finds a dormer the heights show only as a bump (no faces of its own) as a dormer too', () => {
    const { g } = house({ bump: true });
    const m = buildRoofModel(g, detectFaces(g));
    const ds = m.objects.filter((o) => o.kind === 'dormer');
    expect(ds).toHaveLength(1);
    expect(ds[0].top).toBe('pitched');
    expect(m.planes).toHaveLength(2);
  });
  it('takes a long stack across the ridge (a party wall’s, with its row of pots) as a chimney, not a dormer', () => {
    const { g } = house({ stack: true });
    const m = buildRoofModel(g, detectFaces(g));
    // Too long for a stack found on a slope, and big enough for a small dormer; but it stands a metre and more over the ridge of
    // the slope it is on, and no dormer does.
    expect(m.objects.filter((o) => o.kind === 'dormer')).toHaveLength(0);
    const ch = m.objects.filter((o) => o.kind === 'chimney');
    expect(ch).toHaveLength(1);
    expect(ch[0].areaM2).toBeGreaterThan(2);
    expect(ch[0].heightM).toBeGreaterThan(1.5);
    expect(m.planes).toHaveLength(2);
  });
  it('takes something small standing over the ridge as a chimney (our half of a shared stack), and the same thing down the slope as a vent', () => {
    const { g } = house({ half: true, flue: true });
    const m = buildRoofModel(g, detectFaces(g));
    // Both are under the size a stack is told by; only one stands over the top of the roof.
    const ch = m.objects.filter((o) => o.kind === 'chimney');
    expect(ch).toHaveLength(1);
    expect(ch[0].areaM2).toBeLessThan(0.35);
    expect(ch[0].outline.every((p) => p.x > 4.4 && Math.abs(p.y) < 0.7)).toBe(true);
    const vents = m.objects.filter((o) => o.kind === 'vent');
    expect(vents).toHaveLength(1);
    expect(vents[0].outline.every((p) => p.x < -2 && p.y > 1)).toBe(true);
    expect(m.planes).toHaveLength(2);
  });
  it('still takes it as a chimney with the rest of the stack next door, but not where what stands that high is a taller house', () => {
    const terrace = house({ half: true, next: 'same' });
    const shared = buildRoofModel(terrace.g, detectFaces(terrace.g)).objects.filter((o) => o.kind === 'chimney');
    expect(shared).toHaveLength(1);
    expect(shared[0].outline.every((p) => p.x > 4.4 && Math.abs(p.y) < 0.7)).toBe(true);
    // The same heights on our side, by the wall of a taller house: the foot of that wall, not a stack.
    const by = house({ half: true, next: 'taller' });
    expect(buildRoofModel(by.g, detectFaces(by.g)).objects.filter((o) => o.kind === 'chimney')).toHaveLength(0);
  });
  it('takes something long and low along the eaves as part of the roof, not a chimney', () => {
    const { g } = house({ strip: true });
    const m = buildRoofModel(g, detectFaces(g));
    expect(m.objects.filter((o) => o.kind === 'chimney')).toHaveLength(0);
    expect(m.objects.map((o) => o.kind)).toContain('raised');
  });
  it('finds a skylight from the picture', () => {
    const { g, rgb } = house({ skylight: true });
    const m = buildRoofModel(g, detectFaces(g), { rgb });
    expect(m.objects.map((o) => o.kind)).toContain('skylight');
  });
  it('finds panels already fitted from the picture: a dark rectangle square to the roof, clear of its edges', () => {
    const { g, rgb } = house();
    darken(g, rgb, (x, y) => x >= -3 && x <= 1 && y >= -2.9 && y <= -1);
    const m = buildRoofModel(g, detectFaces(g), { rgb });
    const fitted = m.objects.filter((o) => o.kind === 'panels');
    expect(fitted).toHaveLength(1);
    expect(fitted[0].areaM2).toBeGreaterThan(7);
    expect(fitted[0].areaM2).toBeLessThan(9);
    // New panels keep off them.
    const at = (x: number, y: number) => Math.floor(g.n / 2 - y / g.cell) * g.n + Math.floor(x / g.cell + g.n / 2);
    expect(m.keepOut[at(-1, -2)]).toBe(1);
    expect(m.keepOut[at(3.5, -2)]).toBe(0);
  });
  it('does not take the shadow of a tree across a corner of the roof for panels', () => {
    const { g, rgb } = house();
    // The shadow lies across the south-east corner and on over the ground beyond it; its edge runs slantwise up the roof.
    darken(g, rgb, (x, y) => x >= 1.5 && x <= 8 && y >= -6.5 && y + 3.5 <= (x - 1.5) * (3 / 3.5));
    const m = buildRoofModel(g, detectFaces(g), { rgb });
    expect(m.objects.filter((o) => o.kind === 'panels')).toHaveLength(0);
  });
  it('nor the shadow of the house next door, though it lies square on the roof: it runs on past the roof’s edge', () => {
    const { g, rgb } = house();
    darken(g, rgb, (x, y) => x >= 3 && x <= 8 && y >= -6.5 && y <= -0.3);
    const m = buildRoofModel(g, detectFaces(g), { rgb });
    expect(m.objects.filter((o) => o.kind === 'panels')).toHaveLength(0);
    // The same dark rectangle with the ground round the house in the sun is panels fitted up to the roof’s edge.
    const lit = house();
    darken(lit.g, lit.rgb, (x, y) => x >= 3 && x <= 5 && y >= -3.5 && y <= -0.3);
    expect(buildRoofModel(lit.g, detectFaces(lit.g), { rgb: lit.rgb }).objects.filter((o) => o.kind === 'panels')).toHaveLength(1);
  });
  it('nor a line of shadow along the edge of a roof: nothing that narrow is a panel', () => {
    const { g, rgb } = house();
    darken(g, rgb, (x, y) => Math.abs(x - 4.6) <= 0.3 && y >= -3.5 && y <= -0.2);
    const m = buildRoofModel(g, detectFaces(g), { rgb });
    expect(m.objects.filter((o) => o.kind === 'panels')).toHaveLength(0);
  });
  it('tells panels from the three shadows the test houses showed', () => {
    // Four upright panels in a row, and one row of three laid lengthways on a steep roof.
    expect(fittedPanels({ areaM2: 6.3, along: 4.6, deep: 1.6, pitch: 35, past: 0 })).toBe(true);
    expect(fittedPanels({ areaM2: 3.8, along: 5.3, deep: 0.85, pitch: 45, past: 0 })).toBe(true);
    // A line of shadow down a verge, the shadow of the main roof on a back addition, and a tree’s across a corner.
    expect(fittedPanels({ areaM2: 1.56, along: 0.53, deep: 7.2, pitch: 38, past: 0.49 })).toBe(false);
    expect(fittedPanels({ areaM2: 4.52, along: 3.26, deep: 2.39, pitch: 2, past: 0.3 })).toBe(false);
    expect(fittedPanels({ areaM2: 9.92, along: 4.71, deep: 3.56, pitch: 32, past: 0.31 })).toBe(false);
    // Each test alone is enough: too small, too narrow, too ragged, or running off the roof.
    expect(fittedPanels({ areaM2: 1.2, along: 1.2, deep: 1, pitch: 0, past: 0 })).toBe(false);
    expect(fittedPanels({ areaM2: 1.6, along: 0.6, deep: 2.7, pitch: 0, past: 0 })).toBe(false);
    expect(fittedPanels({ areaM2: 5, along: 4, deep: 2.5, pitch: 30, past: 0 })).toBe(false);
    expect(fittedPanels({ areaM2: 6.3, along: 4.6, deep: 1.6, pitch: 35, past: 0.25 })).toBe(false);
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
