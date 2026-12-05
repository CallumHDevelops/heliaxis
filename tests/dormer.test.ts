import { describe, expect, it } from 'vitest';
import { builtOut, dormerMesh, dormerShape } from '@/lib/estimator/dormer';
import { pointIn, unionRing, type V2, type V3 } from '@/lib/estimator/house-mesh';

/** A roof falling to the south at 40° from a ridge along y = 0, 9 m up; a dormer 1.8 m wide part-way down it, its front at y = -3. */
const t = Math.tan((40 * Math.PI) / 180);
const heightAt = (p: V2) => 9 - Math.abs(p.y) * t;
const rect = (x0: number, y0: number, x1: number, y1: number): V2[] => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
const outline = rect(-0.9, -3, 0.9, -1.4);
const corners = (xs: number[]): V3[] => Array.from({ length: xs.length / 3 }, (_, i) => ({ x: xs[i * 3], y: xs[i * 3 + 1], z: xs[i * 3 + 2] }));
const along = (a: V3, b: V3, s: number): V3 => ({ x: a.x + (b.x - a.x) * s, y: a.y + (b.y - a.y) * s, z: a.z + (b.z - a.z) * s });

describe('a dormer comes out of the slope', () => {
  const dm = dormerMesh(outline, heightAt, { heightM: 1.5, top: 'pitched' })!;

  it('stands the measured height above the slope at its front, under its own level ridge', () => {
    expect(dm).not.toBeNull();
    expect(dm.top - heightAt({ x: 0, y: -3 })).toBeCloseTo(1.5, 6);
    expect(dm.ridge).not.toBeNull();
    expect(dm.ridge!.a.z).toBeCloseTo(dm.top, 9);
    expect(dm.ridge!.b.z).toBeCloseTo(dm.top, 9);
    expect(dm.ridge!.a.x).toBeCloseTo(0, 9);
    expect(dm.ridge!.b.x).toBeCloseTo(0, 9);
  });

  it('has upright walls: its front along its front edge, its cheeks along its sides', () => {
    for (const p of corners(dm.walls)) {
      const onFront = Math.abs(p.y + 3) < 1e-9 && Math.abs(p.x) <= 0.9 + 1e-9;
      const onCheek = Math.abs(Math.abs(p.x) - 0.9) < 1e-9 && p.y >= -3 - 1e-9;
      expect(onFront || onCheek).toBe(true);
    }
    // The cheeks run back no further than where they meet the slope, and stand on it (their foot just under it).
    const cheek = corners(dm.walls).filter((p) => Math.abs(Math.abs(p.x) - 0.9) < 1e-9 && p.y > -3 + 1e-9);
    expect(cheek.length).toBeGreaterThan(0);
    for (const p of cheek) expect(p.z).toBeLessThan(heightAt(p));
    // The front stands from just under the slope.
    expect(Math.min(...corners(dm.walls).map((p) => p.z))).toBeLessThan(heightAt({ x: 0, y: -3 }));
  });

  it('meets the main roof in two valleys and its ridge, all on the slope', () => {
    expect(dm.valleys).toHaveLength(2);
    for (const v of dm.valleys) for (const s of [0, 0.25, 0.5, 0.75, 1]) {
      const p = along(v.a, v.b, s);
      expect(p.z).toBeCloseTo(heightAt(p), 6);
    }
    expect(dm.ridge!.b.z).toBeCloseTo(heightAt(dm.ridge!.b), 6);
    // The valleys meet at the back end of the ridge.
    expect(Math.hypot(dm.valleys[0].b.x - dm.ridge!.b.x, dm.valleys[0].b.y - dm.ridge!.b.y)).toBeLessThan(1e-9);
    // Its roof runs on into the main roof behind (out of sight there), so no gap shows.
    const roof = corners(dm.roof);
    const back = Math.max(...roof.map((p) => p.y));
    for (const p of roof.filter((q) => q.y > back - 1e-9)) expect(p.z).toBeLessThan(heightAt(p));
    expect(dm.roofUv.length / 2).toBe(roof.length);
  });

  it('has a window in its front, facing down the slope, under its eaves', () => {
    expect(dm.window).not.toBeNull();
    const w = dm.window!;
    expect(w.out.x).toBeCloseTo(0, 9);
    expect(w.out.y).toBeCloseTo(-1, 9);
    expect(w.at.y).toBeCloseTo(-3, 9);
    expect(w.at.z - w.h / 2).toBeGreaterThan(heightAt({ x: 0, y: -3 }));
    const eave = Math.max(...corners(dm.walls).filter((p) => Math.abs(p.x) > 0.9 - 1e-9 && Math.abs(p.y + 3) < 1e-9).map((p) => p.z));
    expect(w.at.z + w.h / 2).toBeLessThan(eave);
    expect(w.w).toBeLessThanOrEqual(1.8 - 0.45 + 1e-9);
  });

  it('a flat-roofed dormer: a level top meeting the slope along its back, with a fascia', () => {
    const flat = dormerMesh(rect(-1.6, -3, 1.6, -1.4), heightAt, { heightM: 1.3, top: 'flat' })!;
    expect(flat.ridge).toBeNull();
    // Its back edge, where it meets the slope (from one side, across its middle, to the other), level at its top.
    expect(flat.valleys).toHaveLength(2);
    for (const v of flat.valleys) for (const p of [v.a, v.b]) {
      expect(p.z).toBeCloseTo(flat.top, 9);
      expect(p.z).toBeCloseTo(heightAt(p), 6);
    }
    for (const p of corners(flat.roof)) expect(p.z).toBeCloseTo(flat.top, 9);
    expect(flat.top - heightAt({ x: 0, y: -3 })).toBeCloseTo(1.3, 6);
  });

  it('builds nothing on a flat roof, or where the roof does not rise behind it to meet it', () => {
    expect(dormerMesh(outline, () => 5, { heightM: 1.5 })).toBeNull();
    // Its back near the ridge and much taller than the roof behind it: its roof would come out through the other side.
    expect(dormerMesh(rect(-0.9, -1.6, 0.9, -0.2), heightAt, { heightM: 2.5, top: 'pitched' })).toBeNull();
  });
});

describe('a dormer sits on the roof as drawn', () => {
  // Every corner of its walls below its eaves is its foot, and is under the roof (so nothing shows under it).
  const standsOn = (m: NonNullable<ReturnType<typeof dormerMesh>>, roof: (p: V2) => number) => {
    const eave = Math.max(...corners(m.walls).filter((p) => p.z < m.top - 1e-9).map((p) => p.z));
    for (const p of corners(m.walls)) if (p.z < eave - 1e-9) expect(p.z).toBeLessThan(roof(p));
  };

  it('stays where it was found when all of it is on the roof', () => {
    const dm = dormerMesh(outline, heightAt, { heightM: 1.5, top: 'pitched', on: (p) => Math.abs(p.x) <= 6 && p.y >= -4 && p.y <= 0 })!;
    expect(dm.centre.x).toBeCloseTo(0, 9);
    expect(dm.centre.y).toBeCloseTo(-2.2, 9);
    expect(dm.walls).toEqual(dormerMesh(outline, heightAt, { heightM: 1.5, top: 'pitched' })!.walls);
  });

  it('is set back up the slope where the roof it may stand on stops short of its front, not left hanging', () => {
    const on = (p: V2) => Math.abs(p.x) <= 6 && p.y >= -2.8 && p.y <= 0;
    const dm = dormerMesh(outline, heightAt, { heightM: 1.5, top: 'pitched', on })!;
    expect(dm).not.toBeNull();
    // Moved 20 cm back up the slope, not across it.
    expect(dm.centre.x).toBeCloseTo(0, 6);
    expect(dm.centre.y).toBeCloseTo(-2, 6);
    for (const p of corners(dm.walls)) expect(on(p)).toBe(true);
    standsOn(dm, heightAt);
  });

  it('is moved across the slope where its side stands past the end of the roof, and is left out where it cannot fit', () => {
    const on = (p: V2) => p.x <= 0.6 + 1e-6 && p.x >= -6 && p.y >= -4 && p.y <= 0;
    const dm = dormerMesh(outline, heightAt, { heightM: 1.5, top: 'pitched', on })!;
    expect(dm.centre.x).toBeCloseTo(-0.3, 6);
    expect(dm.centre.y).toBeCloseTo(-2.2, 6);
    for (const p of corners(dm.walls)) expect(on(p)).toBe(true);
    // Nowhere near wide enough for one.
    expect(dormerMesh(outline, heightAt, { heightM: 1.5, top: 'pitched', on: (p) => Math.abs(p.x) <= 0.3 })).toBeNull();
  });

  it('stands on a roof that steps down under it: its walls come down with the roof, not left in the air', () => {
    // The roof east of x = 0.2 is 30 cm lower (two faces meeting in a step), more than its walls go under the roof.
    const stepped = (p: V2) => heightAt(p) - (p.x > 0.2 ? 0.3 : 0);
    const dm = dormerMesh(outline, stepped, { heightM: 1.5, top: 'pitched' })!;
    expect(dm).not.toBeNull();
    standsOn(dm, stepped);
    // The foot of its front on the lower side is down with the roof there.
    const foot = corners(dm.walls).filter((p) => Math.abs(p.y + 3) < 1e-9 && p.x > 0.3);
    expect(foot.length).toBeGreaterThan(0);
    expect(Math.min(...foot.map((p) => p.z))).toBeLessThan(stepped({ x: 0.6, y: -3 }));
    // Its window sits above the roof all along under it.
    expect(dm.window!.at.z - dm.window!.h / 2).toBeGreaterThan(stepped({ x: 0, y: -3 }));
  });

  it('is left out where a higher roof already stands above its eaves at a corner of its front: no endless wall', () => {
    // A higher, level roof over the corner of its front, west or east. Its eaves on that side never run into the roof going back
    // up the slope: they are inside it from the start. (Worked out as if they did, the cheek came out millions of metres long,
    // and the whole 3D view was lost with it.)
    for (const side of [-1, 1]) {
      const cornerUnder = (p: V2) => (p.x * side > 0.6 && p.y < -2.6 ? 12 : heightAt(p));
      expect(dormerMesh(outline, cornerUnder, { heightM: 1.5, top: 'pitched' })).toBeNull();
      expect(dormerMesh(outline, cornerUnder, { heightM: 1.5, top: 'flat' })).toBeNull();
    }
    // A roof that is only a little higher there (a step of 30 cm, under its eaves) is still stood on.
    expect(dormerMesh(outline, (p) => heightAt(p) + (p.x > 0.6 && p.y < -2.6 ? 0.3 : 0), { heightM: 1.5, top: 'pitched' })).not.toBeNull();
  });
});

describe('a dormer built out over the wall below it', () => {
  // The house's south wall at y = -2.6: the dormer's front (at y = -3) stands 40 cm past it, its back on the roof.
  const house = rect(-5, -2.6, 5, 3);

  it('gives its footprint, for the house to be drawn out under it, and then it stands where it was found', () => {
    const under = builtOut(house, outline, heightAt)!;
    expect(under).toHaveLength(4);
    for (const q of outline) expect(under.some((p) => Math.hypot(p.x - q.x, p.y - q.y) < 1e-9)).toBe(true);
    const ring = unionRing(house, under)!;
    const dm = dormerMesh(outline, heightAt, { heightM: 1.5, top: 'pitched', on: (p) => pointIn(p, ring) })!;
    expect(dm.centre.x).toBeCloseTo(0, 9);
    expect(dm.centre.y).toBeCloseTo(-2.2, 9);
  });

  it('gives nothing for one on the roof, one past the side or the back of the house, or one far past its wall', () => {
    expect(builtOut(rect(-5, -3.5, 5, 3), outline, heightAt)).toBeNull();
    // Past its side wall (the house ends at x = 0.5) or its back (the house starts at y = -1.6).
    expect(builtOut(rect(-5, -2.6, 0.5, 3), outline, heightAt)).toBeNull();
    expect(builtOut(rect(-5, -1.2, 5, 3), outline, heightAt)).toBeNull();
    // 1.3 m past the wall: more than a dormer built out over it stands.
    expect(builtOut(rect(-5, -1.7, 5, 3), rect(-0.9, -3, 0.9, -1.2), heightAt)).toBeNull();
    // Not on a slope.
    expect(builtOut(house, outline, () => 5)).toBeNull();
  });
});

describe('the shape of a dormer', () => {
  it('a 45° roof over a front tall enough for a window; a lower roof where it is lower, not a taller dormer', () => {
    const tall = dormerShape(1.8, 3, t, 2, 'pitched');
    expect(tall.r).toBeCloseTo(0.9, 9);
    expect(tall.front).toBeCloseTo(1.1, 9);
    const low = dormerShape(1.8, 3, t, 1.2, 'pitched');
    expect(low.front + low.r).toBeCloseTo(1.2, 9);
    expect(low.front).toBeCloseTo(0.75, 9);
    expect(low.r / 0.9).toBeGreaterThanOrEqual(Math.tan((25 * Math.PI) / 180) - 1e-9);
    expect(low.r / 0.9).toBeLessThan(1);
  });

  it('reaches back up the slope no further than the heights show it', () => {
    // 1.1 m of it shows standing clear: its roof meets the slope a level ridge's worth of the threshold further up, however tall
    // the one reading at its front.
    const s = dormerShape(1.8, 1.1, t, 2.5, 'pitched');
    expect(s.front + s.r).toBeCloseTo(1.1 * t + 0.3, 9);
    expect(s.reach).toBeCloseTo((1.1 * t + 0.3) / t, 9);
    // But never lower than a dormer can be.
    expect(dormerShape(1.8, 0.5, t, 2.5, 'pitched').front + dormerShape(1.8, 0.5, t, 2.5, 'pitched').r).toBeCloseTo(1, 9);
    // Narrow ones are pitched, wide ones flat, unless the heights said which; one found only in the picture is a usual height.
    expect(dormerShape(1.8, 3, t, 1.5).pitched).toBe(true);
    expect(dormerShape(3.4, 3, t, 1.5).pitched).toBe(false);
    expect(dormerShape(3.4, 3, t, 1.5, 'pitched').pitched).toBe(true);
    const unknown = dormerShape(1.8, 3, t, 0);
    expect(unknown.front + unknown.r).toBeCloseTo(1.6, 9);
  });
});
