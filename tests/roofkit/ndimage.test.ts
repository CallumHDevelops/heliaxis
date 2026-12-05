/**
 * The image operations against scipy: every case in golden/ndimage-*.json (made by
 * golden/make_golden.py, cases in golden/ndimage_golden.py, with the real numpy and scipy) is run
 * through the kit and compared, exactly for masks, labels and whole numbers, and within 1e-9 relative
 * plus 1e-12 absolute for floats. Cases marked "sz" also compare the sign of zero. A float32 input is
 * run with { output: 'float32' }, as a person translating a float32 line of Python would.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { asFloat32, type Grid, type Labels, type Mask } from '@/lib/estimator/roofkit/grid';
import * as ndi from '@/lib/estimator/roofkit/ndimage';

type Enc = { s: number[]; f?: Array<number | string>; f32?: Array<number | string>; i?: number[]; b?: string };
type Out = Enc | { t: Out[] } | { sl: [number, number] } | number | string | boolean | null;
type Case = { fn: string; in: string | null; a?: unknown[]; k?: Record<string, unknown>; out?: Out; err?: string; sz?: number };
type Golden = { numpy: string; scipy: string; inputs: Record<string, Enc>; cases: Case[] };

const GOLDEN = path.join(__dirname, 'golden');
const load = (name: string): Golden => JSON.parse(readFileSync(path.join(GOLDEN, name), 'utf8')) as Golden;

const toNum = (v: number | string): number =>
  v === 'NaN' ? NaN : v === 'Inf' ? Infinity : v === '-Inf' ? -Infinity : v === '-0' ? -0 : (v as number);
const shape2 = (s: number[]): [number, number] => (s.length === 2 ? [s[0], s[1]] : s.length === 1 ? [1, s[0]] : [1, 1]);

function decode(e: Enc): Grid | Mask | Labels {
  const [h, w] = shape2(e.s);
  if (e.b !== undefined) return { h, w, d: Uint8Array.from(e.b, (c) => (c === '1' ? 1 : 0)) };
  if (e.i !== undefined) return { h, w, d: Int32Array.from(e.i) };
  if (e.f32 !== undefined) return { h, w, d: Float64Array.from(e.f32, (v) => Math.fround(toNum(v))) };
  return { h, w, d: Float64Array.from((e.f ?? []).map(toNum)) };
}

/** Whether the current case compares the sign of zero as well. */
let signedZero = false;

const close = (a: number, e: number): boolean => {
  if (Number.isNaN(e)) return Number.isNaN(a);
  if (!Number.isFinite(e)) return a === e;
  if (signedZero && e === 0) return Object.is(a, e);
  return Math.abs(a - e) <= 1e-12 + 1e-9 * Math.abs(e);
};

/** Compares the kit's answer with scipy's; returns a description of the first difference, or null. */
function diff(actual: unknown, expected: Out, where = 'out'): string | null {
  if (expected === null) return actual === null ? null : `${where}: expected None, got ${JSON.stringify(actual)}`;
  if (typeof expected === 'number' || typeof expected === 'string') {
    const e = toNum(expected);
    return typeof actual === 'number' && close(actual, e) ? null : `${where}: expected ${e}, got ${String(actual)}`;
  }
  // numpy gives True/False for the max or min of a bool array; the kit gives 1/0.
  if (typeof expected === 'boolean') return actual === (expected ? 1 : 0) ? null : `${where}: expected ${expected}, got ${String(actual)}`;
  if ('t' in expected) {
    if (!Array.isArray(actual) || actual.length !== expected.t.length) return `${where}: expected a sequence of ${expected.t.length}, got ${JSON.stringify(actual)?.slice(0, 80)}`;
    for (let k = 0; k < expected.t.length; k++) {
      const r = diff(actual[k], expected.t[k], `${where}[${k}]`);
      if (r) return r;
    }
    return null;
  }
  if ('sl' in expected) {
    const s = actual as ndi.Slice;
    return s && s.start === expected.sl[0] && s.stop === expected.sl[1] ? null : `${where}: expected slice ${expected.sl}, got ${JSON.stringify(s)}`;
  }
  // An array: the kit gives a 2D array (Grid, Mask, Labels) or, for 1D results, a plain array of numbers.
  const enc = expected as Enc;
  // scipy's feature transform is one (2, h, w) array; the kit gives [rows, cols].
  if (enc.s.length === 3 && Array.isArray(actual)) {
    const [n, h, w] = enc.s;
    if (actual.length !== n) return `${where}: expected ${n} index arrays, got ${actual.length}`;
    for (let k = 0; k < n; k++) {
      const part: Enc = { s: [h, w], i: enc.i?.slice(k * h * w, (k + 1) * h * w) };
      const r = diff(actual[k], part, `${where}[${k}]`);
      if (r) return r;
    }
    return null;
  }
  let data: ArrayLike<number>;
  if (Array.isArray(actual)) {
    data = actual as number[];
  } else {
    const g = actual as { h: number; w: number; d: ArrayLike<number> };
    const [h, w] = shape2(enc.s);
    if (!g || g.h !== h || g.w !== w) return `${where}: expected shape ${enc.s}, got ${g ? `${g.h},${g.w}` : String(g)}`;
    data = g.d;
  }
  if (enc.b !== undefined) {
    if (data.length !== enc.b.length) return `${where}: expected ${enc.b.length} values, got ${data.length}`;
    for (let k = 0; k < data.length; k++) if ((data[k] ? '1' : '0') !== enc.b[k]) return `${where}: bool differs at ${k}`;
    return null;
  }
  if (enc.i !== undefined) {
    if (data.length !== enc.i.length) return `${where}: expected ${enc.i.length} values, got ${data.length}`;
    for (let k = 0; k < data.length; k++) if (data[k] !== enc.i[k]) return `${where}: whole number differs at ${k}: expected ${enc.i[k]}, got ${data[k]}`;
    return null;
  }
  const f = enc.f32 !== undefined ? enc.f32.map((v) => Math.fround(toNum(v))) : (enc.f ?? []).map(toNum);
  if (data.length !== f.length) return `${where}: expected ${f.length} values, got ${data.length}`;
  for (let k = 0; k < f.length; k++) if (!close(data[k], f[k])) return `${where}: float differs at ${k}: expected ${f[k]}, got ${data[k]}`;
  return null;
}

const CAMEL: Record<string, string> = {
  border_value: 'borderValue',
  brute_force: 'bruteForce',
  return_indices: 'returnIndices',
  return_distances: 'returnDistances',
  max_label: 'maxLabel',
};

/** Runs one golden case through the kit, translating the Python call the way a person would. */
function run(g: Golden, c: Case): unknown {
  const ref = (v: unknown): unknown => {
    if (v && typeof v === 'object' && !Array.isArray(v) && '$' in v) return decode(g.inputs[(v as { $: string }).$]);
    return v;
  };
  const a = (c.a ?? []).map(ref);
  const k: Record<string, unknown> = {};
  for (const [key, v] of Object.entries(c.k ?? {})) k[CAMEL[key] ?? key] = ref(v);
  const x = (c.in ? decode(g.inputs[c.in]) : null) as Grid;
  // scipy works in float32 for a float32 input; the kit is told so.
  if (c.in && g.inputs[c.in].f32 !== undefined) k.output = 'float32';
  const opt = <T>(i: number): T | undefined => (a.length > i ? (a[i] as T) : undefined);
  switch (c.fn) {
    case 'correlate1d':
      return ndi.correlate1d(x, a[0] as number[], opt<number>(1) ?? -1, k);
    case 'convolve1d':
      return ndi.convolve1d(x, a[0] as number[], opt<number>(1) ?? -1, k);
    case 'correlate':
      return ndi.correlate(x, a[0] as Grid, k);
    case 'convolve':
      return ndi.convolve(x, a[0] as Grid, k);
    case 'gaussian_filter':
      return ndi.gaussianFilter(x, a[0] as number, k);
    case 'gaussian_filter1d':
      return ndi.gaussianFilter1d(x, a[0] as number, opt<number>(1) ?? -1, k);
    case 'uniform_filter':
      return ndi.uniformFilter(x, opt<number>(0), k);
    case 'uniform_filter1d':
      return ndi.uniformFilter1d(x, a[0] as number, opt<number>(1) ?? -1, k);
    case 'maximum_filter':
      return ndi.maximumFilter(x, opt<number>(0), k);
    case 'minimum_filter':
      return ndi.minimumFilter(x, opt<number>(0), k);
    case 'maximum_filter1d':
      return ndi.maximumFilter1d(x, a[0] as number, opt<number>(1) ?? -1, k);
    case 'minimum_filter1d':
      return ndi.minimumFilter1d(x, a[0] as number, opt<number>(1) ?? -1, k);
    case 'median_filter':
      return ndi.medianFilter(x, opt<number>(0), k);
    case 'rank_filter':
      return ndi.rankFilter(x, a[0] as number, opt<number>(1), k);
    case 'percentile_filter':
      return ndi.percentileFilter(x, a[0] as number, opt<number>(1), k);
    case 'sobel':
      return ndi.sobel(x, opt<number>(0) ?? -1, k);
    case 'prewitt':
      return ndi.prewitt(x, opt<number>(0) ?? -1, k);
    case 'laplace':
      return ndi.laplace(x, k);
    case 'grey_dilation':
      return ndi.greyDilation(x, opt<number>(0), k);
    case 'grey_erosion':
      return ndi.greyErosion(x, opt<number>(0), k);
    case 'shift': {
      // The candidates shift 0/1 uint8 arrays; the kit takes them as a Mask.
      const input = x.d instanceof Int32Array ? { h: x.h, w: x.w, d: Uint8Array.from(x.d) } : x;
      return ndi.shift(input, a[0] as [number, number], k as { order: number });
    }
    case 'binary_erosion':
      return ndi.binaryErosion(x, (opt<Mask>(0) ?? null) as Mask | null, k);
    case 'binary_dilation':
      return ndi.binaryDilation(x, (opt<Mask>(0) ?? null) as Mask | null, k);
    case 'binary_opening':
      return ndi.binaryOpening(x, (opt<Mask>(0) ?? null) as Mask | null, k);
    case 'binary_closing':
      return ndi.binaryClosing(x, (opt<Mask>(0) ?? null) as Mask | null, k);
    case 'binary_fill_holes':
      return ndi.binaryFillHoles(x, (opt<Mask>(0) ?? null) as Mask | null, k);
    case 'binary_propagation':
      return ndi.binaryPropagation(x, (opt<Mask>(0) ?? null) as Mask | null, k);
    case 'generate_binary_structure':
      return ndi.generateBinaryStructure(a[0] as number, a[1] as number);
    case 'f2_roughness':
      return f2Roughness(x, a[0] as number);
    case 'iterate_structure':
      return k.origin !== undefined ? ndi.iterateStructure(x, a[0] as number, k.origin as [number, number]) : ndi.iterateStructure(x, a[0] as number);
    case 'label':
      return ndi.label(x, (opt<Mask>(0) ?? null) as Mask | null);
    case 'find_objects':
      return ndi.findObjects(x, opt<number>(0) ?? 0);
    case 'distance_transform_edt':
      return ndi.distanceTransformEdt(x, k as { returnIndices: true });
    case 'sum':
    case 'sum_labels':
    case 'mean':
    case 'maximum':
    case 'minimum':
    case 'median':
    case 'center_of_mass': {
      const fns = {
        sum: ndi.sum,
        sum_labels: ndi.sumLabels,
        mean: ndi.mean,
        maximum: ndi.maximum,
        minimum: ndi.minimum,
        median: ndi.median,
        center_of_mass: ndi.centerOfMass,
      } as const;
      const f = fns[c.fn] as (i: unknown, l?: unknown, x?: unknown) => unknown;
      return f(x, opt(0) ?? null, opt(1) ?? null);
    }
    default:
      throw new Error(`no translation for ${c.fn}`);
  }
}

/**
 * The F2 candidate's roughness() turned into TypeScript line by line. Its arrays are float32, so every
 * numpy step is rounded to float32 (Math.fround) and every filter is told { output: 'float32' }:
 *
 *   jj, ii = np.mgrid[0:n0, 0:n1].astype(np.float32)
 *   U = lambda a: ndi.uniform_filter(a, win, mode='nearest')
 *   mz, mx, my = U(z), U(ii), U(jj)
 *   vxx = U(ii * ii) - mx * mx; vyy = U(jj * jj) - my * my
 *   czx = U(z * ii) - mz * mx; czy = U(z * jj) - mz * my; vzz = U(z * z) - mz * mz
 *   r = vzz - czx ** 2 / np.maximum(vxx, 1e-6) - czy ** 2 / np.maximum(vyy, 1e-6)
 *   return ndi.minimum_filter(np.sqrt(np.maximum(r, 0)), win)
 */
function f2Roughness(zIn: Grid, win: number): Grid {
  const f = Math.fround;
  const { h, w } = zIn;
  const z = asFloat32(zIn);
  const make = (fn: (j: number, i: number, k: number) => number): Grid => {
    const d = new Float64Array(h * w);
    for (let j = 0, k = 0; j < h; j++) for (let i = 0; i < w; i++, k++) d[k] = fn(j, i, k);
    return { h, w, d };
  };
  const U = (a: Grid): Grid => ndi.uniformFilter(a, win, { mode: 'nearest', output: 'float32' });
  const ii = make((_j, i) => i);
  const jj = make((j) => j);
  const mz = U(z), mx = U(ii), my = U(jj);
  const uxx = U(make((_j, i) => f(i * i)));
  const uyy = U(make((j) => f(j * j)));
  const uzx = U(make((_j, i, k) => f(z.d[k] * i)));
  const uzy = U(make((j, _i, k) => f(z.d[k] * j)));
  const uzz = U(make((_j, _i, k) => f(z.d[k] * z.d[k])));
  const eps = f(1e-6); // numpy 2 casts the Python float to the array's float32
  const s = make((_j, _i, k) => {
    const vxx = f(uxx.d[k] - f(mx.d[k] * mx.d[k]));
    const vyy = f(uyy.d[k] - f(my.d[k] * my.d[k]));
    const czx = f(uzx.d[k] - f(mz.d[k] * mx.d[k]));
    const czy = f(uzy.d[k] - f(mz.d[k] * my.d[k]));
    const vzz = f(uzz.d[k] - f(mz.d[k] * mz.d[k]));
    const r = f(f(vzz - f(f(czx * czx) / Math.max(vxx, eps))) - f(f(czy * czy) / Math.max(vyy, eps)));
    return f(Math.sqrt(Math.max(r, 0)));
  });
  return ndi.minimumFilter(s, win, { output: 'float32' });
}

const label = (c: Case, i: number): string => {
  const args = [...(c.a ?? []).map((v) => JSON.stringify(v)), ...Object.entries(c.k ?? {}).map(([k, v]) => `${k}=${JSON.stringify(v)}`)];
  return `#${i} ${c.fn}(${[c.in, ...args].filter((v) => v !== null).join(', ')})`.slice(0, 160);
};

for (const file of ['ndimage-filters.json', 'ndimage-morphology.json', 'ndimage-edt.json', 'ndimage-measure.json']) {
  const g = load(file);
  describe(`${file} (numpy ${g.numpy}, scipy ${g.scipy})`, () => {
    g.cases.forEach((c, i) => {
      it(label(c, i), () => {
        if (c.err) {
          expect(() => run(g, c)).toThrow();
          return;
        }
        const result = run(g, c);
        signedZero = c.sz === 1;
        try {
          expect(diff(result, c.out as Out)).toBeNull();
        } finally {
          signedZero = false;
        }
      });
    });
  });
}

describe('ndimage: calls the way the Python writes them', () => {
  const g: Grid = { h: 4, w: 5, d: Float64Array.from({ length: 20 }, (_, k) => ((k * 7) % 11) - 3) };

  it('takes size by position or in the options', () => {
    const a = ndi.uniformFilter(g, 3, { mode: 'nearest' });
    const b = ndi.uniformFilter(g, { size: 3, mode: 'nearest' });
    expect(Array.from(a.d)).toEqual(Array.from(b.d));
    const c = ndi.maximumFilter(g, null, { footprint: ndi.generateBinaryStructure(2, 1) });
    const d = ndi.maximumFilter(g, { footprint: ndi.generateBinaryStructure(2, 1) });
    expect(Array.from(c.d)).toEqual(Array.from(d.d));
  });

  it('takes the structure by position or in the options', () => {
    const m: Mask = { h: 5, w: 5, d: Uint8Array.from([0, 0, 0, 0, 0, 0, 1, 1, 0, 0, 0, 1, 1, 1, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0]) };
    const sq = ndi.generateBinaryStructure(2, 2);
    expect(Array.from(ndi.binaryDilation(m, sq).d)).toEqual(Array.from(ndi.binaryDilation(m, { structure: sq }).d));
    expect(Array.from(ndi.binaryDilation(m, { iterations: 2 }).d)).toEqual(Array.from(ndi.binaryDilation(m, null, { iterations: 2 }).d));
  });

  it('takes the index list as a typed array too (ndi.sum(m, lab, range(1, n + 1)) with np.arange)', () => {
    const m: Grid = { h: 2, w: 4, d: Float64Array.from([1, 2, 3, 4, 5, 6, 7, 8]) };
    const lab: Labels = { h: 2, w: 4, d: Int32Array.from([1, 1, 0, 2, 2, 0, 3, 1]) };
    const idx = Float64Array.from([1, 2, 3]);
    expect(ndi.sum(m, lab, idx)).toEqual([11, 9, 7]);
    expect(ndi.mean(m, lab, Int32Array.from([1, 3]))).toEqual([11 / 3, 7]);
    expect(ndi.maximum(m, lab, idx)).toEqual([8, 5, 7]);
    expect(ndi.minimum(m, lab, idx)).toEqual([1, 4, 7]);
    expect(ndi.median(m, lab, idx)).toEqual([2, 4.5, 7]);
    expect(ndi.centerOfMass(m, lab, idx)).toEqual(ndi.centerOfMass(m, lab, [1, 2, 3]));
  });

  it('refuses a filter size of zero and a shift without order 0', () => {
    expect(() => ndi.uniformFilter1d(g, 0)).toThrow();
    expect(() => ndi.shift(g, 1, { order: 3 })).toThrow();
  });
});

describe('ndimage: speed on a 400 by 400 grid', () => {
  // Timings are printed; the limits are loose because the machine is shared.
  const n = 400;
  const field: Grid = { h: n, w: n, d: new Float64Array(n * n) };
  let s = 12345;
  for (let k = 0; k < n * n; k++) {
    s = (s * 1103515245 + 12345) % 2147483648;
    field.d[k] = s / 2147483648 + Math.sin(k / 997);
  }
  const m: Mask = { h: n, w: n, d: Uint8Array.from(field.d, (v) => (v > 0.9 ? 1 : 0)) };
  const time = (what: string, f: () => unknown): number => {
    f();
    const t0 = performance.now();
    const reps = 3;
    for (let r = 0; r < reps; r++) f();
    const ms = (performance.now() - t0) / reps;
    console.log(`${what}: ${ms.toFixed(1)} ms`);
    return ms;
  };
  it('runs the common calls quickly', () => {
    const t = {
      gaussian: time('gaussianFilter sigma 2', () => ndi.gaussianFilter(field, 2)),
      uniform: time('uniformFilter 9', () => ndi.uniformFilter(field, 9)),
      max: time('maximumFilter 9', () => ndi.maximumFilter(field, 9)),
      sobel: time('sobel', () => ndi.sobel(field, 0)),
      median: time('medianFilter 5', () => ndi.medianFilter(field, 5)),
      dil: time('binaryDilation x3', () => ndi.binaryDilation(m, { iterations: 3 })),
      open: time('binaryOpening x2', () => ndi.binaryOpening(m, { iterations: 2 })),
      fill: time('binaryFillHoles', () => ndi.binaryFillHoles(m)),
      label: time('label', () => ndi.label(m)),
      edt: time('distanceTransformEdt + indices', () => ndi.distanceTransformEdt(m, { returnIndices: true })),
    };
    for (const v of Object.values(t)) expect(v).toBeLessThan(500);
  });
});
