import { describe, expect, it } from 'vitest';
import { awayFrom, edgeFade, firstView, fitPlane, fromHsl, gableWindows, hexColour, IN_THE_WAY, inTheWay, movedStackDrawn, nextDoorInWay, panelGlass, panelSeat, panelsFace, roofColour, roofCovers, roofTone, roofWindow, seatStack, sheetColour, squashed, stackDrawn, standing, stepFaces, stubOf, SUN_WAY, theirRoofColour, tiltedTo, toHsl, viewDistance, type RGB } from '@/app/(site)/solar-estimator/house-finish';
import { buildHouse, pointIn, wallClear, type V2 } from '@/lib/estimator/house-mesh';

const tan = (deg: number) => Math.tan((deg * Math.PI) / 180);
const box = (x0: number, y0: number, x1: number, y1: number): V2[] => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];

describe('the roof colour', () => {
  // The picture's colour over the sunlit slopes of four real tiled roofs: a purple-grey, a plum, a dusky pink and a rose.
  const seen: RGB[] = [[113, 102, 121], [135, 100, 122], [142, 93, 112], [145, 90, 100]];

  it('is the colour the picture shows over the roof: a plum stays a plum, and none is turned to orange-brown', () => {
    for (const c of seen) roofColour({ picture: c }).forEach((v, i) => expect(Math.abs(v - c[i])).toBeLessThanOrEqual(1));
    // A stronger purple and a lighter pink than roofs come in are drawn weaker and darker, in the hue they are.
    for (const c of [[120, 80, 150], [200, 120, 170]] as RGB[]) {
      const out = toHsl(roofColour({ picture: c }));
      expect(Math.abs(out.h - toHsl(c).h)).toBeLessThan(3);
      expect(out.s).toBeLessThanOrEqual(0.33);
      expect(out.s).toBeGreaterThan(0.2);
      expect(out.l).toBeLessThanOrEqual(0.47);
    }
  });

  it('a slate roof stays the grey or blue-grey it is, also one the picture has turned a little towards purple', () => {
    // Averages over real slate roofs.
    for (const c of [[101, 109, 142], [109, 114, 136], [84, 92, 111]] as RGB[]) {
      const out = roofColour({ picture: c });
      expect(out[2]).toBeGreaterThanOrEqual(out[0]);
      expect(toHsl(out).s).toBeLessThanOrEqual(0.17);
    }
    // A slate the picture shows faintly violet is drawn so: it is not made grey, nor brown.
    const violet = fromHsl(258, 0.1, 0.4);
    roofColour({ picture: violet }).forEach((v, i) => expect(Math.abs(v - violet[i])).toBeLessThanOrEqual(1));
    // A grey with the faintest pink in it is still a grey.
    expect(toHsl(roofColour({ picture: [98, 96, 98] })).s).toBeLessThan(0.04);
  });

  it('a green is not shown at all, and a bright blue only as a slate\'s blue-grey', () => {
    // A green over a roof is a tree or moss: the roof is drawn grey.
    const green = roofColour({ picture: [70, 130, 80] });
    expect(toHsl(green).s).toBeLessThan(0.02);
    // A turquoise is all but grey too (with what little colour it keeps on the slate side).
    expect(toHsl(roofColour({ picture: [60, 200, 190] })).s).toBeLessThan(0.09);
    // A bright blue is a slate's blue-grey at most.
    const blue = toHsl(roofColour({ picture: [60, 100, 190] }));
    expect(blue.s).toBeLessThanOrEqual(0.17);
    expect(blue.h).toBeGreaterThan(195);
    expect(blue.h).toBeLessThan(240);
  });

  it('keeps the colours roofs are made of: terracotta, brown, slate grey and blue-grey', () => {
    const terracotta = toHsl(roofColour({ picture: [150, 88, 62] }));
    expect(terracotta.h).toBeGreaterThan(8);
    expect(terracotta.h).toBeLessThan(25);
    expect(terracotta.s).toBeGreaterThan(0.25);
    // A brown and a slate within what roofs are come back as they went in.
    for (const c of [[106, 85, 80], [84, 92, 104], [98, 96, 94]] as RGB[]) {
      const out = roofColour({ picture: c });
      out.forEach((v, i) => expect(Math.abs(v - c[i])).toBeLessThanOrEqual(1));
    }
  });

  it('the colour measured in the picture wins over the one the AI check names, which is used only with no picture', () => {
    const ai = hexColour('#6a5550');
    expect(ai).toEqual([106, 85, 80]);
    // A plum roof the check called a brown: the roof is the plum the picture beside it shows.
    const plum: RGB = [134, 106, 127];
    expect(roofColour({ ai, picture: plum })).toEqual(roofColour({ picture: plum }));
    // With no picture to measure, the named colour, as it is.
    const named = roofColour({ ai });
    named.forEach((v, i) => expect(Math.abs(v - ai![i])).toBeLessThanOrEqual(1));
    expect(roofColour({ ai, picture: null })).toEqual(named);
    // Even a colour roofs seldom are (a green metal roof), when the check is all there is to go by.
    const green = roofColour({ ai: hexColour('#4f6b57') });
    expect(green[1]).toBeGreaterThan(green[0]);
    expect(hexColour('6a5550')).toBeNull();
    expect(hexColour('#6a555')).toBeNull();
    expect(hexColour(null)).toBeNull();
  });

  it('keeps a roof light and dark enough for the tiles to show, and mutes the houses next door', () => {
    expect(toHsl(roofColour({ picture: [250, 250, 250] })).l).toBeLessThanOrEqual(0.47);
    expect(toHsl(roofColour({ picture: [5, 5, 5] })).l).toBeGreaterThanOrEqual(0.23);
    expect(toHsl(roofColour({ ai: [255, 255, 255] })).l).toBeLessThanOrEqual(0.61);
    const ours = toHsl(roofColour({ picture: [150, 88, 62] }));
    const theirs = toHsl(roofColour({ picture: [150, 88, 62], mute: 0.6 }));
    expect(theirs.s).toBeLessThan(ours.s * 0.5);
    // No picture at all: a plain grey.
    expect(toHsl(roofColour({})).s).toBeLessThan(0.09);
  });

  it('takes the colour from the slopes in the sun: the shaded ones are blue whatever the roof is made of', () => {
    // A red-brown tile roof, one slope in the sun and the other in shade (lit by the sky alone).
    const sun: RGB = [168, 112, 98];
    const shade: RGB = [78, 80, 104];
    const tone = roofTone([...Array(50).fill(sun), ...Array(50).fill(shade)])!;
    // The plain average over both is a dull pink-purple: the tone is the tile's own hue and strength, as light as the whole roof.
    const whole = toHsl([123, 96, 101]);
    expect(whole.h).toBeGreaterThan(330);
    expect(Math.abs(toHsl(tone).h - toHsl(sun).h)).toBeLessThan(2);
    expect(Math.abs(toHsl(tone).s - toHsl(sun).s)).toBeLessThan(0.02);
    expect(Math.abs(toHsl(tone).l - whole.l)).toBeLessThan(0.01);
    const drawn = toHsl(roofColour({ picture: tone }));
    expect(drawn.h).toBeGreaterThan(5);
    expect(drawn.h).toBeLessThan(25);
    expect(drawn.s).toBeGreaterThan(0.2);
    // A slate roof is the same blue-grey in sun and shade, and stays so.
    const slate = roofTone([...Array(50).fill([128, 134, 160] as RGB), ...Array(50).fill([84, 90, 116] as RGB)])!;
    const slateDrawn = roofColour({ picture: slate });
    expect(slateDrawn[2]).toBeGreaterThan(slateDrawn[0]);
    // One colour all over is that colour; nothing to go by is nothing.
    roofTone([[106, 85, 80], [106, 85, 80], [106, 85, 80]])!.forEach((v, i) => expect(Math.abs(v - [106, 85, 80][i])).toBeLessThanOrEqual(1));
    expect(roofTone([])).toBeNull();
  });

  it('a roof whose sunlit slopes are light in the picture is as strong a colour as they are there', () => {
    // A rose-red tile roof as an aerial picture shows it: salmon pink in the sun, a dull plum in shade.
    const sun = fromHsl(348, 0.24, 0.6);
    const shade = fromHsl(296, 0.13, 0.35);
    const tone = toHsl(roofTone([...Array(50).fill(sun), ...Array(50).fill(shade)])!);
    expect(Math.abs(tone.h - 348)).toBeLessThan(3);
    // Darkened by taking the same share off red, green and blue it would be a third weaker, and the roof a dull pink-brown.
    expect(tone.s).toBeGreaterThan(0.22);
    expect(tone.l).toBeLessThan(0.5);
  });

  it('the roof of a house next door keeps the colour the picture shows over it, a shade quieter than ours', () => {
    // The two halves of one plum roof: each half in the sun on one side and in shade on the other.
    const half = [...Array(40).fill([150, 104, 128] as RGB), ...Array(40).fill([96, 84, 106] as RGB)];
    const ours = toHsl(roofColour({ picture: roofTone(half) }));
    const theirs = toHsl(theirRoofColour(half));
    // The same roof: the hue ours is, most of its strength, and as light. Not a grey roof beside a plum one.
    expect(Math.abs(theirs.h - ours.h)).toBeLessThan(3);
    expect(theirs.s).toBeGreaterThan(ours.s * 0.6);
    expect(theirs.s).toBeLessThan(ours.s);
    expect(Math.abs(theirs.l - ours.l)).toBeLessThan(0.02);
    // With no picture over it, a plain grey.
    expect(toHsl(theirRoofColour([])).s).toBeLessThan(0.09);
  });

  it('the other half of a roof we share is drawn the hue ours is, a shade quieter, whatever the AI check named', () => {
    // Our half and next door's half of one plum roof, which the AI check named a brown.
    const half = [...Array(40).fill([150, 104, 128] as RGB), ...Array(40).fill([96, 84, 106] as RGB)];
    const ours = toHsl(roofColour({ ai: hexColour('#6a5550'), picture: roofTone(half) }));
    const theirs = toHsl(theirRoofColour(half));
    // One roof, one material: both halves are the plum the picture shows.
    expect(Math.abs(theirs.h - ours.h)).toBeLessThan(3);
    expect(theirs.s).toBeLessThan(ours.s);
    expect(Math.abs(theirs.h - toHsl(hexColour('#6a5550')!).h)).toBeGreaterThan(20);
    // A grey slate roof next door is not ours: it keeps the grey the picture shows.
    const slate = toHsl(theirRoofColour(Array(40).fill([101, 109, 142]) as RGB[]));
    expect(Math.abs(slate.h - ours.h)).toBeGreaterThan(40);
  });

  it('a flat roof is the colour the picture shows over it, pale or dark, and dark felt with no picture', () => {
    // A white membrane and a pale grey felt stay pale; a dark felt stays dark.
    expect(toHsl(sheetColour([216, 219, 219])).l).toBeGreaterThan(0.8);
    expect(toHsl(sheetColour([165, 173, 177])).l).toBeGreaterThan(0.6);
    expect(toHsl(sheetColour([70, 72, 78])).l).toBeLessThan(0.32);
    // Never a glaring white, and no colour roofs do not come in (the green of a tree over it).
    expect(toHsl(sheetColour([255, 255, 255])).l).toBeLessThanOrEqual(0.87);
    expect(toHsl(sheetColour([120, 190, 130])).s).toBeLessThan(0.02);
    expect(sheetColour(null)).toEqual([74, 74, 76]);
    expect(toHsl(sheetColour(null)).l).toBeLessThan(0.32);
  });

  describe('which roofs are covered as the main roof is', () => {
    // A brown tile roof with eaves at 5 m and its ridge at 8 m: one slope in the sun, one in shade.
    const sun: RGB = [168, 112, 98];
    const shade: RGB = [78, 80, 104];
    const slope = (seen: RGB, area = 40) => ({ slope: tan(35), foot: 5, top: 8, area, seen: Array(60).fill(seen) as RGB[] });
    const main = [slope(sun), slope(shade)];
    const mainTone = roofTone([...main[0].seen, ...main[1].seen])!;

    it('a flat roof is drawn in its own colour, and is not counted in the colour of the main roof', () => {
      // A pale flat-roofed extension beside it, as big as a slope.
      const flat = { slope: tan(2), foot: 2.6, top: 2.7, area: 40, seen: Array(60).fill([205, 208, 210]) as RGB[] };
      const { tone, own } = roofCovers([...main, flat]);
      expect(tone).toEqual(mainTone);
      // Counted in, it would wash the brown out to a pale grey-pink.
      expect(toHsl(tone!).s).toBeGreaterThan(toHsl(roofTone([...main[0].seen, ...main[1].seen, ...flat.seen])!).s + 0.05);
      expect(own.slice(0, 2)).toEqual([null, null]);
      expect(toHsl(own[2]!).l).toBeGreaterThan(0.75);
      // A dark felt one is drawn dark, and one with no picture over it as felt.
      expect(toHsl(roofCovers([...main, { ...flat, seen: Array(60).fill([70, 72, 78]) }]).own[2]!).l).toBeLessThan(0.32);
      expect(roofCovers([...main, { ...flat, seen: [] }]).own[2]).toEqual([74, 74, 76]);
    });

    it('a lower roof the picture shows pale is glazing or a sheet, and is drawn so', () => {
      // A conservatory under the eaves: white in the picture.
      const glazed = { slope: tan(18), foot: 2, top: 2.7, area: 9, seen: Array(20).fill([222, 221, 224]) as RGB[] };
      const { tone, own } = roofCovers([...main, glazed]);
      expect(tone).toEqual(mainTone);
      expect(own.slice(0, 2)).toEqual([null, null]);
      expect(toHsl(own[2]!).l).toBeGreaterThan(0.8);
    });

    it('a flat roof in the shadow of the house is felt, not the blue-grey of the shadow', () => {
      const flat = (seen: RGB) => ({ slope: tan(2), foot: 2.6, top: 2.7, area: 12, seen: Array(30).fill(seen) as RGB[] });
      // Dark and blue in the picture, lit by the sky alone: the picture shows nothing of its covering.
      expect(roofCovers([...main, flat([40, 46, 84])]).own[2]).toEqual([74, 74, 76]);
      // A blue-grey felt in the sun, about as bright as the tiles, keeps the colour the picture shows.
      const sunny = toHsl(roofCovers([...main, flat([112, 120, 140])]).own[2]!);
      expect(sunny.h).toBeGreaterThan(200);
      expect(sunny.s).toBeGreaterThan(0.08);
      // A dark brown roof is not shade: it is drawn dark brown.
      const brown = toHsl(roofCovers([...main, flat([62, 48, 40])]).own[2]!);
      expect(brown.h).toBeLessThan(40);
      expect(brown.s).toBeGreaterThan(0.1);
    });

    it('a lean-to in the sun beside a main roof in shade is tiled: it is pale only beside tiles in the sun', () => {
      // A main roof under a tree: dark all over.
      const shaded = [slope([72, 64, 60]), slope([60, 57, 58])];
      const lower = (seen: RGB) => ({ slope: tan(20), foot: 2.2, top: 3.4, area: 10, seen: Array(20).fill(seen) as RGB[] });
      // A light pink tiled lean-to in full sun is much brighter than that roof, but no paler than tiles in the sun are.
      expect(roofCovers([...shaded, lower([235, 165, 150])]).own[2]).toBeNull();
      // A conservatory is still glazing.
      expect(toHsl(roofCovers([...shaded, lower([222, 221, 224])]).own[2]!).l).toBeGreaterThan(0.8);
    });

    it('a lower roof no paler than tiles in the sun is tiled as the main roof is, in the sun or in shade', () => {
      const lower = (seen: RGB) => ({ slope: tan(20), foot: 2.2, top: 3.4, area: 10, seen: Array(20).fill(seen) as RGB[] });
      // A lean-to in the shadow of the house (dark blue in the picture), one in full sun, and a light pink one in strong sun.
      for (const seen of [[38, 35, 74], sun, [203, 167, 173]] as RGB[]) {
        const { tone, own } = roofCovers([...main, lower(seen)]);
        expect(own).toEqual([null, null, null]);
        // Shade and sun on a lean-to say nothing of the main roof's colour.
        expect(tone).toEqual(mainTone);
      }
    });

    it('a roof that reaches the height of the main roof is part of it, however pale', () => {
      // A slope from the eaves up, bright in the sun: counted in the main roof's colour, and drawn in it.
      const bright = { slope: tan(30), foot: 4.8, top: 6.5, area: 12, seen: Array(20).fill([222, 221, 224]) as RGB[] };
      const { tone, own } = roofCovers([...main, bright]);
      expect(own).toEqual([null, null, null]);
      expect(tone).not.toEqual(mainTone);
    });

    it('with no picture there is no colour to go by: a flat roof is felt, and the rest is as the main roof', () => {
      const bare = (r: { slope: number; foot: number; top: number; area: number }) => ({ ...r, seen: [] as RGB[] });
      const { tone, own } = roofCovers([bare(main[0]), bare(main[1]), { slope: 0, foot: 2.5, top: 2.5, area: 12, seen: [] }, { slope: tan(20), foot: 2.2, top: 3.4, area: 10, seen: [] }]);
      expect(tone).toBeNull();
      expect(own).toEqual([null, null, [74, 74, 76], null]);
      // A house with only a flat roof has no main roof: its roof is felt.
      expect(roofCovers([{ slope: 0, foot: 2.5, top: 2.5, area: 30, seen: [] }])).toEqual({ tone: null, own: [[74, 74, 76]] });
    });
  });

  it('changes smoothly round the colour wheel: no hue sits on a sudden change of colour', () => {
    let last = roofColour({ picture: fromHsl(0, 0.3, 0.4) });
    for (let h = 1; h <= 360; h++) {
      const c = roofColour({ picture: fromHsl(h, 0.3, 0.4) });
      c.forEach((v, i) => expect(Math.abs(v - last[i])).toBeLessThanOrEqual(6));
      last = c;
    }
  });
});

describe('the best plane through some points', () => {
  it('finds a plane the points lie on, and how far the worst of them is off it', () => {
    const z = (x: number, y: number) => 0.4 * x - 0.7 * y + 6;
    const pts = [[0, 0], [1, 0], [0, 2], [1, 2], [0.5, 1]].map(([x, y]) => ({ x, y, z: z(x, y) }));
    const f = fitPlane(pts)!;
    expect(f.a).toBeCloseTo(0.4, 9);
    expect(f.b).toBeCloseTo(-0.7, 9);
    expect(f.c).toBeCloseTo(6, 9);
    expect(f.off).toBeLessThan(1e-9);
    // One point lifted: the plane no longer fits them all.
    expect(fitPlane([...pts.slice(0, 4), { x: 0.5, y: 1, z: z(0.5, 1) + 0.5 }])!.off).toBeGreaterThan(0.09);
  });
  it('is null for points that do not span a plane', () => {
    expect(fitPlane([{ x: 0, y: 0, z: 1 }, { x: 1, y: 1, z: 2 }])).toBeNull();
    expect(fitPlane([{ x: 0, y: 0, z: 1 }, { x: 1, y: 1, z: 2 }, { x: 2, y: 2, z: 9 }])).toBeNull();
  });
});

describe('a panel on the roof as drawn', () => {
  const size = { across: 1.05, along: 1.76 };
  // The panel's corners in 3D, from its seat.
  const corners = (at: V2, s: NonNullable<ReturnType<typeof panelSeat>>) =>
    [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([i, j]) => ({
      x: at.x + s.across.x * i * (size.across / 2) + s.up.x * j * (size.along / 2),
      y: at.y + s.across.y * i * (size.across / 2) + s.up.y * j * (size.along / 2),
      z: s.z + s.across.z * i * (size.across / 2) + s.up.z * j * (size.along / 2),
    }));
  const unit = (v: { x: number; y: number; z: number }) => Math.hypot(v.x, v.y, v.z);
  const dot = (p: { x: number; y: number; z: number }, q: { x: number; y: number; z: number }) => p.x * q.x + p.y * q.y + p.z * q.z;

  it('lies on the measured plane where that is the roof drawn: a south slope at 35°', () => {
    const t = tan(35);
    const roof = (p: V2) => 8 + t * p.y;
    const s = panelSeat(roof, { x: 1, y: -2 }, { az: 180, pt: 35 }, size)!;
    expect(s.on).toBe('drawn');
    expect(s.z).toBeCloseTo(roof({ x: 1, y: -2 }), 9);
    // Facing south and up, at 35° from straight up.
    expect(s.normal.x).toBeCloseTo(0, 9);
    expect(s.normal.y).toBeCloseTo(-Math.sin((35 * Math.PI) / 180), 9);
    expect(s.normal.z).toBeCloseTo(Math.cos((35 * Math.PI) / 180), 9);
    expect(s.up.y).toBeGreaterThan(0);
    expect(s.up.z).toBeGreaterThan(0);
    for (const c of corners({ x: 1, y: -2 }, s)) expect(c.z).toBeCloseTo(roof(c), 9);
  });

  it('takes its tilt from the roof drawn under it where that differs from the measured slope, so it neither floats nor cuts in', () => {
    // Measured at 35° facing south; drawn there, another plane: 22°, facing a little west of south.
    const roof = (p: V2) => 6 + tan(22) * (0.94 * p.y + 0.34 * p.x);
    const at = { x: 2, y: 1 };
    const s = panelSeat(roof, at, { az: 180, pt: 35 }, size)!;
    expect(s.on).toBe('drawn');
    for (const c of corners(at, s)) expect(c.z).toBeCloseTo(roof(c), 9);
    // Its heading is still the layout's: its sides run north-south on the plan, its top edge east-west.
    expect(s.across.y).toBeCloseTo(0, 9);
    expect(Math.abs(s.across.x)).toBeGreaterThan(0.9);
    // Three axes one unit long, square to each other, the right way round.
    for (const v of [s.across, s.up, s.normal]) expect(unit(v)).toBeCloseTo(1, 9);
    expect(dot(s.across, s.up)).toBeCloseTo(0, 9);
    expect(dot(s.across, s.normal)).toBeCloseTo(0, 9);
    expect(dot(s.up, s.normal)).toBeCloseTo(0, 9);
    const cr = { x: s.across.y * s.up.z - s.across.z * s.up.y, y: s.across.z * s.up.x - s.across.x * s.up.z, z: s.across.x * s.up.y - s.across.y * s.up.x };
    expect(dot(cr, s.normal)).toBeCloseTo(1, 9);
  });

  it('lies level on a roof drawn level', () => {
    const s = panelSeat(() => 3, { x: 0, y: 0 }, { az: 250, pt: 30 }, size)!;
    expect(s.on).toBe('drawn');
    expect(s.normal.z).toBeCloseTo(1, 9);
    expect(s.z).toBeCloseTo(3, 9);
  });

  it('keeps the measured tilt over a fold of the drawn roof, at the height most of it agrees on', () => {
    // A ridge along y = 0, 35° each side; the panel belongs to the south slope and its top edge reaches 0.3 m past the ridge.
    const t = tan(35);
    const roof = (p: V2) => 8 - t * Math.abs(p.y);
    const half = (size.along / 2) * Math.cos((35 * Math.PI) / 180);
    const at = { x: 0, y: 0.3 - half };
    const s = panelSeat(roof, at, { az: 180, pt: 35 }, size)!;
    expect(s.on).toBe('measured');
    expect(s.normal.y).toBeCloseTo(-Math.sin((35 * Math.PI) / 180), 9);
    // On its own slope: its bottom corners are on the roof.
    const cs = corners(at, s);
    for (const c of cs.filter((q) => q.y < 0)) expect(c.z).toBeCloseTo(roof(c), 6);
    // The same when its middle is just past the ridge but most of it is not: it still lies on its own slope.
    const far = { x: 0, y: 0.05 };
    const s2 = panelSeat(roof, far, { az: 180, pt: 35 }, { across: 1.76, along: 1.05 })!;
    expect(s2.on).toBe('measured');
    expect(s2.z).toBeCloseTo(8 + t * 0.05, 6);
  });

  it('bridges a slight bend, resting on the highest of the roof under it', () => {
    // 35° below y = 0 and 33° above it: the two meet in a hump the panel sits across.
    const roof = (p: V2) => 8 + (p.y < 0 ? tan(35) : tan(33)) * p.y;
    const at = { x: 0, y: 0 };
    const s = panelSeat(roof, at, { az: 180, pt: 35 }, size)!;
    expect(s.on).toBe('drawn');
    const plane = (p: V2) => s.z - ((p.x - at.x) * s.normal.x + (p.y - at.y) * s.normal.y) / s.normal.z;
    for (let y = -0.7; y <= 0.7; y += 0.1) expect(plane({ x: 0, y })).toBeGreaterThanOrEqual(roof({ x: 0, y }) - 1e-9);
    expect(plane(at) - roof(at)).toBeLessThan(0.04);
  });

  it('on a real mesh: a panel on the south slope of a gable roof lies on it; none where there is no roof', () => {
    const t = tan(35);
    const outline = box(-5, -3.5, 5, 3.5);
    const ridge = 5 + 3.5 * t;
    const h = buildHouse(outline, [{ outer: box(-4.8, -3.5, 4.8, -0.4), plane: { a: 0, b: t, c: ridge } }, { outer: box(-4.8, 0.4, 4.8, 3.5), plane: { a: 0, b: -t, c: ridge } }]);
    const at = { x: 1, y: -1.8 };
    const s = panelSeat(h.heightAt, at, { az: 180, pt: 35 }, size)!;
    expect(s.on).toBe('drawn');
    for (const c of corners(at, s)) expect(c.z).toBeCloseTo(h.heightAt(c), 6);
    expect(panelSeat(() => NaN, at, { az: 180, pt: 35 }, size)).toBeNull();
  });
});

describe('step walls', () => {
  // A run of step quads along y = 0 from x0, each `w` long, with the heights (above a foot at `foot`) at each joint.
  const run = (x0: number, w: number, foot: number, talls: number[], along: 'x' | 'y' = 'x') => {
    const out: number[] = [];
    for (let k = 0; k < talls.length - 1; k++) {
      const [a, b] = [x0 + k * w, x0 + (k + 1) * w];
      const [ax, ay, bx, by] = along === 'x' ? [a, 0, b, 0] : [0, a, 0, b];
      out.push(ax, ay, foot, bx, by, foot, bx, by, foot + talls[k + 1], ax, ay, foot + talls[k]);
    }
    return out;
  };
  const area = (quads: number[]) => {
    let s = 0;
    for (let k = 0; k < quads.length; k += 12) s += (Math.hypot(quads[k + 3] - quads[k], quads[k + 4] - quads[k + 1]) * (quads[k + 11] - quads[k + 2] + quads[k + 8] - quads[k + 5])) / 2;
    return s;
  };

  it('a step low all along its length is all roof edge: no white sliver on the tiles', () => {
    const steps = run(0, 0.5, 4, [0.05, 0.1, 0.3, 0.4, 0.1]);
    const f = stepFaces(steps);
    expect(f.wall).toHaveLength(0);
    expect(f.edge).toHaveLength(steps.length);
    expect(area(f.edge)).toBeCloseTo(area(steps), 9);
  });

  it('a tall step is wall, with the roof edge in a band along its top', () => {
    const steps = run(0, 0.6, 3, [2, 2, 2]);
    const f = stepFaces(steps);
    expect(area(f.wall)).toBeCloseTo(1.2 * 1.8, 9);
    expect(area(f.edge)).toBeCloseTo(1.2 * 0.2, 9);
    // The band sits on the wall: the wall's top is the band's foot.
    expect(f.wall[8]).toBeCloseTo(4.8, 9);
    expect(f.edge[2]).toBeCloseTo(4.8, 9);
    expect(f.edge[8]).toBeCloseTo(5, 9);
  });

  it('a tall step running down to nothing ends in roof edge, not in a sliver of wall', () => {
    const steps = run(0, 0.5, 4, [1.6, 0.8, 0.2, 0.1, 0]);
    const f = stepFaces(steps);
    // The last two quads (0.2 m tall and less) are all edge; the first two have wall under the band.
    expect(f.wall).toHaveLength(2 * 12);
    expect(f.edge).toHaveLength(4 * 12);
    expect(area(f.wall) + area(f.edge)).toBeCloseTo(area(steps), 9);
    for (let k = 0; k < f.wall.length; k += 12) expect(f.wall[k]).toBeLessThan(1);
  });

  it('a low step meeting a tall one at a corner stays low; quads with no length are left out', () => {
    const tall = run(0, 0.5, 3, [2, 2, 2]);
    const low = run(0, 0.5, 5, [0.1, 0.1, 0.1], 'y');
    const none = [3, 3, 1, 3, 3, 1, 3, 3, 4, 3, 3, 4];
    const f = stepFaces([...tall, ...low, ...none]);
    expect(area(f.edge)).toBeCloseTo(1 * 0.2 + 1 * 0.1, 9);
    expect(area(f.wall)).toBeCloseTo(1 * 1.8, 9);
    expect(f.wall.length + f.edge.length).toBe(2 * 12 + 2 * 12 + 2 * 12);
  });

  it('on a real mesh: the wall between a house and its flat extension is wall with a band; every quad is kept', () => {
    const t = tan(35);
    const ridge = 5 + 3.5 * t;
    const h = buildHouse(box(-5, -3.5, 5, 7.5), [
      { outer: box(-4.8, -3.5, 4.8, -0.4), plane: { a: 0, b: t, c: ridge } },
      { outer: box(-4.8, 0.4, 4.8, 3.5), plane: { a: 0, b: -t, c: ridge } },
      { outer: box(-4.9, 3.6, 4.9, 7.4), plane: { a: 0, b: 0, c: 3 } },
    ]);
    expect(h.steps.length).toBeGreaterThan(0);
    const f = stepFaces(h.steps);
    expect(area(f.wall) + area(f.edge)).toBeCloseTo(area(h.steps), 6);
    // 10 m of step, 2 m tall: a band 0.2 m deep along all of it.
    expect(area(f.edge)).toBeCloseTo(10 * 0.2, 3);
  });
});

describe('seating a chimney in the roof', () => {
  const t = tan(35);
  // A 10 m × 7 m house, ridge east-west along y = 0, eaves 5 m up.
  const outline = box(-5, -3.5, 5, 3.5);
  const roof = (p: V2) => 5 + (3.5 - Math.abs(p.y)) * t;
  const heights = (ring: V2[], f: (p: V2) => number) => ring.map(f);

  it('on a slope it stays where it was found: sides from below the roof under it, top above', () => {
    const ring = box(1, -2.4, 1.8, -1.6);
    const s = seatStack(ring, outline, roof, 1.2)!;
    expect(s.ring).toEqual(ring);
    expect(s.centre.x).toBeCloseTo(1.4, 9);
    expect(s.base).toBeLessThan(Math.min(...heights(ring, roof)) - 0.1);
    expect(s.roof).toBeCloseTo(roof({ x: 1.4, y: -2 }), 9);
    expect(s.top).toBeCloseTo(roof({ x: 1.4, y: -2 }) + 1.2, 9);
    expect(s.moved).toBe(false);
  });

  it('over the ridge it is not moved, and stands clear of the ridge however short it measured', () => {
    const ring = box(-0.4, -0.4, 0.4, 0.4);
    const s = seatStack(ring, outline, roof, 0.3)!;
    expect(s.ring).toEqual(ring);
    expect(s.top).toBeGreaterThanOrEqual(roof({ x: 0, y: 0 }) + 0.25 - 1e-9);
    expect(s.base).toBeLessThan(roof({ x: 0.4, y: 0.4 }) - 0.1);
    // A ridge is a bend in the roof, not a step down from one roof to another.
    expect(s.moved).toBe(false);
  });

  it('a footprint on or past the outline is brought inside it, as little as it takes', () => {
    // Half over the east gable wall.
    const ring = box(4.7, 1, 5.3, 1.6);
    const s = seatStack(ring, outline, roof, 1)!;
    for (const q of s.ring) expect(pointIn(q, outline)).toBe(true);
    const moved = { x: s.ring[0].x - ring[0].x, y: s.ring[0].y - ring[0].y };
    expect(moved.x).toBeLessThan(-0.3);
    expect(moved.x).toBeGreaterThan(-0.5);
    expect(Math.abs(moved.y)).toBeLessThan(1e-9);
    // Its side is clear of the wall line, not in it.
    expect(Math.max(...s.ring.map((q) => q.x))).toBeLessThan(5 - 0.03);
    // One with a side exactly on the wall line is moved in too.
    const flush = seatStack(box(4.4, 1, 5, 1.6), outline, roof, 1)!;
    expect(Math.max(...flush.ring.map((q) => q.x))).toBeLessThan(5 - 0.03);
    // Both say so: what was found on the building's edge may be the edge itself.
    expect(s.moved).toBe(true);
    expect(flush.moved).toBe(true);
  });

  it('one far outside the outline is left out', () => {
    expect(seatStack(box(8, 1, 8.6, 1.6), outline, roof, 1)).toBeNull();
    expect(seatStack([{ x: 0, y: 0 }, { x: 1, y: 0 }], outline, roof, 1)).toBeNull();
  });

  // The house with a lean-to behind it: north of y = 3.5 the roof is a low slope, 3 m at the wall falling to 2.4 m.
  const both = box(-5, -3.5, 5, 6.5);
  const withLeanTo = (p: V2) => (p.y > 3.5 ? 3 - (p.y - 3.5) * 0.2 : roof(p));

  it('a stack found over the step between the eaves and a lean-to stands on the higher roof, not against its wall', () => {
    // As found: a thin strip along the step, most of it over the lean-to.
    const ring = box(1, 3.4, 1.6, 3.8);
    const s = seatStack(ring, both, withLeanTo, 1.2)!;
    // All of it over the main roof now, moved only as far as that takes.
    for (const q of s.ring) expect(q.y).toBeLessThan(3.5);
    expect(Math.max(...s.ring.map((q) => q.y))).toBeGreaterThan(3.5 - 0.15);
    expect(Math.abs(s.ring[0].x - ring[0].x)).toBeLessThan(1e-9);
    // Seated in the main roof at its eaves: its sides start under the roof there, and it rises above it.
    expect(s.base).toBeLessThan(5);
    expect(s.base).toBeGreaterThan(4.5);
    // It says it was found over a step: that may be the step itself, read as a thing on the roof.
    expect(s.moved).toBe(true);
    expect(s.top).toBeCloseTo(withLeanTo(s.centre) + 1.2, 9);
    expect(s.top).toBeGreaterThan(6);
  });

  it('where the higher roof has no room for it, it stands on the lower one', () => {
    // A tower 0.5 m wide and 3 m taller in the middle of a flat roof: narrower than the stack.
    const flat = (p: V2) => (Math.abs(p.x) < 0.25 ? 6 : 3);
    const ring = box(-0.1, -0.4, 0.7, 0.4);
    const s = seatStack(ring, box(-5, -5, 5, 5), flat, 1)!;
    for (const q of s.ring) expect(flat(q)).toBe(3);
    expect(s.base).toBeLessThan(3);
    expect(s.top).toBeCloseTo(4, 9);
  });

  it('a small step under it is no reason to move it: it stands over both', () => {
    const stepped = (p: V2) => (p.x > 0 ? 5.4 : 5);
    const ring = box(-0.3, -0.3, 0.3, 0.3);
    const s = seatStack(ring, box(-5, -5, 5, 5), stepped, 1)!;
    expect(s.ring).toEqual(ring);
    expect(s.base).toBeLessThan(5 - 0.1);
    expect(s.top).toBeGreaterThanOrEqual(5.4 + 0.25);
  });

  it('on a real mesh: no part of the roof under a seated stack is below its foot', () => {
    const h = buildHouse(box(-5, -3.5, 5, 7.5), [
      { outer: box(-4.8, -3.5, 4.8, -0.4), plane: { a: 0, b: t, c: 5 + 3.5 * t } },
      { outer: box(-4.8, 0.4, 4.8, 3.5), plane: { a: 0, b: -t, c: 5 + 3.5 * t } },
      { outer: box(-4.9, 3.6, 4.9, 7.4), plane: { a: 0, b: 0, c: 3 } },
    ]);
    const ring = box(2, 3.3, 2.6, 3.7);
    const s = seatStack(ring, box(-5, -3.5, 5, 7.5), h.heightAt, 1.2)!;
    const xs = s.ring.map((q) => q.x);
    const ys = s.ring.map((q) => q.y);
    let lowest = Infinity;
    for (let x = Math.min(...xs); x <= Math.max(...xs) + 1e-9; x += 0.02) for (let y = Math.min(...ys); y <= Math.max(...ys) + 1e-9; y += 0.02) lowest = Math.min(lowest, h.heightAt({ x, y }));
    expect(s.base).toBeLessThan(lowest);
    // On the house's roof at its eaves (5 m), not on the extension (3 m).
    expect(lowest).toBeGreaterThan(4.9);
    expect(s.top).toBeGreaterThan(6);
  });
});

describe('windows on a gable end', () => {
  const t = tan(35);
  const outline = box(-5, -3.5, 5, 3.5);
  const ridge = 5.2 + 3.5 * t;
  const house = buildHouse(outline, [{ outer: box(-4.8, -3.5, 4.8, -0.4), plane: { a: 0, b: t, c: ridge } }, { outer: box(-4.8, 0.4, 4.8, 3.5), plane: { a: 0, b: -t, c: ridge } }]);
  const gable = house.walls.find((w) => w.a.x === 5 && w.b.x === 5)!;
  const clear = (t0: number, t1: number) => wallClear(gable, t0, t1);

  it('a 7 m gable gets one window to each storey, under the ridge', () => {
    const ws = gableWindows(7, clear);
    expect(ws).toHaveLength(2);
    for (const w of ws) expect(w.t).toBeCloseTo(3.5, 6);
    expect(ws.map((w) => w.h).sort()).toEqual([1.45, 4.05]);
    expect(ws.every((w) => w.kind === 'window')).toBe(true);
  });

  it('every window is well under the roof line over it; none in the roof space', () => {
    for (const w of gableWindows(7, clear)) expect(w.h + w.tall / 2).toBeLessThanOrEqual(clear(w.t - w.w / 2, w.t + w.w / 2) - 0.4);
    // A wall under a lean-to or a porch roof 2.4 m up has no room for one; under a roof 2.6 m up, the ground floor only.
    expect(gableWindows(6, () => 2.4)).toHaveLength(0);
    expect(gableWindows(6, () => 2.6).map((w) => w.h)).toEqual([1.45]);
    // A wall tall enough for three storeys of them gets as many as the front has.
    expect(gableWindows(6, () => 9)).toHaveLength(3);
    expect(gableWindows(6, () => 9, { rows: 2 }).map((w) => w.h)).toEqual([1.45, 4.05]);
    expect(gableWindows(6, () => 9, { rows: 1 }).map((w) => w.h)).toEqual([1.45]);
  });

  it('a long side wall gets a few, evenly spaced; a short one none', () => {
    const places = (len: number) => [...new Set(gableWindows(len, () => 5.4, { rows: 2 }).map((w) => Math.round(w.t * 1000) / 1000))].sort((p, q) => p - q);
    expect(places(8.3)).toEqual([4.15]);
    expect(places(11.31)).toEqual([5.655]);
    expect(places(15)).toEqual([3.75, 11.25]);
    expect(places(18)).toEqual([3, 9, 15]);
    // No more than three, however long; far fewer than a front that long would have (six places in 15 m).
    expect(places(40)).toHaveLength(3);
    expect(gableWindows(15, () => 5.4, { rows: 2 })).toHaveLength(4);
    expect(places(2.9)).toEqual([]);
    expect(places(3.2)).toEqual([1.6]);
  });

  it('a place under a lower roof keeps only the storeys that fit there', () => {
    // 12 m of wall: the roof 5.4 m up over the first half, a lean-to 2.6 m up over the second.
    const ws = gableWindows(12, (t0, t1) => (Math.max(t0, t1) > 6 ? 2.6 : 5.4));
    expect(ws.filter((w) => w.t < 6).map((w) => w.h)).toEqual([1.45, 4.05]);
    expect(ws.filter((w) => w.t > 6).map((w) => w.h)).toEqual([1.45]);
  });
});

describe('a skylight as a roof window', () => {
  const t = tan(35);
  const cos = Math.cos((35 * Math.PI) / 180);
  // A ridge along y = 0, 7 m up, 35° each side.
  const roof = (p: V2) => 7 - t * Math.abs(p.y);
  // The rectangle from above: its four corners.
  const corners = (w: NonNullable<ReturnType<typeof roofWindow>>) =>
    [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([i, j]) => ({
      x: w.at.x + w.seat.across.x * i * (w.across / 2) + w.seat.up.x * j * (w.along / 2),
      y: w.at.y + w.seat.across.y * i * (w.across / 2) + w.seat.up.y * j * (w.along / 2),
      z: w.seat.z + w.seat.across.z * i * (w.across / 2) + w.seat.up.z * j * (w.along / 2),
    }));

  it('a skewed patch on one slope becomes a rectangle square to it, as big, in the same place', () => {
    // A parallelogram on the south slope: 0.8 m wide, 1 m deep from above, leaning 0.4 m to one side.
    const patch = [{ x: 1, y: -3 }, { x: 1.8, y: -3 }, { x: 2.2, y: -2 }, { x: 1.4, y: -2 }];
    const w = roofWindow(patch, roof)!;
    expect(w.at.x).toBeCloseTo(1.6, 6);
    expect(w.at.y).toBeCloseTo(-2.5, 6);
    // Its area from above is the patch's: 0.8 m².
    expect(w.across * w.along * cos).toBeCloseTo(0.8, 6);
    // In the proportions of the patch's extent across (1.2 m) and down (1 m) the slope.
    expect(w.across / (w.along * cos)).toBeCloseTo(1.2, 6);
    // Square to the slope: its top and bottom edges level, running east-west; all of it on the roof.
    expect(w.seat.on).toBe('drawn');
    expect(w.seat.across.y).toBeCloseTo(0, 9);
    expect(w.seat.across.z).toBeCloseTo(0, 9);
    for (const c of corners(w)) expect(c.z).toBeCloseTo(roof(c), 6);
  });

  it('one traced across the ridge is moved, a little, to where all of it is on one slope', () => {
    // 1.2 m along the ridge and 0.4 m across it, most of it on the north side.
    const patch = box(0.4, -0.15, 1.6, 0.25);
    const w = roofWindow(patch, roof)!;
    expect(w.seat.on).toBe('drawn');
    const cs = corners(w);
    for (const c of cs) expect(c.y).toBeGreaterThanOrEqual(-1e-9);
    for (const c of cs) expect(c.z).toBeCloseTo(roof(c), 6);
    // No further than it has to go: under 30 cm, and not along the ridge.
    expect(Math.hypot(w.at.x - 1, w.at.y - 0.05)).toBeLessThan(0.3);
    expect(w.at.x).toBeCloseTo(1, 6);
  });

  it('in a flat roof it is square to its own outline', () => {
    // A 1.6 m by 0.9 m rooflight turned 30° from the grid.
    const c30 = Math.cos(Math.PI / 6);
    const s30 = Math.sin(Math.PI / 6);
    const patch = [[-0.8, -0.45], [0.8, -0.45], [0.8, 0.45], [-0.8, 0.45]].map(([x, y]) => ({ x: 3 + x * c30 - y * s30, y: 2 + x * s30 + y * c30 }));
    const w = roofWindow(patch, () => 2.9)!;
    expect(w.across).toBeCloseTo(1.6, 6);
    expect(w.along).toBeCloseTo(0.9, 6);
    expect(w.seat.normal.z).toBeCloseTo(1, 9);
    expect(w.seat.z).toBeCloseTo(2.9, 9);
    // Its long side runs the way the outline's does.
    expect(Math.abs(w.seat.across.x * c30 + w.seat.across.y * s30)).toBeCloseTo(1, 6);
  });

  it('a speck is still drawn big enough to read as a window', () => {
    const w = roofWindow(box(2, -2.1, 2.2, -2), roof)!;
    expect(w.across).toBeGreaterThanOrEqual(0.45);
    expect(w.along).toBeGreaterThanOrEqual(0.45);
  });

  it('one traced over the edge of the roof is brought onto it; one that is not on it is left out', () => {
    // The roof ends at x = 5.
    const on = (p: V2) => p.x <= 5 && p.x >= -5 && Math.abs(p.y) <= 4;
    const w = roofWindow(box(4.5, -2.6, 5.3, -1.6), roof, on)!;
    for (const c of corners(w)) expect(on(c)).toBe(true);
    expect(w.at.y).toBeCloseTo(-2.1, 6);
    expect(5 - w.at.x).toBeLessThan(0.6);
    expect(roofWindow(box(8, -2.6, 8.8, -1.6), roof, on)).toBeNull();
    // Nothing to draw without an outline, or without a roof.
    expect(roofWindow([{ x: 0, y: 0 }, { x: 1, y: 0 }], roof)).toBeNull();
    expect(roofWindow(box(1, -3, 1.8, -2), () => NaN)).toBeNull();
  });

  it('on a real mesh: three skylights in a row on the back slope of a gable roof', () => {
    const outline = box(-5, -3.5, 5, 3.5);
    const ridge = 5 + 3.5 * t;
    const h = buildHouse(outline, [{ outer: box(-4.8, -3.5, 4.8, -0.4), plane: { a: 0, b: t, c: ridge } }, { outer: box(-4.8, 0.4, 4.8, 3.5), plane: { a: 0, b: -t, c: ridge } }]);
    for (const x of [-2, 0, 2]) {
      const w = roofWindow([{ x: x - 0.4, y: 1.2 }, { x: x + 0.4, y: 1.4 }, { x: x + 0.4, y: 2.4 }, { x: x - 0.4, y: 2.2 }], h.heightAt, (p) => pointIn(p, outline))!;
      expect(w.seat.on).toBe('drawn');
      // Facing north, at the roof's own pitch.
      expect(w.seat.normal.y).toBeCloseTo(Math.sin((35 * Math.PI) / 180), 6);
      expect(w.seat.normal.z).toBeCloseTo(cos, 6);
      for (const c of corners(w)) expect(c.z).toBeCloseTo(h.heightAt(c), 6);
    }
  });
});

describe("the ground picture's soft edge", () => {
  it('shows all of the picture over the middle and none at its edges and corners', () => {
    expect(edgeFade(0, 0)).toBe(1);
    expect(edgeFade(0.5, -0.5)).toBe(1);
    expect(edgeFade(0.75, 0)).toBe(1);
    for (const [u, v] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, 1], [0.95, 0.95]]) expect(edgeFade(u, v)).toBe(0);
  });

  it('fades evenly from one to the other, the same on every side', () => {
    let last = 1;
    for (let u = 0.7; u <= 1.0001; u += 0.02) {
      const a = edgeFade(u, 0.1);
      expect(a).toBeLessThanOrEqual(last + 1e-12);
      expect(a).toBeGreaterThanOrEqual(0);
      last = a;
    }
    expect(edgeFade(0.9, 0.2)).toBeCloseTo(edgeFade(-0.2, -0.9), 12);
    expect(edgeFade(0.9, 0)).toBeGreaterThan(0.3);
    expect(edgeFade(0.9, 0)).toBeLessThan(0.7);
    // The corners go first.
    expect(edgeFade(0.85, 0.85)).toBeLessThan(edgeFade(0.85, 0));
  });
});

describe('the small things drawn standing on the roof', () => {
  it('draws a flue or a vent of a likely size', () => {
    expect(stackDrawn({ kind: 'vent', areaM2: 0.2, heightM: 0.7 })).toBe(true);
    expect(stackDrawn({ kind: 'aerial', areaM2: 0.12, heightM: 1.1 })).toBe(true);
  });
  it('does not draw a slab or a post: a wide low patch, or a thin reading metres tall', () => {
    expect(stackDrawn({ kind: 'vent', areaM2: 3.48, heightM: 0.4 })).toBe(false);
    expect(stackDrawn({ kind: 'vent', areaM2: 0.2, heightM: 3.6 })).toBe(false);
  });
  it('draws one the check of the picture confirmed, whatever its size', () => {
    expect(stackDrawn({ kind: 'vent', areaM2: 0.9, heightM: 1.6, ai: 'confirmed' })).toBe(true);
  });
  it('draws everything else as before', () => {
    for (const kind of ['chimney', 'dormer', 'skylight', 'panels', 'raised']) expect(stackDrawn({ kind, areaM2: 5, heightM: 3 })).toBe(true);
    for (const kind of ['chimney', 'dormer', 'skylight', 'panels', 'raised']) expect(stackDrawn({ kind, areaM2: 5, heightM: 3 }, true)).toBe(true);
  });
  it('where the picture was checked, draws only the vents and aerials the check saw', () => {
    expect(stackDrawn({ kind: 'vent', areaM2: 0.2, heightM: 0.7 }, true)).toBe(false);
    expect(stackDrawn({ kind: 'aerial', areaM2: 0.12, heightM: 1.1 }, true)).toBe(false);
    expect(stackDrawn({ kind: 'vent', areaM2: 0.2, heightM: 0.7, ai: 'confirmed' }, true)).toBe(true);
    expect(stackDrawn({ kind: 'vent', areaM2: 0.3, heightM: 0, ai: 'found' }, true)).toBe(true);
  });
  it('does not draw a vent found on the edge of the roof or over a step, unless the picture shows it; a chimney there is drawn', () => {
    expect(movedStackDrawn({ kind: 'vent' })).toBe(false);
    expect(movedStackDrawn({ kind: 'aerial' })).toBe(false);
    expect(movedStackDrawn({ kind: 'vent', ai: 'confirmed' })).toBe(true);
    expect(movedStackDrawn({ kind: 'chimney' })).toBe(true);
  });
});

describe('the glass of a panel', () => {
  const rad = (d: number) => (d * Math.PI) / 180;
  // The way a panel faces that lies on a slope looking to compass bearing `az`, `pitch` degrees up from flat.
  const facing = (az: number, pitch: number) => ({ x: Math.sin(rad(az)) * Math.sin(rad(pitch)), y: Math.cos(rad(az)) * Math.sin(rad(pitch)), z: Math.cos(rad(pitch)) });

  it('is dark whichever way the panel faces: darker than the darkest roof is drawn, and never grey', () => {
    // The darkest a roof is drawn is a lightness of 0.24; lit glass showed as light as 0.35 from the side away from the sun.
    for (let az = 0; az < 360; az += 15) {
      for (let pitch = 0; pitch <= 60; pitch += 10) {
        const c = panelGlass(facing(az, pitch));
        expect(toHsl(c).l).toBeLessThan(0.2);
        expect(toHsl(c).l).toBeGreaterThan(0.1);
        // The blue of the cells shows in it: it is not the grey of a slate.
        expect(c[2]).toBeGreaterThan(c[0] * 1.5);
      }
    }
  });

  it('is a little lighter the more squarely the light of the picture falls on it', () => {
    // The light comes from the south-west, more than halfway up the sky.
    expect(Math.hypot(SUN_WAY.x, SUN_WAY.y, SUN_WAY.z)).toBeCloseTo(1, 6);
    expect(SUN_WAY.x).toBeLessThan(0);
    expect(SUN_WAY.y).toBeLessThan(0);
    expect(SUN_WAY.z).toBeGreaterThan(0.7);
    const lit = panelGlass(SUN_WAY);
    const flat = panelGlass(facing(0, 0));
    const away = panelGlass(facing(40, 60));
    lit.forEach((v, i) => expect(v).toBeGreaterThan(flat[i]));
    flat.forEach((v, i) => expect(v).toBeGreaterThan(away[i]));
    // With no light on it at all it is no darker than that: the far side of a steep roof is as dark as a panel gets.
    expect(panelGlass({ x: -SUN_WAY.x, y: -SUN_WAY.y, z: -SUN_WAY.z })).toEqual(away);
  });
});

describe('the way the panels shown face', () => {
  const on = (az: number, n: number, pt = 30) => Array.from({ length: n }, () => ({ az, pt }));
  it('is the way most of them face, not the side of the roof with room for the most', () => {
    // 2 Ty Brith Gardens: room for six on either side of the ridge, and seven shown: six to the west-south-west, one to the
    // east-north-east. The picture opened on the side with the one.
    expect(panelsFace([...on(245, 6), ...on(65, 1)])).toBeCloseTo(245, 6);
    expect(panelsFace([...on(65, 1), ...on(245, 6)])).toBeCloseTo(245, 6);
    expect(panelsFace(on(123, 6))).toBeCloseTo(123, 6);
  });
  it('is the way of the better panel where as many face one way as another', () => {
    expect(panelsFace([...on(245, 6), ...on(65, 6)])).toBeCloseTo(245, 6);
    expect(panelsFace([...on(65, 6), ...on(245, 6)])).toBeCloseTo(65, 6);
    // One more on the other side, and that side has it.
    expect(panelsFace([...on(245, 6), ...on(65, 7)])).toBeCloseTo(65, 6);
  });
  it('takes slopes a few degrees apart as one side of the roof, and gives the middle of them', () => {
    // Two parts of one front, measured 4 degrees apart, against four panels on the side: the front has five.
    expect(panelsFace([...on(90, 4), ...on(178, 3), ...on(182, 2)])).toBeCloseTo(179.6, 1);
    // Either side of north, the middle is north and not south.
    const north = panelsFace([...on(350, 2), ...on(10, 2)])!;
    expect(Math.min(north, 360 - north)).toBeLessThan(1e-6);
    // The two sides of a hipped corner are not one side.
    expect(panelsFace([...on(180, 3), ...on(270, 2)])).toBeCloseTo(180, 6);
  });
  it('leaves out a panel lying flat, which faces no way, and is nothing with no panel on a slope', () => {
    expect(panelsFace([...on(208, 5, 5), ...on(232, 2, 46)])).toBeCloseTo(232, 6);
    expect(panelsFace(on(208, 5, 5))).toBeNull();
    expect(panelsFace([])).toBeNull();
    expect(panelsFace([{ az: NaN, pt: 30 }])).toBeNull();
  });
});

describe('where the camera first stands', () => {
  const nothing = { out: 0, hid: 0 };
  const clear = () => nothing;
  /** A house next door in the way from each of the bearings given, and nothing in the way from anywhere else. */
  const outFrom = (...bad: number[]) => (b: number) => (bad.includes(b) ? { out: 1, hid: 0 } : nothing);
  /** No house in the way from anywhere, and this share of ours hidden behind next door from each bearing given. */
  const hidFrom = (hid: Record<number, number>) => (b: number) => ({ out: 0, hid: hid[b] ?? 0 });
  it('on the side the panels face, turned to one hand so that two sides of the house show', () => {
    // Panels facing south: from the south-south-west, the hand the light comes from.
    expect(firstView(180, clear).bearing).toBe(210);
    // Facing east or west it stands east or west, not side-on to the panels from the south-east as before.
    expect(firstView(90, clear).bearing).toBe(120);
    expect(firstView(270, clear).bearing).toBe(240);
    // Round north, the bearing stays a compass bearing.
    expect(firstView(10, clear).bearing).toBe(340);
    expect(firstView(350, clear).bearing).toBe(320);
  });
  it('goes to the other hand when fewer houses next door are in the way from there', () => {
    expect(firstView(180, outFrom(210)).bearing).toBe(150);
    expect(firstView(180, outFrom(150)).bearing).toBe(210);
    // As many from one hand as from the other, and from square-on: the lit hand.
    expect(firstView(180, () => ({ out: 1, hid: 0 })).bearing).toBe(210);
    expect(firstView(180, (b) => ({ out: b === 150 ? 1 : 2, hid: 0 })).bearing).toBe(150);
    // A house taken out counts for more than any amount hidden behind one left standing.
    expect(firstView(180, (b) => (b === 210 ? { out: 1, hid: 0 } : { out: 0, hid: 0.25 })).bearing).toBe(150);
  });
  it('goes to the other hand when clearly less of our house is hidden behind next door from there', () => {
    // 22 Sandy Lane: joined on one side. From the lit hand next door stands in front of an eighth of the house, hiding only
    // the wall they share; from the other hand, the open side, nothing is hidden and two sides of the house show.
    expect(firstView(232, hidFrom({ 202: 0.12 })).bearing).toBe(262);
    // 15 Castle Lea: a neighbour's gable close in at the corner, from the lit hand only.
    expect(firstView(267, hidFrom({ 237: 0.045 })).bearing).toBe(297);
    // About as much from both (a house in a row with its neighbours level): the lit hand.
    expect(firstView(202, hidFrom({ 232: 0.095, 172: 0.126 })).bearing).toBe(232);
    expect(firstView(100, hidFrom({ 130: 0.155, 70: 0.14 })).bearing).toBe(130);
    // Less hidden from square-on does not bring the camera there: only one side of the house shows from it.
    expect(firstView(100, hidFrom({ 130: 0.155, 70: 0.157 })).bearing).toBe(130);
  });
  it('stands square-on to the panels where next door is in the way from either hand and not from there', () => {
    // 16 Bassaleg Road and 20 Wainfelin Road: a house in a row with a deeper house on either side. From either hand one of
    // them lay across the front, and the square-on view of it was gone.
    expect(firstView(123, outFrom(93, 153)).bearing).toBe(123);
    expect(firstView(207, (b) => ({ out: b === 207 ? 0 : 2, hid: 0 })).bearing).toBe(207);
    // Fewer from square-on than from the better hand is enough.
    expect(firstView(123, (b) => ({ out: b === 123 ? 1 : 2, hid: 0 })).bearing).toBe(123);
    // A hand that is as clear keeps it: two sides of the house show from there.
    expect(firstView(123, outFrom(93)).bearing).toBe(153);
    expect(firstView(123, outFrom(153)).bearing).toBe(93);
    expect(firstView(123, () => ({ out: 1, hid: 0 })).bearing).toBe(153);
  });
  it('turns toward the panels by itself: from a hand round to square-on, from square-on toward the better hand', () => {
    // From the hand before square-on as a compass is read, on round the compass; from the hand after it, back.
    expect(firstView(180, outFrom(210))).toEqual({ bearing: 150, turn: 1 });
    expect(firstView(180, clear)).toEqual({ bearing: 210, turn: -1 });
    expect(firstView(270, clear)).toEqual({ bearing: 240, turn: 1 });
    // From square-on: toward the lit hand, or the other where less is in the way from there.
    expect(firstView(123, outFrom(93, 153))).toEqual({ bearing: 123, turn: 1 });
    expect(firstView(123, (b) => ({ out: b === 123 ? 0 : b === 153 ? 2 : 1, hid: 0 }))).toEqual({ bearing: 123, turn: -1 });
    expect(firstView(227, outFrom(197, 257))).toEqual({ bearing: 227, turn: -1 });
  });
  it('is from the south-east with no panel face to go by, turning as a compass is read', () => {
    expect(firstView(null, clear)).toEqual({ bearing: 141, turn: 1 });
    expect(firstView(NaN, clear)).toEqual({ bearing: 141, turn: 1 });
  });
});

describe('how far back the camera stands', () => {
  const rad = (d: number) => (d * Math.PI) / 180;
  // Where a point shows in the picture, as angles off the line of sight: up (radians), and its depth along that line (m). The camera
  // stands `far` from a point `aim` up at the middle, looking down at `pitch`; the point is `out` towards the camera and `z` up.
  const seen = (far: number, aim: number, pitch: number, out: number, z: number) => {
    const depth = far - out * Math.cos(pitch) + (aim - z) * Math.sin(pitch);
    const up = (z - aim) * Math.cos(pitch) - out * Math.sin(pitch);
    return { depth, up: Math.atan2(up, depth) };
  };
  it('keeps the foot and the top of a tall house in the picture, which the span of its footprint alone did not', () => {
    // A three-storey town house: 8.8 m from its middle to its furthest corner, 12 m to the ridge. By its span alone the camera
    // stood about 29 m off, and the corner nearest it fell out of the bottom of the picture.
    const o = { radius: 8.8, height: 12, aim: 6.6, pitch: rad(35), up: rad(17), across: rad(17) };
    const far = viewDistance(o);
    expect(far).toBeGreaterThan(33);
    expect(far).toBeLessThan(45);
    expect(seen(29, o.aim, o.pitch, o.radius, 0).up).toBeLessThan(-o.up);
    expect(seen(far, o.aim, o.pitch, o.radius, 0).up).toBeGreaterThan(-o.up);
    expect(seen(far, o.aim, o.pitch, -o.radius, o.height).up).toBeLessThan(o.up);
    expect(Math.atan2(o.radius, far)).toBeLessThan(o.across);
  });
  it('stands further back in a narrow picture, where the sides of the house are what would be cut off', () => {
    const wide = viewDistance({ radius: 8, height: 7, aim: 3.8, pitch: rad(33), up: rad(17), across: rad(17) });
    const narrow = viewDistance({ radius: 8, height: 7, aim: 3.8, pitch: rad(33), up: rad(17), across: rad(9) });
    expect(narrow).toBeGreaterThan(wide);
    expect(Math.atan2(8, narrow)).toBeLessThan(rad(9));
  });
  it('asks for no more than the old distance for a small, low house', () => {
    // A bungalow 5 m from its middle to its corner: the camera stood 25 m off already.
    expect(viewDistance({ radius: 5, height: 6, aim: 2.75, pitch: rad(30.4), up: rad(17), across: rad(17) })).toBeLessThan(25);
  });
});

describe('where the camera is once the picture is tilted', () => {
  const deg = 180 / Math.PI;
  it('is on the compass bearing it was on, and as far from the point it looks at', () => {
    // As low as the picture tilts: 0.47 of a half turn from straight above, which is 5.4 degrees above level.
    for (const bearing of [0, 123, 207, 315]) {
      const low = tiltedTo(bearing, 30, Math.PI * 0.47);
      expect(Math.hypot(low.x, low.y, low.z)).toBeCloseTo(30, 9);
      expect((Math.atan2(low.x, low.y) * deg + 360) % 360).toBeCloseTo(bearing, 9);
      expect(Math.asin(low.z / 30) * deg).toBeCloseTo(5.4, 9);
    }
  });
  it('is straight above that point with no tilt, and level with it a quarter turn down', () => {
    const above = tiltedTo(90, 12, 0);
    expect(Math.hypot(above.x, above.y)).toBeCloseTo(0, 9);
    expect(above.z).toBeCloseTo(12, 9);
    // From the east: 12 m east of the point, no further north and no higher.
    const level = tiltedTo(90, 12, Math.PI / 2);
    expect(level.x).toBeCloseTo(12, 9);
    expect(level.y).toBeCloseTo(0, 9);
    expect(level.z).toBeCloseTo(0, 9);
  });
});

describe('taking a house next door out of the picture while it stands in the way', () => {
  // Our house as a camera off one front corner sees it: 60 m2 of its outside turned to the camera, and 20 m2 of a shared wall.
  const seen = { outside: 60, shared: 20 };
  const nothing = { outside: 0, shared: 0 };

  it('leaves standing a house that hides nothing, and one beside ours that hides only some of the wall they share', () => {
    expect(inTheWay(seen, nothing, false)).toBe(false);
    expect(inTheWay({ outside: 60, shared: 0 }, nothing, false)).toBe(false);
    // From off the front corner of a terrace: all of the shared wall is behind next door, and that is under a third of what
    // is turned to the camera with a shared wall counting half.
    expect(inTheWay(seen, { outside: 0, shared: 20 }, false)).toBe(false);
  });

  it('takes out a block that hides a corner of our house, long before it hides a third of it', () => {
    // A tall block close by: a twentieth of the outside is enough. It was left standing, solid, until it hid three tenths.
    expect(inTheWay(seen, { outside: 60 * IN_THE_WAY.outside.on, shared: 0 }, false)).toBe(true);
    expect(inTheWay(seen, { outside: 6, shared: 0 }, false)).toBe(true);
    expect(IN_THE_WAY.outside.on).toBeLessThanOrEqual(0.06);
    // A sliver is not a corner: the foot of one wall behind a porch.
    expect(inTheWay(seen, { outside: 1.5, shared: 0 }, false)).toBe(false);
  });

  it('takes out the house joined on once the camera has come round to its side, where the shared wall is most of what is turned to it', () => {
    // From next door's side: little of our outside faces the camera, and the wall we share is square to it.
    const side = { outside: 22, shared: 44 };
    expect(inTheWay(side, { outside: 0, shared: 44 }, false)).toBe(true);
    // A shared wall counts for less than an outside one: as much hidden outside wall would be in the way much sooner.
    expect(IN_THE_WAY.shared).toBeLessThan(1);
    expect(inTheWay({ outside: 60, shared: 30 }, { outside: 0, shared: 30 }, false)).toBe(false);
  });

  it('brings it back only when it hides little: it does not come and go as the view turns slowly past a mark', () => {
    const between = { outside: (60 * (IN_THE_WAY.outside.on + IN_THE_WAY.outside.off)) / 2, shared: 0 };
    expect(inTheWay(seen, between, true)).toBe(true);
    expect(inTheWay(seen, between, false)).toBe(false);
    expect(inTheWay(seen, { outside: 60 * IN_THE_WAY.outside.off * 0.9, shared: 0 }, true)).toBe(false);
    // The same from next door's side.
    const side = { outside: 40, shared: 40 };
    const all = side.outside + side.shared * IN_THE_WAY.shared;
    const part = (share: number) => ({ outside: 0, shared: (all * share) / IN_THE_WAY.shared });
    expect(inTheWay(side, part((IN_THE_WAY.all.on + IN_THE_WAY.all.off) / 2), true)).toBe(true);
    expect(inTheWay(side, part((IN_THE_WAY.all.on + IN_THE_WAY.all.off) / 2), false)).toBe(false);
    expect(inTheWay(side, part(IN_THE_WAY.all.off * 0.9), true)).toBe(false);
    expect(IN_THE_WAY.outside.off).toBeLessThan(IN_THE_WAY.outside.on);
    expect(IN_THE_WAY.all.off).toBeLessThan(IN_THE_WAY.all.on);
  });

  it('has nothing in the way of a house with none of it turned to the camera', () => {
    expect(inTheWay(nothing, nothing, false)).toBe(false);
  });
});

describe('what next door does to the view from one place', () => {
  const seen = { outside: 60, shared: 40 };
  const nothing = { outside: 0, shared: 0 };
  it('counts the houses that would be taken out, and what those left standing hide of ours', () => {
    expect(nextDoorInWay([{ seen, hid: [nothing, nothing] }])).toEqual({ out: 0, hid: 0 });
    // One hides a tenth of our outside and is in the way; the other hides a quarter of the wall we share and is left standing:
    // 10 of the wall at the half a shared wall counts, of 60 and half of 40.
    const one = nextDoorInWay([{ seen, hid: [{ outside: 6, shared: 0 }, { outside: 0, shared: 10 }] }]);
    expect(one.out).toBe(1);
    expect(one.hid).toBeCloseTo((10 * IN_THE_WAY.shared) / (60 + 40 * IN_THE_WAY.shared), 9);
    // What a house in the way hides is not counted as hidden: it is taken out.
    expect(nextDoorInWay([{ seen, hid: [{ outside: 30, shared: 20 }] }])).toEqual({ out: 1, hid: 0 });
  });
  it('adds up over the heights it is looked at from, with what is hidden taken on average', () => {
    // 16 Bassaleg Road from the lit hand: from the usual height next door hides some of the wall it shares with us and
    // stands; from low down, where less of the roof and more of that wall is turned to the camera, it is taken out.
    const high = { seen, hid: [{ outside: 0, shared: 30 }, nothing] };
    const low = { seen: { outside: 40, shared: 60 }, hid: [{ outside: 0, shared: 45 }, nothing] };
    expect(nextDoorInWay([high])).toEqual({ out: 0, hid: (30 * IN_THE_WAY.shared) / (60 + 40 * IN_THE_WAY.shared) });
    expect(nextDoorInWay([low])).toEqual({ out: 1, hid: 0 });
    const both = nextDoorInWay([high, low]);
    expect(both.out).toBe(1);
    expect(both.hid).toBeCloseTo(nextDoorInWay([high]).hid / 2, 9);
    // The same from both heights: as much hidden as from one, and a house in the way counted at each.
    expect(nextDoorInWay([high, high])).toEqual(nextDoorInWay([high]));
    expect(nextDoorInWay([low, low])).toEqual({ out: 2, hid: 0 });
  });
  it('is nothing with no house next door, and with nowhere to look from', () => {
    expect(nextDoorInWay([{ seen, hid: [] }, { seen, hid: [] }])).toEqual({ out: 0, hid: 0 });
    expect(nextDoorInWay([])).toEqual({ out: 0, hid: 0 });
    expect(nextDoorInWay([{ seen: nothing, hid: [nothing] }])).toEqual({ out: 0, hid: 0 });
  });
});

describe('letting a house next door down into its footprint', () => {
  it('goes down in about a quarter of a second, and stands up again as quickly: seen to move, not left hanging', () => {
    // Frames a sixtieth of a second apart.
    let stands = 1;
    let frames = 0;
    while (stands > 0 && frames < 100) {
      stands = standing(stands, true, 1000 / 60);
      frames++;
    }
    expect(frames).toBeGreaterThan(6);
    expect(frames).toBeLessThan(24);
    while (stands < 1 && frames < 200) {
      stands = standing(stands, false, 1000 / 60);
      frames++;
    }
    expect(stands).toBe(1);
    expect(frames).toBeLessThan(48);
  });

  it('never goes below the ground or above itself, and stays where it is once there', () => {
    expect(standing(0.1, true, 500)).toBe(0);
    expect(standing(0.9, false, 500)).toBe(1);
    expect(standing(0, true, 16)).toBe(0);
    expect(standing(1, false, 16)).toBe(1);
    // Half way down and wanted back: it turns round from where it is.
    expect(standing(0.5, false, 16)).toBeGreaterThan(0.5);
    expect(standing(0.5, true, 16)).toBeLessThan(0.5);
  });

  it('is put straight where it belongs when no time is to be taken over it: at the first frame, or for someone who has asked for no motion', () => {
    expect(standing(1, true, Infinity)).toBe(0);
    expect(standing(0, false, Infinity)).toBe(1);
    expect(standing(1, true, 0)).toBe(1);
  });
});

describe('pressing a house joined to ours back against the wall we share', () => {
  // Ours from x 0 to 6, next door from 6 to 12 (both 9 m deep): our east wall is the one we share.
  const theirs = box(6, 0, 12, 9);
  const shared = [{ a: { x: 6, y: 0 }, b: { x: 6, y: 9 }, out: { x: 1, y: 0 }, clear: 5 }];

  it('leaves a slice of it against our wall, so our house still reads as one of a row', () => {
    const st = stubOf(theirs, shared, 8)!;
    expect(st).not.toBeNull();
    // Down: its wall on our side stays where it is, its far wall comes to a metre and a half from ours, along the wall alone.
    expect(squashed(st, 0, { x: 6, y: 4 })).toEqual({ x: 6, y: 4 });
    const far = squashed(st, 0, { x: 12, y: 7 });
    expect(far.x).toBeCloseTo(7.5, 9);
    expect(far.y).toBeCloseTo(7, 9);
    // Standing, it is all there; half way, half way.
    expect(squashed(st, 1, { x: 12, y: 7 }).x).toBeCloseTo(12, 9);
    expect(squashed(st, 0.5, { x: 12, y: 7 }).x).toBeCloseTo(9.75, 9);
  });

  it('goes by the longest wall we share with it, and leaves one no deeper than a slice as it is', () => {
    const st = stubOf(theirs, [{ a: { x: 6, y: 8 }, b: { x: 6.5, y: 8 }, out: { x: 0, y: 1 }, clear: 5 }, ...shared], 8)!;
    expect(st.out).toEqual({ x: 1, y: 0 });
    const thin = stubOf(box(6, 0, 7.2, 9), shared, 8)!;
    expect(thin.keep).toBe(1);
    expect(squashed(thin, 0, { x: 7.2, y: 3 }).x).toBeCloseTo(7.2, 9);
  });

  it('is nothing for a house that is not joined to ours: that one is let down into its footprint', () => {
    expect(stubOf(box(20, 0, 26, 9), [], 8)).toBeNull();
  });

  it('lets the slice down to the eaves of our house there, so that our roof shows over it from next door\'s side', () => {
    // Next door 8 m to its ridge, our eaves along the wall we share at 5 m: the slice is no higher than 5 m.
    expect(stubOf(theirs, shared, 8)!.tall).toBeCloseTo(5 / 8, 9);
    // Our eaves go by the lowest of the walls we share; one no higher than our eaves stays as tall as it is.
    expect(stubOf(theirs, [...shared, { a: { x: 6, y: 9 }, b: { x: 6, y: 10 }, out: { x: 1, y: 0 }, clear: 2.5 }], 8)!.tall).toBeCloseTo(2.5 / 8, 9);
    expect(stubOf(theirs, shared, 4.5)!.tall).toBe(1);
  });
});

describe('how a house next door in the way is drawn', () => {
  // Of our house on the camera's side: 100 m² of outside and 30 of a wall we share.
  const seen = { outside: 100, shared: 30 };
  const none = { outside: 0, shared: 0 };

  it('a house joined to ours is pressed back to its slice, so ours still reads as one of a row: not let down to leave our wall bare', () => {
    // Seen from the front, next door hides the corner of our roof; pressed back against our wall it hides nothing of the outside.
    expect(awayFrom(seen, { outside: 12, shared: 0 }, none, 'up')).toBe('stub');
    // A house standing apart has no slice: it goes down into its footprint.
    expect(awayFrom(seen, { outside: 12, shared: 0 }, null, 'up')).toBe('down');
    // Not in the way, it stands, joined or not.
    expect(awayFrom(seen, none, none, 'up')).toBe('up');
    expect(awayFrom(seen, none, null, 'up')).toBe('up');
  });

  it('from next door\'s side, where the slice would stand right in front of our house, it is let down', () => {
    expect(awayFrom(seen, { outside: 40, shared: 30 }, { outside: 35, shared: 30 }, 'up')).toBe('down');
  });

  it('a slice that hides only the wall we share is no reason to let it down: a house joined on hides that wall in life', () => {
    // The camera round at next door's side: the whole house hides all of the wall we share and some of our roof; its slice
    // hides that wall and next to nothing else.
    const side = { outside: 40, shared: 60 };
    expect(awayFrom(side, { outside: 10, shared: 60 }, { outside: 1, shared: 60 }, 'up')).toBe('stub');
  });

  it('does not go between its slice and its footprint as the view turns slowly past a mark', () => {
    const hid = { outside: 30, shared: 0 };
    // Just under the mark at which a slice is in the way: a slice, from standing or from a slice.
    expect(awayFrom(seen, hid, { outside: 4, shared: 0 }, 'up')).toBe('stub');
    // Once down, it stays down until the slice would hide little.
    expect(awayFrom(seen, hid, { outside: 4, shared: 0 }, 'down')).toBe('down');
    expect(awayFrom(seen, hid, { outside: 1, shared: 0 }, 'down')).toBe('stub');
  });
});
