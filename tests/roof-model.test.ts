import { describe, expect, it } from 'vitest';
import { cellXY, detectFaces, packFaces, type Grid } from '@/lib/estimator/planes';
import { buildRoofModel, fittedPanels, roofWindow } from '@/lib/estimator/roof-model';
import { usableAspect } from '@/lib/estimator/roof';

/**
 * A made-up house: a 10 m × 7 m gable roof (ridge east-west, 35°), eaves 5 m above ground at 20 m, with an optional chimney and
 * skylight; gabled dormers on the south slope (their fronts 0.9 m up from the eaves unless `front` says where, each `w` wide and
 * standing `tall` clear of the slope at its front, under a 40° roof), the slope round them `lift`ed as the blur of a measurement
 * lifts it; a dormer the heights show only as a smooth bump; a long low strip along the north eaves; a long stack across the ridge;
 * our half of a shared stack on the ridge at the east party wall; a flue the same size part-way down the north slope; a stack a
 * metre square as a measurement shows it, its sides blurred out over 0.3 m either way; a low wide gablet part-way down the north
 * slope; and next door to the east either the same roof carrying on with the rest of that stack, or a house two metres taller.
 * And stacks as the test houses showed them: one `beside` the ridge, its top as high as the other slope carried on over it; one
 * on a `parapet` along the east gable; a `tall` one, the heights smeared down one side of it; a `broad` one on the ridge and one
 * low on the south slope by the `eaves`, both blurred at the foot; a narrow one `across` the ridge; and a `block` with a level top
 * on the south slope, which may be no stack at all. And what is no stack: a metre of the ridge under a rounded `cap`, a parapet
 * with only a finial on it, and the `coping` of a wall running down the slope.
 */
type Dormer = { x: number; w: number; tall: number; front?: number };
type Block = { x0: number; x1: number; y0: number; y1: number; clear: number };
function house(opts: { chimney?: boolean; skylight?: boolean; dormers?: Dormer[]; bump?: boolean; strip?: boolean; lift?: number; stack?: boolean; half?: boolean; flue?: boolean; soft?: boolean; gablet?: boolean; next?: 'same' | 'taller'; beside?: boolean; cap?: boolean; parapet?: 'stack' | 'finial'; coping?: boolean; tall?: boolean; broad?: boolean; eaves?: boolean; across?: { over: number; from: number; to: number }; block?: Block; low?: 'alone' | 'swell' } = {}) {
  const n = 120;
  const cell = 0.2;
  const g: Grid = { n, cell, z: new Float32Array(n * n), ok: new Uint8Array(n * n), flux: new Float32Array(n * n).fill(1000) };
  const rgb = new Uint8Array(n * n * 3).fill(90);
  const t = Math.tan((35 * Math.PI) / 180);
  // How much of the height of a stack `w` m square a measurement shows `d` m from its middle: all of it within 0.2 m of its sides,
  // half of it at them, none 0.3 m outside them.
  const shown = (d: number, w: number) => Math.min(1, Math.max(0, 0.5 - (d - w / 2) / 0.6));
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
        // A stack a metre square at (-2.5, 1.1), its level top 1.5 m over the roof under its middle, as a measurement shows it.
        if (opts.soft) g.z[k] += (25 + (3.5 - 1.1) * t + 1.5 - g.z[k]) * shown(Math.max(Math.abs(x + 2.5), Math.abs(y - 1.1)), 1);
        // A stack 1 m by 0.8 m on the south slope right beside the ridge, its top just as high as the north slope carried on over it.
        if (opts.beside && Math.abs(x - 1.5) <= 0.5 && y < 0 && y >= -0.8) g.z[k] = 25 + (3.5 - y) * t;
        // A metre of the ridge under a rounded cap: the first two rows of heights south of it lie on the north slope carried on.
        if (opts.cap && Math.abs(x - 1.5) <= 0.5 && y < 0 && y >= -0.4) g.z[k] = 25 + (3.5 - y) * t;
        // A parapet along the east gable, 0.4 m wide and 0.6 m over the roof, and on it a stack 0.8 m square part-way down the
        // south slope, its top 0.9 m over the ridge; or only a finial, one cell of the heights 0.3 m higher.
        if (opts.parapet && x >= 4.6) g.z[k] += 0.6;
        if (opts.parapet === 'stack' && x >= 4.2 && Math.abs(y + 1.6) <= 0.4) g.z[k] = 25 + 3.5 * t + 0.9;
        if (opts.parapet === 'finial' && Math.abs(x - 4.7) < 0.1 && Math.abs(y + 1.5) < 0.1) g.z[k] += 0.3;
        // The coping of a wall running 2.4 m down the south slope from the ridge, 0.6 m wide: 0.35 m over the roof, and 0.6 m
        // for its top metre.
        if (opts.coping && x >= 1 && x <= 1.6 && y < 0 && y >= -2.4) g.z[k] += y >= -1 ? 0.6 : 0.35;
        // A tall stack 1.2 m square at (-2.6, 1.6), 3.6 m over the roof under its middle, the heights smeared down its east side
        // over 0.6 m: two thirds of its height beside it, falling to just over half.
        if (opts.tall) {
          const top = 25 + (3.5 - 1.6) * t + 3.6;
          if (Math.abs(x + 2.6) <= 0.6 && Math.abs(y - 1.6) <= 0.6) g.z[k] = top;
          else if (x > -2 && x < -1.4 && Math.abs(y - 1.6) <= 0.6) g.z[k] += (top - g.z[k]) * (0.66 - 0.3 * (x + 1.9));
        }
        // A broad stack on the ridge at (-2.5, 0.1), 1.4 m square and 1.2 m over the ridge, as a measurement shows it.
        if (opts.broad) g.z[k] += (25 + 3.5 * t + 1.2 - g.z[k]) * shown(Math.max(Math.abs(x + 2.5), Math.abs(y - 0.1)), 1.4);
        // A stack a metre square low on the south slope at (2.5, -2.7), its top 0.4 m over the ridge, as a measurement shows it.
        if (opts.eaves) g.z[k] += (25 + 3.5 * t + 0.4 - g.z[k]) * shown(Math.max(Math.abs(x - 2.5), Math.abs(y + 2.7)), 1);
        // A stack 0.8 m wide across the ridge at x = 2.6, from y = `from` to `to`, standing `over` m over the ridge.
        if (opts.across && Math.abs(x - 2.6) <= 0.4 && y >= opts.across.from && y <= opts.across.to) g.z[k] = 25 + 3.5 * t + opts.across.over;
        // A block on the south slope with a level top, `clear` m over the slope at its uphill side.
        if (opts.block && x >= opts.block.x0 && x <= opts.block.x1 && y >= opts.block.y0 && y <= opts.block.y1) g.z[k] = 25 + (3.5 + opts.block.y1) * t + opts.block.clear;
        // A low patch on the north slope, 0.8 m by 0.6 m and 0.34 m over it: alone (a low vent, or a hatch), or where the top
        // 1.2 m of the slope swells 0.26 m off the flat for 3 m along the ridge and the patch is only the most of that.
        if (opts.low === 'swell' && Math.abs(x - 1) <= 1.5 && y > 0 && y <= 1.2) g.z[k] += 0.26;
        if (opts.low && Math.abs(x - 1) <= 0.4 && y >= 0.2 && y <= 0.8) g.z[k] += opts.low === 'swell' ? 0.08 : 0.34;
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
/** Paints the picture wherever `where` says, in one grey (white glass in the sun unless told otherwise) or a colour. */
function paint(g: Grid, rgb: Uint8Array, where: (x: number, y: number) => boolean, colour: number | [number, number, number] = 200) {
  for (let j = 0; j < g.n; j++) for (let i = 0; i < g.n; i++) {
    const { x, y } = cellXY(g, i, j);
    if (where(x, y)) rgb.set(typeof colour === 'number' ? [colour, colour, colour] : colour, (j * g.n + i) * 3);
  }
}
const three: Dormer[] = [{ x: -3, w: 1.8, tall: 1.4 }, { x: 0, w: 1.8, tall: 1.4 }, { x: 3, w: 1.8, tall: 1.4 }];
/** The size and place of an object's outline on the plan. */
const box = (o: { outline: { x: number; y: number }[] }) => {
  const xs = o.outline.map((p) => p.x);
  const ys = o.outline.map((p) => p.y);
  return { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys), w: Math.max(...xs) - Math.min(...xs), d: Math.max(...ys) - Math.min(...ys) };
};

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
  it('lists nothing at the foot of a higher wall: the heights smear that wall out over the roof beside it, and that is no vent', () => {
    // The same heights by the wall of a taller house once more, and a flue down the slope well away from that wall.
    const { g } = house({ half: true, flue: true, next: 'taller' });
    const found = buildRoofModel(g, detectFaces(g)).objects;
    expect(found.map((o) => o.kind)).toEqual(['vent']);
    expect(found[0].outline.every((p) => p.x < -2 && p.y > 1)).toBe(true);
    // A whole stack by that wall is too big to be its foot: it is still found.
    const stack = house({ parapet: 'stack', next: 'taller' });
    const ch = buildRoofModel(stack.g, detectFaces(stack.g)).objects.filter((o) => o.kind === 'chimney');
    expect(ch).toHaveLength(1);
    expect(ch[0].outline.every((p) => p.x > 4 && Math.abs(p.y + 1.6) < 0.7)).toBe(true);
  });
  it('lists nothing where the slope itself swells: a thing on the roof stands higher than the roof right round it', () => {
    // The planes as they are fitted to the two whole slopes; the heights then show a low patch on the north one.
    const slopes = () => detectFaces(house().g);
    const alone = buildRoofModel(house({ low: 'alone' }).g, slopes());
    expect(alone.objects.map((o) => o.kind)).toEqual(['vent']);
    expect(alone.objects[0].areaM2).toBeCloseTo(0.48, 2);
    // The same patch, as far over the plane, where the roof round it is nearly as far over it: the slope, and nothing on it.
    const swell = buildRoofModel(house({ low: 'swell' }).g, slopes());
    expect(swell.objects).toHaveLength(0);
    expect(swell.planes).toHaveLength(2);
  });
  it('takes something long and low along the eaves as part of the roof, not a chimney', () => {
    const { g } = house({ strip: true });
    const m = buildRoofModel(g, detectFaces(g));
    expect(m.objects.filter((o) => o.kind === 'chimney')).toHaveLength(0);
    expect(m.objects.map((o) => o.kind)).toContain('raised');
  });
  it('finds a stack beside the ridge whose top is as high as the other slope carried on over it', () => {
    // The plane finding takes such a top for more of the other slope, past the ridge; and it is pale in the picture.
    const { g, rgb } = house({ beside: true });
    paint(g, rgb, (x, y) => Math.abs(x - 1.5) <= 0.5 && y < 0 && y >= -0.8);
    const m = buildRoofModel(g, detectFaces(g), { rgb });
    const ch = m.objects.filter((o) => o.kind === 'chimney');
    expect(ch).toHaveLength(1);
    // It stands on the south slope, where it is, and the north slope stops at the ridge.
    expect(ch[0].plane).toBe(m.planes.find((p) => p.bearing === 180)!.id);
    const b = box(ch[0]);
    expect(b.x0).toBeCloseTo(1, 1);
    expect(b.x1).toBeCloseTo(2, 1);
    expect(b.y0).toBeCloseTo(-0.8, 1);
    expect(b.y1).toBeLessThanOrEqual(0);
    expect(Math.max(...m.planes.find((p) => p.bearing === 0)!.outer.map((p) => -p.y))).toBeLessThan(0.3);
    // Its pale top is not a roof window lying flat in the roof.
    expect(m.objects.filter((o) => o.kind === 'skylight')).toHaveLength(0);
    expect(m.planes).toHaveLength(2);
  });
  it('but a cell or two past the ridge, where it is capped and rounded, is the ridge and nothing standing on the roof', () => {
    const { g } = house({ cap: true });
    const m = buildRoofModel(g, detectFaces(g));
    expect(m.objects).toHaveLength(0);
    expect(m.planes).toHaveLength(2);
  });
  it('finds a stack standing on a parapet along the edge of the roof, apart from the parapet', () => {
    const { g } = house({ parapet: 'stack' });
    const m = buildRoofModel(g, detectFaces(g));
    // One long patch along the gable in the heights; the stack is drawn as the stack it is, 0.8 m square and 2 m tall...
    const ch = m.objects.filter((o) => o.kind === 'chimney');
    expect(ch).toHaveLength(1);
    const b = box(ch[0]);
    expect(b.x0).toBeCloseTo(4.2, 1);
    expect(b.x1).toBeCloseTo(5, 1);
    expect(b.y0).toBeCloseTo(-2, 1);
    expect(b.y1).toBeCloseTo(-1.2, 1);
    expect(ch[0].heightM).toBeCloseTo(2, 1);
    // ...and the parapet either side of it is a low part of the roof's edge, which the panels keep off.
    const low = m.objects.filter((o) => o.kind === 'raised');
    expect(low).toHaveLength(2);
    for (const o of low) expect(o.heightM).toBeCloseTo(0.6, 1);
    expect(m.objects).toHaveLength(3);
    // With only a finial on it (one cell of the heights a little higher), the parapet stays the one strip it is.
    const bare = house({ parapet: 'finial' });
    const strip = buildRoofModel(bare.g, detectFaces(bare.g)).objects;
    expect(strip.map((o) => o.kind)).toEqual(['raised']);
    expect(box(strip[0]).d).toBeGreaterThan(7);
  });
  it('does not take the higher end of a low wall’s coping for a stack: the heights blur a stack out 0.6 m a side at most', () => {
    const { g } = house({ coping: true });
    const m = buildRoofModel(g, detectFaces(g));
    // Its top metre stands half as high again as the rest, as a stack does over the blur at its foot; but the rest runs on 1.4 m.
    expect(m.objects.map((o) => o.kind)).toEqual(['raised']);
    expect(box(m.objects[0]).d).toBeCloseTo(2.4, 1);
  });
  it('draws a tall stack as wide as it is near its top, not as wide as the heights smear it lower down', () => {
    const { g } = house({ tall: true });
    const m = buildRoofModel(g, detectFaces(g));
    const ch = m.objects.filter((o) => o.kind === 'chimney');
    expect(ch).toHaveLength(1);
    // The smear down its east side stands over half as high as the stack; within a metre of the top there is only the stack.
    const b = box(ch[0]);
    expect(b.w).toBeCloseTo(1.2, 1);
    expect(b.d).toBeCloseTo(1.2, 1);
    expect((b.x0 + b.x1) / 2).toBeCloseTo(-2.6, 1);
    expect(ch[0].heightM).toBeCloseTo(3.6, 1);
    expect(m.objects).toHaveLength(1);
  });
  it('takes a broad stack on the ridge for a chimney, as big as its body: the blur round its foot does not make it a dormer', () => {
    const { g } = house({ broad: true });
    const m = buildRoofModel(g, detectFaces(g));
    // What stands clear of the roof is 2 m each way: too big for a stack, big enough for a dormer.
    expect(m.objects.filter((o) => o.kind === 'dormer')).toHaveLength(0);
    const ch = m.objects.filter((o) => o.kind === 'chimney');
    expect(ch).toHaveLength(1);
    expect(ch[0].areaM2).toBeGreaterThan(3);
    const b = box(ch[0]);
    expect(b.w).toBeCloseTo(1.4, 1);
    expect(b.d).toBeCloseTo(1.4, 1);
    // 1.2 m over the ridge, and a little more over the roof under its middle.
    expect(ch[0].heightM).toBeCloseTo(1.3, 1);
    expect(m.planes).toHaveLength(2);
  });
  it('takes a tall stack low on a slope for a chimney, not a dormer: no dormer that high is so shallow from front to back', () => {
    const { g } = house({ eaves: true });
    const m = buildRoofModel(g, detectFaces(g));
    // A window wide where it rises from the roof, the slope carrying on above it; but a dormer's roof runs back level to meet
    // the slope, and one standing 2.4 m at its front would run back over 3 m.
    expect(m.objects.filter((o) => o.kind === 'dormer')).toHaveLength(0);
    const ch = m.objects.filter((o) => o.kind === 'chimney');
    expect(ch).toHaveLength(1);
    const b = box(ch[0]);
    expect(b.w).toBeCloseTo(1, 1);
    expect(b.d).toBeCloseTo(1, 1);
    expect(ch[0].heightM).toBeCloseTo(2.3, 1);
    // Nor is a stack 1.2 m wide and 1.8 m up the slope, 3 m tall at its front (a party wall's): too narrow for the first test
    // of a dormer, big enough for the second, and as shallow for its height.
    const long = house({ block: { x0: -3.2, x1: -2, y0: -3.4, y1: -1.6, clear: 1.72 } });
    expect(buildRoofModel(long.g, detectFaces(long.g)).objects.map((o) => o.kind)).toEqual(['chimney']);
    // A real dormer the same width is still a dormer.
    const d = house({ dormers: [{ x: 2.5, w: 1.4, tall: 1.4 }] });
    expect(buildRoofModel(d.g, detectFaces(d.g)).objects.map((o) => o.kind)).toEqual(['dormer']);
  });
  it('takes a narrow stack across the ridge for a chimney from three quarters of a metre over it, and up to 3 m long', () => {
    const kinds = (across: { over: number; from: number; to: number }) => {
      const { g } = house({ across });
      return buildRoofModel(g, detectFaces(g)).objects.map((o) => o.kind);
    };
    // The heights take a little off the top of a stack: 0.85 m over the ridge is on it, and so can be longer than one on a slope.
    expect(kinds({ over: 0.85, from: -1.2, to: 1.2 })).toEqual(['chimney']);
    // A party wall's stack with its row of pots, 3 m long.
    expect(kinds({ over: 1.2, from: -1.4, to: 1.6 })).toEqual(['chimney']);
    // Longer than that it is a wall, or a higher part of the roof.
    expect(kinds({ over: 1.2, from: -1.8, to: 1.8 })).toEqual(['raised']);
    // And what is under half a metre over the ridge and as long is not on the ridge at all.
    expect(kinds({ over: 0.4, from: -1.2, to: 1.2 })).toEqual(['raised']);
  });
  it('a chimney carries its smoke clear of the roof: what is lower than the ridge and not well over the slope behind it is not one', () => {
    const kinds = (block: Block) => {
      const { g } = house({ block });
      const m = buildRoofModel(g, detectFaces(g));
      // Whatever it is, the panels keep off it.
      const at = Math.floor(g.n / 2 - (block.y0 + block.y1) / 2 / g.cell) * g.n + Math.floor((block.x0 + block.x1) / 2 / g.cell + g.n / 2);
      expect(m.keepOut[at]).toBe(1);
      return m.objects.map((o) => o.kind);
    };
    // A block 0.8 m by 1 m low on the south slope: 0.9 m over the slope behind it, it is a stack; half a metre, a low part of the roof.
    expect(kinds({ x0: -3, x1: -2.2, y0: -3, y1: -2, clear: 0.9 })).toEqual(['chimney']);
    expect(kinds({ x0: -3, x1: -2.2, y0: -3, y1: -2, clear: 0.5 })).toEqual(['raised']);
    // Near the top of the slope, with its top level with the ridge (to within 0.3 m), it is a stack again, little as it stands
    // over the slope behind it: it is as high as the roof goes.
    expect(kinds({ x0: -3, x1: -2.2, y0: -1.2, y1: -0.4, clear: 0.2 })).toEqual(['chimney']);
  });
  it('nor what stands at the very edge of the roof, lower than the ridge, where the heights carry on as high past it: next door’s roof or the wall between', () => {
    const kinds = (block: Block, next?: 'taller') => {
      const { g } = house({ block, next });
      return buildRoofModel(g, detectFaces(g)).objects.map((o) => o.kind);
    };
    // 0.6 m square and 0.95 m over the slope behind it, on the east edge of the roof: where next door's taller roof carries on
    // past that edge it is no stack, but where the ground lies past it, it is our own stack on our own outside wall.
    const edge = { x0: 4.4, x1: 5, y0: -2.6, y1: -2, clear: 0.95 };
    expect(kinds(edge, 'taller')).toEqual(['raised']);
    expect(kinds(edge)).toEqual(['chimney']);
    // So too at the corner of the roof, with the ground past both edges (a stack on a bungalow's side wall, or at the end of an
    // outrigger); and 0.6 m in from both edges.
    expect(kinds({ x0: 4.4, x1: 5, y0: -3.6, y1: -3, clear: 0.95 })).toEqual(['chimney']);
    expect(kinds({ x0: 3.8, x1: 4.4, y0: -3, y1: -2.4, clear: 0.95 })).toEqual(['chimney']);
  });
  it('finds a skylight from the picture', () => {
    const { g, rgb } = house({ skylight: true });
    const m = buildRoofModel(g, detectFaces(g), { rgb });
    expect(m.objects.map((o) => o.kind)).toContain('skylight');
  });
  it('finds a roof window with a line of shadow along its frame, but not a white speck: a vent cap is as bright as a sun pipe', () => {
    // 0.6 m by 0.4 m and as bright as glass in the sun: a white vent cap or tile vent looks just so, so it is no roof window.
    const speck = house();
    paint(speck.g, speck.rgb, (x, y) => Math.abs(x + 2) <= 0.3 && Math.abs(y + 1.5) <= 0.2, 230);
    expect(buildRoofModel(speck.g, detectFaces(speck.g), { rgb: speck.rgb }).objects).toHaveLength(0);
    // Grey glass in a frame, 0.8 m by 0.6 m, with the frame's shadow along its lower edge: the shadow does not count against the glass.
    const framed = house();
    paint(framed.g, framed.rgb, (x, y) => Math.abs(x + 2) <= 0.4 && y >= -1.6 && y <= -1.2, 155);
    darken(framed.g, framed.rgb, (x, y) => Math.abs(x + 2) <= 0.4 && y >= -1.8 && y < -1.6);
    const window = buildRoofModel(framed.g, detectFaces(framed.g), { rgb: framed.rgb }).objects;
    expect(window.map((o) => o.kind)).toEqual(['skylight']);
    expect(window[0].areaM2).toBeCloseTo(0.48, 2);
  });
  it('does not take for a roof window what is bright but not set in a slope: ridge tiles, or the lit side of a chimney', () => {
    // A run of pale ridge tiles: half of what lies round it is the other slope.
    const ridge = house();
    paint(ridge.g, ridge.rgb, (x, y) => Math.abs(y) <= 0.2 && x >= -2 && x <= 0);
    expect(buildRoofModel(ridge.g, detectFaces(ridge.g), { rgb: ridge.rgb }).objects).toHaveLength(0);
    // The roof beside a stack, bright with its lit side: the stack stands in what lies round it.
    const lit = house({ chimney: true });
    paint(lit.g, lit.rgb, (x, y) => x >= 1.4 && x <= 2.05 && Math.abs(y - 1) <= 0.4);
    expect(buildRoofModel(lit.g, detectFaces(lit.g), { rgb: lit.rgb }).objects.map((o) => o.kind)).toEqual(['chimney']);
    // The same patch on the plain slope is a roof window.
    const plain = house();
    paint(plain.g, plain.rgb, (x, y) => x >= 1.4 && x <= 2.05 && Math.abs(y - 1) <= 0.4);
    expect(buildRoofModel(plain.g, detectFaces(plain.g), { rgb: plain.rgb }).objects.map((o) => o.kind)).toEqual(['skylight']);
  });
  it('nor a faint streak on plain slate, nor a bright strip longer than any roof window; but sky-blue glass in a pale frame is one', () => {
    // A little brighter than the slates and bluer, as wet or worn slate is: every cell of it counts as unlike the roof, but it is not clearly brighter.
    const streak = house();
    paint(streak.g, streak.rgb, (x, y) => Math.abs(x + 2) <= 0.3 && Math.abs(y + 1.5) <= 0.6, [105, 112, 140]);
    expect(buildRoofModel(streak.g, detectFaces(streak.g), { rgb: streak.rgb }).objects).toHaveLength(0);
    const long = house();
    paint(long.g, long.rgb, (x, y) => Math.abs(x + 1) <= 1.2 && Math.abs(y + 1.5) <= 0.4);
    expect(buildRoofModel(long.g, detectFaces(long.g), { rgb: long.rgb }).objects).toHaveLength(0);
    // But glass as blue-grey as that, in a roof window's pale frame, is that window's glass: the window is found whole, frame
    // and glass, 1.2 m by 1 m.
    const sky = house();
    paint(sky.g, sky.rgb, (x, y) => Math.abs(x + 2) <= 0.6 && y >= -2 && y <= -1);
    paint(sky.g, sky.rgb, (x, y) => Math.abs(x + 2) <= 0.4 && y >= -1.8 && y <= -1.2, [105, 112, 140]);
    const found = buildRoofModel(sky.g, detectFaces(sky.g), { rgb: sky.rgb }).objects;
    expect(found.map((o) => o.kind)).toEqual(['skylight']);
    expect(found[0].areaM2).toBeGreaterThan(1);
  });
  it('tells roof windows from the bright patches the test houses showed', () => {
    // A roof window with a pale frame and a line of shadow, a big one in the sun, and a narrow one on a low roof.
    expect(roofWindow({ areaM2: 0.44, along: 0.83, deep: 0.92, pitch: 35, contrast: 44, own: 0.94, past: 0, by: 0 })).toBe(true);
    expect(roofWindow({ areaM2: 1.56, along: 1.54, deep: 1.36, pitch: 26, contrast: 88, own: 1, past: 0, by: 0 })).toBe(true);
    expect(roofWindow({ areaM2: 0.44, along: 0.48, deep: 1.61, pitch: 20, contrast: 44, own: 1, past: 0, by: 0 })).toBe(true);
    // White specks under 0.3 m², however bright: vent caps as like as sun pipes.
    expect(roofWindow({ areaM2: 0.28, along: 0.61, deep: 0.61, pitch: 34, contrast: 72, own: 1, past: 0, by: 0 })).toBe(false);
    expect(roofWindow({ areaM2: 0.24, along: 0.64, deep: 0.52, pitch: 23, contrast: 75, own: 1, past: 0, by: 0 })).toBe(false);
    // Each of these fails one test only. Not clearly brighter than the roof: a faint streak on plain slate, and a pale blotch.
    expect(roofWindow({ areaM2: 0.44, along: 0.63, deep: 1.26, pitch: 33, contrast: 33, own: 0.98, past: 0, by: 0 })).toBe(false);
    expect(roofWindow({ areaM2: 1.24, along: 1.08, deep: 1.69, pitch: 32, contrast: 39, own: 0.95, past: 0, by: 0 })).toBe(false);
    // Not set in its slope: pale ridge tiles, the roof's edge, the lit side of a chimney.
    expect(roofWindow({ areaM2: 0.44, along: 1.6, deep: 0.43, pitch: 36, contrast: 42, own: 0.57, past: 0, by: 0 })).toBe(false);
    expect(roofWindow({ areaM2: 0.32, along: 0.79, deep: 0.63, pitch: 28, contrast: 60, own: 0.8, past: 0.2, by: 0 })).toBe(false);
    expect(roofWindow({ areaM2: 0.84, along: 1.28, deep: 1.19, pitch: 39, contrast: 55, own: 0.75, past: 0, by: 0.13 })).toBe(false);
    // Not a window's shape: too long, too narrow, too ragged.
    expect(roofWindow({ areaM2: 1.44, along: 2.32, deep: 0.95, pitch: 48, contrast: 75, own: 0.64, past: 0, by: 0 })).toBe(false);
    expect(roofWindow({ areaM2: 0.4, along: 0.35, deep: 1.75, pitch: 32, contrast: 50, own: 0.97, past: 0, by: 0 })).toBe(false);
    expect(roofWindow({ areaM2: 0.56, along: 1.41, deep: 1.5, pitch: 33, contrast: 42, own: 0.6, past: 0, by: 0 })).toBe(false);
    // Nor its size: a vent tile, a whole lit slope.
    expect(roofWindow({ areaM2: 0.2, along: 0.5, deep: 0.4, pitch: 35, contrast: 90, own: 1, past: 0, by: 0 })).toBe(false);
    expect(roofWindow({ areaM2: 3.4, along: 2.1, deep: 1.7, pitch: 35, contrast: 90, own: 1, past: 0, by: 0 })).toBe(false);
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
