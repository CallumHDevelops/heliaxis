/**
 * numpy's statistics, sorting and array helpers, giving the same answers as numpy 2 on the same float64 input.
 *
 * Inputs: a plain number array or any typed array (a "vector"), a 2D array { h, w, d } such as a Grid, Mask or
 * Labels (row by row), or a 3D array { shape: [n0, n1, n2], d } (C order, see Arr3D). A 2D or 3D input with no
 * axis is read flattened in row order, as numpy does with axis=None.
 * Reductions take { axis: 0 | 1 } for a 2D input, as np.median(a, axis=0) does: axis 0 reduces down the columns
 * (one answer per column), axis 1 along the rows (one answer per row); a 3D input takes axis 0, 1 or 2 and answers
 * with a Grid of the two axes left.
 * Answers that are arrays are Float64Arrays (Int32Arrays for indexes and counts); 2D answers are Grids.
 *
 * Where the last bit of a result is fixed by the order of adding, this kit copies numpy's order:
 * sum, mean, var and std over a whole array, along rows, or along any axis that is contiguous in memory (the last
 * axis, or one with only axes of length 1 after it, such as axis 0 of a one-column array) use numpy's pairwise
 * summation (blocks of 128 with eight running sums); along any other axis numpy adds whole rows (planes) one after
 * another, and so does this kit. Elsewhere (convolve, weighted histograms, block means, the linear algebra) the
 * order is numpy's BLAS's or its iterator's and only agrees to rounding.
 *
 * Everything is computed in float64: numpy keeps float32 input in float32, and that rounding is not copied.
 * The known differences from numpy are listed in README.md beside this file.
 */
import { type Grid, type Labels, type Mask } from './grid';
import { lstsq } from './linalg';

/** A plain number array or a typed array. */
export type NumArr = ArrayLike<number>;
/** Any 2D array stored row by row: Grid, Mask or Labels. */
export type Arr2D = { h: number; w: number; d: ArrayLike<number> };
/**
 * A 3D array in C order (numpy's default): the value at (i, j, k) is d[(i * n1 + j) * n2 + k] for shape
 * [n0, n1, n2]. What a.reshape(m, m, b * b) or np.stack([g1, g2, g3]) gives in numpy.
 */
export type Arr3D = { shape: [number, number, number]; d: ArrayLike<number> };
/** A 3D array of float64, as the kit returns them. */
export type Grid3 = { shape: [number, number, number]; d: Float64Array };
export type Axis = 0 | 1;
export type Axis3 = 0 | 1 | 2;
type AxisOpt = { axis?: Axis3 };

export function is2D(a: unknown): a is Arr2D {
  return typeof a === 'object' && a !== null && !ArrayBuffer.isView(a) && !Array.isArray(a) && 'd' in a && 'h' in a && 'w' in a;
}
export function is3D(a: unknown): a is Arr3D {
  return typeof a === 'object' && a !== null && !ArrayBuffer.isView(a) && !Array.isArray(a) && 'd' in a && 'shape' in a;
}
const flat = (a: NumArr | Arr2D | Arr3D): NumArr => (is2D(a) || is3D(a) ? a.d : a);

function view(d: NumArr, start: number, end: number): NumArr {
  if (ArrayBuffer.isView(d)) return (d as unknown as Float64Array).subarray(start, end);
  return Array.prototype.slice.call(d, start, end) as number[];
}

/** Apply a 1D reduction to each row (axis 1) or each column (axis 0). */
function alongAxis(a: Arr2D, axis: Axis, fn: (v: NumArr) => number): Float64Array {
  const { h, w, d } = a;
  if (axis === 1) {
    const out = new Float64Array(h);
    for (let j = 0; j < h; j++) out[j] = fn(view(d, j * w, j * w + w));
    return out;
  }
  const out = new Float64Array(w);
  const col = new Float64Array(h);
  for (let i = 0; i < w; i++) {
    for (let j = 0; j < h; j++) col[j] = d[j * w + i];
    out[i] = fn(col);
  }
  return out;
}

function checkAxis(axis: unknown, ndim = 2): void {
  if (axis !== 0 && axis !== 1 && !(ndim === 3 && axis === 2)) throw new RangeError(`axis ${String(axis)} is out of bounds for array of dimension ${ndim}`);
}

/**
 * Walk the 1D slices of a 3D array along an axis: fn gets each slice (gathered into a buffer unless contiguous)
 * and whether it is contiguous in memory; the answers fill a Grid of the two other axes, in C order.
 */
function alongAxis3(a: Arr3D, axis: Axis3, fn: (v: NumArr, contiguous: boolean, k: number) => number): Grid {
  const [n0, n1, n2] = a.shape;
  const len = a.shape[axis];
  const stride = axis === 0 ? n1 * n2 : axis === 1 ? n2 : 1;
  const [h, w] = axis === 0 ? [n1, n2] : axis === 1 ? [n0, n2] : [n0, n1];
  const contiguous = stride === 1 || (axis === 1 && n2 === 1) || (axis === 0 && n1 * n2 === 1);
  const out = new Float64Array(h * w);
  const buf = new Float64Array(len);
  for (let p = 0; p < h; p++) {
    for (let q = 0; q < w; q++) {
      const base = axis === 0 ? p * n2 + q : axis === 1 ? p * n1 * n2 + q : (p * n1 + q) * n2;
      let v: NumArr;
      if (stride === 1) v = view(a.d, base, base + len);
      else {
        for (let t = 0; t < len; t++) buf[t] = a.d[base + t * stride];
        v = buf;
      }
      out[p * w + q] = fn(v, contiguous, p * w + q);
    }
  }
  return { h, w, d: out };
}

/** A reduction: a number for a whole array, a Float64Array along an axis of a 2D array, a Grid for a 3D array. */
export type Reduction = {
  (a: NumArr | Arr2D | Arr3D, opts?: { axis?: undefined }): number;
  (a: Arr2D, opts: { axis: Axis }): Float64Array;
  (a: Arr3D, opts: { axis: Axis3 }): Grid;
};

type ReductionParts = {
  /** Down the columns of a 2D array of more than one column (numpy adds whole rows in turn). */
  axis0?: (a: Arr2D) => Float64Array;
  /** One slice along an axis that is not contiguous (numpy's order: one after another). Defaults to fn1d. */
  strided?: (v: NumArr) => number;
  /** One slice along any axis, where numpy takes another route than for the whole array. Defaults to fn1d. */
  along?: (v: NumArr) => number;
};

function reduction(fn1d: (v: NumArr) => number, parts: ReductionParts = {}): Reduction {
  const along = parts.along ?? fn1d;
  return ((a: NumArr | Arr2D | Arr3D, opts?: AxisOpt) => {
    const axis = opts?.axis;
    if (axis === undefined) return fn1d(flat(a));
    if (is3D(a)) {
      checkAxis(axis, 3);
      return alongAxis3(a, axis, (v, contiguous) => (contiguous ? along(v) : (parts.strided ?? along)(v)));
    }
    if (!is2D(a)) {
      if (axis === 0) return fn1d(a);
      checkAxis(-1, 1);
    }
    checkAxis(axis);
    const g = a as Arr2D;
    // A single column is contiguous: numpy reduces it as one run, pairwise.
    if (axis === 0 && g.w === 1) return Float64Array.of(along(g.d));
    if (axis === 0 && parts.axis0) return parts.axis0(g);
    return alongAxis(g, axis as Axis, along);
  }) as Reduction;
}

/** A plain running sum in order, from the first value (numpy's order along a strided axis). */
function runningSum(v: NumArr, map?: (x: number) => number): number {
  if (v.length === 0) return 0;
  let s = map ? map(v[0]) : v[0];
  for (let i = 1; i < v.length; i++) s += map ? map(v[i]) : v[i];
  return s;
}

// ---------------------------------------------------------------------------------------------------------------
// Sums.

/**
 * numpy's pairwise sum of a[lo .. lo + n): under 8 values a running sum; up to 128, eight running sums combined as
 * ((r0 + r1) + (r2 + r3)) + ((r4 + r5) + (r6 + r7)) then the rest; above 128, split at a multiple of 8 near the
 * middle. This matches np.sum to the last bit on float64 arrays read in order (checked against np.sum on many lengths up
 * to 10,000, and by the golden files).
 */
export function pairwiseSum(a: NumArr, lo = 0, n = a.length - lo): number {
  if (n < 8) {
    let res = 0;
    for (let i = 0; i < n; i++) res += a[lo + i];
    return res;
  }
  if (n <= 128) {
    let r0 = a[lo], r1 = a[lo + 1], r2 = a[lo + 2], r3 = a[lo + 3];
    let r4 = a[lo + 4], r5 = a[lo + 5], r6 = a[lo + 6], r7 = a[lo + 7];
    const end = n - (n % 8);
    let i = 8;
    for (; i < end; i += 8) {
      const k = lo + i;
      r0 += a[k]; r1 += a[k + 1]; r2 += a[k + 2]; r3 += a[k + 3];
      r4 += a[k + 4]; r5 += a[k + 5]; r6 += a[k + 6]; r7 += a[k + 7];
    }
    let res = (r0 + r1 + (r2 + r3)) + (r4 + r5 + (r6 + r7));
    for (; i < n; i++) res += a[lo + i];
    return res;
  }
  let n2 = Math.floor(n / 2);
  n2 -= n2 % 8;
  return pairwiseSum(a, lo, n2) + pairwiseSum(a, lo + n2, n - n2);
}

/** Down the columns, adding whole rows in turn (numpy's order for axis=0 on a C-ordered array). */
function columnSums(a: Arr2D, map?: (v: number) => number): Float64Array {
  const { h, w, d } = a;
  const out = new Float64Array(w);
  if (h === 0) return out;
  for (let i = 0; i < w; i++) out[i] = map ? map(d[i]) : d[i];
  for (let j = 1; j < h; j++) {
    const o = j * w;
    if (map) for (let i = 0; i < w; i++) out[i] += map(d[o + i]);
    else for (let i = 0; i < w; i++) out[i] += d[o + i];
  }
  return out;
}

const zeroNaN = (v: number) => (v !== v ? 0 : v);

function nanZeroed(a: NumArr): Float64Array {
  const b = new Float64Array(a.length);
  for (let i = 0; i < a.length; i++) b[i] = zeroNaN(a[i]);
  return b;
}

const countNotNaN = (v: NumArr) => {
  let cnt = 0;
  for (let i = 0; i < v.length; i++) if (v[i] === v[i]) cnt++;
  return cnt;
};

/** np.sum. In numpy's order (exact to the last bit over a whole array and along any axis; see the top). */
export const sum: Reduction = reduction((v) => pairwiseSum(v), { axis0: (a) => columnSums(a), strided: (v) => runningSum(v) });

/** np.nansum: NaN counts as zero. An all-NaN or empty input gives 0. */
export const nansum: Reduction = reduction((v) => pairwiseSum(nanZeroed(v)), {
  axis0: (a) => columnSums(a, zeroNaN),
  strided: (v) => runningSum(v, zeroNaN),
});

/** np.mean. Empty input gives NaN (numpy warns). */
export const mean: Reduction = reduction((v) => pairwiseSum(v) / v.length, {
  axis0: (a) => {
    const s = columnSums(a);
    for (let i = 0; i < s.length; i++) s[i] /= a.h;
    return s;
  },
  strided: (v) => runningSum(v) / v.length,
});

/** np.nanmean: the mean of the values that are not NaN; NaN when there are none (numpy warns). */
export const nanmean: Reduction = reduction((v) => pairwiseSum(nanZeroed(v)) / countNotNaN(v), {
  axis0: (a) => {
    const s = columnSums(a, zeroNaN);
    const cnt = columnSums(a, (v) => (v === v ? 1 : 0));
    for (let i = 0; i < s.length; i++) s[i] /= cnt[i];
    return s;
  },
  strided: (v) => runningSum(v, zeroNaN) / countNotNaN(v),
});

function var1d(v: NumArr, ddof: number, add: (v: NumArr) => number = (x) => pairwiseSum(x)): number {
  const n = v.length;
  const m = add(v) / n;
  const sq = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const x = v[i] - m;
    sq[i] = x * x;
  }
  return add(sq) / Math.max(n - ddof, 0);
}

function varAxis0(a: Arr2D, ddof: number): Float64Array {
  const { h, w, d } = a;
  const m = columnSums(a);
  for (let i = 0; i < w; i++) m[i] /= h;
  const out = new Float64Array(w);
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      const x = d[j * w + i] - m[i];
      if (j === 0) out[i] = x * x;
      else out[i] += x * x;
    }
  }
  const div = Math.max(h - ddof, 0);
  for (let i = 0; i < w; i++) out[i] /= div;
  return out;
}

type VarOpts = { axis?: Axis3; ddof?: number };
/** np.var and np.std take ddof as numpy does: the divisor is max(n - ddof, 0). */
export type VarFn = {
  (a: NumArr | Arr2D | Arr3D, opts?: { axis?: undefined; ddof?: number }): number;
  (a: Arr2D, opts: { axis: Axis; ddof?: number }): Float64Array;
  (a: Arr3D, opts: { axis: Axis3; ddof?: number }): Grid;
};

/** np.var(a, axis, ddof) (`var` is a reserved word, hence the name): mean computed first, then the sum of squared deviations, each in numpy's order. */
export const variance: VarFn = ((a: NumArr | Arr2D | Arr3D, opts: VarOpts = {}) => {
  const ddof = opts.ddof ?? 0;
  return reduction((v) => var1d(v, ddof), {
    axis0: (g) => varAxis0(g, ddof),
    strided: (v) => var1d(v, ddof, (x) => runningSum(x)),
  })(a as Arr3D, opts as { axis: Axis3 });
}) as VarFn;

/** np.std(a, axis, ddof) = sqrt(np.var(...)). */
export const std: VarFn = ((a: NumArr | Arr2D | Arr3D, opts: VarOpts = {}) => {
  const r = variance(a as Arr3D, opts as { axis: Axis3; ddof?: number }) as number | Float64Array | Grid;
  if (typeof r === 'number') return Math.sqrt(r);
  const d = r instanceof Float64Array ? r : r.d;
  for (let i = 0; i < d.length; i++) d[i] = Math.sqrt(d[i]);
  return r;
}) as VarFn;

/** np.cumsum: running sum in order (flattened, or along an axis of a 2D array, giving a Grid). */
export function cumsum(a: NumArr | Arr2D): Float64Array;
export function cumsum(a: Arr2D, opts: { axis: Axis }): Grid;
export function cumsum(a: NumArr | Arr2D, opts: AxisOpt = {}): Float64Array | Grid {
  if (opts.axis === undefined || !is2D(a)) {
    const v = flat(a);
    const out = new Float64Array(v.length);
    let s = 0;
    for (let i = 0; i < v.length; i++) out[i] = s = i === 0 ? v[0] : s + v[i];
    return out;
  }
  checkAxis(opts.axis);
  const { h, w, d } = a;
  const out = new Float64Array(h * w);
  if (opts.axis === 1) {
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) out[j * w + i] = i === 0 ? d[j * w] : out[j * w + i - 1] + d[j * w + i];
  } else {
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) out[j * w + i] = j === 0 ? d[i] : out[(j - 1) * w + i] + d[j * w + i];
  }
  return { h, w, d: out };
}

/** np.diff(a, n=1, axis=-1): differences of neighbours, n times. A 2D input works along rows unless axis is 0. */
export function diff(a: NumArr, opts?: { n?: number }): Float64Array;
export function diff(a: Arr2D, opts?: { n?: number; axis?: Axis }): Grid;
export function diff(a: NumArr | Arr2D, opts: { n?: number; axis?: Axis } = {}): Float64Array | Grid {
  const times = opts.n ?? 1;
  if (!is2D(a)) {
    let v = Float64Array.from(a);
    for (let t = 0; t < times && v.length > 0; t++) {
      const nv = new Float64Array(v.length - 1);
      for (let i = 0; i < nv.length; i++) nv[i] = v[i + 1] - v[i];
      v = nv;
    }
    if (times > a.length) return new Float64Array(0);
    return v;
  }
  const axis = opts.axis ?? 1;
  checkAxis(axis);
  let g: Grid = { h: a.h, w: a.w, d: Float64Array.from(a.d) };
  for (let t = 0; t < times; t++) {
    const { h, w, d } = g;
    if (axis === 1) {
      const nw = Math.max(w - 1, 0);
      const out = new Float64Array(h * nw);
      for (let j = 0; j < h; j++) for (let i = 0; i < nw; i++) out[j * nw + i] = d[j * w + i + 1] - d[j * w + i];
      g = { h, w: nw, d: out };
    } else {
      const nh = Math.max(h - 1, 0);
      const out = new Float64Array(nh * w);
      for (let j = 0; j < nh; j++) for (let i = 0; i < w; i++) out[j * w + i] = d[(j + 1) * w + i] - d[j * w + i];
      g = { h: nh, w, d: out };
    }
  }
  return g;
}

// ---------------------------------------------------------------------------------------------------------------
// Minimum and maximum.

function emptyError(name: string): never {
  throw new RangeError(`zero-size array to reduction operation ${name} which has no identity`);
}

/** np.min / np.amin: NaN if any value is NaN. Throws on empty input, as numpy does. */
export const min: Reduction = reduction((v) => {
  if (v.length === 0) emptyError('minimum');
  let r = v[0];
  for (let i = 0; i < v.length; i++) {
    const x = v[i];
    if (x !== x) return NaN;
    if (x < r) r = x;
  }
  return r;
});

/** np.max / np.amax: NaN if any value is NaN. Throws on empty input, as numpy does. */
export const max: Reduction = reduction((v) => {
  if (v.length === 0) emptyError('maximum');
  let r = v[0];
  for (let i = 0; i < v.length; i++) {
    const x = v[i];
    if (x !== x) return NaN;
    if (x > r) r = x;
  }
  return r;
});

/** np.nanmin: ignores NaN; NaN when all are NaN (numpy warns). Throws on empty input. */
export const nanmin: Reduction = reduction((v) => {
  if (v.length === 0) emptyError('fmin');
  let r = NaN;
  for (let i = 0; i < v.length; i++) {
    const x = v[i];
    if (x < r || r !== r) r = x;
  }
  return r;
});

/** np.nanmax: ignores NaN; NaN when all are NaN (numpy warns). Throws on empty input. */
export const nanmax: Reduction = reduction((v) => {
  if (v.length === 0) emptyError('fmax');
  let r = NaN;
  for (let i = 0; i < v.length; i++) {
    const x = v[i];
    if (x > r || r !== r) r = x;
  }
  return r;
});

/** np.ptp: max - min (NaN if any NaN). Throws on empty input. */
export const ptp: Reduction = reduction((v) => (max(v) as number) - (min(v) as number));

/** An index reduction: a number for a whole array, an Int32Array along an axis of a 2D array, Labels for 3D. */
export type IndexReduction = {
  (a: NumArr | Arr2D | Arr3D, opts?: { axis?: undefined }): number;
  (a: Arr2D, opts: { axis: Axis }): Int32Array;
  (a: Arr3D, opts: { axis: Axis3 }): Labels;
};

function indexReduction(fn: (v: NumArr) => number): IndexReduction {
  const r = reduction(fn);
  return ((a: NumArr | Arr2D | Arr3D, opts?: AxisOpt) => {
    const out = r(a as Arr3D, opts as { axis: Axis3 }) as number | Float64Array | Grid;
    if (typeof out === 'number') return out;
    if (out instanceof Float64Array) return Int32Array.from(out);
    return { h: out.h, w: out.w, d: Int32Array.from(out.d) };
  }) as IndexReduction;
}

function argExtreme(v: NumArr, greater: boolean, skipNaN: boolean, name: string): number {
  if (v.length === 0) throw new RangeError(`attempt to get ${name} of an empty sequence`);
  let at = -1;
  let best = NaN;
  for (let i = 0; i < v.length; i++) {
    const x = v[i];
    if (x !== x) {
      if (!skipNaN) return i;
      continue;
    }
    if (at < 0 || (greater ? x > best : x < best)) {
      best = x;
      at = i;
    }
  }
  if (at < 0) {
    if (skipNaN) throw new RangeError('All-NaN slice encountered');
    return 0;
  }
  return at;
}

/** np.argmin: the first index of the smallest value; the first NaN if there is one. Throws on empty input. */
export const argmin: IndexReduction = indexReduction((v) => argExtreme(v, false, false, 'argmin'));
/** np.argmax: the first index of the largest value; the first NaN if there is one. Throws on empty input. */
export const argmax: IndexReduction = indexReduction((v) => argExtreme(v, true, false, 'argmax'));
/** np.nanargmin: ignores NaN; throws on an all-NaN slice, as numpy does. */
export const nanargmin: IndexReduction = indexReduction((v) => argExtreme(v, false, true, 'nanargmin'));
/** np.nanargmax: ignores NaN; throws on an all-NaN slice, as numpy does. */
export const nanargmax: IndexReduction = indexReduction((v) => argExtreme(v, true, true, 'nanargmax'));

// ---------------------------------------------------------------------------------------------------------------
// Medians and quantiles.

/** Partial sort: afterwards b[k] is the value a full sort would put there, smaller ones before it, larger after. */
function select(b: Float64Array, lo: number, hi: number, k: number): void {
  while (hi > lo) {
    if (hi - lo < 16) {
      for (let i = lo + 1; i <= hi; i++) {
        const x = b[i];
        let j = i - 1;
        while (j >= lo && b[j] > x) {
          b[j + 1] = b[j];
          j--;
        }
        b[j + 1] = x;
      }
      return;
    }
    // Median of three as the pivot.
    const mid = (lo + hi) >>> 1;
    if (b[mid] < b[lo]) swap(b, mid, lo);
    if (b[hi] < b[lo]) swap(b, hi, lo);
    if (b[hi] < b[mid]) swap(b, hi, mid);
    const pivot = b[mid];
    let i = lo;
    let j = hi;
    while (i <= j) {
      while (b[i] < pivot) i++;
      while (b[j] > pivot) j--;
      if (i <= j) {
        swap(b, i, j);
        i++;
        j--;
      }
    }
    if (k <= j) hi = j;
    else if (k >= i) lo = i;
    else return;
  }
}

function swap(b: Float64Array, i: number, j: number): void {
  const t = b[i];
  b[i] = b[j];
  b[j] = t;
}

/** Copy the values (dropping NaN when asked); returns null if NaN is present and not dropped. */
function copyValues(v: NumArr, dropNaN: boolean): Float64Array | null {
  const b = new Float64Array(v.length);
  let n = 0;
  for (let i = 0; i < v.length; i++) {
    const x = v[i];
    if (x !== x) {
      if (dropNaN) continue;
      return null;
    }
    b[n++] = x;
  }
  return n === v.length ? b : b.subarray(0, n);
}

/** The values at the given sorted ranks (ascending, distinct). b is reordered. */
function orderStats(b: Float64Array, ks: number[]): Map<number, number> {
  const out = new Map<number, number>();
  if (ks.length > 8) {
    b.sort();
    for (const k of ks) out.set(k, b[k]);
    return out;
  }
  let lo = 0;
  for (const k of ks) {
    if (k === lo - 1) continue;
    select(b, lo, b.length - 1, k);
    out.set(k, b[k]);
    lo = k + 1;
  }
  return out;
}

function median1d(v: NumArr, dropNaN: boolean): number {
  const b = copyValues(v, dropNaN);
  if (b === null) return NaN;
  const n = b.length;
  if (n === 0) return NaN;
  if (n % 2 === 1) {
    const k = (n - 1) / 2;
    return 0 + orderStats(b, [k]).get(k)!;
  }
  const h = n / 2;
  const s = orderStats(b, [h - 1, h]);
  // numpy takes the mean of the two middle values: (0 + a + b) / 2.
  return (0 + s.get(h - 1)! + s.get(h)!) / 2;
}

/**
 * The median as np.ma.median makes it, which np.nanmedian uses along an axis when the slices are shorter than 600:
 * the two middle values added and halved, where an odd count takes the middle value twice. So (x + x) / 2, which
 * is x except that it overflows to infinity above about 9e307 in size.
 */
function medianMa(v: NumArr): number {
  const b = copyValues(v, true)!;
  const n = b.length;
  if (n === 0) return NaN;
  const h = n >> 1;
  const lo = n % 2 ? h : h - 1;
  const s = orderStats(b, lo === h ? [h] : [lo, h]);
  return (s.get(lo)! + s.get(h)!) / 2;
}

/** np.median: NaN if any value is NaN or the input is empty (numpy warns). Even counts take the mean of the middle two. */
export const median: Reduction = reduction((v) => median1d(v, false));
/**
 * np.nanmedian: the median of the values that are not NaN; NaN when there are none (numpy warns). Along an axis
 * with slices shorter than 600 numpy goes through np.ma.median, and so does the kit (see medianMa: it only differs
 * for values above about 9e307 in size, which give infinity).
 */
export const nanmedian: Reduction = reduction((v) => median1d(v, true), {
  along: (v) => (v.length < 600 ? medianMa(v) : median1d(v, true)),
});

/** numpy's _lerp, exactly: from the nearer end so that t = 1 returns b. */
function lerp(a: number, b: number, t: number): number {
  const diffBA = b - a;
  return t >= 0.5 ? b - diffBA * (1 - t) : a + diffBA * t;
}

/** Quantiles (fractions in [0, 1]) of one vector, numpy's 'linear' method. */
function quantile1d(v: NumArr, qs: NumArr, dropNaN: boolean, out: Float64Array, off: number, stride: number): void {
  const b = copyValues(v, dropNaN);
  const nq = qs.length;
  if (b === null || (b.length === 0 && dropNaN)) {
    for (let t = 0; t < nq; t++) out[off + t * stride] = NaN;
    return;
  }
  const n = b.length;
  if (n === 0) throw new RangeError('index -1 is out of bounds for axis 0 with size 0');
  const prevs = new Int32Array(nq);
  const nexts = new Int32Array(nq);
  const gammas = new Float64Array(nq);
  const need = new Set<number>();
  for (let t = 0; t < nq; t++) {
    const vi = (n - 1) * qs[t];
    let prev = Math.floor(vi);
    let next = prev + 1;
    // numpy marks the top with index -1 and computes gamma from that -1.
    let prevForGamma = prev;
    if (vi >= n - 1) {
      prev = next = n - 1;
      prevForGamma = -1;
    }
    if (vi < 0) prev = next = prevForGamma = 0;
    prevs[t] = prev;
    nexts[t] = next;
    gammas[t] = vi - prevForGamma;
    need.add(prev);
    need.add(next);
  }
  const s = orderStats(b, [...need].sort((x, y) => x - y));
  for (let t = 0; t < nq; t++) out[off + t * stride] = lerp(s.get(prevs[t])!, s.get(nexts[t])!, gammas[t]);
}

/**
 * Quantile functions: q is one number or a list; with an axis, a list of q gives one Float64Array per q (one Grid
 * per q for a 3D input).
 */
export type QuantileFn = {
  (a: NumArr | Arr2D | Arr3D, q: number, opts?: { axis?: undefined }): number;
  (a: NumArr | Arr2D | Arr3D, q: NumArr, opts?: { axis?: undefined }): Float64Array;
  (a: Arr2D, q: number, opts: { axis: Axis }): Float64Array;
  (a: Arr2D, q: NumArr, opts: { axis: Axis }): Float64Array[];
  (a: Arr3D, q: number, opts: { axis: Axis3 }): Grid;
  (a: Arr3D, q: NumArr, opts: { axis: Axis3 }): Grid[];
};

function quantileFn(scale: number, dropNaN: boolean, name: string): QuantileFn {
  return ((a: NumArr | Arr2D | Arr3D, q: number | NumArr, opts: AxisOpt = {}) => {
    const scalar = typeof q === 'number';
    const qa = scalar ? [q / scale] : Array.from(q, (x) => x / scale);
    for (const x of qa) {
      if (!(x >= 0 && x <= 1)) throw new RangeError(`${name}s must be in the range [0, ${scale === 100 ? 100 : 1}]`);
    }
    const axis = opts.axis;
    if (axis !== undefined && is3D(a)) {
      checkAxis(axis, 3);
      const size = a.shape.reduce((p, v, i) => (i === axis ? p : p * v), 1);
      const out = new Float64Array(qa.length * size);
      const g = alongAxis3(a, axis, (v, _c, k) => {
        quantile1d(v, qa, dropNaN, out, k, size);
        return 0;
      });
      const grids = qa.map((_, t) => ({ h: g.h, w: g.w, d: out.slice(t * size, (t + 1) * size) }));
      return scalar ? grids[0] : grids;
    }
    if (axis === undefined || !is2D(a)) {
      const out = new Float64Array(qa.length);
      quantile1d(flat(a), qa, dropNaN, out, 0, 1);
      return scalar ? out[0] : out;
    }
    checkAxis(axis);
    const len = axis === 0 ? a.w : a.h;
    const out = new Float64Array(qa.length * len);
    const col = new Float64Array(a.h);
    for (let k = 0; k < len; k++) {
      let v: NumArr;
      if (axis === 1) v = view(a.d, k * a.w, k * a.w + a.w);
      else {
        for (let j = 0; j < a.h; j++) col[j] = a.d[j * a.w + k];
        v = col;
      }
      quantile1d(v, qa, dropNaN, out, k, len);
    }
    if (scalar) return out;
    return qa.map((_, t) => out.slice(t * len, (t + 1) * len));
  }) as QuantileFn;
}

/** np.percentile(a, q, axis), method 'linear'. q in [0, 100]. NaN if the slice holds NaN; throws on empty input as numpy does. */
export const percentile: QuantileFn = quantileFn(100, false, 'Percentile');
/** np.nanpercentile: ignores NaN; NaN for an all-NaN or empty slice. */
export const nanpercentile: QuantileFn = quantileFn(100, true, 'Percentile');
/** np.quantile(a, q, axis), method 'linear'. q in [0, 1]. */
export const quantile: QuantileFn = quantileFn(1, false, 'Quantile');
/** np.nanquantile: ignores NaN; NaN for an all-NaN or empty slice. */
export const nanquantile: QuantileFn = quantileFn(1, true, 'Quantile');

// ---------------------------------------------------------------------------------------------------------------
// Sorting and searching.

/** numpy's order for floats: NaN after everything. */
const lessNaNLast = (a: number, b: number) => a < b || (b !== b && a === a);

/**
 * np.sort: ascending, NaN last. A 2D input is sorted along each row (numpy's axis=-1) unless axis is 0, or
 * flattened with axis null. Equal values are indistinguishable, so stability does not matter here.
 */
export function sort(a: NumArr): Float64Array;
export function sort(a: Arr2D, opts: { axis: null }): Float64Array;
export function sort(a: Arr2D, opts?: { axis?: Axis }): Grid;
export function sort(a: NumArr | Arr2D, opts: { axis?: Axis | null } = {}): Float64Array | Grid {
  if (!is2D(a) || opts.axis === null) return Float64Array.from(flat(a)).sort();
  const axis = opts.axis ?? 1;
  checkAxis(axis);
  const { h, w } = a;
  const out = Float64Array.from(a.d);
  if (axis === 1) for (let j = 0; j < h; j++) out.subarray(j * w, j * w + w).sort();
  else {
    const col = new Float64Array(h);
    for (let i = 0; i < w; i++) {
      for (let j = 0; j < h; j++) col[j] = out[j * w + i];
      col.sort();
      for (let j = 0; j < h; j++) out[j * w + i] = col[j];
    }
  }
  return { h, w, d: out };
}

/**
 * Stable argsort, NaN last: NaNs are set aside in order, the rest go through a bottom-up merge sort that carries
 * the values with the indexes (insertion sort on runs of 32 first). About ten times faster than a sort with a
 * comparison callback on 160,000 values.
 */
function argsort1d(v: NumArr): Int32Array {
  const n = v.length;
  let idx = new Int32Array(n);
  let key = new Float64Array(n);
  let m = 0;
  for (let i = 0; i < n; i++) {
    const x = v[i];
    if (x === x) {
      idx[m] = i;
      key[m++] = x;
    }
  }
  for (let i = 0, k = m; i < n; i++) if (v[i] !== v[i]) idx[k++] = i;
  const RUN = 32;
  for (let lo = 0; lo < m; lo += RUN) {
    const hi = Math.min(lo + RUN, m);
    for (let i = lo + 1; i < hi; i++) {
      const kx = key[i];
      const ix = idx[i];
      let j = i - 1;
      while (j >= lo && key[j] > kx) {
        key[j + 1] = key[j];
        idx[j + 1] = idx[j];
        j--;
      }
      key[j + 1] = kx;
      idx[j + 1] = ix;
    }
  }
  if (m > RUN) {
    let idx2 = new Int32Array(n);
    let key2 = new Float64Array(m);
    for (let width = RUN; width < m; width *= 2) {
      for (let lo = 0; lo < m; lo += 2 * width) {
        const mid = Math.min(lo + width, m);
        const hi = Math.min(lo + 2 * width, m);
        let a = lo;
        let b = mid;
        let o = lo;
        while (a < mid && b < hi) {
          // Take from the right only when strictly smaller: keeps equal values in order.
          if (key[b] < key[a]) {
            key2[o] = key[b];
            idx2[o++] = idx[b++];
          } else {
            key2[o] = key[a];
            idx2[o++] = idx[a++];
          }
        }
        while (a < mid) {
          key2[o] = key[a];
          idx2[o++] = idx[a++];
        }
        while (b < hi) {
          key2[o] = key[b];
          idx2[o++] = idx[b++];
        }
      }
      [key, key2] = [key2, key];
      idx2.set(idx.subarray(m), m);
      [idx, idx2] = [idx2, idx];
    }
  }
  return idx;
}

/**
 * np.argsort(a, kind='stable'): indexes that sort a, NaN last, equal values in their original order.
 * numpy's default kind (quicksort) does not promise any order for equal values, so where the Python relies on the
 * default, ties may come out differently; this kit is always stable. A 2D input sorts each row (numpy's axis=-1)
 * unless axis is 0, or flattened with axis null; the 2D answer is Labels.
 */
export function argsort(a: NumArr): Int32Array;
export function argsort(a: Arr2D, opts: { axis: null }): Int32Array;
export function argsort(a: Arr2D, opts?: { axis?: Axis }): Labels;
export function argsort(a: NumArr | Arr2D, opts: { axis?: Axis | null } = {}): Int32Array | Labels {
  if (!is2D(a) || opts.axis === null) return argsort1d(flat(a));
  const axis = opts.axis ?? 1;
  checkAxis(axis);
  const { h, w, d } = a;
  const out = new Int32Array(h * w);
  if (axis === 1) for (let j = 0; j < h; j++) out.set(argsort1d(view(d, j * w, j * w + w)), j * w);
  else {
    const col = new Float64Array(h);
    for (let i = 0; i < w; i++) {
      for (let j = 0; j < h; j++) col[j] = d[j * w + i];
      const o = argsort1d(col);
      for (let j = 0; j < h; j++) out[j * w + i] = o[j];
    }
  }
  return { h, w, d: out };
}

/**
 * np.searchsorted(a, v, side): where v would go in the sorted a. 'left' gives the first place, 'right' the last.
 * NaN is taken as larger than everything, as numpy does.
 */
export function searchsorted(a: NumArr, v: number, side?: 'left' | 'right'): number;
export function searchsorted(a: NumArr, v: NumArr, side?: 'left' | 'right'): Int32Array;
export function searchsorted(a: NumArr, v: number | NumArr, side: 'left' | 'right' = 'left'): number | Int32Array {
  const one = (x: number) => {
    let lo = 0;
    let hi = a.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (side === 'left' ? lessNaNLast(a[mid], x) : !lessNaNLast(x, a[mid])) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };
  if (typeof v === 'number') return one(v);
  const out = new Int32Array(v.length);
  for (let i = 0; i < v.length; i++) out[i] = one(v[i]);
  return out;
}

export type UniqueResult = {
  /** The sorted distinct values. NaNs count as one value, placed last (numpy 2's equal_nan=True). */
  values: Float64Array;
  /** With returnIndex: the first place each value appears. */
  index?: Int32Array;
  /** With returnInverse: for each input (flattened) the position of its value in values. */
  inverse?: Int32Array;
  /** With returnCounts: how many times each value appears. */
  counts?: Int32Array;
};

/**
 * np.unique(a, return_index, return_inverse, return_counts) on the flattened input. Returns an object rather than
 * numpy's tuple. inverse is flat, even for a 2D input.
 */
export function unique(a: NumArr | Arr2D, opts: { returnIndex?: boolean; returnInverse?: boolean; returnCounts?: boolean } = {}): UniqueResult {
  const v = flat(a);
  const n = v.length;
  const order = argsort1d(v);
  const values: number[] = [];
  const index: number[] = [];
  const counts: number[] = [];
  const inverse = opts.returnInverse ? new Int32Array(n) : undefined;
  for (let t = 0; t < n; t++) {
    const i = order[t];
    const x = v[i];
    const last = values.length - 1;
    const same = last >= 0 && (values[last] === x || (x !== x && values[last] !== values[last]));
    if (!same) {
      values.push(x);
      index.push(i);
      counts.push(1);
    } else counts[last]++;
    if (inverse) inverse[i] = values.length - 1;
  }
  const res: UniqueResult = { values: Float64Array.from(values) };
  if (opts.returnIndex) res.index = Int32Array.from(index);
  if (inverse) res.inverse = inverse;
  if (opts.returnCounts) res.counts = Int32Array.from(counts);
  return res;
}

/**
 * np.bincount(x, weights, minlength): counts of each whole number 0, 1, 2, ... (an Int32Array), or with weights the
 * sum of the weights of each (a Float64Array, added in input order as numpy does). Throws on a negative value.
 */
export function bincount(x: NumArr | Arr2D, opts?: { minlength?: number }): Int32Array;
export function bincount(x: NumArr | Arr2D, opts: { weights: NumArr | Arr2D; minlength?: number }): Float64Array;
export function bincount(x: NumArr | Arr2D, opts: { weights?: NumArr | Arr2D; minlength?: number } = {}): Int32Array | Float64Array {
  const v = flat(x);
  let top = -1;
  for (let i = 0; i < v.length; i++) {
    const k = v[i];
    if (k < 0) throw new RangeError("'list' argument must have no negative elements");
    if (k > top) top = k;
  }
  const len = Math.max(top + 1, opts.minlength ?? 0);
  if (opts.weights !== undefined) {
    const w = flat(opts.weights);
    const out = new Float64Array(len);
    for (let i = 0; i < v.length; i++) out[v[i]] += w[i];
    return out;
  }
  const out = new Int32Array(len);
  for (let i = 0; i < v.length; i++) out[v[i]]++;
  return out;
}

/**
 * np.histogram(a, bins, range, weights, density). bins is a count (equal bins over range, default the data's
 * min to max, widened by 0.5 each way when they are equal) or the edges themselves. The last bin includes its
 * right edge. Values outside the range, and NaN, are left out. hist is a Float64Array (numpy's is int64 without
 * weights). Throws, as numpy does, when the range would come from data holding NaN or infinity.
 */
export function histogram(
  a: NumArr | Arr2D,
  opts: { bins?: number | NumArr; range?: [number, number]; weights?: NumArr | Arr2D; density?: boolean } = {},
): { hist: Float64Array; binEdges: Float64Array } {
  const v = flat(a);
  const w = opts.weights === undefined ? undefined : flat(opts.weights);
  const bins = opts.bins ?? 10;
  let hist: Float64Array;
  let edges: Float64Array;
  if (typeof bins === 'number') {
    let first: number;
    let last: number;
    if (opts.range) {
      [first, last] = opts.range;
      if (first > last) throw new RangeError('max must be larger than min in range parameter.');
      if (!Number.isFinite(first) || !Number.isFinite(last)) throw new RangeError(`supplied range of [${first}, ${last}] is not finite`);
    } else if (v.length === 0) {
      first = 0;
      last = 1;
    } else {
      first = min(v) as number;
      last = max(v) as number;
      if (!Number.isFinite(first) || !Number.isFinite(last)) throw new RangeError(`autodetected range of [${first}, ${last}] is not finite`);
    }
    if (first === last) {
      first -= 0.5;
      last += 0.5;
    }
    if (!(bins >= 1) || Math.floor(bins) !== bins) throw new RangeError('`bins` must be positive, when an integer');
    edges = linspace(first, last, bins + 1);
    hist = new Float64Array(bins);
    const denom = last - first;
    for (let i = 0; i < v.length; i++) {
      const x = v[i];
      if (!(x >= first && x <= last)) continue;
      let k = Math.trunc(((x - first) / denom) * bins);
      if (k === bins) k--;
      if (x < edges[k]) k--;
      if (x >= edges[k + 1] && k !== bins - 1) k++;
      hist[k] += w ? w[i] : 1;
    }
  } else {
    edges = Float64Array.from(bins);
    const ne = edges.length;
    for (let i = 1; i < ne; i++) if (edges[i] < edges[i - 1]) throw new RangeError('`bins` must increase monotonically, when an array');
    hist = new Float64Array(Math.max(ne - 1, 0));
    if (ne >= 2) {
      // The cumulative way numpy counts: searchsorted left of every edge but the last, right of the last.
      const order = argsort1d(v);
      const sa = new Float64Array(v.length);
      for (let i = 0; i < v.length; i++) sa[i] = v[order[i]];
      const cw = new Float64Array(v.length + 1);
      for (let i = 0; i < v.length; i++) cw[i + 1] = cw[i] + (w ? w[order[i]] : 1);
      const at = (k: number) => cw[searchsorted(sa, edges[k], k === ne - 1 ? 'right' : 'left')];
      let prev = at(0);
      for (let k = 1; k < ne; k++) {
        const cur = at(k);
        hist[k - 1] = cur - prev;
        prev = cur;
      }
    }
  }
  if (opts.density) {
    const total = pairwiseSum(hist);
    for (let k = 0; k < hist.length; k++) hist[k] = hist[k] / (edges[k + 1] - edges[k]) / total;
  }
  return { hist, binEdges: edges };
}

/**
 * np.interp(x, xp, fp, left, right): straight-line interpolation in the increasing xp, as numpy's C code does it
 * (the same formula, the same fallbacks for infinity, and fp[j] where x equals xp[j]). With repeated xp values
 * the last of the run is used. x NaN gives NaN, except with a single sample point, where numpy's C code (x < xp
 * gives left, x > xp right, anything else fp[0]) gives fp[0].
 */
export function interp(x: number, xp: NumArr, fp: NumArr, opts?: { left?: number; right?: number }): number;
export function interp(x: NumArr, xp: NumArr, fp: NumArr, opts?: { left?: number; right?: number }): Float64Array;
export function interp(x: number | NumArr, xp: NumArr, fp: NumArr, opts: { left?: number; right?: number } = {}): number | Float64Array {
  const n = xp.length;
  if (n === 0) throw new RangeError('array of sample points is empty');
  if (fp.length !== n) throw new RangeError('fp and xp are not of the same length.');
  const lval = opts.left ?? fp[0];
  const rval = opts.right ?? fp[n - 1];
  const one = (xv: number): number => {
    if (n === 1) return xv < xp[0] ? lval : xv > xp[0] ? rval : fp[0];
    if (xv !== xv) return xv;
    if (xv < xp[0]) return lval;
    if (xv > xp[n - 1]) return rval;
    // j: the last index with xp[j] <= x
    let lo = 0;
    let hi = n;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (xv >= xp[mid]) lo = mid + 1;
      else hi = mid;
    }
    const j = lo - 1;
    if (j === n - 1) return fp[j];
    if (xp[j] === xv) return fp[j];
    const slope = (fp[j + 1] - fp[j]) / (xp[j + 1] - xp[j]);
    let r = slope * (xv - xp[j]) + fp[j];
    if (r !== r) {
      r = slope * (xv - xp[j + 1]) + fp[j + 1];
      if (r !== r && fp[j] === fp[j + 1]) r = fp[j];
    }
    return r;
  };
  if (typeof x === 'number') return one(x);
  const out = new Float64Array(x.length);
  for (let i = 0; i < x.length; i++) out[i] = one(x[i]);
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// Element by element.

function mapEl(a: NumArr | Arr2D, f: (v: number, i: number) => number): Float64Array | Grid {
  const v = flat(a);
  const out = new Float64Array(v.length);
  for (let i = 0; i < v.length; i++) out[i] = f(v[i], i);
  return is2D(a) ? { h: a.h, w: a.w, d: out } : out;
}

/** An element-by-element function: a number gives a number, a vector a Float64Array, a 2D array a Grid. */
export type ElementFn<O = Record<string, never>> = {
  (a: number, opts?: O): number;
  (a: NumArr, opts?: O): Float64Array;
  (a: Arr2D, opts?: O): Grid;
};

/** Half to even, as C's rint: 0.5 -> 0, 1.5 -> 2, -2.5 -> -2. Keeps the sign of zero. */
export function rint(x: number): number {
  if (!Number.isFinite(x)) return x;
  const ax = Math.abs(x);
  const f = Math.floor(ax);
  const d = ax - f;
  const r = d < 0.5 ? f : d > 0.5 ? f + 1 : f % 2 === 0 ? f : f + 1;
  return x < 0 || Object.is(x, -0) ? -r : r;
}

/**
 * np.round(a, decimals): half to even, done as numpy does it: for decimals >= 0, rint(a * 10^d) / 10^d; for
 * negative decimals, rint(a / 10^-d) * 10^-d. So np.round(2.675, 2) is 2.68 here as in numpy (2.675 * 100 rounds
 * to 267.5), where Python's round gives 2.67.
 */
export const round = ((a: number | NumArr | Arr2D, decimals = 0) => {
  const f = 10 ** Math.abs(decimals);
  const one = (x: number) => (decimals === 0 ? rint(x) : decimals > 0 ? rint(x * f) / f : rint(x / f) * f);
  return typeof a === 'number' ? one(a) : mapEl(a, one);
}) as {
  (a: number, decimals?: number): number;
  (a: NumArr, decimals?: number): Float64Array;
  (a: Arr2D, decimals?: number): Grid;
};

/** np.sign: -1, 0 or 1; NaN stays NaN. */
export const sign = ((a: number | NumArr | Arr2D) => {
  const one = (x: number) => (x > 0 ? 1 : x < 0 ? -1 : x === 0 ? 0 : NaN);
  return typeof a === 'number' ? one(a) : mapEl(a, one);
}) as ElementFn;

/**
 * np.hypot(a, b), either side a number or an array of the same length. Uses Math.hypot, which can differ from C's
 * hypot in the last bit.
 */
export function hypot(a: number, b: number): number;
export function hypot(a: NumArr | number, b: NumArr | number): Float64Array;
export function hypot(a: Arr2D, b: Arr2D | number): Grid;
export function hypot(a: number | NumArr | Arr2D, b: number | NumArr | Arr2D): number | Float64Array | Grid {
  if (typeof a === 'number' && typeof b === 'number') return Math.hypot(a, b);
  const at = (x: number | NumArr | Arr2D, i: number) => (typeof x === 'number' ? x : flat(x)[i]);
  const shape = typeof a !== 'number' ? a : (b as NumArr | Arr2D);
  return mapEl(shape, (_, i) => Math.hypot(at(a, i), at(b, i)));
}

/** np.clip(a, a_min, a_max) as numpy does it, minimum(maximum(a, lo), hi): NaN stays NaN; lo above hi gives hi. Either bound may be null. */
export const clip = ((a: number | NumArr | Arr2D, lo: number | null, hi: number | null) => {
  const one = (x: number) => {
    let v = x;
    if (lo !== null && (v < lo || lo !== lo)) v = lo;
    if (hi !== null && (v > hi || hi !== hi)) v = hi;
    return v;
  };
  return typeof a === 'number' ? one(a) : mapEl(a, one);
}) as {
  (a: number, lo: number | null, hi: number | null): number;
  (a: NumArr, lo: number | null, hi: number | null): Float64Array;
  (a: Arr2D, lo: number | null, hi: number | null): Grid;
};

/** np.nan_to_num(a, nan=0, posinf=largest float, neginf=most negative float). */
export const nanToNum = ((a: number | NumArr | Arr2D, opts: { nan?: number; posinf?: number; neginf?: number } = {}) => {
  const nan = opts.nan ?? 0;
  const pos = opts.posinf ?? Number.MAX_VALUE;
  const neg = opts.neginf ?? -Number.MAX_VALUE;
  const one = (x: number) => (x !== x ? nan : x === Infinity ? pos : x === -Infinity ? neg : x);
  return typeof a === 'number' ? one(a) : mapEl(a, one);
}) as ElementFn<{ nan?: number; posinf?: number; neginf?: number }>;

/** np.isin(element, test_elements): 1 where the value is among the test values (NaN never is). A 2D input gives a Mask. */
export function isin(element: NumArr, test: NumArr): Uint8Array;
export function isin(element: Arr2D, test: NumArr): { h: number; w: number; d: Uint8Array };
export function isin(element: NumArr | Arr2D, test: NumArr): Uint8Array | { h: number; w: number; d: Uint8Array } {
  const set = new Set<number>();
  for (let i = 0; i < test.length; i++) set.add(test[i] === 0 ? 0 : test[i]);
  const v = flat(element);
  const out = new Uint8Array(v.length);
  for (let i = 0; i < v.length; i++) {
    const x = v[i];
    out[i] = x === x && set.has(x === 0 ? 0 : x) ? 1 : 0;
  }
  return is2D(element) ? { h: element.h, w: element.w, d: out } : out;
}

/**
 * np.where(cond, x, y) with x and y numbers or arrays the shape of cond. A condition is true where it is not zero,
 * NaN included (bool(nan) is True in numpy). For the one-argument form use nonzero.
 */
export function where(cond: NumArr, x: number | NumArr, y: number | NumArr): Float64Array;
export function where(cond: Arr2D, x: number | Arr2D, y: number | Arr2D): Grid;
export function where(cond: NumArr | Arr2D, x: number | NumArr | Arr2D, y: number | NumArr | Arr2D): Float64Array | Grid {
  const xs = typeof x === 'number' ? null : flat(x);
  const ys = typeof y === 'number' ? null : flat(y);
  return mapEl(cond, (c, i) => (c !== 0 ? (xs ? xs[i] : (x as number)) : ys ? ys[i] : (y as number)));
}

// ---------------------------------------------------------------------------------------------------------------
// Making arrays.

/**
 * np.linspace(start, stop, num=50, endpoint=True), computed as numpy does: arange(num) * step + start with
 * step = (stop - start) / div (or / div * delta when the step is 0), and the last value set to stop exactly.
 */
export function linspace(start: number, stop: number, num = 50, opts: { endpoint?: boolean } = {}): Float64Array {
  if (num < 0 || Math.floor(num) !== num) throw new RangeError(`Number of samples, ${num}, must be non-negative.`);
  const endpoint = opts.endpoint ?? true;
  const div = endpoint ? num - 1 : num;
  const delta = stop - start;
  const y = new Float64Array(num);
  for (let i = 0; i < num; i++) y[i] = i;
  if (div > 0) {
    const step = delta / div;
    if (step === 0) for (let i = 0; i < num; i++) y[i] = (y[i] / div) * delta;
    else for (let i = 0; i < num; i++) y[i] = y[i] * step;
  } else {
    for (let i = 0; i < num; i++) y[i] = y[i] * delta;
  }
  for (let i = 0; i < num; i++) y[i] += start;
  if (endpoint && num > 1) y[num - 1] = stop;
  return y;
}

/**
 * np.arange(stop) or np.arange(start, stop, step). Length ceil((stop - start) / step); values as numpy's fill
 * makes them: start, start + step, then start + i * ((start + step) - start). Throws on a zero step.
 */
export function arange(startOrStop: number, stop?: number, step = 1): Float64Array {
  let start = startOrStop;
  if (stop === undefined) {
    stop = startOrStop;
    start = 0;
  }
  if (step === 0) throw new RangeError('Maximum allowed size exceeded');
  const len = Math.max(Math.ceil((stop - start) / step), 0);
  if (!Number.isFinite(len)) throw new RangeError('arange: length is not finite');
  const out = new Float64Array(len);
  if (len > 0) out[0] = start;
  if (len > 1) {
    out[1] = start + step;
    const delta = out[1] - start;
    for (let i = 2; i < len; i++) out[i] = start + i * delta;
  }
  return out;
}

/**
 * np.meshgrid(x, y) with numpy's default indexing='xy': X and Y both have len(y) rows and len(x) columns;
 * X repeats x along each row, Y repeats y down each column.
 */
export function meshgrid(x: NumArr, y: NumArr): [Grid, Grid] {
  const h = y.length;
  const w = x.length;
  const X = new Float64Array(h * w);
  const Y = new Float64Array(h * w);
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      X[j * w + i] = x[i];
      Y[j * w + i] = y[j];
    }
  }
  return [{ h, w, d: X }, { h, w, d: Y }];
}

/** np.indices((h, w)): [row index of each cell, column index of each cell], as Labels. */
export function indices(h: number, w: number): [Labels, Labels] {
  const R = new Int32Array(h * w);
  const C = new Int32Array(h * w);
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      R[j * w + i] = j;
      C[j * w + i] = i;
    }
  }
  return [{ h, w, d: R }, { h, w, d: C }];
}

/**
 * np.nonzero(a): the indexes of the non-zero values, in row order. A 2D input gives [rows, cols], a vector [idx].
 * (np.where(cond) with one argument is the same.) NaN counts as non-zero, as in numpy.
 */
export function nonzero(a: NumArr): [Int32Array];
export function nonzero(a: Arr2D): [Int32Array, Int32Array];
export function nonzero(a: NumArr | Arr2D): [Int32Array] | [Int32Array, Int32Array] {
  const v = flat(a);
  let n = 0;
  for (let i = 0; i < v.length; i++) if (v[i] !== 0) n++;
  if (!is2D(a)) {
    const idx = new Int32Array(n);
    for (let i = 0, k = 0; i < v.length; i++) if (v[i] !== 0) idx[k++] = i;
    return [idx];
  }
  const rows = new Int32Array(n);
  const cols = new Int32Array(n);
  let k = 0;
  for (let j = 0; j < a.h; j++) {
    for (let i = 0; i < a.w; i++) {
      if (v[j * a.w + i] !== 0) {
        rows[k] = j;
        cols[k++] = i;
      }
    }
  }
  return [rows, cols];
}

/** np.flatnonzero(a): indexes of the non-zero values in the flattened array. */
export function flatnonzero(a: NumArr | Arr2D): Int32Array {
  return nonzero(flat(a))[0];
}

// ---------------------------------------------------------------------------------------------------------------
// Moving, padding and convolving.

/**
 * np.roll(a, shift, axis): values pushed along by shift places, wrapping round. With no axis the 2D input is
 * flattened, rolled and put back in shape, as numpy does.
 */
export function roll(a: NumArr, shift: number): Float64Array;
export function roll(a: Arr2D, shift: number, opts?: { axis?: Axis }): Grid;
export function roll(a: NumArr | Arr2D, shift: number, opts: { axis?: Axis } = {}): Float64Array | Grid {
  const mod = (k: number, n: number) => ((k % n) + n) % n;
  if (!is2D(a) || opts.axis === undefined) {
    const v = flat(a);
    const n = v.length;
    const out = new Float64Array(n);
    if (n > 0) {
      const s = mod(shift, n);
      for (let i = 0; i < n; i++) out[(i + s) % n] = v[i];
    }
    return is2D(a) ? { h: a.h, w: a.w, d: out } : out;
  }
  checkAxis(opts.axis);
  const { h, w, d } = a;
  const out = new Float64Array(h * w);
  if (opts.axis === 1) {
    if (w > 0) {
      const s = mod(shift, w);
      for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) out[j * w + ((i + s) % w)] = d[j * w + i];
    }
  } else if (h > 0) {
    const s = mod(shift, h);
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) out[((j + s) % h) * w + i] = d[j * w + i];
  }
  return { h, w, d: out };
}

export type PadMode = 'constant' | 'edge' | 'reflect' | 'symmetric' | 'wrap';
type PadWidth = number | [number, number];

/** The source index for padded position p (which may lie outside 0 .. n-1), or -1 for a constant. */
function padIndex(p: number, n: number, mode: PadMode): number {
  if (p >= 0 && p < n) return p;
  switch (mode) {
    case 'constant':
      return -1;
    case 'edge':
      return p < 0 ? 0 : n - 1;
    case 'wrap':
      return ((p % n) + n) % n;
    case 'symmetric': {
      const period = 2 * n;
      const r = ((p % period) + period) % period;
      return r < n ? r : period - 1 - r;
    }
    case 'reflect': {
      if (n === 1) return 0;
      const period = 2 * (n - 1);
      const r = ((p % period) + period) % period;
      return r < n ? r : period - r;
    }
  }
}

/**
 * np.pad(a, pad_width, mode, constant_values). pad_width is a number, [before, after], or for a 2D input
 * [[top, bottom], [left, right]]. Modes: constant (default, constantValues default 0), edge, reflect (d c b | a b c
 * d | c b a), symmetric (c b a | a b c | c b a) and wrap; reflect and symmetric keep going for widths wider than the
 * array, as numpy does.
 */
export function pad(a: NumArr, padWidth: PadWidth, opts?: { mode?: PadMode; constantValues?: number }): Float64Array;
export function pad(a: Arr2D, padWidth: PadWidth | [PadWidth, PadWidth], opts?: { mode?: PadMode; constantValues?: number }): Grid;
export function pad(
  a: NumArr | Arr2D,
  padWidth: PadWidth | [PadWidth, PadWidth],
  opts: { mode?: PadMode; constantValues?: number } = {},
): Float64Array | Grid {
  const mode = opts.mode ?? 'constant';
  const cval = opts.constantValues ?? 0;
  const pair = (p: PadWidth): [number, number] => (typeof p === 'number' ? [p, p] : p);
  const both = (p: PadWidth | [PadWidth, PadWidth]): [[number, number], [number, number]] => {
    if (typeof p === 'number') return [[p, p], [p, p]];
    if (typeof p[0] === 'number' && typeof p[1] === 'number') return [p as [number, number], p as [number, number]];
    return [pair(p[0]), pair(p[1])];
  };
  if (!is2D(a)) {
    const [b, e] = pair(padWidth as PadWidth);
    const n = a.length;
    if (n === 0 && mode !== 'constant' && b + e > 0) throw new RangeError(`can't extend empty axis 0 using modes other than 'constant' or 'empty'`);
    const out = new Float64Array(n + b + e);
    for (let i = 0; i < out.length; i++) {
      const s = padIndex(i - b, n, mode);
      out[i] = s < 0 ? cval : a[s];
    }
    return out;
  }
  const [[t, bo], [l, r]] = both(padWidth);
  const { h, w, d } = a;
  if ((h === 0 && t + bo > 0) || (w === 0 && l + r > 0)) {
    if (mode !== 'constant') throw new RangeError(`can't extend empty axis using modes other than 'constant' or 'empty'`);
  }
  const H = h + t + bo;
  const W = w + l + r;
  const out = new Float64Array(H * W);
  const colIdx = new Int32Array(W);
  for (let i = 0; i < W; i++) colIdx[i] = padIndex(i - l, w, mode);
  for (let j = 0; j < H; j++) {
    const sj = padIndex(j - t, h, mode);
    for (let i = 0; i < W; i++) {
      const si = colIdx[i];
      out[j * W + i] = sj < 0 || si < 0 ? cval : d[sj * w + si];
    }
  }
  return { h: H, w: W, d: out };
}

/**
 * np.convolve(a, v, mode): 'full' (length n + m - 1), 'same' (length max(n, m), centred: the full result from
 * index floor((min(n, m) - 1) / 2)) or 'valid' (length max(n, m) - min(n, m) + 1). Throws on empty input as numpy
 * does. Each value is a plain running sum; numpy uses a dot product whose order of adding can differ in the last bit.
 */
export function convolve(a: NumArr, v: NumArr, mode: 'full' | 'same' | 'valid' = 'full'): Float64Array {
  if (a.length === 0) throw new RangeError('a cannot be empty');
  if (v.length === 0) throw new RangeError('v cannot be empty');
  let x = a;
  let k = v;
  if (k.length > x.length) [x, k] = [k, x];
  const n = x.length;
  const m = k.length;
  const full = new Float64Array(n + m - 1);
  for (let o = 0; o < full.length; o++) {
    const jlo = Math.max(0, o - n + 1);
    const jhi = Math.min(m - 1, o);
    let s = 0;
    for (let j = jlo; j <= jhi; j++) s += x[o - j] * k[j];
    full[o] = s;
  }
  if (mode === 'full') return full;
  if (mode === 'same') {
    const start = Math.floor((m - 1) / 2);
    return full.slice(start, start + n);
  }
  return full.slice(m - 1, n);
}

/**
 * np.gradient(f, *varargs) with edge_order=1: central differences inside ((f[i+1] - f[i-1]) / 2h), one-sided
 * at the ends. Spacing is a number or the coordinates along the axis (unequal steps use numpy's three-point
 * formula). A vector gives one Float64Array; a 2D input gives [d/d rows (axis 0), d/d columns (axis 1)] and takes
 * one spacing for both axes or one per axis. Needs at least 2 points along each axis, as numpy does.
 */
export function gradient(f: NumArr, ...spacing: [] | [number | NumArr]): Float64Array;
export function gradient(f: Arr2D, ...spacing: (number | NumArr)[]): [Grid, Grid];
export function gradient(f: NumArr | Arr2D, ...spacing: (number | NumArr)[]): Float64Array | [Grid, Grid] {
  const steps = (k: number): number | Float64Array => {
    const s = spacing.length === 0 ? 1 : spacing.length === 1 ? spacing[0] : spacing[k];
    if (typeof s === 'number') return s;
    const dx = diff(s);
    for (let i = 1; i < dx.length; i++) if (dx[i] !== dx[0]) return dx;
    return dx.length ? dx[0] : 1;
  };
  // Gradient of n values read at d[off + t * stride], written to out at the same places.
  const line = (d: NumArr, out: Float64Array, off: number, stride: number, n: number, dx: number | Float64Array) => {
    if (n < 2) throw new RangeError('Shape of array too small to calculate a numerical gradient, at least (edge_order + 1) elements are required.');
    const at = (t: number) => d[off + t * stride];
    if (typeof dx === 'number') {
      for (let t = 1; t < n - 1; t++) out[off + t * stride] = (at(t + 1) - at(t - 1)) / (2 * dx);
      out[off] = (at(1) - at(0)) / dx;
      out[off + (n - 1) * stride] = (at(n - 1) - at(n - 2)) / dx;
    } else {
      if (dx.length !== n - 1) throw new RangeError('when 1d, distances must match the length of the corresponding dimension');
      for (let t = 1; t < n - 1; t++) {
        const dx1 = dx[t - 1];
        const dx2 = dx[t];
        const A = -dx2 / (dx1 * (dx1 + dx2));
        const B = (dx2 - dx1) / (dx1 * dx2);
        const C = dx1 / (dx2 * (dx1 + dx2));
        out[off + t * stride] = A * at(t - 1) + B * at(t) + C * at(t + 1);
      }
      out[off] = (at(1) - at(0)) / dx[0];
      out[off + (n - 1) * stride] = (at(n - 1) - at(n - 2)) / dx[n - 2];
    }
  };
  if (!is2D(f)) {
    const out = new Float64Array(f.length);
    line(f, out, 0, 1, f.length, steps(0));
    return out;
  }
  if (spacing.length > 2) throw new TypeError('invalid number of arguments');
  const { h, w, d } = f;
  const g0 = new Float64Array(h * w);
  const g1 = new Float64Array(h * w);
  const s0 = steps(0);
  const s1 = steps(1);
  for (let i = 0; i < w; i++) line(d, g0, i, w, h, s0);
  for (let j = 0; j < h; j++) line(d, g1, j * w, 1, w, s1);
  return [{ h, w, d: g0 }, { h, w, d: g1 }];
}

// ---------------------------------------------------------------------------------------------------------------
// Polynomials and covariance.

/**
 * np.polyfit(x, y, deg, w): least-squares coefficients, highest power first, made as numpy makes them: the
 * Vandermonde matrix (powers by repeated multiplying), each column scaled to unit length, lstsq with
 * rcond = len(x) * eps, then unscaled. Agrees with numpy to rounding (lstsq is not bit for bit; see linalg.ts).
 */
export function polyfit(x: NumArr, y: NumArr, deg: number, opts: { w?: NumArr } = {}): Float64Array {
  const n = x.length;
  const order = deg + 1;
  if (deg < 0) throw new RangeError('expected deg >= 0');
  if (n === 0) throw new TypeError('expected non-empty vector for x');
  if (y.length !== n) throw new TypeError('expected x and y to have same length');
  const lhs = new Float64Array(n * order);
  for (let j = 0; j < n; j++) {
    // vander: columns x^deg .. x^0, the powers built by multiplying in turn.
    let p = 1;
    lhs[j * order + order - 1] = 1;
    for (let k = 1; k < order; k++) {
      p = k === 1 ? x[j] : p * x[j];
      lhs[j * order + order - 1 - k] = p;
    }
  }
  const rhs = Float64Array.from(y);
  if (opts.w) {
    for (let j = 0; j < n; j++) {
      for (let k = 0; k < order; k++) lhs[j * order + k] *= opts.w[j];
      rhs[j] *= opts.w[j];
    }
  }
  const scale = columnSums({ h: n, w: order, d: lhs }, (v) => v * v);
  for (let k = 0; k < order; k++) scale[k] = Math.sqrt(scale[k]);
  for (let j = 0; j < n; j++) for (let k = 0; k < order; k++) lhs[j * order + k] /= scale[k];
  const c = lstsq({ h: n, w: order, d: lhs }, rhs, n * 2.220446049250313e-16).x;
  for (let k = 0; k < order; k++) c[k] /= scale[k];
  return c;
}

/** np.polyval(p, x): Horner's rule, y = y * x + p[i], exactly as numpy. */
export function polyval(p: NumArr, x: number): number;
export function polyval(p: NumArr, x: NumArr): Float64Array;
export function polyval(p: NumArr, x: number | NumArr): number | Float64Array {
  const one = (xv: number) => {
    let y = 0;
    for (let i = 0; i < p.length; i++) y = y * xv + p[i];
    return y;
  };
  if (typeof x === 'number') return one(x);
  const out = new Float64Array(x.length);
  for (let i = 0; i < x.length; i++) out[i] = one(x[i]);
  return out;
}

/**
 * np.cov(m, ddof): each row of m (a 2D array, or a list of equal-length vectors) is one variable, each column one
 * observation. Means are pairwise sums as numpy; the products are plain running sums where numpy uses BLAS, so the
 * last bits can differ. numpy multiplies by 1 / (n - ddof) rather than dividing, and so does this kit.
 */
export function cov(m: Arr2D | NumArr[], opts: { ddof?: number } = {}): Grid {
  const rows: NumArr[] = is2D(m) ? Array.from({ length: m.h }, (_, j) => view(m.d, j * m.w, j * m.w + m.w)) : m;
  const k = rows.length;
  const n = k ? rows[0].length : 0;
  const ddof = opts.ddof ?? 1;
  const xs = rows.map((r) => {
    const mu = pairwiseSum(r) / n;
    const c = new Float64Array(n);
    for (let i = 0; i < n; i++) c[i] = r[i] - mu;
    return c;
  });
  const fact = Math.max(n - ddof, 0);
  const inv = 1 / fact;
  const out = new Float64Array(k * k);
  for (let a = 0; a < k; a++) {
    for (let b = 0; b < k; b++) {
      let s = 0;
      for (let i = 0; i < n; i++) s += xs[a][i] * xs[b][i];
      out[a * k + b] = s * inv;
    }
  }
  return { h: k, w: k, d: out };
}

// ---------------------------------------------------------------------------------------------------------------
// numpy's ufuncs, element by element. A number gives a number, a vector a Float64Array, a 2D array a Grid; the
// predicates (isfinite, isnan, isinf, logical_*) give a boolean, a Uint8Array or a Mask. Two-argument functions take
// two arrays of the same shape, or an array and a number.

function unary(f: (x: number) => number): ElementFn {
  return ((a: number | NumArr | Arr2D) => (typeof a === 'number' ? f(a) : mapEl(a, f))) as ElementFn;
}

/** A predicate element by element: a boolean for a number, a Uint8Array for a vector, a Mask for a 2D array. */
export type PredicateFn = {
  (a: number): boolean;
  (a: NumArr): Uint8Array;
  (a: Arr2D): Mask;
};

function predicate(f: (x: number) => boolean): PredicateFn {
  return ((a: number | NumArr | Arr2D) => {
    if (typeof a === 'number') return f(a);
    const v = flat(a);
    const out = new Uint8Array(v.length);
    for (let i = 0; i < v.length; i++) out[i] = f(v[i]) ? 1 : 0;
    return is2D(a) ? { h: a.h, w: a.w, d: out } : out;
  }) as PredicateFn;
}

/** A two-argument function element by element (numpy broadcasting of a number against an array only). */
export type BinaryFn = {
  (a: number, b: number): number;
  (a: NumArr | number, b: NumArr | number): Float64Array;
  (a: Arr2D | number, b: Arr2D | number): Grid;
};

function pairUp(a: number | NumArr | Arr2D, b: number | NumArr | Arr2D): { shape: NumArr | Arr2D; av: NumArr | null; bv: NumArr | null } {
  const av = typeof a === 'number' ? null : flat(a);
  const bv = typeof b === 'number' ? null : flat(b);
  if (av && bv && av.length !== bv.length) throw new RangeError('operands could not be broadcast together');
  return { shape: (typeof a === 'number' ? b : a) as NumArr | Arr2D, av, bv };
}

function binary(f: (x: number, y: number) => number): BinaryFn {
  return ((a: number | NumArr | Arr2D, b: number | NumArr | Arr2D) => {
    if (typeof a === 'number' && typeof b === 'number') return f(a, b);
    const { shape, av, bv } = pairUp(a, b);
    return mapEl(shape, (_, i) => f(av ? av[i] : (a as number), bv ? bv[i] : (b as number)));
  }) as BinaryFn;
}

/** A two-argument predicate: a boolean, a Uint8Array or a Mask. */
export type BinaryPredicateFn = {
  (a: number, b: number): boolean;
  (a: NumArr | number, b: NumArr | number): Uint8Array;
  (a: Arr2D | number, b: Arr2D | number): Mask;
};

function binaryPredicate(f: (x: number, y: number) => boolean): BinaryPredicateFn {
  return ((a: number | NumArr | Arr2D, b: number | NumArr | Arr2D) => {
    if (typeof a === 'number' && typeof b === 'number') return f(a, b);
    const { shape, av, bv } = pairUp(a, b);
    const n = flat(shape).length;
    const out = new Uint8Array(n);
    for (let i = 0; i < n; i++) out[i] = f(av ? av[i] : (a as number), bv ? bv[i] : (b as number)) ? 1 : 0;
    return is2D(shape) ? { h: shape.h, w: shape.w, d: out } : out;
  }) as BinaryPredicateFn;
}

const maxNaN = (x: number, y: number) => (x !== x ? x : y !== y ? y : x >= y ? x : y);
const minNaN = (x: number, y: number) => (x !== x ? x : y !== y ? y : x <= y ? x : y);
const fmax2 = (x: number, y: number) => (x !== x ? y : y !== y ? x : x >= y ? x : y);
const fmin2 = (x: number, y: number) => (x !== x ? y : y !== y ? x : x <= y ? x : y);

/** np.abs / np.absolute. */
export const abs = unary(Math.abs);
/** np.sqrt (correctly rounded, as in C). NaN below zero. */
export const sqrt = unary(Math.sqrt);
/** np.floor (keeps -0). */
export const floor = unary(Math.floor);
/** np.ceil (keeps -0, and ceil(-0.5) is -0 as in numpy). */
export const ceil = unary(Math.ceil);
/** np.exp. Math.exp can differ from numpy's exp in the last bit. */
export const exp = unary(Math.exp);
/** np.log (natural). NaN below zero, -inf at zero. Math.log can differ from numpy's in the last bit. */
export const log = unary(Math.log);
/** np.degrees / np.rad2deg: x * (180 / pi), as numpy computes it (exact to the bit). */
export const degrees = unary((x) => x * (180 / Math.PI));
/** np.radians / np.deg2rad: x * (pi / 180), as numpy computes it (exact to the bit). */
export const radians = unary((x) => x * (Math.PI / 180));
/** np.sin. The trigonometric functions can differ from numpy's in the last bit. */
export const sin = unary(Math.sin);
/** np.cos. */
export const cos = unary(Math.cos);
/** np.tan. */
export const tan = unary(Math.tan);
/** np.arcsin: NaN outside [-1, 1]. */
export const arcsin = unary(Math.asin);
/** np.arccos: NaN outside [-1, 1]. */
export const arccos = unary(Math.acos);
/** np.arctan. */
export const arctan = unary(Math.atan);
/** np.arctan2(y, x): the angle of the point (x, y), in (-pi, pi], with C's rules for zeros and infinities. */
export const arctan2 = binary(Math.atan2);
/** np.maximum(a, b): the larger; NaN if either is NaN. */
export const maximum = binary(maxNaN);
/** np.minimum(a, b): the smaller; NaN if either is NaN. */
export const minimum = binary(minNaN);
/** np.fmax(a, b): the larger, ignoring a NaN (NaN only if both are). */
export const fmax = binary(fmax2);
/** np.fmin(a, b): the smaller, ignoring a NaN (NaN only if both are). */
export const fmin = binary(fmin2);
/** np.isfinite: not NaN and not infinite. */
export const isfinite = predicate((x) => Number.isFinite(x));
/** np.isnan. */
export const isnan = predicate((x) => x !== x);
/** np.isinf: plus or minus infinity. */
export const isinf = predicate((x) => x === Infinity || x === -Infinity);
/** np.logical_not (and ~ on a bool mask): true where the value is zero. NaN counts as true, so gives false. */
export const logicalNot = predicate((x) => x === 0);
/** np.logical_and (and & on bool masks): true where both are non-zero (NaN counts as true). */
export const logicalAnd = binaryPredicate((x, y) => x !== 0 && y !== 0);
/** np.logical_or (and | on bool masks): true where either is non-zero (NaN counts as true). */
export const logicalOr = binaryPredicate((x, y) => x !== 0 || y !== 0);

/** Elementwise fold of a list of arrays of one shape with a two-argument function, in list order. */
function foldList(arrs: (NumArr | Arr2D)[], f: (x: number, y: number) => number, name: string): Float64Array | Grid {
  if (arrs.length === 0) throw new RangeError(`zero-size array to reduction operation ${name} which has no identity`);
  const first = arrs[0];
  const out = Float64Array.from(flat(first));
  for (let k = 1; k < arrs.length; k++) {
    const v = flat(arrs[k]);
    if (v.length !== out.length) throw new RangeError('all the input arrays must have the same shape');
    for (let i = 0; i < out.length; i++) out[i] = f(out[i], v[i]);
  }
  return is2D(first) ? { h: first.h, w: first.w, d: out } : out;
}

/** A fold of a list of arrays: a vector list gives a Float64Array, a list of 2D arrays a Grid. */
export type ListFold = {
  (arrs: NumArr[]): Float64Array;
  (arrs: Arr2D[]): Grid;
};

/** np.maximum.reduce([a, b, c]) = np.max(np.stack([a, b, c]), axis=0): the elementwise largest; NaN propagates. */
export const maximumReduce = ((arrs: (NumArr | Arr2D)[]) => foldList(arrs, maxNaN, 'maximum')) as ListFold;
/** np.minimum.reduce([a, b, c]) = np.min([a, b, c], axis=0): the elementwise smallest; NaN propagates. */
export const minimumReduce = ((arrs: (NumArr | Arr2D)[]) => foldList(arrs, minNaN, 'minimum')) as ListFold;
/** np.fmax.reduce([a, b, c]), or np.fmax applied in turn: the elementwise largest, ignoring NaN. */
export const fmaxReduce = ((arrs: (NumArr | Arr2D)[]) => foldList(arrs, fmax2, 'fmax')) as ListFold;
/** np.fmin.reduce([a, b, c]): the elementwise smallest, ignoring NaN. */
export const fminReduce = ((arrs: (NumArr | Arr2D)[]) => foldList(arrs, fmin2, 'fmin')) as ListFold;

/**
 * np.maximum.accumulate(a, axis=0): the running largest (NaN, once met, stays). A vector gives a Float64Array; a 2D
 * array runs down the columns (axis 0, ufunc.accumulate's default, unlike cumsum's) or along the rows (axis 1).
 */
export function maximumAccumulate(a: NumArr): Float64Array;
export function maximumAccumulate(a: Arr2D, opts?: { axis?: Axis }): Grid;
export function maximumAccumulate(a: NumArr | Arr2D, opts: { axis?: Axis } = {}): Float64Array | Grid {
  return accumulate(a, opts.axis ?? 0, maxNaN);
}

/** np.minimum.accumulate(a, axis=0): the running smallest (NaN, once met, stays). See maximumAccumulate. */
export function minimumAccumulate(a: NumArr): Float64Array;
export function minimumAccumulate(a: Arr2D, opts?: { axis?: Axis }): Grid;
export function minimumAccumulate(a: NumArr | Arr2D, opts: { axis?: Axis } = {}): Float64Array | Grid {
  return accumulate(a, opts.axis ?? 0, minNaN);
}

function accumulate(a: NumArr | Arr2D, axis: Axis, f: (x: number, y: number) => number): Float64Array | Grid {
  if (!is2D(a)) {
    const out = Float64Array.from(a);
    for (let i = 1; i < out.length; i++) out[i] = f(out[i - 1], out[i]);
    return out;
  }
  checkAxis(axis);
  const { h, w } = a;
  const out = Float64Array.from(a.d);
  if (axis === 0) for (let j = 1; j < h; j++) for (let i = 0; i < w; i++) out[j * w + i] = f(out[(j - 1) * w + i], out[j * w + i]);
  else for (let j = 0; j < h; j++) for (let i = 1; i < w; i++) out[j * w + i] = f(out[j * w + i - 1], out[j * w + i]);
  return { h, w, d: out };
}

function atIndex(k: number, n: number): number {
  const i = k < 0 ? k + n : k;
  if (!(i >= 0 && i < n) || Math.floor(i) !== i) throw new RangeError(`index ${k} is out of bounds for axis 0 with size ${n}`);
  return i;
}

/** The ufunc.at family: values applied at the given places in turn, repeats included, in place. Returns a. */
function ufuncAt(
  a: Float64Array | number[] | Grid,
  indices: NumArr | [NumArr, NumArr],
  values: number | NumArr,
  f: (x: number, y: number) => number,
): Float64Array | number[] | Grid {
  const two = is2D(a);
  const rows = two ? (indices as [NumArr, NumArr])[0] : (indices as NumArr);
  const cols = two ? (indices as [NumArr, NumArr])[1] : null;
  for (let t = 0; t < rows.length; t++) {
    const v = typeof values === 'number' ? values : values[t];
    if (two) {
      const g = a as Grid;
      const k = atIndex(rows[t], g.h) * g.w + atIndex(cols![t], g.w);
      g.d[k] = f(g.d[k], v);
    } else {
      const d = a as Float64Array | number[];
      const k = atIndex(rows[t], d.length);
      d[k] = f(d[k], v);
    }
  }
  return a;
}

/**
 * np.add.at(a, indices, values): a[indices[t]] += values[t] for each t in turn, so repeated indexes add up (unlike
 * a[idx] += v). In place; returns a. For a Grid, indices is [rows, cols] as in np.add.at(cnt, (rows, cols), 1).
 */
export function addAt<T extends Float64Array | number[]>(a: T, indices: NumArr, values: number | NumArr): T;
export function addAt(a: Grid, indices: [NumArr, NumArr], values: number | NumArr): Grid;
export function addAt(a: Float64Array | number[] | Grid, indices: NumArr | [NumArr, NumArr], values: number | NumArr): Float64Array | number[] | Grid {
  return ufuncAt(a, indices, values, (x, y) => x + y);
}

/** np.minimum.at(a, indices, values): a[i] = minimum(a[i], v) for each pair in turn (NaN propagates). In place. */
export function minimumAt<T extends Float64Array | number[]>(a: T, indices: NumArr, values: number | NumArr): T;
export function minimumAt(a: Grid, indices: [NumArr, NumArr], values: number | NumArr): Grid;
export function minimumAt(a: Float64Array | number[] | Grid, indices: NumArr | [NumArr, NumArr], values: number | NumArr): Float64Array | number[] | Grid {
  return ufuncAt(a, indices, values, minNaN);
}

/** np.maximum.at(a, indices, values): a[i] = maximum(a[i], v) for each pair in turn (NaN propagates). In place. */
export function maximumAt<T extends Float64Array | number[]>(a: T, indices: NumArr, values: number | NumArr): T;
export function maximumAt(a: Grid, indices: [NumArr, NumArr], values: number | NumArr): Grid;
export function maximumAt(a: Float64Array | number[] | Grid, indices: NumArr | [NumArr, NumArr], values: number | NumArr): Float64Array | number[] | Grid {
  return ufuncAt(a, indices, values, maxNaN);
}

// ---------------------------------------------------------------------------------------------------------------
// Stacking, joining, repeating, deleting and picking.

/**
 * np.stack(arrs) (axis 0): vectors of one length give a Grid with one row each; 2D arrays of one shape give a 3D
 * array [count, h, w], so np.min(np.stack(list), axis=0) is min(stack(list), { axis: 0 }).
 */
export function stack(arrs: NumArr[]): Grid;
export function stack(arrs: Arr2D[]): Grid3;
export function stack(arrs: (NumArr | Arr2D)[]): Grid | Grid3 {
  if (arrs.length === 0) throw new RangeError('need at least one array to stack');
  const first = arrs[0];
  const size = flat(first).length;
  const d = new Float64Array(arrs.length * size);
  arrs.forEach((x, k) => {
    const v = flat(x);
    if (v.length !== size || is2D(x) !== is2D(first) || (is2D(x) && is2D(first) && (x.h !== first.h || x.w !== first.w)))
      throw new RangeError('all input arrays must have the same shape');
    for (let i = 0; i < size; i++) d[k * size + i] = v[i];
  });
  if (is2D(first)) return { shape: [arrs.length, first.h, first.w], d };
  return { h: arrs.length, w: size, d };
}

/**
 * np.concatenate(arrs, axis=0): vectors joined end to end; 2D arrays joined down (axis 0, the default: the rows of
 * each in turn) or across (axis 1). Empty pieces are allowed.
 */
export function concatenate(arrs: NumArr[]): Float64Array;
export function concatenate(arrs: Arr2D[], opts?: { axis?: Axis }): Grid;
export function concatenate(arrs: (NumArr | Arr2D)[], opts: { axis?: Axis } = {}): Float64Array | Grid {
  if (arrs.length === 0) throw new RangeError('need at least one array to concatenate');
  if (!is2D(arrs[0])) {
    let n = 0;
    for (const x of arrs as NumArr[]) n += x.length;
    const out = new Float64Array(n);
    let o = 0;
    for (const x of arrs as NumArr[]) {
      for (let i = 0; i < x.length; i++) out[o + i] = x[i];
      o += x.length;
    }
    return out;
  }
  const gs = arrs as Arr2D[];
  const axis = opts.axis ?? 0;
  checkAxis(axis);
  if (axis === 0) {
    const w = gs[0].w;
    let h = 0;
    for (const g of gs) {
      if (g.w !== w) throw new RangeError('all the input array dimensions except for the concatenation axis must match exactly');
      h += g.h;
    }
    const out = new Float64Array(h * w);
    let o = 0;
    for (const g of gs) {
      for (let i = 0; i < g.h * w; i++) out[o + i] = g.d[i];
      o += g.h * w;
    }
    return { h, w, d: out };
  }
  const h = gs[0].h;
  let w = 0;
  for (const g of gs) {
    if (g.h !== h) throw new RangeError('all the input array dimensions except for the concatenation axis must match exactly');
    w += g.w;
  }
  const out = new Float64Array(h * w);
  let c0 = 0;
  for (const g of gs) {
    for (let j = 0; j < h; j++) for (let i = 0; i < g.w; i++) out[j * w + c0 + i] = g.d[j * g.w + i];
    c0 += g.w;
  }
  return { h, w, d: out };
}

/**
 * np.repeat(a, repeats, axis): each value (axis null or omitted: of the flattened array), row (axis 0) or column
 * (axis 1) repeated; repeats is one count or one count per item. np.repeat(np.repeat(G, f, 0), f, 1) is
 * repeat(repeat(G, f, { axis: 0 }), f, { axis: 1 }).
 */
export function repeat(a: NumArr | Arr2D, repeats: number | NumArr, opts?: { axis?: null }): Float64Array;
export function repeat(a: Arr2D, repeats: number | NumArr, opts: { axis: Axis }): Grid;
export function repeat(a: NumArr | Arr2D, repeats: number | NumArr, opts: { axis?: Axis | null } = {}): Float64Array | Grid {
  const counts = (n: number): Int32Array => {
    const c = new Int32Array(n);
    for (let i = 0; i < n; i++) {
      const r = typeof repeats === 'number' ? repeats : repeats[i];
      if (!(r >= 0)) throw new RangeError('repeats may not contain negative values.');
      c[i] = r;
    }
    if (typeof repeats !== 'number' && repeats.length !== n) throw new RangeError(`operands could not be broadcast together with shape (${n},) (${repeats.length},)`);
    return c;
  };
  if (!is2D(a) || opts.axis === undefined || opts.axis === null) {
    const v = flat(a);
    const c = counts(v.length);
    let n = 0;
    for (let i = 0; i < c.length; i++) n += c[i];
    const out = new Float64Array(n);
    let o = 0;
    for (let i = 0; i < v.length; i++) for (let t = 0; t < c[i]; t++) out[o++] = v[i];
    return out;
  }
  checkAxis(opts.axis);
  const { h, w, d } = a;
  if (opts.axis === 0) {
    const c = counts(h);
    let H = 0;
    for (let j = 0; j < h; j++) H += c[j];
    const out = new Float64Array(H * w);
    let r = 0;
    for (let j = 0; j < h; j++) {
      for (let t = 0; t < c[j]; t++, r++) for (let i = 0; i < w; i++) out[r * w + i] = d[j * w + i];
    }
    return { h: H, w, d: out };
  }
  const c = counts(w);
  let W = 0;
  for (let i = 0; i < w; i++) W += c[i];
  const out = new Float64Array(h * W);
  for (let j = 0; j < h; j++) {
    let o = j * W;
    for (let i = 0; i < w; i++) for (let t = 0; t < c[i]; t++) out[o++] = d[j * w + i];
  }
  return { h, w: W, d: out };
}

/**
 * np.delete(a, index, axis) (delete is a reserved word, hence the name): a copy without the given items (negative
 * indexes count from the end). A vector, or a 2D array with no axis (flattened, as numpy), gives a Float64Array;
 * axis 0 removes rows and axis 1 columns of a 2D array.
 */
export function deleteIndex(a: NumArr | Arr2D, index: number | NumArr, opts?: { axis?: null }): Float64Array;
export function deleteIndex(a: Arr2D, index: number | NumArr, opts: { axis: Axis }): Grid;
export function deleteIndex(a: NumArr | Arr2D, index: number | NumArr, opts: { axis?: Axis | null } = {}): Float64Array | Grid {
  const drop = (n: number): Uint8Array => {
    const m = new Uint8Array(n);
    const list = typeof index === 'number' ? [index] : Array.from(index);
    for (const k of list) m[atIndex(k, n)] = 1;
    return m;
  };
  if (!is2D(a) || opts.axis === undefined || opts.axis === null) {
    const v = flat(a);
    const m = drop(v.length);
    const out: number[] = [];
    for (let i = 0; i < v.length; i++) if (!m[i]) out.push(v[i]);
    return Float64Array.from(out);
  }
  checkAxis(opts.axis);
  const { h, w, d } = a;
  if (opts.axis === 0) {
    const m = drop(h);
    const keep: number[] = [];
    for (let j = 0; j < h; j++) if (!m[j]) keep.push(j);
    const out = new Float64Array(keep.length * w);
    keep.forEach((j, r) => {
      for (let i = 0; i < w; i++) out[r * w + i] = d[j * w + i];
    });
    return { h: keep.length, w, d: out };
  }
  const m = drop(w);
  const keep: number[] = [];
  for (let i = 0; i < w; i++) if (!m[i]) keep.push(i);
  const W = keep.length;
  const out = new Float64Array(h * W);
  for (let j = 0; j < h; j++) keep.forEach((i, c) => (out[j * W + c] = d[j * w + i]));
  return { h, w: W, d: out };
}

/** a[np.ix_(rows, cols)]: the rows and columns picked, in the order given (negative indexes count from the end). */
export function ix(a: Arr2D, rows: NumArr, cols: NumArr): Grid {
  const out = new Float64Array(rows.length * cols.length);
  const cs = Int32Array.from(cols, (c) => atIndex(c, a.w));
  for (let r = 0; r < rows.length; r++) {
    const j = atIndex(rows[r], a.h);
    for (let c = 0; c < cs.length; c++) out[r * cs.length + c] = a.d[j * a.w + cs[c]];
  }
  return { h: rows.length, w: cols.length, d: out };
}

// ---------------------------------------------------------------------------------------------------------------
// Blocks: the candidates' reshape tricks.

function blockSize(a: Arr2D, k: number | [number, number]): [number, number, number, number] {
  const [kh, kw] = typeof k === 'number' ? [k, k] : k;
  if (!(kh >= 1 && kw >= 1) || a.h % kh !== 0 || a.w % kw !== 0) {
    throw new RangeError(`cannot reshape array of size ${a.h * a.w} into blocks of ${kh} by ${kw}`);
  }
  return [kh, kw, a.h / kh, a.w / kw];
}

/**
 * a.reshape(H, b, W, b).transpose(0, 2, 1, 3).reshape(H, W, b * b): the b by b blocks of a, each laid out row by
 * row along the last axis of a 3D array [H, W, b * b]. So np.median(..., axis=2) is median(blocks(a, b), { axis: 2 }).
 * b may be [bh, bw]. Throws, as numpy's reshape does, unless the sides are multiples of the block (slice first, as
 * the candidates do with pad or a[:m, :m]).
 */
export function blocks(a: Arr2D, b: number | [number, number]): Grid3 {
  const [kh, kw, H, W] = blockSize(a, b);
  const n = kh * kw;
  const d = new Float64Array(a.h * a.w);
  for (let I = 0; I < H; I++) {
    for (let J = 0; J < W; J++) {
      const o = (I * W + J) * n;
      for (let r = 0; r < kh; r++) for (let c = 0; c < kw; c++) d[o + r * kw + c] = a.d[(I * kh + r) * a.w + J * kw + c];
    }
  }
  return { shape: [H, W, n], d };
}

export type BlockOp = 'min' | 'max' | 'mean' | 'sum' | 'any' | 'all';

/**
 * a.reshape(H, k, W, k).<op>(axis=(1, 3)): one answer per k by k block (k may be [kh, kw]). min and max give NaN
 * for a block holding NaN, as numpy's do; any and all give a Mask. sum and mean add in numpy's order (each row of a
 * block pairwise, the rows one after another; the whole block pairwise when there is only one block across), so
 * they match to the last bit. Throws unless the sides are multiples of the block.
 */
export function blockReduce(a: Arr2D, k: number | [number, number], op: 'any' | 'all'): Mask;
export function blockReduce(a: Arr2D, k: number | [number, number], op: 'min' | 'max' | 'mean' | 'sum'): Grid;
export function blockReduce(a: Arr2D, k: number | [number, number], op: BlockOp): Grid | Mask {
  const [kh, kw, H, W] = blockSize(a, k);
  const out = new Float64Array(H * W);
  const row = new Float64Array(kw);
  const whole = new Float64Array(kh * kw);
  for (let I = 0; I < H; I++) {
    for (let J = 0; J < W; J++) {
      let r0 = 0;
      if (op === 'sum' || op === 'mean') {
        if (W === 1) {
          for (let r = 0; r < kh; r++) for (let c = 0; c < kw; c++) whole[r * kw + c] = a.d[(I * kh + r) * a.w + c];
          r0 = pairwiseSum(whole);
        } else {
          for (let r = 0; r < kh; r++) {
            const o = (I * kh + r) * a.w + J * kw;
            for (let c = 0; c < kw; c++) row[c] = a.d[o + c];
            const rs = pairwiseSum(row);
            r0 = r === 0 ? rs : r0 + rs;
          }
        }
        out[I * W + J] = op === 'mean' ? r0 / (kh * kw) : r0;
        continue;
      }
      let acc = op === 'min' ? Infinity : op === 'max' ? -Infinity : op === 'any' ? 0 : 1;
      for (let r = 0; r < kh; r++) {
        const o = (I * kh + r) * a.w + J * kw;
        for (let c = 0; c < kw; c++) {
          const x = a.d[o + c];
          if (op === 'min') acc = minNaN(acc, x);
          else if (op === 'max') acc = maxNaN(acc, x);
          else if (op === 'any') acc = acc || x !== 0 ? 1 : 0;
          else acc = acc && x !== 0 ? 1 : 0;
        }
      }
      out[I * W + J] = acc;
    }
  }
  if (op === 'any' || op === 'all') return { h: H, w: W, d: Uint8Array.from(out) };
  return { h: H, w: W, d: out };
}
