/**
 * A dormer as it is built: it comes out of the roof's slope, it does not stand up from below it. Its front is a wall standing on
 * the slope, with a window in it; its sides (the cheeks) are triangles from the slope up to its eaves; its own roof, pitched (a
 * small gable roof, its ridge running back level into the slope) or flat, runs back until it meets the main roof. Pure maths in
 * metres (x east, y north, z up), from the outline the roof analysis gives (a rectangle lined up with the slope), how far the
 * dormer stands clear of the slope, and the main roof's height (so the dormer sits on the roof as drawn).
 */
import type { V2, V3 } from './house-mesh';

export type DormerMesh = {
  /** The front wall and the two cheeks (and a flat roof's fascia): triangles, x, y, z for each corner. */
  walls: number[];
  /** Its roof: triangles, and for each corner its place on the tiles (metres along the dormer's eaves, and up its roof). */
  roof: number[];
  roofUv: number[];
  /** A pitched dormer's ridge, from its front back to the main roof. */
  ridge: { a: V3; b: V3 } | null;
  /** Where its roof meets the main roof: a pitched dormer's two valleys, or the back edge of a flat one. */
  valleys: { a: V3; b: V3 }[];
  /** The window in its front: the middle of the glass, the way the front faces, its width and height. */
  window: { at: V3; out: V2; w: number; h: number } | null;
  /** Its highest point. */
  top: number;
};

/**
 * A dormer stands as tall above the slope at its front as the heights show (its ridge, or its flat top), at least MIN_TALL, and
 * UNKNOWN_TALL where nothing was measured (one found only in the picture); but its roof meets the slope no further back than the
 * heights show it: they show the part of it standing more than SEEN clear of the slope, and a level ridge meets the slope SEEN
 * further up. Its own roof is pitched at 45 degrees where that leaves a front wall tall enough for a window (WINDOW_WALL), and
 * lower, down to 25 degrees, where the dormer is lower.
 */
const MIN_TALL = 1.0;
const UNKNOWN_TALL = 1.6;
const SEEN = 0.3;
const WINDOW_WALL = 0.75;
const STEEP = Math.tan(Math.PI / 4);
const LOW = Math.tan((25 * Math.PI) / 180);
/** How far the roof and the cheeks run on into the main roof (out of sight there), so they meet it without a gap. */
const INTO = 0.25;
/** The roof's overhang over the front and the cheeks; the depth of a flat roof's fascia. */
const OVER = 0.08;
const FASCIA = 0.15;

/**
 * How a dormer W wide and D deep (the part of it the heights show, from above), on a slope rising t a metre, standing heightM clear
 * of the slope at its front, is built: whether its roof is pitched (a narrow one, unless the heights showed a flat top), its
 * front wall's height from the slope to its eaves, its roof's rise to its ridge, and how far back its roof reaches from its front
 * to where it meets the slope.
 */
export function dormerShape(W: number, D: number, t: number, heightM: number, top?: 'flat' | 'pitched') {
  const pitched = (top ?? (W <= 2.6 ? 'pitched' : 'flat')) === 'pitched';
  const tall = Math.max(MIN_TALL, Math.min(Number.isFinite(heightM) && heightM > 0 ? heightM : UNKNOWN_TALL, D * t + SEEN));
  const h = W / 2;
  const r = pitched ? Math.min(h * STEEP, Math.max(h * LOW, tall - WINDOW_WALL)) : 0;
  return { pitched, front: tall - r, r, reach: tall / t };
}

const add = (p: V2, q: V2, k = 1): V2 => ({ x: p.x + q.x * k, y: p.y + q.y * k });
const sub = (p: V2, q: V2): V2 => ({ x: p.x - q.x, y: p.y - q.y });
const len = (p: V2) => Math.hypot(p.x, p.y);

/**
 * The dormer whose outline (from above) is `outline`, standing `heightM` clear of the slope at its front, on the roof whose height
 * is `heightAt`. Null where it cannot be built on the roof as drawn: not on a slope (on a flat roof it is a box), or where the main
 * roof does not rise behind it to meet its roof (at a ridge).
 */
export function dormerMesh(outline: V2[], heightAt: (p: V2) => number, o: { heightM: number; top?: 'flat' | 'pitched' }): DormerMesh | null {
  const box = frameOf(outline, heightAt);
  if (!box) return null;
  const { back, d, u, D, W } = box;
  // Points by (across from the middle, down the slope from the back edge): on the plan, and at a height.
  const at = (s: number, v: number) => add(add(back, u, s), d, v);
  const P = (s: number, v: number, z: number): V3 => ({ ...at(s, v), z });
  // The main roof's slope under its middle, and the roof's height where its front stands.
  const t = (heightAt(at(0, D / 2 - 0.3)) - heightAt(at(0, D / 2 + 0.3))) / 0.6;
  const Sf = heightAt(at(0, D));
  if (!(t >= Math.tan((12 * Math.PI) / 180)) || !Number.isFinite(Sf)) return null;
  const { pitched, front, r } = dormerShape(W, D, t, o.heightM, o.top);
  const h = W / 2;
  const eave = Sf + front;
  const top = eave + r;
  // Where a level line at height z, s across the dormer, runs into the main roof going back up it from the front: on the roof as
  // drawn (which can step a little where two of its faces meet), not a guess from the slope. NaN where it never does, as where
  // the dormer would reach past a ridge.
  const meet = (s: number, z: number) => {
    let last = heightAt(at(s, D));
    for (let v = D - 0.02; v >= D - 6; v -= 0.02) {
      const m = heightAt(at(s, v));
      if (!Number.isFinite(m)) return NaN;
      if (m >= z) return v + (0.02 * (m - z)) / Math.max(1e-9, m - last);
      last = m;
    }
    return NaN;
  };
  // Where its ridge (or its flat top, across the middle) and each of its eaves run into the roof.
  const vTop = meet(0, top);
  const vEaves = [meet(-h, eave), meet(h, eave)];
  if (![vTop, ...vEaves].every(Number.isFinite)) return null;

  const walls: number[] = [];
  const tri = (a: V3, b: V3, c: V3) => walls.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
  // The front, from just under the slope (so no gap shows where it stands on the roof) up to the eaves and the gable's point.
  const sunk = Sf - 0.2;
  const fl = P(-h, D, sunk);
  const fr = P(h, D, sunk);
  const el = P(-h, D, eave);
  const er = P(h, D, eave);
  tri(fl, fr, er);
  tri(fl, er, el);
  if (pitched) tri(el, er, P(0, D, top));
  // The cheeks: from the front back along the slope to where the eaves meet it; their foot runs just under the slope.
  tri(fl, el, P(-h, vEaves[0] - 0.2 / t, eave));
  tri(fr, P(h, vEaves[1] - 0.2 / t, eave), er);

  // Its roof, a little over the front and the cheeks, and on into the main roof behind.
  const roof: number[] = [];
  const roofUv: number[] = [];
  const quad = (q: [V3, V3, V3, V3], uv: [number, number][]) => {
    for (const k of [0, 1, 2, 0, 2, 3]) {
      roof.push(q[k].x, q[k].y, q[k].z);
      roofUv.push(uv[k][0], uv[k][1]);
    }
  };
  let ridge: DormerMesh['ridge'] = null;
  const valleys: DormerMesh['valleys'] = [];
  if (pitched) {
    // Out over the cheeks the eaves are a little lower, so they meet the slope a little further down.
    const k = r / h;
    const lowEave = eave - OVER * k;
    const topIn = vTop - INTO;
    const up = (h + OVER) * Math.hypot(1, k);
    // Each half: from the ridge down to its eaves; on the tiles, along its eaves from the front and up the roof from the eaves.
    [-1, 1].forEach((side, n) => {
      const eaveIn = vEaves[n] + (OVER * k) / t - INTO;
      const q: [V3, V3, V3, V3] = [P(0, D + OVER, top), P(side * (h + OVER), D + OVER, lowEave), P(side * (h + OVER), eaveIn, lowEave), P(0, topIn, top)];
      const uv: [number, number][] = [[0, up], [0, 0], [D + OVER - eaveIn, 0], [D + OVER - topIn, up]];
      quad(q, uv);
      valleys.push({ a: P(side * h, vEaves[n], eave), b: P(0, vTop, top) });
    });
    ridge = { a: P(0, D + OVER, top), b: P(0, vTop, top) };
  } else {
    const vIn = Math.min(vTop, ...vEaves) - INTO;
    const s = h + OVER;
    quad([P(-s, D + OVER, top), P(s, D + OVER, top), P(s, vIn, top), P(-s, vIn, top)], [[0, 0], [W + 2 * OVER, 0], [W + 2 * OVER, D + OVER - vIn], [0, D + OVER - vIn]]);
    valleys.push({ a: P(-h, vEaves[0], top), b: P(0, vTop, top) }, { a: P(0, vTop, top), b: P(h, vEaves[1], top) });
    // The fascia round its front and sides, so the flat roof has an edge.
    const lo = top - FASCIA;
    const band = (a: V2, b: V2) => {
      tri({ ...a, z: lo }, { ...b, z: lo }, { ...b, z: top });
      tri({ ...a, z: lo }, { ...b, z: top }, { ...a, z: top });
    };
    band(at(-s, D + OVER), at(s, D + OVER));
    band(at(-s, D + OVER), at(-s, vIn));
    band(at(s, D + OVER), at(s, vIn));
  }
  // A window in the front, as tall as the wall under the eaves allows and not much wider than it is tall, within the cheeks.
  const wh = Math.min(1.1, front - 0.25);
  const ww = Math.min(1.2, W - 0.45, wh * 1.8);
  const window = ww >= 0.4 && wh >= 0.3 ? { at: P(0, D, Sf + 0.15 + wh / 2), out: d, w: ww, h: wh } : null;
  return { walls, roof, roofUv, ridge, valleys, window, top };
}

/**
 * The dormer's rectangle on the roof: its back edge (the middle of it), the way down the slope, the way across it, how deep it is
 * (back to front) and how wide (its front). The outline's two opposite sides that differ most in height are its back (the higher)
 * and its front; an outline that is not four-sided is boxed along the slope first.
 */
function frameOf(outline: V2[], heightAt: (p: V2) => number): { back: V2; d: V2; u: V2; D: number; W: number } | null {
  let q = outline;
  if (q.length !== 4) {
    if (q.length < 3) return null;
    const c = q.reduce((s, p) => ({ x: s.x + p.x / q.length, y: s.y + p.y / q.length }), { x: 0, y: 0 });
    const g = { x: heightAt({ x: c.x - 0.5, y: c.y }) - heightAt({ x: c.x + 0.5, y: c.y }), y: heightAt({ x: c.x, y: c.y - 0.5 }) - heightAt({ x: c.x, y: c.y + 0.5 }) };
    const gl = len(g);
    if (!(gl > 1e-6)) return null;
    const dn = { x: g.x / gl, y: g.y / gl };
    const ac = { x: -dn.y, y: dn.x };
    const us = q.map((p) => p.x * ac.x + p.y * ac.y);
    const vs = q.map((p) => p.x * dn.x + p.y * dn.y);
    const [u0, u1, v0, v1] = [Math.min(...us), Math.max(...us), Math.min(...vs), Math.max(...vs)];
    q = [[u0, v0], [u1, v0], [u1, v1], [u0, v1]].map(([a, b]) => ({ x: ac.x * a + dn.x * b, y: ac.y * a + dn.y * b }));
  }
  const mid = (k: number) => ({ x: (q[k].x + q[(k + 1) % 4].x) / 2, y: (q[k].y + q[(k + 1) % 4].y) / 2 });
  const hs = [0, 1, 2, 3].map((k) => heightAt(mid(k)));
  if (hs.some((v) => !Number.isFinite(v))) return null;
  // The pair of opposite sides with the greater fall between them runs across the slope.
  const k = Math.abs(hs[0] - hs[2]) >= Math.abs(hs[1] - hs[3]) ? 0 : 1;
  const [bk, fk] = hs[k] >= hs[k + 2] ? [k, k + 2] : [k + 2, k];
  const back = mid(bk);
  const front = mid(fk);
  const D = len(sub(front, back));
  if (D < 0.3) return null;
  const d = { x: (front.x - back.x) / D, y: (front.y - back.y) / D };
  const u = { x: -d.y, y: d.x };
  const W = len(sub(q[(fk + 1) % 4], q[fk]));
  if (W < 0.6) return null;
  return { back, d, u, D, W };
}
