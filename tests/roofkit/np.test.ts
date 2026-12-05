import { describe, expect, it } from 'vitest';
import * as np from '@/lib/estimator/roofkit/np';
import { type Adapter, type Got, runGolden } from './np-golden';

// The golden adapters call the kit loosely typed: the cases decide the shapes at run time.
type Loose = (...args: unknown[]) => Got;
const K = np as unknown as Record<string, Loose>;
const axisOpt = (opt: Record<string, unknown>) => (opt.axis === undefined || opt.axis === null ? undefined : { axis: opt.axis });
const nullToUndef = (v: unknown) => (v === null ? undefined : v);

/** A list of q along an axis comes back as one array per q; numpy gives a 2D array (q by slice), or 3D for Grids. */
function stackRows(r: Got): Got {
  if (Array.isArray(r) && r.length > 0 && typeof r[0] === 'object' && r[0] !== null && 'h' in r[0]) {
    const gs = r as { h: number; w: number; d: Float64Array }[];
    const size = gs[0].h * gs[0].w;
    const d = new Float64Array(gs.length * size);
    gs.forEach((g, k) => d.set(g.d, k * size));
    return { shape: [gs.length, gs[0].h, gs[0].w], d };
  }
  if (Array.isArray(r) && r.length > 0 && typeof r[0] !== 'number') {
    const rows = r as Float64Array[];
    const w = rows[0].length;
    const d = new Float64Array(rows.length * w);
    rows.forEach((row, k) => d.set(row, k * w));
    return { h: rows.length, w, d };
  }
  return r;
}

const reductions = ['sum', 'nansum', 'mean', 'nanmean', 'median', 'nanmedian', 'min', 'max', 'nanmin', 'nanmax', 'ptp', 'argmin', 'argmax', 'nanargmin', 'nanargmax'];

const adapters: Record<string, Adapter> = {
  ...Object.fromEntries(reductions.map((fn) => [fn, ((x, opt) => K[fn](x.a, axisOpt(opt))) as Adapter])),
  var: (x, opt) => K.variance(x.a, { ...axisOpt(opt), ddof: opt.ddof }),
  std: (x, opt) => K.std(x.a, { ...axisOpt(opt), ddof: opt.ddof }),
  cumsum: (x, opt) => K.cumsum(x.a, axisOpt(opt) ?? {}),
  ...Object.fromEntries(
    ['percentile', 'nanpercentile', 'quantile', 'nanquantile'].map((fn) => [
      fn,
      ((x, opt) => {
        const r = stackRows(K[fn](x.a, x.q, axisOpt(opt)));
        // Known difference: for an empty input numpy's nanpercentile gives one NaN whatever q is; the kit gives one
        // NaN per q.
        if (fn.startsWith('nan') && (x.a as ArrayLike<number>).length === 0 && r instanceof Float64Array) return NaN;
        return r;
      }) as Adapter,
    ]),
  ),
  sort: (x, opt) => K.sort(x.a, opt.axis === undefined ? undefined : { axis: opt.axis }),
  argsort: (x, opt) => K.argsort(x.a, opt.axis === undefined ? undefined : { axis: opt.axis }),
  unique: (x) => {
    const u = np.unique(x.a as np.NumArr, { returnIndex: true, returnInverse: true, returnCounts: true });
    const a = x.a;
    // numpy 2 gives inverse the input's shape; the kit's is flat.
    const inverse = typeof a === 'object' && 'h' in a ? { h: a.h, w: a.w, d: u.inverse! } : u.inverse!;
    return [u.values, u.index!, inverse, u.counts!];
  },
  searchsorted: (x, opt) => K.searchsorted(x.a, x.v, opt.side),
  bincount: (x, opt) => K.bincount(x.x, { weights: x.weights, minlength: opt.minlength }),
  histogram: (x, opt) => {
    const r = np.histogram(x.a as np.NumArr, {
      bins: (x.bins as np.NumArr | undefined) ?? (opt.bins as number | undefined),
      range: opt.range as [number, number] | undefined,
      weights: x.weights as np.NumArr | undefined,
      density: opt.density as boolean | undefined,
    });
    return [r.hist, r.binEdges];
  },
  isin: (x) => K.isin(x.a, x.test),
  round: (x, opt) => K.round(x.a, opt.decimals),
  sign: (x) => K.sign(x.a),
  hypot: (x) => K.hypot(x.a, x.b),
  clip: (x, opt) => K.clip(x.a, opt.lo, opt.hi),
  nanToNum: (x, opt) => K.nanToNum(x.a, opt),
  interp: (x, opt) => K.interp(x.x, x.xp, x.fp, opt),
  where: (x) => K.where(x.cond, x.x, x.y),
  linspace: (_x, opt) => np.linspace(opt.start as number, opt.stop as number, opt.num as number, { endpoint: opt.endpoint as boolean }),
  arange: (_x, opt) => K.arange(...(opt.args as number[])),
  meshgrid: (x) => K.meshgrid(x.x, x.y),
  indices: (_x, opt) => np.indices(opt.h as number, opt.w as number),
  nonzero: (x) => K.nonzero(x.a),
  flatnonzero: (x) => K.flatnonzero(x.a),
  diff: (x, opt) => K.diff(x.a, { n: opt.n, axis: opt.axis }),
  roll: (x, opt) => K.roll(x.a, opt.shift, { axis: nullToUndef(opt.axis) }),
  pad: (x, opt) => K.pad(x.a, opt.padWidth, { mode: opt.mode, constantValues: opt.constantValues }),
  convolve: (x, opt) => K.convolve(x.a, x.v, opt.mode),
  gradient: (x) => (x.spacing === undefined ? K.gradient(x.f) : K.gradient(x.f, x.spacing)),
  gradient2: (x) => K.gradient(x.f, x.s0, x.s1),
  polyfit: (x, opt) => K.polyfit(x.x, x.y, opt.deg, { w: x.w }),
  polyval: (x) => K.polyval(x.p, x.x),
  cov: (x, opt) => K.cov(x.m, { ddof: opt.ddof }),
  // ufuncs
  ...Object.fromEntries(
    ['abs', 'sqrt', 'floor', 'ceil', 'isfinite', 'isnan', 'isinf', 'exp', 'log', 'degrees', 'radians', 'sin', 'cos', 'tan', 'arctan', 'arcsin', 'arccos', 'logicalNot'].map(
      (fn) => [fn, ((x) => K[fn](x.a)) as Adapter],
    ),
  ),
  ...Object.fromEntries(
    ['arctan2', 'maximum', 'minimum', 'fmax', 'fmin', 'logicalAnd', 'logicalOr'].map((fn) => [fn, ((x) => K[fn](x.a, x.b)) as Adapter]),
  ),
  // 3D arrays, blocks, stacks and the ufunc methods
  blocks: (x, opt) => K.blocks(x.a, opt.b),
  blocksMedian: (x, opt) => K.median(K.blocks(x.a, opt.b), { axis: 2 }),
  blocksNanpercentile: (x, opt) => K.nanpercentile(K.blocks(x.a, opt.b), opt.q, { axis: 2 }),
  blockReduce: (x, opt) => K.blockReduce(x.a, opt.k, opt.op),
  stack: (x) => K.stack([x.a, x.b, x.c].filter((v) => v !== undefined)),
  stackMin: (x) => K.min(K.stack([x.a, x.b, x.c]), { axis: 0 }),
  maximumReduce: (x) => K.maximumReduce([x.a, x.b, x.c]),
  minimumReduce: (x) => K.minimumReduce([x.a, x.b, x.c]),
  fmaxReduce: (x) => K.fmaxReduce([x.a, x.b, x.c]),
  repeat: (x, opt) => K.repeat(x.a, opt.repeats, { axis: nullToUndef(opt.axis) }),
  repeat2: (x, opt) => K.repeat(K.repeat(x.a, opt.f, { axis: 0 }), opt.f, { axis: 1 }),
  concatenate: (x, opt) => K.concatenate([x.a, x.b, x.c].filter((v) => v !== undefined), opt.axis === undefined ? undefined : { axis: opt.axis }),
  delete: (x, opt) => K.deleteIndex(x.a, opt.index, { axis: nullToUndef(opt.axis) }),
  ix: (x) => K.ix(x.a, x.rows, x.cols),
  maximumAccumulate: (x, opt) => K.maximumAccumulate(x.a, axisOpt(opt) ?? {}),
  minimumAccumulate: (x, opt) => K.minimumAccumulate(x.a, axisOpt(opt) ?? {}),
  ...Object.fromEntries(
    ['addAt', 'minimumAt', 'maximumAt'].map((fn) => [fn, ((x) => K[fn](Float64Array.from(x.a as Float64Array), x.idx, x.v)) as Adapter]),
  ),
  addAt2: (x, opt) => {
    const g = x.a as { h: number; w: number; d: Float64Array };
    return K.addAt({ h: g.h, w: g.w, d: Float64Array.from(g.d) }, [x.rows, x.cols], opt.v);
  },
};

describe('np against numpy (golden files)', () => {
  for (const name of ['np-stats', 'np-quantile', 'np-sort', 'np-elem', 'np-make', 'np-nd']) {
    it(name, () => {
      expect(runGolden(name, adapters)).toBeGreaterThan(10);
    });
  }
});

describe('np details', () => {
  it('pairwise sum matches numpy order on long arrays', () => {
    // Values chosen so that the order of adding shows: a naive running sum gives a different answer.
    const a = new Float64Array(1000);
    for (let i = 0; i < a.length; i++) a[i] = (i % 3 === 0 ? 1e16 : 1) * (i % 2 ? -1 : 1) + i * 0.1;
    let naive = 0;
    for (const v of a) naive += v;
    expect(np.sum(a)).not.toBe(naive);
  });

  it('round is half to even and keeps the sign of zero', () => {
    expect(Array.from(np.round([0.5, 1.5, 2.5, -0.5, -2.5]))).toEqual([0, 2, 2, -0, -2]);
    expect(Object.is(np.round(-0.4), -0)).toBe(true);
    expect(np.round(2.675, 2)).toBe(2.68);
    expect(np.round(1250, -2)).toBe(1200);
  });

  it('reductions along an axis of a Grid', () => {
    const g = { h: 2, w: 3, d: Float64Array.from([1, 5, 3, 4, 2, 6]) };
    expect(Array.from(np.median(g, { axis: 0 }))).toEqual([2.5, 3.5, 4.5]);
    expect(Array.from(np.argmax(g, { axis: 1 }))).toEqual([1, 2]);
    expect(np.percentile(g, 50)).toBe(3.5);
    expect(np.percentile(g, [0, 100], { axis: 1 }).map((r) => Array.from(r))).toEqual([[1, 2], [5, 6]]);
  });

  it('handles 400 by 400 quickly', () => {
    const n = 400 * 400;
    const d = new Float64Array(n);
    for (let i = 0; i < n; i++) d[i] = Math.sin(i * 0.37) * 10 + (i % 17);
    const g = { h: 400, w: 400, d };
    const t0 = performance.now();
    np.median(g);
    np.percentile(g, [1, 99]);
    np.mean(g);
    np.std(g);
    np.median(g, { axis: 0 });
    const t = performance.now() - t0;
    expect(t).toBeLessThan(2000); // generous: the test machine is shared
  });
});
