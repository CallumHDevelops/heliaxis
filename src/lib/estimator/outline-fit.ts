/**
 * Lining a building's outline up on the height map, wall by wall.
 *
 * The outline comes from the map and the heights from a flight, and the two can sit a metre or more apart. A wall shows in the heights
 * as a drop: roof on the inside, ground (or a lower roof) on the outside. So every wall of the outline is given a profile: how big that
 * drop is at each place across it, from a few metres inside to a few metres outside. The outline is then slid, as one piece, to where
 * the most wall stands on a drop.
 *
 * Three things keep that honest:
 *   - A roof oversails its walls, so the drops sit a little outside every wall: a front and a back wall that both ask to move outward
 *     are both right, the roof is just wider. That "oversail" is found too, and not mistaken for a slide. It is found for each of
 *     the house's two directions on its own, because eaves stand out further than the verge of a gable does.
 *   - The outline only moves where its walls say so. A mid-terrace house has a front and a back and nothing to say where it sits along
 *     the row (its side walls are party walls, with roof both sides), so it is never slid along the row; a semi has one side wall,
 *     which may move it a little.
 *   - A slide has to earn its keep: so many metres of wall newly standing on a drop for every metre moved, from at least two walls.
 */

export type P2 = { x: number; y: number };

/** One wall of the outline and the height drop across it. */
export type WallProfile = {
  /** Which edge of the ring: from corner `edge` to the next. */
  edge: number;
  /** The wall's outward normal. */
  n: P2;
  len: number;
  mid: P2;
  /** The drop (m) at each place across the wall: `drop[i]` is at `(i - half) * STEP_M` along the normal; NaN where there are no heights. */
  drop: Float64Array;
};

export type OutlineFit = {
  /** The slide that puts the outline on the building, metres east and north (0, 0 when it is best left where it is). */
  x: number;
  y: number;
  /** How far the roof oversails the walls (m), along the house's main direction and across it: the drops sit this far outside the walls. */
  oversail: [number, number];
  /** Walls long enough to be looked at, and how many of those stand on a drop after the slide. */
  walls: number;
  onDrop: number;
  /** Metres of wall standing on a drop before and after the slide (a wall with a small drop counts for less). */
  before: number;
  after: number;
};

/** The spacing of the places looked at across a wall (m): the height map's own cell. */
export const STEP_M = 0.1;
/** How far each side of a wall its profile reaches (m). */
const REACH_M = 3;
/** The drop at a place is the half metre inside it less the half metre outside it. */
const WIN = 5;
/** Shorter walls say too little (and their profile is mostly their neighbours' corners). */
const MIN_WALL_M = 1.5;
/** A drop this small is a roof's own slope or a gutter, not a wall; one this big is as sure as a wall gets (a gable's height). */
const DROP_LOW_M = 0.8;
const DROP_FULL_M = 8;
/** The usual oversail (eaves and gutter), and how far from it one may be found. */
const OVERSAIL_M = 0.3;
const OVERSAIL_MIN_M = -0.1;
const OVERSAIL_MAX_M = 0.7;
/** How far the outline may be slid (m): along a direction with walls facing both ways, and along one with walls facing one way only. */
const MAX_SLIDE_M = 2.4;
const MAX_ONE_SIDED_M = 1.2;
/** Metres of wall that must newly stand on a drop for each metre the outline is slid. */
const SLIDE_COST = 1.5;
/** What an unusual oversail costs: this share of the walls it is found from, per square metre off the usual. */
const OVERSAIL_COST = 1;
/** A slide smaller than this is within what the map and the heights can tell apart: the outline stays where it is. */
const MIN_SLIDE_M = 0.4;
/** And a slide must be worth this much more than staying put (metres of wall on drops, costs taken off). */
const MIN_GAIN = 1;
/** The share of a direction's speaking wall that must stand on a drop after a slide along it. */
const AGREE = 0.6;

const median = (v: Float64Array, n: number): number => {
  const s = Array.from(v.subarray(0, n)).sort((a, b) => a - b);
  return s[Math.floor(n / 2)];
};

/** The profile of every wall long enough to have one. `zAt` is the height (m) at a place, NaN where it is not known. */
export function wallProfiles(ring: P2[], zAt: (x: number, y: number) => number): WallProfile[] {
  let area = 0;
  for (let k = 0; k < ring.length; k++) {
    const a = ring[k];
    const b = ring[(k + 1) % ring.length];
    area += a.x * b.y - b.x * a.y;
  }
  const turn = area > 0 ? 1 : -1;
  const half = Math.round(REACH_M / STEP_M);
  const out: WallProfile[] = [];
  for (let k = 0; k < ring.length; k++) {
    const a = ring[k];
    const b = ring[(k + 1) % ring.length];
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (len < MIN_WALL_M) continue;
    const d = { x: (b.x - a.x) / len, y: (b.y - a.y) / len };
    const n = { x: turn * d.y, y: -turn * d.x };
    // Places along the wall, kept clear of its ends (the next wall's own drop is there).
    const along: number[] = [];
    for (let s = 0.4; s <= len - 0.4 + 1e-9; s += 0.2) along.push(s);
    if (along.length < 3) continue;
    // The height across the wall: the middle value along it at each step, so a chimney, a dormer or a tree over one end is passed over.
    const z = new Float64Array(2 * half + 1);
    const zs = new Float64Array(along.length);
    for (let i = -half; i <= half; i++) {
      const t = i * STEP_M;
      let m = 0;
      for (const s of along) {
        const v = zAt(a.x + d.x * s + n.x * t, a.y + d.y * s + n.y * t);
        if (Number.isFinite(v)) zs[m++] = v;
      }
      z[i + half] = m >= along.length / 2 ? median(zs, m) : NaN;
    }
    const drop = new Float64Array(2 * half + 1).fill(NaN);
    for (let i = WIN; i < z.length - WIN; i++) {
      let ins = 0;
      let outs = 0;
      for (let j = 1; j <= WIN; j++) {
        ins += z[i - j];
        outs += z[i + j];
      }
      const v = (ins - outs) / WIN;
      if (Number.isFinite(v)) drop[i] = v;
    }
    out.push({ edge: k, n, len, mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, drop });
  }
  return out;
}

/**
 * How surely a wall moved `u` metres along its normal stands on a drop: 0 (no drop there) to 1 (a gable's height of drop). It rises
 * as the square root of the drop: a bungalow's wall counts for about half of a gable's, and it is never flat, so the best place for
 * a wall is exactly on the biggest drop and not anywhere near it.
 */
export function standing(w: WallProfile, u: number): number {
  const f = u / STEP_M + (w.drop.length - 1) / 2;
  const i = Math.floor(f);
  if (i < 0 || i + 1 >= w.drop.length) return 0;
  const a = w.drop[i];
  const b = w.drop[i + 1];
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
  const v = a + (b - a) * (f - i);
  return v <= DROP_LOW_M ? 0 : v >= DROP_FULL_M ? 1 : Math.sqrt((v - DROP_LOW_M) / (DROP_FULL_M - DROP_LOW_M));
}

/**
 * The slide that puts the outline on its building in the height map. Never throws; with too little to go on the slide is (0, 0).
 */
export function fitOutline(ring: P2[], zAt: (x: number, y: number) => number): OutlineFit {
  const none: OutlineFit = { x: 0, y: 0, oversail: [OVERSAIL_M, OVERSAIL_M], walls: 0, onDrop: 0, before: 0, after: 0 };
  if (ring.length < 3) return none;
  const walls = wallProfiles(ring, zAt);
  if (!walls.length) return none;
  // The house's two directions: the one most of its wall runs square to, and the one across it. Each wall belongs to the direction
  // its normal lies along (within 30 degrees), or to neither.
  let c4 = 0;
  let s4 = 0;
  for (const w of walls) {
    const a = Math.atan2(w.n.y, w.n.x) * 4;
    c4 += w.len * Math.cos(a);
    s4 += w.len * Math.sin(a);
  }
  const th = Math.atan2(s4, c4) / 4;
  const axes: [P2, P2] = [{ x: Math.cos(th), y: Math.sin(th) }, { x: -Math.sin(th), y: Math.cos(th) }];
  const COS30 = Math.cos(Math.PI / 6);
  /** Along which direction each wall faces (0 or 1, or -1 for neither) and which way along it (+1 or -1). */
  const side = walls.map((w): { k: 0 | 1 | -1; way: number } => {
    const d0 = w.n.x * axes[0].x + w.n.y * axes[0].y;
    const d1 = w.n.x * axes[1].x + w.n.y * axes[1].y;
    return Math.abs(d0) >= COS30 ? { k: 0, way: Math.sign(d0) } : Math.abs(d1) >= COS30 ? { k: 1, way: Math.sign(d1) } : { k: -1, way: 0 };
  });
  // How far each direction may slide. A wall only speaks when it has a drop within reach of where it stands. With such walls facing
  // both ways the outline is held from both sides; facing one way only (a semi's side wall: the other side is the party wall) it may
  // move less; with none (a mid-terrace along its row) it does not move in that direction at all.
  const speaks = (w: WallProfile, reach: number) => {
    for (let u = -reach; u <= reach + OVERSAIL_MAX_M + 1e-9; u += STEP_M) if (standing(w, u) >= 0.4) return true;
    return false;
  };
  const reachOf = ([0, 1] as const).map((k) => {
    const facing = (way: number, reach: number) => walls.reduce((a, w, i) => a + (side[i].k === k && side[i].way === way && speaks(w, reach) ? w.len : 0), 0);
    if (facing(1, MAX_SLIDE_M) >= 2 && facing(-1, MAX_SLIDE_M) >= 2) return MAX_SLIDE_M;
    return facing(1, MAX_ONE_SIDED_M) >= 2 || facing(-1, MAX_ONE_SIDED_M) >= 2 ? MAX_ONE_SIDED_M : 0;
  });
  const lenOf = ([0, 1] as const).map((k) => walls.reduce((a, w, i) => a + (side[i].k === k ? w.len : 0), 0));
  type State = { s: [number, number]; g: [number, number] };
  const copy = (st: State): State => ({ s: [st.s[0], st.s[1]], g: [st.g[0], st.g[1]] });
  const xy = (st: State) => ({ x: st.s[0] * axes[0].x + st.s[1] * axes[1].x, y: st.s[0] * axes[0].y + st.s[1] * axes[1].y });
  const stood = (st: State, i: number) => {
    const m = xy(st);
    const k = side[i].k;
    return standing(walls[i], walls[i].n.x * m.x + walls[i].n.y * m.y + (k === 0 ? st.g[0] : k === 1 ? st.g[1] : (st.g[0] + st.g[1]) / 2));
  };
  const onDrops = (st: State) => walls.reduce((a, w, i) => a + w.len * stood(st, i), 0);
  // What a slide and its oversails are worth: wall on drops, less the cost of moving and of unusual oversails.
  const worth = (st: State) => onDrops(st) - SLIDE_COST * Math.hypot(st.s[0], st.s[1]) - OVERSAIL_COST * (lenOf[0] * (st.g[0] - OVERSAIL_M) ** 2 + lenOf[1] * (st.g[1] - OVERSAIL_M) ** 2);
  // One direction at a time (the walls of one say nothing about the other): every slide and oversail along it, coarsely then finely.
  const settle = (slide: boolean): State => {
    let best: State = { s: [0, 0], g: [OVERSAIL_M, OVERSAIL_M] };
    let bv = worth(best);
    for (let sweep = 0; sweep < 2; sweep++) {
      for (const k of [0, 1] as const) {
        if (!lenOf[k]) continue;
        const reach = slide ? reachOf[k] : 0;
        const look = (s: number, g: number) => {
          if (Math.abs(s) > reach + 1e-9 || g < OVERSAIL_MIN_M - 1e-9 || g > OVERSAIL_MAX_M + 1e-9) return;
          const st = copy(best);
          st.s[k] = s;
          st.g[k] = g;
          const v = worth(st);
          if (v > bv + 1e-9) {
            bv = v;
            best = st;
          }
        };
        for (let g = OVERSAIL_MIN_M; g <= OVERSAIL_MAX_M + 1e-9; g += 0.1) for (let s = -reach; s <= reach + 1e-9; s += 0.1) look(s, g);
        const c = { s: best.s[k], g: best.g[k] };
        for (const dg of [-0.05, 0, 0.05]) for (const ds of [-0.05, 0, 0.05]) look(c.s + ds, c.g + dg);
      }
    }
    return best;
  };
  const r2 = (v: number) => Math.round(v * 100) / 100 + 0;
  const count = (st: State) => walls.filter((_, i) => stood(st, i) >= 0.3).length;
  const stay = settle(false);
  const before = onDrops(stay);
  const kept: OutlineFit = { x: 0, y: 0, oversail: [r2(stay.g[0]), r2(stay.g[1])], walls: walls.length, onDrop: count(stay), before: r2(before), after: r2(before) };
  // A direction only slides when its walls agree: most of the wall that speaks along it must stand on a drop afterwards. (Where one
  // wall of a pair is on its drop and the other is not, the roof is not the outline's shape there, and no slide will mend that.)
  let best = settle(true);
  for (let round = 0; round < 2; round++) {
    let dropped = false;
    for (const k of [0, 1] as const) {
      if (!best.s[k] || !reachOf[k]) continue;
      let spoke = 0;
      let stands = 0;
      walls.forEach((w, i) => {
        if (side[i].k !== k || !speaks(w, reachOf[k])) return;
        spoke += w.len;
        if (stood(best, i) >= 0.3) stands += w.len;
      });
      if (stands < AGREE * spoke) {
        reachOf[k] = 0;
        dropped = true;
      }
    }
    if (!dropped) break;
    best = settle(true);
  }
  const move = xy(best);
  if (Math.hypot(move.x, move.y) < MIN_SLIDE_M || worth(best) < worth(stay) + MIN_GAIN) return kept;
  // A slide needs two walls or more behind it (one wall alone may have found next door's drop, or a porch).
  const onDrop = count(best);
  if (onDrop < 2) return kept;
  return { x: r2(move.x), y: r2(move.y), oversail: [r2(best.g[0]), r2(best.g[1])], walls: walls.length, onDrop, before: r2(before), after: r2(onDrops(best)) };
}
