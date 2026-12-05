/**
 * The finish of the 3D house: what the drawing works out beyond the mesh, so that the house looks built rather than boxed. A roof
 * colour that roofs come in; how each panel lies on the roof as drawn; where a chimney stands so that it is seated in the roof;
 * which step walls are low enough to be the roof's edge rather than wall; a skylight as a roof window square to its slope; the
 * few windows a gable end gets; and the soft edge of the picture on the ground. Pure maths in metres (x east, y north, z up), so
 * it is tested without a browser.
 */
import { openings, pointIn, type V2, type V3 } from '@/lib/estimator/house-mesh';

export type RGB = [number, number, number];

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** A colour written #rrggbb, or null when it is not one. */
export function hexColour(hex: string | null | undefined): RGB | null {
  return hex && /^#[0-9a-f]{6}$/i.test(hex) ? ([1, 3, 5].map((k) => parseInt(hex.slice(k, k + 2), 16)) as RGB) : null;
}

/** Hue (degrees round the colour wheel: red 0, green 120, blue 240), saturation and lightness (each 0 to 1). */
export function toHsl(c: RGB): { h: number; s: number; l: number } {
  const [r, g, b] = c.map((v) => clamp(v, 0, 255) / 255);
  const mx = Math.max(r, g, b);
  const mn = Math.min(r, g, b);
  const l = (mx + mn) / 2;
  if (mx === mn) return { h: 0, s: 0, l };
  const d = mx - mn;
  const s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
  const h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return { h: h * 60, s, l };
}

export function fromHsl(h: number, s: number, l: number): RGB {
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const part = (t: number) => {
    t = (((t % 1) + 1) % 1);
    return t < 1 / 6 ? p + (q - p) * 6 * t : t < 1 / 2 ? q : t < 2 / 3 ? p + (q - p) * (2 / 3 - t) * 6 : p;
  };
  const k = h / 360;
  return [part(k + 1 / 3), part(k), part(k - 1 / 3)].map((v) => Math.round(clamp(v, 0, 1) * 255)) as RGB;
}

/**
 * How strong a roof's colour is drawn at most, by its hue (degrees, strength): the reds, browns, pinks and plums that tiles are
 * and that an aerial picture shows them as, up to 0.32; the blue-greys of slate up to half that (a slate is never bright blue);
 * no green at all (a green over a roof is a tree or moss, not its covering); and smoothly from each to the next between them.
 */
const STRONGEST: [number, number][] = [[0, 0.32], [50, 0.32], [80, 0], [160, 0], [200, 0.16], [245, 0.16], [285, 0.32], [360, 0.32]];
/** A tiled or slated roof is kept this light and this dark, so that its courses show. */
const TILE_LIGHT = { from: 0.24, to: 0.46 };
/** A flat roof's covering is anything from dark felt to a white membrane, and has no courses to show. */
const SHEET_LIGHT = { from: 0.2, to: 0.86 };
/** A roof with no picture to go by, and a flat roof with none: dark felt. */
const PLAIN: RGB = [92, 88, 84];
const FELT: RGB = [74, 74, 76];

function strongest(h: number): number {
  const k = STRONGEST.findIndex(([at]) => at >= h);
  if (k <= 0) return STRONGEST[0][1];
  const [h0, s0] = STRONGEST[k - 1];
  const [h1, s1] = STRONGEST[k];
  return s0 + ((s1 - s0) * (h - h0)) / (h1 - h0);
}

const lum = (c: RGB) => 0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2];

/**
 * The colour of a roof from the picture over it (points sampled over its slopes). The slopes in shade are lit by the blue of the
 * sky alone, which turns them blue-grey whatever they are made of: the hue and the strength are those of the brighter half (the
 * slopes in the sun), shown as light as the whole roof is. Null with nothing to go by.
 */
export function roofTone(samples: RGB[]): RGB | null {
  if (!samples.length) return null;
  const sunlit = toHsl(sunlitHalf(samples));
  return fromHsl(sunlit.h, sunlit.s, toHsl(meanOf(samples)).l);
}

const meanOf = (cs: RGB[]) => [0, 1, 2].map((i) => cs.reduce((t, c) => t + c[i], 0) / cs.length) as RGB;

/** The average colour of the brighter half of some samples of the picture: over a roof, its slopes in the sun. */
function sunlitHalf(samples: RGB[]): RGB {
  return meanOf([...samples].sort((p, q) => lum(p) - lum(q)).slice(Math.floor(samples.length / 2)));
}

/**
 * The colour a roof is drawn. The AI check of the picture names the colour when it ran, and that is used as it is (only kept
 * light and dark enough for the courses to show). Otherwise it is the colour the picture shows over the roof (see roofTone), as
 * it is: the house stands on that picture, and a roof drawn browner or redder than the picture beside it reads as the wrong roof.
 * A plum stays a plum and a dusky pink a dusky pink. Only what no roof is is taken out: a colour stronger than roofs come in is
 * drawn weaker, and a green not at all (see STRONGEST); and the lightness is kept within what shows the courses. `mute` (0 to 1)
 * takes colour out, for the houses next door.
 */
export function roofColour(o: { ai?: RGB | null; picture?: RGB | null; mute?: number }): RGB {
  const keep = 1 - clamp(o.mute ?? 0, 0, 1);
  if (o.ai) {
    const { h, s, l } = toHsl(o.ai);
    return fromHsl(h, Math.min(0.6, s) * keep, clamp(l, 0.16, 0.6));
  }
  const { h, s, l } = toHsl(o.picture ?? PLAIN);
  return fromHsl(h, Math.min(strongest(h), s) * keep, clamp(l, TILE_LIGHT.from, TILE_LIGHT.to));
}

/** How much of its colour the roof of a house next door loses (0 to 1), so that it stands back a little behind ours. */
const THEIR_MUTE = 0.3;

/**
 * The roof of a house next door is the same roof as ours (the other half of one we share, or one of a row built alike) when the
 * picture shows it within this distance of our roof's colour (red, green and blue each 0 to 255).
 */
const SAME_ROOF = 24;

/**
 * The colour the roof of a house next door is drawn, from the picture over its own roof (points sampled over it): the colour it
 * is there, a little muted. The other half of a roof we share is then the same roof as ours, a shade quieter. Drawn grey beside
 * our coloured half, as every roof next door once was, one roof read as two materials. Where ours is drawn in the colour the AI
 * check named (`ours.ai`), a roof the picture shows as ours is (`ours.picture`, see SAME_ROOF) takes that colour too: drawn in
 * the picture's colour beside ours in the check's, the halves of one roof would again be two materials.
 */
export function theirRoofColour(seen: RGB[], ours: { ai?: RGB | null; picture?: RGB | null } = {}): RGB {
  const tone = roofTone(seen);
  const same = !!tone && !!ours.picture && Math.hypot(...tone.map((v, i) => v - ours.picture![i])) <= SAME_ROOF;
  return roofColour(ours.ai && same ? { ai: ours.ai, mute: THEIR_MUTE } : { picture: tone, mute: THEIR_MUTE });
}

/**
 * The colour of a roof that is not tiled or slated (felt, a membrane, lead, glazing, a plastic or metal sheet): the colour the
 * picture shows over it, as light or as dark as it is there, with no more colour than a roof has. Dark felt with no picture.
 */
export function sheetColour(picture: RGB | null): RGB {
  if (!picture) return FELT;
  const { h, s, l } = toHsl(picture);
  return fromHsl(h, Math.min(strongest(h), s), clamp(l, SHEET_LIGHT.from, SHEET_LIGHT.to));
}

/** A roof under this slope (9°) is a flat roof: no tile or slate is laid that flat. */
export const FLAT_ROOF = Math.tan((9 * Math.PI) / 180);
/**
 * A lower roof is not covered as the main roof is when the picture shows it this light (`light`), and at least `over` times as
 * bright as the main roof's slopes in the sun, or as tiles in the sun are (`tiles`, a brightness as `lum` gives it), whichever
 * is the brighter: tiles and slates in full sun come close to the one or the other, but not to both. Measured against the whole
 * main roof, a main roof in the shade of a tree or of the house was dark, and any sunlit lean-to was then "much paler" than it.
 */
const PALE = { light: 0.75, over: 1.25, tiles: 150 };
/**
 * A flat roof is in shade, and the picture shows nothing of its covering, when it is this much darker than the main roof's slopes
 * in the sun (`under`, as a share of their brightness) and leans blue (`hue`, with at least `strength`): lit by the sky alone. It
 * is then drawn as felt, as most flat roofs are, not in the blue-grey of the shadow (which the picture's own shadow darkens again).
 */
const SHADED = { under: 0.6, hue: { from: 180, to: 270 }, strength: 0.1 };

/** One roof of a house: how steep it is (rise over run), the heights of its lowest and highest points, its area, and the picture's colours at points over it. */
export type RoofSeen = { slope: number; foot: number; top: number; area: number; seen: RGB[] };

/**
 * How the roofs of one house are covered, from the picture over each of them. The slopes of the main roof are all covered alike,
 * and are one colour: `tone`, the picture's colour over them (see roofTone; null with no picture). The main roof is the biggest
 * slope and every roof that reaches as high as its eaves. Two kinds of roof are not part of it, and are drawn plain in the colour
 * the picture shows over each (`own`; null for a roof covered as the main roof is):
 *
 * - a flat roof, which is never tiled: a pale membrane and a dark felt both show as they are, and one in shade is felt (see
 *   SHADED);
 * - a roof wholly below the main roof's eaves (an extension, a lean-to, a conservatory) that the picture shows pale, and much
 *   paler than the main roof's slopes in the sun (see PALE): glazing or a sheet. One no paler than that is taken for the main
 *   roof's own covering, in the sun or in shade (shade is not a colour: a tiled lean-to in the shadow of the house is not drawn
 *   dark blue).
 *
 * Neither is counted in the main roof's colour: a pale flat roof beside a brown tiled one would turn it grey.
 */
export function roofCovers(roofs: RoofSeen[]): { tone: RGB | null; own: (RGB | null)[] } {
  const flat = roofs.map((r) => r.slope < FLAT_ROOF);
  const main = roofs.reduce<RoofSeen | null>((m, r, i) => (flat[i] || (m && m.area >= r.area) ? m : r), null);
  const low = roofs.map((r, i) => !flat[i] && !!main && r.top < main.foot);
  const mainSeen = roofs.flatMap((r, i) => (flat[i] || low[i] ? [] : r.seen));
  const tone = roofTone(mainSeen);
  const sun = mainSeen.length ? lum(sunlitHalf(mainSeen)) : null;
  const own = roofs.map((r, i) => {
    if (!flat[i] && !low[i]) return null;
    const seen = roofTone(r.seen);
    if (flat[i]) {
      const hsl = seen && toHsl(seen);
      const shaded = !!hsl && sun !== null && lum(seen) < SHADED.under * sun && hsl.s >= SHADED.strength && hsl.h >= SHADED.hue.from && hsl.h <= SHADED.hue.to;
      return shaded ? FELT : sheetColour(seen);
    }
    return seen && sun !== null && toHsl(seen).l >= PALE.light && lum(seen) >= PALE.over * Math.max(sun, PALE.tiles) ? sheetColour(seen) : null;
  });
  return { tone, own };
}

/**
 * The best plane through some points (least squares): z = a·x + b·y + c, and `off`, the furthest any of them is above or below
 * it. Null when they do not span a plane (fewer than three, or all in a line).
 */
export function fitPlane(pts: V3[]): { a: number; b: number; c: number; off: number } | null {
  const n = pts.length;
  if (n < 3) return null;
  const m = pts.reduce((s, p) => ({ x: s.x + p.x / n, y: s.y + p.y / n, z: s.z + p.z / n }), { x: 0, y: 0, z: 0 });
  let sxx = 0;
  let sxy = 0;
  let syy = 0;
  let sxz = 0;
  let syz = 0;
  for (const p of pts) {
    const x = p.x - m.x;
    const y = p.y - m.y;
    const z = p.z - m.z;
    sxx += x * x;
    sxy += x * y;
    syy += y * y;
    sxz += x * z;
    syz += y * z;
  }
  const det = sxx * syy - sxy * sxy;
  if (!(det > 1e-9 * (sxx + syy) * (sxx + syy)) || !Number.isFinite(det)) return null;
  const a = (sxz * syy - syz * sxy) / det;
  const b = (syz * sxx - sxz * sxy) / det;
  const c = m.z - a * m.x - b * m.y;
  let off = 0;
  for (const p of pts) off = Math.max(off, Math.abs(p.z - (a * p.x + b * p.y + c)));
  return { a, b, c, off };
}

export type PanelSeat = {
  /** The panel's own axes, each one unit long: across the slope, up it, and straight out of its face (across × up = normal). */
  across: V3;
  up: V3;
  normal: V3;
  /** The height of the surface it lies on, under its middle. */
  z: number;
  /** Whether it lies on the roof as drawn under it, or (over a fold of the drawn roof) at the tilt it was measured at. */
  on: 'drawn' | 'measured';
};

/** How far the drawn roof under a panel may be from one flat plane for the panel still to lie on it (a slight bend it bridges). */
const FLAT = 0.035;
/** A panel at its measured tilt is lifted to rest on the highest of the roof under it when no more than this does it. */
const LIFTS = 0.12;

/**
 * How a panel lies on the roof as drawn. The layout gives its middle (`at`), the way its slope faces (`az`, the compass bearing
 * of the way down it) and its pitch (`pt`), both in degrees and both as measured; `size` is the panel's own width across the slope
 * and length up it. The roof as drawn can differ from the measured plane (another plane's face drawn there, a roof made level),
 * and a panel tilted as measured then floats over it or cuts into it. So its tilt is taken from the drawn surface under it: the
 * best plane through the roof's height at its corners, the middles of its sides and its middle, lifted clear of the highest of
 * them. Its heading stays the layout's, so the rows stay in line. Where no one plane fits (its footprint is over a ridge, a
 * valley or a step) it keeps the measured tilt, at the height of the roof under the middle of it, and resting on the highest of
 * the roof under it where a small lift does that (over a ridge it then lies on its own slope). Null where there is no roof under it.
 */
export function panelSeat(heightAt: (p: V2) => number, at: V2, lie: { az: number; pt: number }, size: { across: number; along: number }, flat = FLAT): PanelSeat | null {
  const az = (lie.az * Math.PI) / 180;
  const pt = (lie.pt * Math.PI) / 180;
  const down = { x: Math.sin(az), y: Math.cos(az) };
  const side = { x: Math.cos(az), y: -Math.sin(az) };
  const hw = size.across / 2;
  const hl = (size.along / 2) * Math.cos(pt);
  // Its footprint from above, relative to its middle.
  const pts: V3[] = [];
  for (const s of [-1, 0, 1]) {
    for (const t of [-1, 0, 1]) {
      const x = side.x * s * hw + down.x * t * hl;
      const y = side.y * s * hw + down.y * t * hl;
      const z = heightAt({ x: at.x + x, y: at.y + y });
      if (Number.isFinite(z)) pts.push({ x, y, z });
    }
  }
  if (pts.length < 3) return null;
  const fit = fitPlane(pts);
  let a: number;
  let b: number;
  let z: number;
  let on: PanelSeat['on'];
  if (fit && fit.off <= flat) {
    ({ a, b } = fit);
    // Resting on the highest of the roof under it, so that no part of it is in the roof.
    z = fit.c + Math.max(0, ...pts.map((p) => p.z - (a * p.x + b * p.y + fit.c)));
    on = 'drawn';
  } else {
    const g = Math.tan(pt);
    a = -g * down.x;
    b = -g * down.y;
    // The height its plane would be at under its middle, to pass through each point of the roof under it: the middle one of those
    // is where most of it lies; the highest is where it would rest clear of all of it.
    const cs = pts.map((p) => p.z - a * p.x - b * p.y).sort((p, q) => p - q);
    const most = cs.length % 2 ? cs[(cs.length - 1) / 2] : (cs[cs.length / 2 - 1] + cs[cs.length / 2]) / 2;
    const top = cs[cs.length - 1];
    z = top - most <= LIFTS ? top : most;
    on = 'measured';
  }
  const n = Math.hypot(a, b, 1);
  const normal = { x: -a / n, y: -b / n, z: 1 / n };
  // Across the slope, the way the layout turned it, laid onto the plane; up the slope, square to that in the plane.
  const lift = a * side.x + b * side.y;
  const sl = Math.hypot(1, lift);
  const lay = { x: side.x / sl, y: side.y / sl, z: lift / sl };
  let up = cross(normal, lay);
  if (up.x * down.x + up.y * down.y > 0) up = { x: -up.x, y: -up.y, z: -up.z };
  return { across: cross(up, normal), up, normal, z, on };
}

const cross = (p: V3, q: V3): V3 => ({ x: p.y * q.z - p.z * q.y, y: p.z * q.x - p.x * q.z, z: p.x * q.y - p.y * q.x });

/** A step wall is all roof edge (fascia, barge board, flashing) when it is nowhere as tall as this along its whole length. */
const LOW_STEP = 0.45;
/** The band of roof edge along the top of a taller one, as deep as the fascia round the outside walls. */
const EDGE_BAND = 0.2;

/**
 * The step walls of a house (quads of x, y, z × 4: the foot at one end, the foot at the other, the top there, the top at the
 * first end) sorted into wall and roof edge, as quads laid out the same way. A step is the wall where one roof stands above
 * another. One that is low all along its length (a straight run of quads, end to end) is not a wall anyone would see: it is the
 * edge of the higher roof, and drawn as wall it reads as a white sliver on the tiles. So a low run is all roof edge, and a tall
 * one is wall with the roof's edge in a band along its top, as the outside walls have: where it runs down to nothing, the last of
 * it is edge too.
 */
export function stepFaces(steps: number[], o: { low?: number; band?: number } = {}): { wall: number[]; edge: number[] } {
  const low = o.low ?? LOW_STEP;
  const band = o.band ?? EDGE_BAND;
  type Q = { a: V2; b: V2; a0: number; b0: number; b1: number; a1: number; d: V2 };
  const qs: Q[] = [];
  for (let k = 0; k + 11 < steps.length; k += 12) {
    const a = { x: steps[k], y: steps[k + 1] };
    const b = { x: steps[k + 3], y: steps[k + 4] };
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    // Nothing to draw, and no direction to join a run by.
    if (!(len > 1e-4)) continue;
    qs.push({ a, b, a0: steps[k + 2], b0: steps[k + 5], b1: steps[k + 8], a1: steps[k + 11], d: { x: (b.x - a.x) / len, y: (b.y - a.y) / len } });
  }
  // Runs: quads that meet end to end in one straight line.
  const run = qs.map((_, i) => i);
  const find = (i: number): number => (run[i] === i ? i : (run[i] = find(run[i])));
  const meet = (p: V2, q: V2) => Math.hypot(p.x - q.x, p.y - q.y) < 2e-3;
  for (let i = 0; i < qs.length; i++) {
    for (let j = i + 1; j < qs.length; j++) {
      const p = qs[i];
      const q = qs[j];
      if (Math.abs(p.d.x * q.d.y - p.d.y * q.d.x) > 0.02) continue;
      if (meet(p.a, q.a) || meet(p.a, q.b) || meet(p.b, q.a) || meet(p.b, q.b)) run[find(i)] = find(j);
    }
  }
  const tallest = new Map<number, number>();
  qs.forEach((q, i) => {
    const r = find(i);
    tallest.set(r, Math.max(tallest.get(r) ?? 0, q.a1 - q.a0, q.b1 - q.b0));
  });
  const wall: number[] = [];
  const edge: number[] = [];
  qs.forEach((q, i) => {
    const whole = (tallest.get(find(i)) ?? 0) < low;
    // Where the band along its top starts, at each end (the foot, where the step is no taller than the band).
    const am = whole ? q.a0 : Math.max(q.a0, q.a1 - band);
    const bm = whole ? q.b0 : Math.max(q.b0, q.b1 - band);
    if (am - q.a0 > 1e-6 || bm - q.b0 > 1e-6) wall.push(q.a.x, q.a.y, q.a0, q.b.x, q.b.y, q.b0, q.b.x, q.b.y, bm, q.a.x, q.a.y, am);
    if (q.a1 - am > 1e-6 || q.b1 - bm > 1e-6) edge.push(q.a.x, q.a.y, am, q.b.x, q.b.y, bm, q.b.x, q.b.y, q.b1, q.a.x, q.a.y, q.a1);
  });
  return { wall, edge };
}

export type StackSeat = {
  /** Its footprint where it is drawn (moved, if it had to be), and the middle of that. */
  ring: V2[];
  centre: V2;
  /** It was found on the building's edge, or over a step between two roofs (and was moved off it, where there was room). */
  moved: boolean;
  /** Where its sides start, below all of the roof under it; the roof's height under its middle; and its top. */
  base: number;
  roof: number;
  top: number;
};

/** How far a stack is kept from the wall line and from a step between two roofs, so its side is never in line with either. */
const STACK_CLEAR = 0.06;
/** How far below the lowest of the roof under it its sides start. */
const STACK_SINK = 0.15;
/** A drop in the roof under it of more than this, with nothing between, is a step from one roof to another (not a slope). */
const STACK_STEP = 0.6;
/** The furthest a stack is moved to bring it inside the outline: one further out than this is not on this roof at all. */
const STACK_REACH = 1.5;
/** The least a stack shows above the highest of the roof round it. */
const STACK_SHOWS = 0.25;

const centroidOf = (r: V2[]): V2 => r.reduce((s, q) => ({ x: s.x + q.x / r.length, y: s.y + q.y / r.length }), { x: 0, y: 0 });

/** Every place something could be moved to within `reach`, `step` apart (5 cm), nearest first. */
function movesWithin(reach: number, step = 0.05): V2[] {
  const out: V2[] = [];
  const n = Math.ceil(reach / step);
  for (let i = -n; i <= n; i++) for (let j = -n; j <= n; j++) if (Math.hypot(i, j) * step <= reach + 1e-9) out.push({ x: i * step, y: j * step });
  return out.sort((p, q) => Math.hypot(p.x, p.y) - Math.hypot(q.x, q.y) || p.x - q.x || p.y - q.y);
}

/**
 * Whether a thing found on the roof is drawn. Everything is, but the small things standing on it (a vent, a flue, an aerial) only
 * when they could be one. Where the picture was checked (`reviewed`), that is the ones the check saw: a small bump in the heights
 * that the picture does not show is not drawn. Where it was not, it is the ones up to 0.6 m² and 1.2 m tall: a bigger low patch
 * is a bump in the heights and a thin tall reading is the edge of a higher roof beside it, and drawn as boxes they are dark slabs
 * and posts on a roof that has neither. (The panels still keep clear of them: that is decided where the roof is measured, not here.)
 */
export function stackDrawn(o: { kind: string; areaM2: number; heightM: number; ai?: string }, reviewed = false): boolean {
  if (o.kind !== 'vent' && o.kind !== 'aerial') return true;
  if (o.ai) return true;
  return !reviewed && o.areaM2 <= 0.6 && o.heightM <= 1.2;
}

/**
 * Whether a small thing that had to be moved to seat it (see seatStack) is drawn where it was moved to. A chimney is: chimneys
 * stand on the gable wall and on the wall between a house and its lean-to. So is anything the check of the picture saw. A vent
 * or an aerial that nothing but the heights show is not: found on the roof's edge, or over the step from one roof down to
 * another, it is that edge or that step read as a thing standing on the roof.
 */
export function movedStackDrawn(o: { kind: string; ai?: string }): boolean {
  return o.kind === 'chimney' || !!o.ai;
}

/**
 * Where a chimney stack (or a vent, a flue, an aerial's mast) stands so that it is seated in the roof. `footprint` is its outline
 * from above as it was found, `outline` the building's, `heightAt` the roof as drawn and `tall` how far it stands above the roof.
 *
 * - A footprint on or past the building's outline is moved inside it, as little as it takes; one more than STACK_REACH outside
 *   is on some other roof, and is left out (null) rather than left hanging in the air.
 * - A footprint over a step between two roofs (the eaves of the house over a lean-to, say) would stand half on each: a box
 *   against the wall of the higher one, clear of its roof. A stack by a higher roof rises past it, so it is moved onto the
 *   higher roof, as little as it takes (onto the lower one where the higher has no room for it).
 * - Its sides start below the lowest point of the roof under it, so no gap shows under it from any side, and its top stands
 *   `tall` above the roof under its middle and clear of the highest of the roof under it.
 */
export function seatStack(footprint: V2[], outline: V2[], heightAt: (p: V2) => number, tall: number): StackSeat | null {
  if (footprint.length < 3 || outline.length < 3) return null;
  const c = centroidOf(footprint);
  // Tested a little bigger than it is, so that it ends up clear of a wall line or a step, not in line with it.
  const grown = footprint.map((q) => {
    const l = Math.hypot(q.x - c.x, q.y - c.y) || 1;
    return { x: q.x + ((q.x - c.x) / l) * STACK_CLEAR, y: q.y + ((q.y - c.y) / l) * STACK_CLEAR };
  });
  // Points round its edge, and over it, 10 cm apart at most.
  const rim: V2[] = [];
  for (let k = 0; k < grown.length; k++) {
    const a = grown[k];
    const b = grown[(k + 1) % grown.length];
    const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 0.1));
    for (let s = 0; s < n; s++) rim.push({ x: a.x + ((b.x - a.x) * s) / n, y: a.y + ((b.y - a.y) * s) / n });
  }
  const xs = grown.map((q) => q.x);
  const ys = grown.map((q) => q.y);
  const over: V2[] = [...rim, c];
  for (let x = Math.min(...xs) + 0.05; x < Math.max(...xs); x += 0.1) {
    for (let y = Math.min(...ys) + 0.05; y < Math.max(...ys); y += 0.1) if (pointIn({ x, y }, grown)) over.push({ x, y });
  }
  const inside = (m: V2) => rim.every((q) => pointIn({ x: q.x + m.x, y: q.y + m.y }, outline));
  /** The roof under it there: its lowest and highest, and the biggest drop between one height and the next one down (a step). */
  const under = (m: V2) => {
    const hs = over.map((q) => heightAt({ x: q.x + m.x, y: q.y + m.y }));
    if (hs.some((v) => !Number.isFinite(v))) return null;
    hs.sort((p, q) => p - q);
    let drop = 0;
    let mid = hs[0];
    for (let k = 1; k < hs.length; k++) if (hs[k] - hs[k - 1] > drop) { drop = hs[k] - hs[k - 1]; mid = (hs[k] + hs[k - 1]) / 2; }
    return { lo: hs[0], hi: hs[hs.length - 1], drop, mid };
  };

  // 1. Inside the outline.
  let at = movesWithin(STACK_REACH).find((m) => inside(m));
  if (!at) return null;
  let roof = under(at);
  if (!roof) return null;
  const moved = at.x !== 0 || at.y !== 0 || roof.drop > STACK_STEP;
  // 2. Off a step between two roofs: onto the higher one, else the lower one.
  if (roof.drop > STACK_STEP) {
    const from = at;
    const step = roof;
    const size = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
    const moves = movesWithin(size + 0.4).map((m) => ({ x: from.x + m.x, y: from.y + m.y })).filter(inside);
    const on = (higher: boolean) => {
      for (const m of moves) {
        const r = under(m);
        if (r && r.drop <= STACK_STEP && (higher ? r.lo > step.mid : r.hi < step.mid)) return { m, r };
      }
      return null;
    };
    const clear = on(true) ?? on(false);
    if (clear) { at = clear.m; roof = clear.r; }
  }
  const move = at;
  const centre = { x: c.x + move.x, y: c.y + move.y };
  const here = heightAt(centre);
  return {
    ring: footprint.map((q) => ({ x: q.x + move.x, y: q.y + move.y })),
    centre,
    moved,
    base: roof.lo - STACK_SINK,
    roof: here,
    top: Math.max(here + tall, roof.hi + STACK_SHOWS),
  };
}

export type RoofWindow = {
  /** Its middle, from above; its width across the slope and its length up it; and how it lies on the roof. */
  at: V2;
  across: number;
  along: number;
  seat: PanelSeat;
};

/** A roof window is drawn no smaller than this each way, however small it was traced. */
const WINDOW_MIN = 0.45;
/** A roof window lies in one face of the roof: the roof under it may be no further than this from flat (it bridges no bend). */
const WINDOW_FLAT = 0.005;
/** A roof under this slope (4°) is flat: a window in it is square to its own outline, there being no slope to be square to. */
const LEVEL = Math.tan((4 * Math.PI) / 180);

/** An outline's area from above, and its middle by area. */
function areaOf(r: V2[]): { area: number; middle: V2 } {
  let a = 0;
  let x = 0;
  let y = 0;
  for (let i = 0; i < r.length; i++) {
    const p = r[i];
    const q = r[(i + 1) % r.length];
    const k = p.x * q.y - q.x * p.y;
    a += k;
    x += (p.x + q.x) * k;
    y += (p.y + q.y) * k;
  }
  return { area: Math.abs(a) / 2, middle: Math.abs(a) > 1e-9 ? { x: x / (3 * a), y: y / (3 * a) } : centroidOf(r) };
}

/**
 * A skylight as a roof window: a rectangle square to the slope it is in, as roof windows are fitted. The outline traced from the
 * picture is often a skewed patch of four or five sides, and drawn as it was traced it reads as a stain on the tiles. The
 * rectangle keeps the outline's middle, its proportions across and up the slope, and its area. The slope is the roof as drawn
 * under it; where the rectangle would lie over a fold of the roof (one traced across the ridge) or past the edge of the roof
 * (`inside` says whether a point is on it), it is moved, as little as it takes, to where all of it is on one slope. Null when
 * there is no roof under it.
 */
export function roofWindow(outline: V2[], heightAt: (p: V2) => number, inside: (p: V2) => boolean = () => true): RoofWindow | null {
  if (outline.length < 3) return null;
  const { area, middle } = areaOf(outline);
  if (!(area > 1e-4)) return null;
  // Its longest side: the way a window in a flat roof is turned.
  let long = { x: 1, y: 0 };
  let most = 0;
  outline.forEach((q, i) => {
    const n = outline[(i + 1) % outline.length];
    const l = Math.hypot(n.x - q.x, n.y - q.y);
    if (l > most) { most = l; long = { x: (n.x - q.x) / l, y: (n.y - q.y) / l }; }
  });
  type Try = RoofWindow & { fits: boolean };
  const tryAt = (p: V2): Try | null => {
    // The slope of the roof right there: over 4 cm, so on one face of it.
    const e = 0.02;
    const a = (heightAt({ x: p.x + e, y: p.y }) - heightAt({ x: p.x - e, y: p.y })) / (2 * e);
    const b = (heightAt({ x: p.x, y: p.y + e }) - heightAt({ x: p.x, y: p.y - e })) / (2 * e);
    const g = Math.hypot(a, b);
    // No roof there, or the foot of a step between two roofs.
    if (!Number.isFinite(g) || g > 3) return null;
    const down = g > LEVEL ? { x: -a / g, y: -b / g } : { x: -long.y, y: long.x };
    const side = { x: down.y, y: -down.x };
    const pt = Math.atan(g);
    const us = outline.map((q) => (q.x - middle.x) * side.x + (q.y - middle.y) * side.y);
    const vs = outline.map((q) => (q.x - middle.x) * down.x + (q.y - middle.y) * down.y);
    const wide = Math.max(...us) - Math.min(...us);
    const deep = Math.max(...vs) - Math.min(...vs);
    if (!(wide > 1e-6 && deep > 1e-6)) return null;
    // As big as the outline, in the proportions of its extent across and down the slope (measured from above, as the outline is).
    const k = Math.sqrt(area / (wide * deep));
    const across = Math.max(WINDOW_MIN, wide * k);
    const along = Math.max(WINDOW_MIN, (deep * k) / Math.cos(pt));
    const seat = panelSeat(heightAt, p, { az: (Math.atan2(down.x, down.y) * 180) / Math.PI, pt: (pt * 180) / Math.PI }, { across, along }, WINDOW_FLAT);
    if (!seat) return null;
    const hw = across / 2;
    const hl = (along / 2) * Math.cos(pt);
    const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([i, j]) => ({ x: p.x + side.x * i * hw + down.x * j * hl, y: p.y + side.y * i * hw + down.y * j * hl }));
    return { at: p, across, along, seat, fits: seat.on === 'drawn' && corners.every(inside) };
  };
  const strip = (w: Try): RoofWindow => ({ at: w.at, across: w.across, along: w.along, seat: w.seat });
  const first = tryAt(middle);
  if (first?.fits) return strip(first);
  for (const m of movesWithin((first ? Math.max(first.across, first.along) / 2 : 0.5) + 0.3, 0.1)) {
    const w = tryAt({ x: middle.x + m.x, y: middle.y + m.y });
    if (w?.fits) return strip(w);
  }
  // Nowhere near it is one clear slope: where it was traced, if that is on the roof at all.
  return first && inside(middle) ? strip(first) : null;
}

/**
 * How much of the picture on the ground shows at a point of it (`u` and `v` run from -1 to 1 across it): all of it over the
 * middle, none at its edges, fading out between over its outer part (`over`, as a share of its half-width) with the corners
 * rounded off, so that the picture melts into the page behind it and does not end in a hard square.
 */
export function edgeFade(u: number, v: number, over = 0.22): number {
  const r = Math.pow(Math.pow(Math.abs(u), 4) + Math.pow(Math.abs(v), 4), 1 / 4);
  const t = clamp((1 - r) / over, 0, 1);
  return t * t * (3 - 2 * t);
}

export type Opening = ReturnType<typeof openings>[number];

/** A side wall shorter than this gets no windows. */
const GABLE_MIN = 3;
/** One place for windows to every so many metres of a gable end, and at most this many places along it. */
const GABLE_EVERY = 6;
const GABLE_MOST = 3;
/** The stretch of wall one place is worked out on: room for one window and the wall either side of it. */
const GABLE_BAY = 2.8;
/** The room kept between a gable window's head and the roof line over it, on top of what a window under the eaves keeps. */
const GABLE_HEAD = 0.2;

/**
 * The windows of a gable end or side wall `len` long: few, as most have few. One place for every GABLE_EVERY metres of wall (one
 * at least, GABLE_MOST at most), evenly spaced, so a gable has its windows under its ridge. At each place there is a window to
 * each storey that fits under the roof line there, worked out as the front's are (see `openings`): `clear` is the lowest the roof
 * comes along a part of the wall, as `wallClear` gives it, so under the rake of a gable, a porch or a lean-to fewer storeys fit,
 * or none; a gable window keeps a little more room over its head. `rows` is how many rows of windows the fronts have: a side wall
 * gets no more (no window in the roof space of a gable). Positions are along the wall, as `openings` gives them.
 */
export function gableWindows(len: number, clear: (t0: number, t1: number) => number, o: { rows?: number } = {}): Opening[] {
  if (len < GABLE_MIN) return [];
  const rows = Math.max(0, o.rows ?? Infinity);
  const places = Math.max(1, Math.min(GABLE_MOST, Math.floor(len / GABLE_EVERY)));
  const out: Opening[] = [];
  for (let k = 0; k < places; k++) {
    const from = (len * (k + 0.5)) / places - GABLE_BAY / 2;
    const here = openings(GABLE_BAY, (t0, t1) => clear(from + t0, from + t1) - GABLE_HEAD, false).filter((w) => w.kind === 'window');
    for (const w of here.sort((p, q) => p.h - q.h).slice(0, rows)) out.push({ ...w, t: from + w.t });
  }
  return out;
}

/** Where the light in the picture comes from: its compass bearing, and how high it stands (both in degrees). */
const SUN_BEARING = 220;
const SUN_HEIGHT = 52;
/** The way to the sun from the house (x east, y north, z up), one unit long. */
export const SUN_WAY: V3 = {
  x: Math.sin((SUN_BEARING * Math.PI) / 180) * Math.cos((SUN_HEIGHT * Math.PI) / 180),
  y: Math.cos((SUN_BEARING * Math.PI) / 180) * Math.cos((SUN_HEIGHT * Math.PI) / 180),
  z: Math.sin((SUN_HEIGHT * Math.PI) / 180),
};

/** The glass of a solar panel: near black, with the blue of its cells in it. */
const PANEL_GLASS: RGB = [27, 34, 48];
/** How light that glass is drawn with no sun on it, and with the sun square on it, as shares of its colour. */
const GLASS_LIGHT = { shade: 0.8, sun: 1.2 };

/**
 * The colour a panel's glass is drawn, from the way the panel faces (`normal`: out of its face, one unit long): a little lighter
 * the more squarely the sun is on it, as everything in the picture is. The colour is worked out here and painted as it is. Lit
 * by the picture's lights as the roof is, glass mirrors the sun: from the side away from the sun whole arrays showed as pale as
 * the slates round them and read as empty frames. So where the camera stands has no say in it: a panel is as dark from one side
 * as from any other.
 */
export function panelGlass(normal: V3): RGB {
  const sunOn = clamp(normal.x * SUN_WAY.x + normal.y * SUN_WAY.y + normal.z * SUN_WAY.z, 0, 1);
  const light = GLASS_LIGHT.shade + (GLASS_LIGHT.sun - GLASS_LIGHT.shade) * sunOn;
  return PANEL_GLASS.map((v) => Math.round(v * light)) as RGB;
}

/** Panels whose slopes look within this many degrees of each other face the same way: they lie on one side of the roof. */
const SAME_WAY = 30;
/** A panel lying flatter than this (degrees) faces no way: there is no side of the house to see it from. */
const LYING_FLAT = 8;

/**
 * The way the panels shown face (a compass bearing, degrees): the way most of them do, from how each lies (`az` the way its slope
 * looks and `pt` its tilt, in degrees; the best panel first). Where as many face one way as another, it is the way of the better
 * panel. Null with no panel on a slope to go by. It was the way of the roof plane with room for the most panels, which is not
 * where the panels shown are when the roof has as much room on another side: the picture then opened on a side with one panel.
 */
export function panelsFace(panels: { az: number; pt: number }[]): number | null {
  const ways = panels.filter((p) => p.pt > LYING_FLAT && Number.isFinite(p.az)).map((p) => p.az);
  const apart = (a: number, b: number) => Math.abs(((((a - b) % 360) + 540) % 360) - 180);
  let most: number[] = [];
  for (const way of ways) {
    const together = ways.filter((w) => apart(w, way) <= SAME_WAY);
    if (together.length > most.length) most = together;
  }
  if (!most.length) return null;
  // The middle of the ways they face, as arrows laid end to end: 350 and 10 degrees have north between them, not south.
  const rad = Math.PI / 180;
  const east = most.reduce((sum, w) => sum + Math.sin(w * rad), 0);
  const north = most.reduce((sum, w) => sum + Math.cos(w * rad), 0);
  return (Math.atan2(east, north) / rad + 360) % 360;
}

/** The camera first stands this many degrees to one hand of square-on to the panels, so that two sides of the house show. */
const FIRST_TURN = 30;
/** Where the camera first stands with no panel face to go by (a compass bearing from the house): the south-east. */
const FIRST_PLAIN = 141;
/**
 * The camera leaves the lit hand for the other when this much less of our house is hidden behind next door from there (a share of
 * what is turned to the camera): by then a strip of wall is missing from the picture. With less between the two hands, the
 * light decides.
 */
const FIRST_CLEARLY = 0.03;

/**
 * What next door does to a view of our house: how many times a house there is in the way and would be taken out of the picture
 * (`out`), and how much of our house the houses left standing hide, as a share of what is turned to the camera (`hid`).
 */
export type InWay = { out: number; hid: number };

/**
 * Where the camera first stands (a compass bearing from the house, degrees), and the way the picture then turns by itself: 1 as
 * a compass is read (from north round by east), -1 the other way.
 */
export type FirstView = { bearing: number; turn: 1 | -1 };

/**
 * The first view of the house: from the side the panels face (`faces`, the way their slope looks), where the homeowner sees what
 * they are being offered. `inWay` says what next door does to the view from a bearing.
 *
 * The camera stands `FIRST_TURN` degrees to one hand of square-on, so that two sides of the house show: the hand the light comes
 * from, where the walls are lit, unless fewer houses next door are in the way from the other, or as many are and clearly less of
 * our house is hidden behind those left standing (the open side of a house joined on one side: two sides of it show from there,
 * and from the other hand its front beside next door). Where one is in the way from either hand and fewer are from square-on (a
 * house in a row, between deeper houses or their back wings), it stands square-on: the front shows whole with its neighbours
 * standing, where from a hand one of them lay across it or had to be taken out of the picture.
 *
 * The picture then turns toward the panels: from a hand round to square-on and on, from square-on toward the better hand. It
 * turned one way always, which from half the houses was away from the panels: in a quarter of a minute it looked along their wall.
 */
export function firstView(faces: number | null, inWay: (bearing: number) => InWay): FirstView {
  if (faces === null || !Number.isFinite(faces)) return { bearing: FIRST_PLAIN, turn: 1 };
  const at = (hand: -1 | 0 | 1) => (((faces + hand * FIRST_TURN) % 360) + 360) % 360;
  const fromSun = (hand: -1 | 1) => Math.abs(((at(hand) - SUN_BEARING + 540) % 360) - 180);
  const [lit, other] = fromSun(1) < fromSun(-1) ? ([1, -1] as const) : ([-1, 1] as const);
  const [fromLit, fromOther] = [inWay(at(lit)), inWay(at(other))];
  const hand = fromOther.out < fromLit.out || (fromOther.out === fromLit.out && fromOther.hid < fromLit.hid - FIRST_CLEARLY) ? other : lit;
  if (inWay(at(0)).out < Math.min(fromLit.out, fromOther.out)) return { bearing: at(0), turn: hand };
  return { bearing: at(hand), turn: hand === 1 ? -1 : 1 };
}

/**
 * Where the camera is, from the point it looks at (x east, y north, z up), once the picture has been tilted until the camera is
 * `fromAbove` radians from straight above that point. Tilting keeps it on its compass bearing (degrees) and as far away (`far`).
 */
export function tiltedTo(bearing: number, far: number, fromAbove: number): V3 {
  const r = (bearing * Math.PI) / 180;
  const away = Math.sin(fromAbove) * far;
  return { x: Math.sin(r) * away, y: Math.cos(r) * away, z: Math.cos(fromAbove) * far };
}

/**
 * How far from the point it looks at the camera must stand for the whole house to be in the picture from any side. The house is
 * taken as a drum, `radius` across from its middle and `height` tall; the camera looks down at `pitch` (radians) on a point `aim`
 * above the ground at the drum's middle, and sees `up` (radians) above and below that point and `across` to either side. `room`
 * is the share of the picture kept clear round the house.
 */
export function viewDistance(o: { radius: number; height: number; aim: number; pitch: number; up: number; across: number; room?: number }): number {
  const { radius: r, height: h, aim, pitch: p } = o;
  const keep = 1 - (o.room ?? 0.08);
  const [tu, ta] = [Math.tan(o.up * keep), Math.tan(o.across * keep)];
  // The foot of the drum on the camera's side is the lowest thing in the picture, and nearer than the point looked at.
  const foot = (aim * Math.cos(p) + r * Math.sin(p)) / tu + r * Math.cos(p) - aim * Math.sin(p);
  // Its top on the far side is the highest, and further off.
  const top = ((h - aim) * Math.cos(p) + r * Math.sin(p)) / tu - r * Math.cos(p) + (h - aim) * Math.sin(p);
  // Its sides, level with the point looked at.
  const side = r / ta;
  return Math.max(foot, top, side);
}

/**
 * A house next door that stands in the way is taken out of the picture, down to its footprint on the ground: nothing see-through
 * is laid over our house, and nothing solid left in front of it. It stands in the way when it hides `outside.on` of the outside
 * of our house that the camera would otherwise see (a tall block close by hides a corner of ours long before it hides a third of
 * it), or `all.on` of all of our house that is turned to the camera, a wall we share with next door counting `shared` of an
 * outside wall (the camera has come round to next door's side, and left standing next door would be most of the picture). It
 * comes back when it hides less than the `off` of both: it does not come and go as the view turns slowly past a mark.
 */
export const IN_THE_WAY = { outside: { on: 0.05, off: 0.015 }, all: { on: 0.3, off: 0.15 }, shared: 0.5 };

/** Some of our house as it is turned to the camera, in square metres as the camera sees them: of its outside (walls and roofs), and of the walls it shares with next door. */
export type Turned = { outside: number; shared: number };

/** The shares a house next door hides (`hid`) of what there is of our house on the camera's side (`seen`): of its outside, and of all of it. */
function sharesHidden(seen: Turned, hid: Turned): { outside: number; all: number } {
  const all = seen.outside + seen.shared * IN_THE_WAY.shared;
  return { outside: seen.outside > 0 ? hid.outside / seen.outside : 0, all: all > 0 ? (hid.outside + hid.shared * IN_THE_WAY.shared) / all : 0 };
}

/**
 * Whether a house next door is out of the picture: from what there is of our house on the camera's side (`seen`), what that
 * house hides of it (`hid`), and whether it was out before.
 */
export function inTheWay(seen: Turned, hid: Turned, was: boolean): boolean {
  const mark = was ? 'off' : 'on';
  const share = sharesHidden(seen, hid);
  return share.outside >= IN_THE_WAY.outside[mark] || share.all >= IN_THE_WAY.all[mark];
}

/** How a house next door is drawn: standing, pressed back to a slice against the wall we share (see stubOf), or let down. */
export type Away = 'up' | 'stub' | 'down';

/**
 * How a house next door is drawn, from what there is of our house on the camera's side (`seen`), what the house hides of it
 * (`hid`), what its slice against our wall would hide (`stubHid`; null for a house not joined to ours) and how it was drawn
 * before. A house in the way (see inTheWay) and joined to ours is pressed back to its slice, so that ours still reads as one of a
 * row; where the slice would still be in the way (from next door's side, where it stands right in front of our house) it is let
 * down into its footprint as a house standing apart is.
 */
export function awayFrom(seen: Turned, hid: Turned, stubHid: Turned | null, was: Away): Away {
  if (!inTheWay(seen, hid, was !== 'up')) return 'up';
  if (!stubHid) return 'down';
  // The slice stands against the wall we share, and hides it from next door's side as the house joined on does in life: only
  // what it hides of the outside of our house counts.
  return inTheWay(seen, { outside: stubHid.outside, shared: 0 }, was === 'down') ? 'down' : 'stub';
}

/**
 * What next door does to the view from one place, looked at from one height or from several (`looks`: for each, what there is of
 * our house on the camera's side, and what each house next door hides of it): how many times a house there is in the way over
 * all the looks, and how much of our house those left standing hide, on average over them. A house in the way is taken out, so
 * what it hides is not counted as hidden.
 */
export function nextDoorInWay(looks: { seen: Turned; hid: Turned[] }[]): InWay {
  let out = 0;
  let hidden = 0;
  for (const { seen, hid } of looks) {
    for (const h of hid) {
      if (inTheWay(seen, h, false)) out++;
      else hidden += sharesHidden(seen, h).all;
    }
  }
  return { out, hid: looks.length ? hidden / looks.length : 0 };
}

/** How long a house next door takes to go down into its footprint, or to stand up again (milliseconds). */
const SINK_MS = 240;

/**
 * How much of a house next door stands a moment later: 1 is all of it, 0 only its footprint. It goes down while it is in the way
 * (`down`) and stands up again when it is not, in SINK_MS either way: quick, but seen to move, where a house that blinks out of
 * the picture reads as a fault in it. `ms` is how long ago `stands` of it stood; it is never see-through on the way.
 */
export function standing(stands: number, down: boolean, ms: number): number {
  const step = Math.max(0, ms) / SINK_MS;
  return down ? Math.max(0, stands - step) : Math.min(1, stands + step);
}

/** How deep a house joined to ours is left standing against the wall we share, while it is out of the picture (metres). */
const STUB_M = 1.5;

/**
 * A house next door joined to ours, pressed back toward `at` along `out` to `keep` of its depth, and let down to `tall` of its
 * height (see stubOf).
 */
export type Stub = { at: V2; out: V2; keep: number; tall: number };

/**
 * How a house next door joined to ours is let down while it stands in the way: pressed back against the wall we share, and down
 * to the eaves of our house there. Let down into its footprint, a house joined on left our party wall bare: a mid-terrace or a
 * semi then read as a detached house with a windowless flank, which no terrace looks like. Pressed back and down, what is left
 * of it is a slice of its walls and roof as deep as STUB_M against our wall, and our house still reads as one of a row; and as
 * no part of the slice is higher than our eaves, our roof shows over it from next door's side, where a slice as tall as the
 * house stood right in front of it.
 *
 * `shared` are our walls whose outside is in this house (each from `a` to `b`, `out` its way out, `clear` the lowest our roof
 * comes along it, as `wallClear` gives it); it is pressed against the longest of them. `top` is the height of its highest
 * point. Null for a house not joined to ours; `keep` is 1 for one no deeper than a slice already, `tall` 1 for one no higher
 * than our eaves.
 */
export function stubOf(ring: V2[], shared: { a: V2; b: V2; out: V2; clear: number }[], top: number, deep = STUB_M): Stub | null {
  if (ring.length < 3 || !shared.length) return null;
  const w = shared.reduce((m, s) => (Math.hypot(s.b.x - s.a.x, s.b.y - s.a.y) > Math.hypot(m.b.x - m.a.x, m.b.y - m.a.y) ? s : m));
  const l = Math.hypot(w.out.x, w.out.y);
  if (!(l > 1e-9)) return null;
  const out = { x: w.out.x / l, y: w.out.y / l };
  const depth = Math.max(...ring.map((q) => (q.x - w.a.x) * out.x + (q.y - w.a.y) * out.y));
  const eaves = Math.min(...shared.map((s) => s.clear));
  return { at: w.a, out, keep: depth > deep ? deep / depth : 1, tall: top > eaves && eaves > 0 ? eaves / top : 1 };
}

/** Where a point of a house joined to ours is drawn while `stands` of its depth is left (1 all of it, 0 its slice). */
export function squashed(stub: Stub, stands: number, p: V2): V2 {
  const f = stub.keep + (1 - stub.keep) * clamp(stands, 0, 1);
  const d = (p.x - stub.at.x) * stub.out.x + (p.y - stub.at.y) * stub.out.y;
  return { x: p.x + (f - 1) * d * stub.out.x, y: p.y + (f - 1) * d * stub.out.y };
}
