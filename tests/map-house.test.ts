import { describe, expect, it } from 'vitest';
import { dormerMesh } from '@/lib/estimator/dormer';
import { pointIn } from '@/lib/estimator/house-mesh';
import { localFrame, mapHouse, roofLines, roofLinesLabel, type RoofLine } from '@/lib/estimator/map-house';
import type { MapPlane } from '@/lib/estimator/roof';

/** The roof's lines (ridges, hips, valleys) as the page draws them, from map data in latitude and longitude. */
const centre = { lat: 51.6136, lng: -2.9789 };
const { loc, unloc } = localFrame(centre);
const t = Math.tan((35 * Math.PI) / 180);
type V2 = { x: number; y: number };
const box = (x0: number, y0: number, x1: number, y1: number): V2[] => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
const plane = (outer: V2[], a: number, b: number, c: number): MapPlane => ({ outer: outer.map(unloc), holes: [], pitch: 35, bearing: 180, areaM2: 20, panels: 0, usable: true, plane: { a, b, c } });
const mapOf = (outline: V2[] | null, planes: MapPlane[]) => ({ centre, planes, fillers: [], outline: outline ? outline.map(unloc) : null });
const lengthOf = (l: RoofLine) => { const a = loc(l.a); const b = loc(l.b); return Math.hypot(b.x - a.x, b.y - a.y); };

// A 9 m × 7 m house, ridge east-west along y = 0, eaves 5 m up; the measured planes stop short of the ridge, as they do.
const ridgeH = 5 + 3.5 * t;
const south = (x0 = -4.4, x1 = 4.4) => plane(box(x0, -3.5, x1, -0.4), 0, t, ridgeH);
const north = (x0 = -4.4, x1 = 4.4) => plane(box(x0, 0.4, x1, 3.5), 0, -t, ridgeH);

describe('the lines of the roof', () => {
  it('a gable roof has one ridge, along the ridge, from gable wall to gable wall', () => {
    const lines = roofLines(mapOf(box(-4.5, -3.5, 4.5, 3.5), [south(), north()]));
    expect(lines).toHaveLength(1);
    expect(lines[0].kind).toBe('ridge');
    const a = loc(lines[0].a);
    const b = loc(lines[0].b);
    expect(Math.abs(a.y)).toBeLessThan(1e-6);
    expect(Math.abs(b.y)).toBeLessThan(1e-6);
    expect(lengthOf(lines[0])).toBeCloseTo(9, 3);
    expect(roofLinesLabel(lines)).toBe('Ridge');
  });

  it('a hipped roof has a short ridge and four hips down to the corners', () => {
    const east = plane([{ x: 4.5, y: -2.8 }, { x: 4.5, y: 2.8 }, { x: 1.6, y: 0 }], -t, 0, 5 + 4.5 * t);
    const west = plane([{ x: -4.5, y: 2.8 }, { x: -4.5, y: -2.8 }, { x: -1.6, y: 0 }], t, 0, 5 + 4.5 * t);
    const lines = roofLines(mapOf(box(-4.5, -3.5, 4.5, 3.5), [south(-3, 3), north(-3, 3), east, west]));
    const ridges = lines.filter((l) => l.kind === 'ridge');
    const hips = lines.filter((l) => l.kind === 'hip');
    expect(ridges.reduce((s, l) => s + lengthOf(l), 0)).toBeCloseTo(9 - 7, 3);
    expect(hips).toHaveLength(4);
    // Each hip runs from an end of the ridge to a corner of the house.
    for (const h of hips) expect(lengthOf(h)).toBeCloseTo(Math.hypot(3.5, 3.5), 3);
    expect(lines.filter((l) => l.kind === 'valley')).toHaveLength(0);
    expect(roofLinesLabel(lines)).toBe('Ridge and hips');
  });

  it('a gable wing on the front meets the main roof in two valleys', () => {
    // The main block as above; a wing 4 m wide (x 0.5 to 4.5) standing 3 m forward, its ridge north-south at x = 2.5.
    const outline = [{ x: -4.5, y: -3.5 }, { x: 0.5, y: -3.5 }, { x: 0.5, y: -6.5 }, { x: 4.5, y: -6.5 }, { x: 4.5, y: 3.5 }, { x: -4.5, y: 3.5 }];
    // As measured: each plane kept a little inside its edges, the main slope without the triangle the wing's roof covers.
    const wingEast = plane([{ x: 2.8, y: -6.4 }, { x: 4.4, y: -6.4 }, { x: 4.4, y: -3.6 }, { x: 2.8, y: -2.0 }], -t, 0, 5 + 4.5 * t);
    const wingWest = plane([{ x: 0.6, y: -6.4 }, { x: 2.2, y: -6.4 }, { x: 2.2, y: -2.0 }, { x: 0.6, y: -3.6 }], t, 0, 5 - 0.5 * t);
    const mainSouth = plane([{ x: -4.4, y: -3.5 }, { x: 0.3, y: -3.5 }, { x: 2.5, y: -1.3 }, { x: 4.4, y: -3.2 }, { x: 4.4, y: -0.4 }, { x: -4.4, y: -0.4 }], 0, t, ridgeH);
    const lines = roofLines(mapOf(outline, [mainSouth, north(), wingEast, wingWest]));
    const valleys = lines.filter((l) => l.kind === 'valley');
    expect(valleys).toHaveLength(2);
    // The valleys meet at the end of the wing's ridge, up on the main slope, and run down to the corners where the wing meets the house.
    const top = loc(valleys[0].a).y > loc(valleys[0].b).y ? loc(valleys[0].a) : loc(valleys[0].b);
    expect(top.x).toBeCloseTo(2.5, 3);
    expect(top.y).toBeCloseTo(-3.5 + 2, 3);
    const ridges = lines.filter((l) => l.kind === 'ridge');
    expect(ridges).toHaveLength(2);
    expect(roofLinesLabel(lines)).toBe('Ridges and valleys');
  });

  it('two near-flat planes of one flat roof get no line where they cross', () => {
    // A flat roof measured as two planes, each 1° off level, falling towards the middle.
    const k = Math.tan((1 * Math.PI) / 180);
    const map = mapOf(box(-4, -3, 4, 3), [plane(box(0.3, -3, 4, 3), k, 0, 3), plane(box(-4, -3, -0.3, 3), -k, 0, 3)]);
    // The builder finds where they cross; it is not drawn.
    expect(mapHouse(map).house.seams.length).toBeGreaterThan(0);
    expect(roofLines(map)).toHaveLength(0);
  });

  it('works out the lines once per map, and none for a map without planes', () => {
    const map = mapOf(box(-4.5, -3.5, 4.5, 3.5), [south(), north()]);
    expect(roofLines(map)).toBe(roofLines(map));
    expect(mapHouse(map)).toBe(mapHouse(map));
    expect(roofLines(mapOf(null, []))).toEqual([]);
    expect(roofLines({ centre, outline: null })).toEqual([]);
  });

  it('without an outline, builds over the hull of the planes', () => {
    const lines = roofLines(mapOf(null, [south(), north()]));
    expect(lines.map((l) => l.kind)).toEqual(['ridge']);
    expect(lengthOf(lines[0])).toBeCloseTo(8.8, 3);
  });
});

describe('a dormer built out over the wall', () => {
  it('has the house drawn out under it, so it stands where it was found', () => {
    // The dormer's front stands 50 cm past the south wall (the outline cuts it off there); its back is on the roof.
    const dormer = box(-0.9, -4, 0.9, -2.4);
    const map = { ...mapOf(box(-4.5, -3.5, 4.5, 3.5), [south(), north()]), objects: [{ kind: 'dormer' as const, outline: dormer.map(unloc), areaM2: 2.9, heightM: 1.4, top: 'pitched' as const }] };
    const { ring, house } = mapHouse(map);
    expect(pointIn({ x: 0, y: -3.8 }, ring)).toBe(true);
    expect(pointIn({ x: 1.2, y: -3.8 }, ring)).toBe(false);
    expect(house.heightAt({ x: 0, y: -3.8 })).toBeCloseTo(ridgeH - 3.8 * t, 6);
    const dm = dormerMesh(dormer, house.heightAt, { heightM: 1.4, top: 'pitched', on: (p) => pointIn(p, ring) })!;
    expect(dm.centre.x).toBeCloseTo(0, 6);
    expect(dm.centre.y).toBeCloseTo(-3.2, 6);
    // The same house without the dormer keeps its outline.
    expect(mapHouse(mapOf(box(-4.5, -3.5, 4.5, 3.5), [south(), north()])).ring).toHaveLength(4);
  });
});

describe('the key to the lines', () => {
  const l = (kind: RoofLine['kind']): RoofLine => ({ a: centre, b: centre, kind });
  it('names what is there, one or many', () => {
    expect(roofLinesLabel([])).toBe('');
    expect(roofLinesLabel([l('valley')])).toBe('Valley');
    expect(roofLinesLabel([l('ridge'), l('hip'), l('hip'), l('valley')])).toBe('Ridge, hips and valley');
    expect(roofLinesLabel([l('ridge'), l('ridge'), l('valley'), l('valley')])).toBe('Ridges and valleys');
  });
});
