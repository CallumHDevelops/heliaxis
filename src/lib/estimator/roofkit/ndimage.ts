/**
 * Image operations that give the same answers as scipy.ndimage (checked against scipy 1.18.1 and
 * numpy 2.5.3 by the golden files in tests/roofkit/golden/ndimage-*.json).
 *
 * Each function follows scipy's name in camel case (binary_dilation -> binaryDilation) and its
 * argument order: the arguments scipy takes by position come by position, everything else goes in
 * an options object with scipy's names in camel case (structure, iterations, mask, borderValue,
 * origin, mode, cval, size, footprint, truncate, radius, sampling, returnDistances, returnIndices).
 * Where scipy's second argument may be given either way (size for the filters, structure for the
 * binary operations) the kit takes it by position or inside the options object.
 *
 * The algorithms are ports of scipy's own C code (line buffers with the same edge extension, the
 * same running sums, the same sliding minimum, the same selection for rank filters, the same
 * feature transform), so results agree to the last bit in nearly every case and NaN travels the
 * same way. Where they cannot agree exactly the function says so in its comment.
 *
 * Every filter returns a Grid (float64 storage). scipy returns the input's own dtype: a bool or
 * integer input to a filter gives a bool or integer result (truncated), so convert masks and labels
 * to a Grid before filtering, as the Python does with .astype(float). A float32 input gives a float32
 * result: scipy works out each pass in float64 and stores it in float32, so a separable filter is
 * rounded to float32 after every axis. The option { output: 'float32' } (scipy's output=np.float32,
 * which is what a float32 input implies) copies that rounding exactly; make the input float32 first
 * with asFloat32 from grid.ts, and round the numpy arithmetic between filters with Math.fround.
 *
 * Arrays are 2D only (rows are numpy axis 0, columns axis 1).
 */
import { type Grid, type Labels, type Mask } from './grid';

/** scipy's edge modes. reflect: d c b a | a b c d | d c b a; mirror: d c b | a b c d | c b a;
 *  nearest: a a a | a b c d | d d d; wrap: a b c d | a b c d | a b c d; constant: k k k | a b c d | k k k (k = cval). */
export type Mode = 'reflect' | 'constant' | 'nearest' | 'mirror' | 'wrap';
/** One value for both axes, or one per axis [axis 0, axis 1], as scipy accepts a number or a sequence. */
export type PerAxis<T> = T | readonly [T, T];
/** Any 2D array: a Grid, Mask or Labels. Where scipy reads an array as true/false, nonzero is true. */
export type Num2D = { readonly h: number; readonly w: number; readonly d: ArrayLike<number> };
/** A Python slice(start, stop) along one axis. */
export type Slice = { start: number; stop: number };

/** The dtype scipy stores a filter's result in: float64, or float32 (a float32 input, or output=np.float32). */
export type OutputType = 'float64' | 'float32';

const DBL_EPSILON = 2.220446049250313e-16;
const MODES: readonly Mode[] = ['reflect', 'constant', 'nearest', 'mirror', 'wrap'];

// ---------------------------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------------------------

function perAxis<T>(v: PerAxis<T>, name: string): [T, T] {
  if (Array.isArray(v)) {
    const a = v as readonly T[];
    if (a.length !== 2) throw new Error(`${name}: give one value or one per axis (2 for a 2D array)`);
    return [a[0], a[1]];
  }
  return [v as T, v as T];
}

function checkMode(m: Mode): Mode {
  if (!MODES.includes(m)) throw new Error('boundary mode not supported');
  return m;
}

function normAxis(axis: number): 0 | 1 {
  const a = axis < 0 ? axis + 2 : axis;
  if (a !== 0 && a !== 1) throw new Error(`axis ${axis} is out of bounds for a 2D array`);
  return a;
}

function isArray2D(v: unknown): v is Num2D {
  return typeof v === 'object' && v !== null && 'd' in v && 'h' in v && 'w' in v;
}

/** The whole-number reading of an option scipy passes through operator.index or int(). */
function whole(v: number, name: string): number {
  if (!Number.isInteger(v)) throw new Error(`${name} must be a whole number`);
  return v;
}

/** numpy's bool(): nonzero (NaN included) is true. */
const nz = (v: number): number => (v !== 0 ? 1 : 0);
/** The array as 0/1 bytes (numpy's astype(bool)). Plain loops: typed-array .from with a map function is slow. */
function toBits(a: Num2D, invert = false): Uint8Array {
  const src = a.d;
  const out = new Uint8Array(src.length);
  const on = invert ? 0 : 1;
  for (let k = 0; k < src.length; k++) out[k] = src[k] !== 0 ? on : 1 - on;
  return out;
}

function toF64(src: ArrayLike<number>): Float64Array {
  const out = new Float64Array(src.length);
  for (let k = 0; k < src.length; k++) out[k] = src[k];
  return out;
}

const copyGrid = (g: Num2D): Grid => ({ h: g.h, w: g.w, d: toF64(g.d) });

/** A copy of a 2D array of the same kind: a typed array is copied as the same typed array. */
function copyOf<T extends Num2D>(a: T): T {
  const src = a.d;
  const d = ArrayBuffer.isView(src) ? (src as unknown as { slice(): ArrayLike<number> }).slice() : toF64(src);
  return { ...a, d } as T;
}

function isF32(output: OutputType | undefined): boolean {
  if (output === undefined || output === 'float64') return false;
  if (output === 'float32') return true;
  throw new Error("output must be 'float64' or 'float32'");
}

/** Stores a result as scipy stores it in a float32 output: every value rounded to float32 (in place). */
function store(g: Grid, output: OutputType | undefined): Grid {
  if (isF32(output)) {
    const d = g.d;
    for (let k = 0; k < d.length; k++) d[k] = Math.fround(d[k]);
  }
  return g;
}

/** Where index i (which may lie outside 0..n-1) reads from under the edge mode, or -1 for cval. */
function mapIndex(i: number, n: number, mode: Mode): number {
  if (i >= 0 && i < n) return i;
  switch (mode) {
    case 'constant':
      return -1;
    case 'nearest':
      return i < 0 ? 0 : n - 1;
    case 'wrap':
      return ((i % n) + n) % n;
    case 'reflect': {
      const p = 2 * n;
      const m = ((i % p) + p) % p;
      return m < n ? m : p - 1 - m;
    }
    case 'mirror': {
      if (n === 1) return 0;
      const p = 2 * n - 2;
      const m = ((i % p) + p) % p;
      return m < n ? m : p - m;
    }
  }
}

/** The source index of each cell of a line extended by `before` and `after` cells (-1 = cval). */
function extendMap(n: number, before: number, after: number, mode: Mode): Int32Array {
  const out = new Int32Array(n + before + after);
  for (let k = 0; k < out.length; k++) out[k] = mapIndex(k - before, n, mode);
  return out;
}

/**
 * Runs a 1D kernel over every line of a 2D array along one axis, as scipy's line buffers do:
 * each line is copied into a buffer extended by `before` and `after` cells under the edge mode,
 * the kernel writes `len` results into `ob`, and those go back into a new array.
 */
function alongAxis(
  src: ArrayLike<number>,
  h: number,
  w: number,
  axis: 0 | 1,
  before: number,
  after: number,
  mode: Mode,
  cval: number,
  run: (buf: Float64Array, ob: Float64Array, len: number) => void,
): Float64Array {
  if (h === 0 || w === 0) return new Float64Array(h * w);
  if (axis === 0) {
    // Columns are worked on as the rows of a transposed copy, so every line is read in order.
    const t = transpose(src, h, w);
    return transpose(alongAxis(t, w, h, 1, before, after, mode, cval, run), w, h);
  }
  const out = new Float64Array(h * w);
  const map = extendMap(w, before, after, mode);
  const buf = new Float64Array(map.length);
  const ob = new Float64Array(w);
  for (let l = 0; l < h; l++) {
    const base = l * w;
    for (let k = 0; k < map.length; k++) {
      const s = map[k];
      buf[k] = s < 0 ? cval : src[base + s];
    }
    run(buf, ob, w);
    out.set(ob, base);
  }
  return out;
}

/** The h by w array src turned into its w by h transpose, in blocks to stay in the cache. */
function transpose(src: ArrayLike<number>, h: number, w: number): Float64Array {
  const out = new Float64Array(h * w);
  const B = 32;
  for (let j0 = 0; j0 < h; j0 += B) {
    const j1 = Math.min(h, j0 + B);
    for (let i0 = 0; i0 < w; i0 += B) {
      const i1 = Math.min(w, i0 + B);
      for (let j = j0; j < j1; j++) for (let i = i0; i < i1; i++) out[i * h + j] = src[j * w + i];
    }
  }
  return out;
}

/**
 * Copies the input into a larger array with room for a footprint of fh by fw cells placed as scipy
 * places it (centre at fh // 2 + origin), the margins filled under the edge mode. Footprint cell
 * (ky, kx) for output (j, i) is then P[(j + ky) * W + i + kx].
 */
function padFor(src: ArrayLike<number>, h: number, w: number, fh: number, fw: number, oy: number, ox: number, mode: Mode, cval: number) {
  const by = (fh >> 1) + oy;
  const bx = (fw >> 1) + ox;
  const H = h + fh - 1;
  const W = w + fw - 1;
  const mr = extendMap(h, by, fh - 1 - by, mode);
  const mc = extendMap(w, bx, fw - 1 - bx, mode);
  const P = new Float64Array(H * W);
  for (let r = 0; r < H; r++) {
    const sr = mr[r];
    for (let c = 0; c < W; c++) {
      const sc = mc[c];
      P[r * W + c] = sr < 0 || sc < 0 ? cval : src[sr * w + sc];
    }
  }
  return { P, W };
}

function checkFootprintOrigin(origin: number, len: number): void {
  if ((len >> 1) + origin < 0 || (len >> 1) + origin >= len) throw new Error('invalid origin');
}

function checkWeightsOrigin(origin: number, len: number): void {
  if (origin < -(len >> 1) || origin > (len - 1) >> 1) {
    throw new Error('Invalid origin; origin must satisfy -(weights.shape[k] // 2) <= origin[k] <= (weights.shape[k]-1) // 2');
  }
}

/** numpy's pairwise summation of float64 (the order numpy's sum adds in), so sums agree to the last bit. */
export function pairwiseSum(a: ArrayLike<number>, start = 0, n = a.length - start): number {
  if (n < 8) {
    let res = 0;
    for (let i = 0; i < n; i++) res += a[start + i];
    return res;
  }
  if (n <= 128) {
    let r0 = a[start], r1 = a[start + 1], r2 = a[start + 2], r3 = a[start + 3];
    let r4 = a[start + 4], r5 = a[start + 5], r6 = a[start + 6], r7 = a[start + 7];
    let i = 8;
    const end = n - (n % 8);
    for (; i < end; i += 8) {
      const p = start + i;
      r0 += a[p]; r1 += a[p + 1]; r2 += a[p + 2]; r3 += a[p + 3];
      r4 += a[p + 4]; r5 += a[p + 5]; r6 += a[p + 6]; r7 += a[p + 7];
    }
    let res = ((r0 + r1) + (r2 + r3)) + ((r4 + r5) + (r6 + r7));
    for (; i < n; i++) res += a[start + i];
    return res;
  }
  let n2 = Math.floor(n / 2);
  n2 -= n2 % 8;
  return pairwiseSum(a, start, n2) + pairwiseSum(a, start + n2, n - n2);
}

// ---------------------------------------------------------------------------------------------
// Structures
// ---------------------------------------------------------------------------------------------

/**
 * scipy.ndimage.generate_binary_structure(rank, connectivity). Only rank 2 is supported (the kit
 * is 2D): connectivity 1 gives the cross, 2 or more the full 3 by 3 square; below 1 counts as 1.
 */
export function generateBinaryStructure(rank: number, connectivity: number): Mask {
  if (rank !== 2) throw new Error('generateBinaryStructure: only rank 2 is supported');
  const c = connectivity < 1 ? 1 : connectivity;
  const d = new Uint8Array(9);
  for (let j = 0; j < 3; j++) for (let i = 0; i < 3; i++) d[j * 3 + i] = Math.abs(j - 1) + Math.abs(i - 1) <= c ? 1 : 0;
  return { h: 3, w: 3, d };
}

const CROSS = (): Mask => generateBinaryStructure(2, 1);

/**
 * scipy.ndimage.iterate_structure(structure, iterations, origin=None): the structure dilated by
 * itself iterations - 1 times, as a Mask. Below 2 iterations scipy returns structure.copy(), so the
 * kit returns a copy of the same kind holding the same values (a float structure keeps 2.5 as 2.5),
 * and, as in scipy, no origin even when one is given. Otherwise, with an origin, it returns
 * [structure, origin * iterations] as scipy returns a tuple.
 */
export function iterateStructure<T extends Num2D>(structure: T, iterations: number): T | Mask;
export function iterateStructure<T extends Num2D>(structure: T, iterations: number, origin: PerAxis<number>): T | Mask | [Mask, [number, number]];
export function iterateStructure<T extends Num2D>(structure: T, iterations: number, origin?: PerAxis<number>): T | Mask | [Mask, [number, number]] {
  if (iterations < 2) return copyOf(structure);
  const ni = iterations - 1;
  const h = structure.h + ni * (structure.h - 1);
  const w = structure.w + ni * (structure.w - 1);
  const py = ni * (structure.h >> 1);
  const px = ni * (structure.w >> 1);
  const seed: Mask = { h, w, d: new Uint8Array(h * w) };
  for (let j = 0; j < structure.h; j++) {
    for (let i = 0; i < structure.w; i++) seed.d[(py + j) * w + px + i] = nz(structure.d[j * structure.w + i]);
  }
  const out = binaryDilation(seed, structure, { iterations: ni });
  if (origin === undefined) return out;
  const [o0, o1] = perAxis(origin, 'origin');
  return [out, [iterations * o0, iterations * o1]];
}

// ---------------------------------------------------------------------------------------------
// 1D filters
// ---------------------------------------------------------------------------------------------

type Opts1D = { mode?: Mode; cval?: number; origin?: number; output?: OutputType };

/**
 * scipy.ndimage.correlate1d(input, weights, axis=-1, mode='reflect', cval=0, origin=0).
 * output[i] = sum_k weights[k] * input[i + k - len(weights) // 2 - origin]. Like scipy, odd
 * symmetric and antisymmetric weights (within machine epsilon) are summed in pairs, so a zero
 * centre weight still multiplies the centre value (0 * NaN is NaN).
 */
export function correlate1d(input: Grid, weights: ArrayLike<number>, axis = -1, opts: Opts1D = {}): Grid {
  const ax = normAxis(axis);
  const mode = checkMode(opts.mode ?? 'reflect');
  const cval = opts.cval ?? 0;
  const origin = whole(opts.origin ?? 0, 'origin');
  const fs = weights.length;
  if (fs < 1) throw new Error('no filter weights given');
  checkWeightsOrigin(origin, fs);
  const fw = Float64Array.from(weights);
  const size1 = fs >> 1;
  const size2 = fs - size1 - 1;
  let symmetric = 0;
  if (fs & 1) {
    symmetric = 1;
    for (let ii = 1; ii <= size1; ii++) {
      if (Math.abs(fw[ii + size1] - fw[size1 - ii]) > DBL_EPSILON) {
        symmetric = 0;
        break;
      }
    }
    if (symmetric === 0) {
      symmetric = -1;
      for (let ii = 1; ii <= size1; ii++) {
        if (Math.abs(fw[size1 + ii] + fw[size1 - ii]) > DBL_EPSILON) {
          symmetric = 0;
          break;
        }
      }
    }
  }
  const sym = symmetric;
  const d = alongAxis(input.d, input.h, input.w, ax, size1 + origin, size2 - origin, mode, cval, (buf, ob, len) => correlateLine(buf, ob, len, fw, size1, size2, sym));
  return store({ h: input.h, w: input.w, d }, opts.output);
}

/** scipy's NI_Correlate1D inner loops for one line (buf already extended, centre of output ll at ll + size1). */
function correlateLine(buf: Float64Array, ob: Float64Array, len: number, fw: Float64Array, size1: number, size2: number, symmetric: number): void {
  const wc = fw[size1];
  if (symmetric > 0) {
    for (let ll = 0; ll < len; ll++) {
      const c = ll + size1;
      let t = buf[c] * wc;
      for (let jj = -size1; jj < 0; jj++) t += (buf[c + jj] + buf[c - jj]) * fw[size1 + jj];
      ob[ll] = t;
    }
  } else if (symmetric < 0) {
    for (let ll = 0; ll < len; ll++) {
      const c = ll + size1;
      let t = buf[c] * wc;
      for (let jj = -size1; jj < 0; jj++) t += (buf[c + jj] - buf[c - jj]) * fw[size1 + jj];
      ob[ll] = t;
    }
  } else {
    const wl = fw[size1 + size2];
    for (let ll = 0; ll < len; ll++) {
      const c = ll + size1;
      let t = buf[c + size2] * wl;
      for (let jj = -size1; jj < size2; jj++) t += buf[c + jj] * fw[size1 + jj];
      ob[ll] = t;
    }
  }
}

/** scipy's NI_UniformFilter1D for one line: a running sum, divided by the size at each step. */
function uniformLine(buf: Float64Array, ob: Float64Array, len: number, fs: number): void {
  let tmp = 0;
  for (let ll = 0; ll < fs; ll++) tmp += buf[ll];
  ob[0] = tmp / fs;
  for (let ll = 1; ll < len; ll++) {
    tmp += buf[ll - 1 + fs] - buf[ll - 1];
    ob[ll] = tmp / fs;
  }
}

/** scipy's NI_MinOrMaxFilter1D for one line: Richard Harter's sliding minimum, a ring of (value, death) pairs. */
function minMaxLine(buf: Float64Array, ob: Float64Array, len: number, fs: number, minimum: boolean, rv: Float64Array, rd: Float64Array): void {
  if (fs === 1) {
    for (let k = 0; k < len; k++) ob[k] = buf[k];
    return;
  }
  let minpair = 0;
  let last = 0;
  rv[0] = buf[0];
  rd[0] = fs;
  let ip = 1;
  let op = 0;
  for (let ll = 1; ll < fs + len - 1; ll++) {
    const val = buf[ip++];
    if (rd[minpair] === ll) {
      minpair++;
      if (minpair >= fs) minpair = 0;
    }
    if (minimum ? val <= rv[minpair] : val >= rv[minpair]) {
      rv[minpair] = val;
      rd[minpair] = ll + fs;
      last = minpair;
    } else {
      while (minimum ? rv[last] >= val : rv[last] <= val) {
        if (last === 0) last = fs;
        last--;
      }
      last++;
      if (last >= fs) last = 0;
      rv[last] = val;
      rd[last] = ll + fs;
    }
    if (ll >= fs - 1) ob[op++] = rv[minpair];
  }
}

/** scipy.ndimage.convolve1d: correlate1d with the weights reversed and the origin mirrored (an even length moves it one more). */
export function convolve1d(input: Grid, weights: ArrayLike<number>, axis = -1, opts: Opts1D = {}): Grid {
  const rev = Float64Array.from(weights).reverse();
  let origin = -(opts.origin ?? 0);
  if (!(rev.length & 1)) origin -= 1;
  return correlate1d(input, rev, axis, { ...opts, origin });
}

/**
 * scipy.ndimage.uniform_filter1d(input, size, axis=-1, mode='reflect', cval=0, origin=0): the mean
 * of `size` cells. Like scipy it keeps a running sum along each line (add the cell entering, take
 * away the cell leaving), so one NaN or infinity spoils every later cell on that line.
 */
export function uniformFilter1d(input: Grid, size: number, axis = -1, opts: Opts1D = {}): Grid {
  const ax = normAxis(axis);
  const mode = checkMode(opts.mode ?? 'reflect');
  const cval = opts.cval ?? 0;
  const origin = whole(opts.origin ?? 0, 'origin');
  const fs = whole(size, 'size');
  if (fs < 1) throw new Error('incorrect filter size');
  checkFootprintOrigin(origin, fs);
  const size1 = fs >> 1;
  const size2 = fs - size1 - 1;
  const d = alongAxis(input.d, input.h, input.w, ax, size1 + origin, size2 - origin, mode, cval, (buf, ob, len) => uniformLine(buf, ob, len, fs));
  return store({ h: input.h, w: input.w, d }, opts.output);
}

function minOrMax1d(input: Grid, size: number, axis: number, opts: Opts1D, minimum: boolean): Grid {
  const ax = normAxis(axis);
  const mode = checkMode(opts.mode ?? 'reflect');
  const cval = opts.cval ?? 0;
  const origin = whole(opts.origin ?? 0, 'origin');
  const fs = whole(size, 'size');
  if (fs < 1) throw new Error('incorrect filter size');
  checkFootprintOrigin(origin, fs);
  const size1 = fs >> 1;
  const size2 = fs - size1 - 1;
  const rv = new Float64Array(fs);
  const rd = new Float64Array(fs);
  const d = alongAxis(input.d, input.h, input.w, ax, size1 + origin, size2 - origin, mode, cval, (buf, ob, len) => minMaxLine(buf, ob, len, fs, minimum, rv, rd));
  return store({ h: input.h, w: input.w, d }, opts.output);
}

/** scipy.ndimage.minimum_filter1d(input, size, axis=-1, mode='reflect', cval=0, origin=0). NaN travels as in scipy's sliding minimum. */
export function minimumFilter1d(input: Grid, size: number, axis = -1, opts: Opts1D = {}): Grid {
  return minOrMax1d(input, size, axis, opts, true);
}

/** scipy.ndimage.maximum_filter1d(input, size, axis=-1, mode='reflect', cval=0, origin=0). */
export function maximumFilter1d(input: Grid, size: number, axis = -1, opts: Opts1D = {}): Grid {
  return minOrMax1d(input, size, axis, opts, false);
}

/** The 1D Gaussian weights scipy builds: exp(-0.5 / sigma^2 * x^2) for x = -radius..radius, divided by their numpy sum. */
export function gaussianKernel1d(sigma: number, radius: number): Float64Array {
  const n = 2 * radius + 1;
  const phi = new Float64Array(n);
  const c = -0.5 / (sigma * sigma);
  for (let k = 0; k < n; k++) {
    const x = k - radius;
    phi[k] = Math.exp(c * (x * x));
  }
  const s = pairwiseSum(phi);
  for (let k = 0; k < n; k++) phi[k] = phi[k] / s;
  return phi;
}

type GaussOpts = { mode?: Mode; cval?: number; truncate?: number; radius?: number; order?: number; output?: OutputType };

/**
 * scipy.ndimage.gaussian_filter1d(input, sigma, axis=-1, order=0, mode='reflect', cval=0,
 * truncate=4.0, radius=None). The kernel reaches int(truncate * sigma + 0.5) cells each way.
 * Only order 0 (smoothing, no derivative) is supported. The exponentials come from Math.exp and
 * numpy's exp may differ from it in the last bit, so results agree to about 1e-15, not bit for bit.
 */
export function gaussianFilter1d(input: Grid, sigma: number, axis = -1, opts: GaussOpts = {}): Grid {
  if ((opts.order ?? 0) !== 0) throw new Error('gaussianFilter1d: only order 0 is supported');
  const truncate = opts.truncate ?? 4.0;
  let lw = Math.trunc(truncate * sigma + 0.5);
  if (opts.radius !== undefined && opts.radius !== null) lw = opts.radius;
  if (!Number.isInteger(lw) || lw < 0) throw new Error('Radius must be a nonnegative integer.');
  const weights = gaussianKernel1d(sigma, lw).reverse();
  return correlate1d(input, weights, axis, { mode: opts.mode, cval: opts.cval, origin: 0, output: opts.output });
}

/**
 * scipy.ndimage.gaussian_filter(input, sigma, order=0, mode='reflect', cval=0, truncate=4.0,
 * radius=None): gaussianFilter1d along axis 0 then axis 1, skipping an axis whose sigma is not
 * above 1e-15. sigma, mode and radius may be one value or one per axis.
 */
export function gaussianFilter(
  input: Grid,
  sigma: PerAxis<number>,
  opts: { mode?: PerAxis<Mode>; cval?: number; truncate?: number; radius?: PerAxis<number | undefined>; order?: number; output?: OutputType } = {},
): Grid {
  if ((opts.order ?? 0) !== 0) throw new Error('gaussianFilter: only order 0 is supported');
  const sigmas = perAxis(sigma, 'sigma');
  const modes = perAxis(opts.mode ?? 'reflect', 'mode');
  const radii = perAxis(opts.radius, 'radius');
  let cur: Grid = input;
  let done = false;
  for (let ax = 0; ax < 2; ax++) {
    if (!(sigmas[ax] > 1e-15)) continue;
    cur = gaussianFilter1d(cur, sigmas[ax], ax, { mode: modes[ax], cval: opts.cval, truncate: opts.truncate, radius: radii[ax], output: opts.output });
    done = true;
  }
  return done ? cur : store(copyGrid(input), opts.output);
}

// ---------------------------------------------------------------------------------------------
// Filters over a window (size or footprint)
// ---------------------------------------------------------------------------------------------

type SizeOpts = { size?: PerAxis<number>; footprint?: Num2D; mode?: PerAxis<Mode>; cval?: number; origin?: PerAxis<number>; output?: OutputType };
type SizeArg = PerAxis<number> | SizeOpts | null | undefined;

function sizeArgs<O extends SizeOpts>(sizeOrOpts: SizeArg | O, opts: O | undefined): O {
  if (sizeOrOpts !== null && sizeOrOpts !== undefined && typeof sizeOrOpts === 'object' && !Array.isArray(sizeOrOpts)) {
    return { ...(sizeOrOpts as O), ...(opts ?? {}) };
  }
  const o = { ...(opts ?? ({} as O)) };
  if (sizeOrOpts !== null && sizeOrOpts !== undefined) o.size = sizeOrOpts as PerAxis<number>;
  return o;
}

/**
 * scipy.ndimage.uniform_filter(input, size=3, mode='reflect', cval=0, origin=0):
 * uniformFilter1d along each axis whose size is above 1. One NaN spoils the rest of its line.
 */
export function uniformFilter(input: Grid, size?: SizeArg, opts?: SizeOpts): Grid {
  const o = sizeArgs(size, opts);
  const sizes = perAxis(o.size ?? 3, 'size');
  const origins = perAxis(o.origin ?? 0, 'origin');
  const modes = perAxis(o.mode ?? 'reflect', 'mode');
  let cur: Grid = input;
  let done = false;
  for (let ax = 0; ax < 2; ax++) {
    if (!(sizes[ax] > 1)) continue;
    cur = uniformFilter1d(cur, Math.trunc(sizes[ax]), ax, { mode: modes[ax], cval: o.cval, origin: origins[ax], output: o.output });
    done = true;
  }
  return done ? cur : store(copyGrid(input), o.output);
}

function footprintOf(fp: Num2D): { h: number; w: number; on: Uint8Array; count: number } {
  const on = toBits(fp);
  let count = 0;
  for (let k = 0; k < on.length; k++) count += on[k];
  return { h: fp.h, w: fp.w, on, count };
}

/** The non-separable minimum or maximum (scipy's NI_MinOrMaxFilter), with an optional non-flat structure. */
function minOrMaxFootprint(
  input: Grid,
  fp: Num2D,
  structure: Num2D | null,
  mode: Mode,
  cval: number,
  origins: [number, number],
  minimum: boolean,
): Grid {
  const { h, w } = input;
  const f = footprintOf(fp);
  checkFootprintOrigin(origins[0], f.h);
  checkFootprintOrigin(origins[1], f.w);
  const out = new Float64Array(h * w);
  if (h === 0 || w === 0) return { h, w, d: out };
  const { P, W } = padFor(input.d, h, w, f.h, f.w, origins[0], origins[1], mode, cval);
  const offs = new Int32Array(f.count);
  const ss = structure ? new Float64Array(f.count) : null;
  let n = 0;
  for (let ky = 0; ky < f.h; ky++) {
    for (let kx = 0; kx < f.w; kx++) {
      const k = ky * f.w + kx;
      if (!f.on[k]) continue;
      offs[n] = ky * W + kx;
      if (ss && structure) ss[n] = minimum ? -structure.d[k] : structure.d[k];
      n++;
    }
  }
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      const base = j * W + i;
      let res = P[base + offs[0]];
      if (ss) {
        res += ss[0];
        for (let k = 1; k < n; k++) {
          const t = P[base + offs[k]] + ss[k];
          if (minimum ? t < res : t > res) res = t;
        }
      } else if (minimum) {
        for (let k = 1; k < n; k++) {
          const t = P[base + offs[k]];
          if (t < res) res = t;
        }
      } else {
        for (let k = 1; k < n; k++) {
          const t = P[base + offs[k]];
          if (t > res) res = t;
        }
      }
      out[j * w + i] = res;
    }
  }
  return { h, w, d: out };
}

/** scipy's _min_or_max_filter: separable when given a size or a footprint that is all ones. */
function minOrMaxFilter(input: Grid, o: SizeOpts & { structure?: Num2D }, minimum: boolean): Grid {
  let footprint: Num2D | null = o.footprint ?? null;
  const structure: Num2D | null = o.structure ?? null;
  let size: PerAxis<number> | undefined = o.size;
  let separable: boolean;
  if (structure === null) {
    if (footprint === null) {
      if (size === undefined) throw new Error('no footprint provided');
      separable = true;
    } else {
      const f = footprintOf(footprint);
      if (f.count === 0) throw new Error('All-zero footprint is not supported.');
      if (f.count === f.on.length) {
        size = [f.h, f.w];
        footprint = null;
        separable = true;
      } else {
        separable = false;
      }
    }
  } else {
    separable = false;
    if (footprint === null) footprint = { h: structure.h, w: structure.w, d: new Uint8Array(structure.h * structure.w).fill(1) };
  }
  if (separable) {
    const sizes = perAxis(size as PerAxis<number>, 'size');
    const origins = perAxis(o.origin ?? 0, 'origin');
    const modes = perAxis(o.mode ?? 'reflect', 'mode');
    let cur: Grid = input;
    let done = false;
    for (let ax = 0; ax < 2; ax++) {
      if (!(sizes[ax] > 1)) continue;
      cur = minOrMax1d(cur, Math.trunc(sizes[ax]), ax, { mode: modes[ax], cval: o.cval, origin: origins[ax], output: o.output }, minimum);
      done = true;
    }
    return done ? cur : store(copyGrid(input), o.output);
  }
  if (Array.isArray(o.mode)) throw new Error('A sequence of modes is not supported for non-separable footprints');
  const out = minOrMaxFootprint(input, footprint as Num2D, structure, checkMode((o.mode as Mode) ?? 'reflect'), o.cval ?? 0, perAxis(o.origin ?? 0, 'origin'), minimum);
  return store(out, o.output);
}

/**
 * scipy.ndimage.minimum_filter(input, size=None, footprint=None, mode='reflect', cval=0, origin=0).
 * Give size by position or in the options, or a footprint in the options. A size, or a footprint of
 * all ones, uses scipy's separable sliding minimum; another footprint takes the first smallest
 * value in footprint order, so NaN behaves as in scipy either way.
 */
export function minimumFilter(input: Grid, size?: SizeArg, opts?: SizeOpts): Grid {
  return minOrMaxFilter(input, sizeArgs(size, opts), true);
}

/** scipy.ndimage.maximum_filter(input, size=None, footprint=None, mode='reflect', cval=0, origin=0). See minimumFilter. */
export function maximumFilter(input: Grid, size?: SizeArg, opts?: SizeOpts): Grid {
  return minOrMaxFilter(input, sizeArgs(size, opts), false);
}

/** Hoare selection exactly as scipy's NI_Select, so the value picked (NaN included) is the same. */
function select(b: Float64Array, min: number, max: number, rank: number): number {
  for (;;) {
    if (min === max) return b[min];
    const x = b[min];
    let ii = min - 1;
    let jj = max + 1;
    for (;;) {
      do jj--;
      while (b[jj] > x);
      do ii++;
      while (b[ii] < x);
      if (ii < jj) {
        const t = b[ii];
        b[ii] = b[jj];
        b[jj] = t;
      } else {
        break;
      }
    }
    const n = jj - min + 1;
    if (rank < n) {
      max = jj;
    } else {
      min = jj + 1;
      rank -= n;
    }
  }
}

/** One output row of a rank filter by scipy's own selection, the window read in footprint order. */
function rankRowExact(P: Float64Array, W: number, j: number, w: number, offs: Int32Array, fsz: number, rank: number, buf: Float64Array, out: Float64Array): void {
  for (let i = 0; i < w; i++) {
    const base = j * W + i;
    for (let k = 0; k < fsz; k++) buf[k] = P[base + offs[k]];
    out[j * w + i] = select(buf, 0, fsz - 1, rank);
  }
}

/**
 * A rank filter over a full fh by fw rectangle: the window is kept sorted and slid along each row,
 * taking out the column that leaves and merging in the column that enters. Without NaN the value at
 * a rank does not depend on how it is found, so this gives scipy's answer; a row whose window can
 * hold NaN uses scipy's own selection instead, which decides where NaN lands.
 */
function rankRect(P: Float64Array, W: number, h: number, w: number, fh: number, fw: number, offs: Int32Array, rank: number, out: Float64Array): void {
  const fsz = fh * fw;
  const H = h + fh - 1;
  const rowNaN = new Uint8Array(H);
  for (let r = 0; r < H; r++) {
    for (let c = 0; c < W; c++) {
      if (P[r * W + c] !== P[r * W + c]) {
        rowNaN[r] = 1;
        break;
      }
    }
  }
  const buf = new Float64Array(fsz);
  const cols = new Float64Array(W * fh);
  let win = new Float64Array(fsz);
  let tmp = new Float64Array(fsz);
  for (let j = 0; j < h; j++) {
    let nan = false;
    for (let r = j; r < j + fh; r++) if (rowNaN[r]) nan = true;
    if (nan) {
      rankRowExact(P, W, j, w, offs, fsz, rank, buf, out);
      continue;
    }
    // Each column of the band, sorted.
    for (let c = 0; c < W; c++) {
      const o = c * fh;
      for (let r = 0; r < fh; r++) {
        const v = P[(j + r) * W + c];
        let q = o + r - 1;
        while (q >= o && cols[q] > v) {
          cols[q + 1] = cols[q];
          q--;
        }
        cols[q + 1] = v;
      }
    }
    for (let k = 0; k < fsz; k++) win[k] = cols[k];
    win.sort();
    out[j * w] = win[rank];
    for (let i = 1; i < w; i++) {
      let q = (i - 1) * fh;
      const qEnd = q + fh;
      let r = (i - 1 + fw) * fh;
      const rEnd = r + fh;
      let o = 0;
      for (let p = 0; p < fsz; p++) {
        const v = win[p];
        if (q < qEnd && v === cols[q]) {
          q++;
          continue;
        }
        while (r < rEnd && cols[r] < v) tmp[o++] = cols[r++];
        tmp[o++] = v;
      }
      while (r < rEnd) tmp[o++] = cols[r++];
      const t = win;
      win = tmp;
      tmp = t;
      out[j * w + i] = win[rank];
    }
  }
}

type RankOperation = 'rank' | 'median' | 'percentile';

function rankFilterImpl(input: Grid, rankIn: number, o: SizeOpts, operation: RankOperation): Grid {
  let footprint: Num2D;
  if (o.footprint) {
    footprint = o.footprint;
  } else {
    if (o.size === undefined) throw new Error('no footprint or filter size provided');
    const [s0, s1] = perAxis(o.size, 'size');
    footprint = { h: s0, w: s1, d: new Uint8Array(s0 * s1).fill(1) };
  }
  const f = footprintOf(footprint);
  const origins = perAxis(o.origin ?? 0, 'origin');
  checkFootprintOrigin(origins[0], f.h);
  checkFootprintOrigin(origins[1], f.w);
  const fsz = f.count;
  let rank = rankIn;
  if (operation === 'median') {
    rank = fsz >> 1;
  } else if (operation === 'percentile') {
    let p = rankIn;
    if (p < 0) p += 100;
    if (p < 0 || p > 100) throw new Error('invalid percentile');
    rank = p === 100 ? fsz - 1 : Math.trunc((fsz * p) / 100.0);
  }
  if (rank < 0) rank += fsz;
  if (rank < 0 || rank >= fsz) throw new Error('rank not within filter footprint size');
  const sub: SizeOpts = { footprint, mode: o.mode, cval: o.cval, origin: origins, output: o.output };
  if (rank === 0) return minimumFilter(input, null, sub);
  if (rank === fsz - 1) return maximumFilter(input, null, sub);
  if (Array.isArray(o.mode)) throw new Error('A sequence of modes is not supported by non-separable rank filters');
  const mode = checkMode((o.mode as Mode) ?? 'reflect');
  const { h, w } = input;
  const out = new Float64Array(h * w);
  if (h === 0 || w === 0) return { h, w, d: out };
  const { P, W } = padFor(input.d, h, w, f.h, f.w, origins[0], origins[1], mode, o.cval ?? 0);
  const offs = new Int32Array(fsz);
  let n = 0;
  for (let ky = 0; ky < f.h; ky++) for (let kx = 0; kx < f.w; kx++) if (f.on[ky * f.w + kx]) offs[n++] = ky * W + kx;
  if (fsz !== f.h * f.w) {
    const buf = new Float64Array(fsz);
    for (let j = 0; j < h; j++) rankRowExact(P, W, j, w, offs, fsz, rank, buf, out);
  } else {
    rankRect(P, W, h, w, f.h, f.w, offs, rank, out);
  }
  return store({ h, w, d: out }, o.output);
}

/**
 * scipy.ndimage.rank_filter(input, rank, size=None, footprint=None, mode='reflect', cval=0, origin=0).
 * A negative rank counts from the top. Rank 0 and the top rank become minimumFilter and
 * maximumFilter, as in scipy; other ranks use scipy's own selection, so NaN gives scipy's answer.
 */
export function rankFilter(input: Grid, rank: number, size?: SizeArg, opts?: SizeOpts): Grid {
  return rankFilterImpl(input, whole(rank, 'rank'), sizeArgs(size, opts), 'rank');
}

/** scipy.ndimage.median_filter(input, size=None, footprint=None, mode='reflect', cval=0, origin=0). An even window takes the upper median (rank n // 2), not the mean of the middle two. */
export function medianFilter(input: Grid, size?: SizeArg, opts?: SizeOpts): Grid {
  return rankFilterImpl(input, 0, sizeArgs(size, opts), 'median');
}

/** scipy.ndimage.percentile_filter(input, percentile, size=None, ...): rank int(n * percentile / 100), 100 meaning the top; a negative percentile adds 100. No interpolation. */
export function percentileFilter(input: Grid, percentile: number, size?: SizeArg, opts?: SizeOpts): Grid {
  return rankFilterImpl(input, percentile, sizeArgs(size, opts), 'percentile');
}

type GreyOpts = SizeOpts & { structure?: Num2D };

/** scipy.ndimage.grey_erosion(input, size=None, footprint=None, structure=None, mode='reflect', cval=0, origin=0): the minimum, less the structure's heights. */
export function greyErosion(input: Grid, size?: PerAxis<number> | GreyOpts | null, opts?: GreyOpts): Grid {
  const o = sizeArgs(size, opts);
  if (o.size === undefined && !o.footprint && !o.structure) throw new Error('size, footprint, or structure must be specified');
  return minOrMaxFilter(input, o, true);
}

function reverse2D(a: Num2D): Grid {
  const d = new Float64Array(a.h * a.w);
  for (let k = 0; k < d.length; k++) d[k] = a.d[d.length - 1 - k];
  return { h: a.h, w: a.w, d };
}

/** scipy.ndimage.grey_dilation(...): the maximum over the footprint mirrored through its centre, plus the mirrored structure's heights. */
export function greyDilation(input: Grid, size?: PerAxis<number> | GreyOpts | null, opts?: GreyOpts): Grid {
  const o = sizeArgs(size, opts);
  if (o.size === undefined && !o.footprint && !o.structure) throw new Error('size, footprint, or structure must be specified');
  const structure = o.structure ? reverse2D(o.structure) : undefined;
  const footprint = o.footprint ? reverse2D(o.footprint) : undefined;
  const origin = perAxis(o.origin ?? 0, 'origin');
  const sizes = o.size !== undefined ? perAxis(o.size, 'size') : null;
  for (let ax = 0; ax < 2; ax++) {
    origin[ax] = -origin[ax];
    let sz: number;
    if (footprint) sz = ax === 0 ? footprint.h : footprint.w;
    else if (structure) sz = ax === 0 ? structure.h : structure.w;
    else sz = (sizes as [number, number])[ax];
    if (!(sz & 1)) origin[ax] -= 1;
  }
  return minOrMaxFilter(input, { ...o, structure, footprint, origin }, false);
}

/**
 * scipy.ndimage.correlate(input, weights, mode='reflect', cval=0, origin=0) with 2D weights.
 * Like scipy, weights within machine epsilon of zero are left out (so NaN under a zero weight does
 * not spread) and the rest are summed in row order. One mode for both axes.
 */
export function correlate(input: Grid, weights: Num2D, opts: { mode?: Mode; cval?: number; origin?: PerAxis<number>; output?: OutputType } = {}): Grid {
  const origins = perAxis(opts.origin ?? 0, 'origin');
  return store(correlateImpl(input, weights, origins, opts.mode ?? 'reflect', opts.cval ?? 0), opts.output);
}

/** scipy.ndimage.convolve(input, weights, mode='reflect', cval=0, origin=0) with 2D weights: correlate with the weights turned half round. */
export function convolve(input: Grid, weights: Num2D, opts: { mode?: Mode; cval?: number; origin?: PerAxis<number>; output?: OutputType } = {}): Grid {
  const origins = perAxis(opts.origin ?? 0, 'origin');
  const rev = reverse2D(weights);
  const o: [number, number] = [-origins[0] - (rev.h & 1 ? 0 : 1), -origins[1] - (rev.w & 1 ? 0 : 1)];
  return store(correlateImpl(input, rev, o, opts.mode ?? 'reflect', opts.cval ?? 0), opts.output);
}

function correlateImpl(input: Grid, weights: Num2D, origins: [number, number], modeIn: Mode, cval: number): Grid {
  if (Array.isArray(modeIn)) throw new Error('A sequence of modes is not supported');
  const mode = checkMode(modeIn);
  checkWeightsOrigin(origins[0], weights.h);
  checkWeightsOrigin(origins[1], weights.w);
  const { h, w } = input;
  const out = new Float64Array(h * w);
  if (h === 0 || w === 0) return { h, w, d: out };
  const { P, W } = padFor(input.d, h, w, weights.h, weights.w, origins[0], origins[1], mode, cval);
  const offs: number[] = [];
  const ww: number[] = [];
  for (let ky = 0; ky < weights.h; ky++) {
    for (let kx = 0; kx < weights.w; kx++) {
      const v = weights.d[ky * weights.w + kx];
      if (Math.abs(v) > DBL_EPSILON) {
        offs.push(ky * W + kx);
        ww.push(v);
      }
    }
  }
  const n = offs.length;
  const oa = Int32Array.from(offs);
  const wa = Float64Array.from(ww);
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      const base = j * W + i;
      let t = 0;
      for (let k = 0; k < n; k++) t += wa[k] * P[base + oa[k]];
      out[j * w + i] = t;
    }
  }
  return { h, w, d: out };
}

// ---------------------------------------------------------------------------------------------
// Derivatives
// ---------------------------------------------------------------------------------------------

type DerivOpts = { mode?: PerAxis<Mode>; cval?: number; output?: OutputType };

function derivative(input: Grid, axis: number, opts: DerivOpts, smooth: number[]): Grid {
  const ax = normAxis(axis);
  const modes = perAxis(opts.mode ?? 'reflect', 'mode');
  let out = correlate1d(input, [-1, 0, 1], ax, { mode: modes[ax], cval: opts.cval, output: opts.output });
  const other = ax === 0 ? 1 : 0;
  out = correlate1d(out, smooth, other, { mode: modes[other], cval: opts.cval, output: opts.output });
  return out;
}

/** scipy.ndimage.sobel(input, axis=-1, mode='reflect', cval=0): [-1, 0, 1] along the axis, then [1, 2, 1] along the other. Not divided by 8. */
export function sobel(input: Grid, axis = -1, opts: DerivOpts = {}): Grid {
  return derivative(input, axis, opts, [1, 2, 1]);
}

/** scipy.ndimage.prewitt(input, axis=-1, mode='reflect', cval=0): [-1, 0, 1] along the axis, then [1, 1, 1] along the other. */
export function prewitt(input: Grid, axis = -1, opts: DerivOpts = {}): Grid {
  return derivative(input, axis, opts, [1, 1, 1]);
}

/**
 * scipy.ndimage.laplace(input, mode='reflect', cval=0): [1, -2, 1] along axis 0 plus the same along
 * axis 1. In float32 each of the two is stored in float32 and so is their sum, as in scipy.
 */
export function laplace(input: Grid, opts: DerivOpts = {}): Grid {
  const modes = perAxis(opts.mode ?? 'reflect', 'mode');
  const a = correlate1d(input, [1, -2, 1], 0, { mode: modes[0], cval: opts.cval, output: opts.output });
  const b = correlate1d(input, [1, -2, 1], 1, { mode: modes[1], cval: opts.cval, output: opts.output });
  for (let k = 0; k < a.d.length; k++) a.d[k] += b.d[k];
  return store(a, opts.output);
}

// ---------------------------------------------------------------------------------------------
// Shift (nearest-neighbour only)
// ---------------------------------------------------------------------------------------------

/** scipy's extension mode codes (ni_support.h). */
const Ext = { Nearest: 0, Wrap: 1, Reflect: 2, Mirror: 3, Constant: 4 } as const;
type Ext = (typeof Ext)[keyof typeof Ext];

function extCode(mode: Mode): Ext {
  switch (checkMode(mode)) {
    case 'nearest':
      return Ext.Nearest;
    case 'wrap':
      return Ext.Wrap;
    case 'reflect':
      return Ext.Reflect;
    case 'mirror':
      return Ext.Mirror;
    case 'constant':
      return Ext.Constant;
  }
}

/** scipy's map_coordinate (ni_interpolation.c) for the interpolation functions. */
function mapCoordinate(inp: number, len: number, mode: Ext): number {
  let x = inp;
  if (x < 0) {
    switch (mode) {
      case Ext.Mirror:
        if (len <= 1) x = 0;
        else {
          const sz2 = 2 * len - 2;
          x = sz2 * Math.trunc(-x / sz2) + x;
          x = x <= 1 - len ? x + sz2 : -x;
        }
        break;
      case Ext.Reflect:
        if (len <= 1) x = 0;
        else {
          const sz2 = 2 * len;
          if (x < -sz2) x = sz2 * Math.trunc(-x / sz2) + x;
          x = x < -len ? x + sz2 : (x > -1e-15 ? 1e-15 : -x) - 1;
        }
        break;
      case Ext.Wrap:
        if (len <= 1) x = 0;
        else {
          const sz = len - 1;
          x += sz * (Math.trunc(-x / sz) + 1);
        }
        break;
      case Ext.Nearest:
        x = 0;
        break;
      case Ext.Constant:
        x = -1;
        break;
    }
  } else if (x > len - 1) {
    switch (mode) {
      case Ext.Mirror:
        if (len <= 1) x = 0;
        else {
          const sz2 = 2 * len - 2;
          x -= sz2 * Math.trunc(x / sz2);
          if (x >= len) x = sz2 - x;
        }
        break;
      case Ext.Reflect:
        if (len <= 1) x = 0;
        else {
          const sz2 = 2 * len;
          x -= sz2 * Math.trunc(x / sz2);
          if (x >= len) x = sz2 - x - 1;
        }
        break;
      case Ext.Wrap:
        if (len <= 1) x = 0;
        else {
          const sz = len - 1;
          x -= sz * Math.trunc(x / sz);
        }
        break;
      case Ext.Nearest:
        x = len - 1;
        break;
      case Ext.Constant:
        x = -1;
        break;
    }
  }
  return x;
}

/** For each output index along one axis, the input index it copies, or -1 for cval (scipy's zoom_shift with order 0). */
function shiftMap(len: number, s: number, mode: Ext): Int32Array {
  const out = new Int32Array(len);
  const splineMode = mode === Ext.Constant || mode === Ext.Wrap ? Ext.Mirror : mode;
  for (let kk = 0; kk < len; kk++) {
    let cc = kk + -s;
    if (mode !== Ext.Nearest) cc = mapCoordinate(cc, len, mode);
    if (cc > -1.0 || mode === Ext.Nearest) {
      let start = Math.floor(cc + 0.5);
      if (start < 0 || start >= len) start = mapCoordinate(start, len, splineMode);
      out[kk] = start;
    } else {
      out[kk] = -1;
    }
  }
  return out;
}

/**
 * scipy.ndimage.shift(input, shift, order=0, mode='constant', cval=0): moves the array by `shift`
 * cells (one number or one per axis, fractions allowed), taking the nearest cell. Only order 0 is
 * supported, and it must be given, since scipy's default is the cubic spline (order 3). A Mask comes
 * back as a Mask (nonzero is 1), a Grid as a Grid.
 */
export function shift<T extends Grid | Mask>(input: T, shiftBy: PerAxis<number>, opts: { order: number; mode?: Mode; cval?: number }): T {
  if (opts.order !== 0) throw new Error('shift: only order 0 is supported');
  const [s0, s1] = perAxis(shiftBy, 'shift');
  const mode = extCode(opts.mode ?? 'constant');
  const cval = opts.cval ?? 0;
  const { h, w } = input;
  const mr = shiftMap(h, s0, mode);
  const mc = shiftMap(w, s1, mode);
  const isMask = input.d instanceof Uint8Array;
  const d = isMask ? new Uint8Array(h * w) : new Float64Array(h * w);
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      // scipy adds the value into a total that starts at +0.0, so -0.0 comes out as +0.0 (cval as given).
      const v = mr[j] < 0 || mc[i] < 0 ? cval : input.d[mr[j] * w + mc[i]] + 0;
      d[j * w + i] = isMask ? nz(v) : v;
    }
  }
  return { h, w, d } as T;
}

// ---------------------------------------------------------------------------------------------
// Binary morphology
// ---------------------------------------------------------------------------------------------

export type BinaryOpts = {
  structure?: Num2D | null;
  iterations?: number;
  mask?: Num2D | null;
  borderValue?: number | boolean;
  origin?: PerAxis<number>;
  bruteForce?: boolean;
};
type StructArg = Num2D | BinaryOpts | null | undefined;

function binaryArgs(structure: StructArg, opts: BinaryOpts | undefined): BinaryOpts {
  if (isArray2D(structure)) return { ...(opts ?? {}), structure };
  return { ...(structure ?? {}), ...(opts ?? {}) };
}


/**
 * scipy's _binary_erosion. With invert (dilation) it works on the inverted values, as scipy does:
 * "absorbing" is the value that spreads. Single passes are brute force; repeated passes with the
 * structure's centre set follow only the cells that changed last time (scipy's binary_erosion2),
 * which gives the same result as repeating the pass.
 */
function erosionCore(input: Num2D, structure: Num2D, iterationsIn: number, maskArr: Num2D | null, borderValue: number | boolean, origin: [number, number], invert: boolean, bruteForce: boolean): Mask {
  const { h, w } = input;
  const iterations = whole(iterationsIn, 'iterations');
  const sh = structure.h;
  const sw = structure.w;
  if (sh * sw < 1) throw new Error('structure must not be empty');
  checkFootprintOrigin(origin[0], sh);
  checkFootprintOrigin(origin[1], sw);
  const s = toBits(structure);
  const cy = (sh >> 1) + origin[0];
  const cx = (sw >> 1) + origin[1];
  const cit = s[cy * sw + cx] === 1;
  const dys: number[] = [];
  const dxs: number[] = [];
  for (let ky = 0; ky < sh; ky++) {
    for (let kx = 0; kx < sw; kx++) {
      if (s[ky * sw + kx]) {
        dys.push(ky - cy);
        dxs.push(kx - cx);
      }
    }
  }
  const dy = Int32Array.from(dys);
  const dx = Int32Array.from(dxs);
  const ns = dy.length;
  const tTrue = invert ? 0 : 1;
  const tFalse = invert ? 1 : 0;
  const bdr = invert ? (borderValue ? 0 : 1) : borderValue ? 1 : 0;
  const msk = maskArr ? toBits(maskArr) : null;
  if (msk && (maskArr as Num2D).d.length !== h * w) throw new Error('mask and input must have equal sizes');

  const pass = (inp: Uint8Array, out: Uint8Array): boolean => {
    let changed = false;
    for (let j = 0; j < h; j++) {
      for (let i = 0; i < w; i++) {
        const idx = j * w + i;
        const vin = inp[idx];
        if (msk && !msk[idx]) {
          out[idx] = vin;
          continue;
        }
        if (cit && vin === tFalse) {
          out[idx] = vin;
          continue;
        }
        let o = tTrue;
        for (let k = 0; k < ns; k++) {
          const y = j + dy[k];
          const x = i + dx[k];
          if (y < 0 || y >= h || x < 0 || x >= w) {
            if (!bdr) {
              o = tFalse;
              break;
            }
          } else {
            const nn = inp[y * w + x] ? tTrue : tFalse;
            if (!nn) {
              o = tFalse;
              break;
            }
          }
        }
        out[idx] = o;
        if (o !== vin) changed = true;
      }
    }
    return changed;
  };

  const start = toBits(input);
  let out = new Uint8Array(h * w);
  let changed = pass(start, out);
  if (iterations === 1) return { h, w, d: out };
  if (cit && !bruteForce) {
    // Only cells next to a cell that became `absorbing` last time can change now.
    const A = tFalse;
    let front: number[] = [];
    for (let k = 0; k < out.length; k++) if (out[k] !== start[k]) front.push(k);
    for (let it = 1; front.length > 0 && (iterations < 1 || it < iterations); it++) {
      const next: number[] = [];
      for (const c of front) {
        const cj = Math.floor(c / w);
        const ci = c - cj * w;
        for (let k = 0; k < ns; k++) {
          const y = cj - dy[k];
          const x = ci - dx[k];
          if (y < 0 || y >= h || x < 0 || x >= w) continue;
          const idx = y * w + x;
          if (out[idx] === A || (msk && !msk[idx])) continue;
          out[idx] = A;
          next.push(idx);
        }
      }
      front = next;
    }
    return { h, w, d: out };
  }
  let tmp = new Uint8Array(h * w);
  const cap = 4 * (h * w + 2);
  for (let ii = 1; ii < iterations || (iterations < 1 && changed); ii++) {
    [tmp, out] = [out, tmp];
    changed = pass(tmp, out);
    if (iterations < 1 && ii > cap) throw new Error('binary morphology did not settle');
  }
  return { h, w, d: out };
}

/**
 * scipy.ndimage.binary_erosion(input, structure=None, iterations=1, mask=None, border_value=0,
 * origin=0, brute_force=False). Default structure: the cross. iterations below 1 repeat until
 * nothing changes. Cells outside the mask keep their input value. Outside the array counts as
 * borderValue.
 */
export function binaryErosion(input: Num2D, structure?: StructArg, opts?: BinaryOpts): Mask {
  const o = binaryArgs(structure, opts);
  const st = o.structure ?? CROSS();
  return erosionCore(input, st, o.iterations ?? 1, o.mask ?? null, o.borderValue ?? 0, perAxis(o.origin ?? 0, 'origin'), false, o.bruteForce ?? false);
}

/**
 * scipy.ndimage.binary_dilation(input, structure=None, iterations=1, mask=None, border_value=0,
 * origin=0, brute_force=False): an erosion of the inverse with the structure turned half round,
 * as scipy does it, so even-sized structures sit where scipy puts them.
 */
export function binaryDilation(input: Num2D, structure?: StructArg, opts?: BinaryOpts): Mask {
  const o = binaryArgs(structure, opts);
  const st = reverse2D(o.structure ?? CROSS());
  const origin = perAxis(o.origin ?? 0, 'origin');
  const org: [number, number] = [-origin[0] - (st.h & 1 ? 0 : 1), -origin[1] - (st.w & 1 ? 0 : 1)];
  return erosionCore(input, st, o.iterations ?? 1, o.mask ?? null, o.borderValue ?? 0, org, true, o.bruteForce ?? false);
}

/**
 * scipy.ndimage.binary_opening(input, structure=None, iterations=1, origin=0, mask=None,
 * border_value=0, brute_force=False): erosion then dilation, each `iterations` times.
 */
export function binaryOpening(input: Num2D, structure?: StructArg, opts?: BinaryOpts): Mask {
  const o = binaryArgs(structure, opts);
  const st = o.structure ?? CROSS();
  const tmp = binaryErosion(input, st, { ...o, structure: st });
  return binaryDilation(tmp, st, { ...o, structure: st });
}

/**
 * scipy.ndimage.binary_closing(input, structure=None, iterations=1, origin=0, mask=None,
 * border_value=0, brute_force=False): dilation then erosion. As in scipy, with borderValue 0 the
 * erosion eats into shapes touching the array's edge.
 */
export function binaryClosing(input: Num2D, structure?: StructArg, opts?: BinaryOpts): Mask {
  const o = binaryArgs(structure, opts);
  const st = o.structure ?? CROSS();
  const tmp = binaryDilation(input, st, { ...o, structure: st });
  return binaryErosion(tmp, st, { ...o, structure: st });
}

/**
 * scipy.ndimage.binary_propagation(input, structure=None, mask=None, border_value=0, origin=0):
 * dilation repeated until nothing changes, inside the mask.
 */
export function binaryPropagation(input: Num2D, structure?: StructArg, opts?: BinaryOpts): Mask {
  const o = binaryArgs(structure, opts);
  return binaryDilation(input, o.structure ?? null, { mask: o.mask, borderValue: o.borderValue ?? 0, origin: o.origin ?? 0, iterations: -1 });
}

/**
 * scipy.ndimage.binary_fill_holes(input, structure=None, origin=0): everything the outside cannot
 * reach through the background (with the given connectivity, cross by default) becomes true.
 */
export function binaryFillHoles(input: Num2D, structure?: StructArg, opts?: BinaryOpts): Mask {
  const o = binaryArgs(structure, opts);
  const { h, w } = input;
  const notIn: Mask = { h, w, d: toBits(input, true) };
  const zero: Mask = { h, w, d: new Uint8Array(h * w) };
  const out = binaryDilation(zero, o.structure ?? null, { iterations: -1, mask: notIn, borderValue: 1, origin: o.origin ?? 0 });
  for (let k = 0; k < out.d.length; k++) out.d[k] = out.d[k] ? 0 : 1;
  return out;
}

// ---------------------------------------------------------------------------------------------
// Labelling and measurements
// ---------------------------------------------------------------------------------------------

/**
 * scipy.ndimage.label(input, structure=None): numbers the connected regions of nonzero cells
 * 1, 2, 3... in the order their first cell appears reading row by row, as scipy does. The
 * structure must be 3 by 3 and symmetric; the default is the cross (4-connected). Returns
 * [labels, count] as scipy returns a tuple.
 */
export function label(input: Num2D, structure?: Num2D | null): [Labels, number] {
  const { h, w } = input;
  const st = structure ? toBits(structure) : CROSS().d;
  if (structure && (structure.h !== 3 || structure.w !== 3)) throw new Error('structure dimensions must be equal to 3');
  for (let k = 0; k < 9; k++) if (st[k] !== st[8 - k]) throw new Error('Structuring element is not symmetric');
  // Neighbours already visited in reading order: the row above and the cell to the left.
  const nb: Array<[number, number]> = [];
  for (let k = 0; k < 4; k++) if (st[k]) nb.push([Math.floor(k / 3) - 1, (k % 3) - 1]);
  const out = new Int32Array(h * w);
  const parent: number[] = [0];
  const find = (x: number): number => {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]];
      x = parent[x];
    }
    return x;
  };
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      const idx = j * w + i;
      if (input.d[idx] === 0) continue;
      let lab = 0;
      for (const [dy, dx] of nb) {
        const y = j + dy;
        const x = i + dx;
        if (y < 0 || x < 0 || x >= w) continue;
        const v = out[y * w + x];
        if (v === 0) continue;
        const r = find(v);
        if (lab === 0) lab = r;
        else if (r !== lab) {
          const lo = r < lab ? r : lab;
          const hi = r < lab ? lab : r;
          parent[hi] = lo;
          lab = lo;
        }
      }
      if (lab === 0) {
        lab = parent.length;
        parent.push(lab);
      }
      out[idx] = lab;
    }
  }
  const final = new Int32Array(parent.length);
  let count = 0;
  for (let k = 0; k < out.length; k++) {
    const v = out[k];
    if (v === 0) continue;
    const r = find(v);
    if (final[r] === 0) final[r] = ++count;
    out[k] = final[r];
  }
  return [{ h, w, d: out }, count];
}

/**
 * scipy.ndimage.find_objects(input, max_label=0): for labels 1..max_label (the largest label when
 * 0), the bounding box as [rows, cols] slices with stop one past the end, or null for a label not
 * present. Index i of the result is label i + 1.
 */
export function findObjects(input: Num2D, maxLabel = 0): Array<[Slice, Slice] | null> {
  const { h, w } = input;
  let m = maxLabel;
  if (m < 1) {
    m = 0;
    for (let k = 0; k < input.d.length; k++) if (input.d[k] > m) m = input.d[k];
  }
  const r0 = new Int32Array(m + 1).fill(-1);
  const r1 = new Int32Array(m + 1);
  const c0 = new Int32Array(m + 1);
  const c1 = new Int32Array(m + 1);
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      const v = Math.trunc(input.d[j * w + i]);
      if (v < 1 || v > m) continue;
      if (r0[v] < 0) {
        r0[v] = j;
        r1[v] = j;
        c0[v] = i;
        c1[v] = i;
      } else {
        if (j > r1[v]) r1[v] = j;
        if (i < c0[v]) c0[v] = i;
        if (i > c1[v]) c1[v] = i;
      }
    }
  }
  const res: Array<[Slice, Slice] | null> = [];
  for (let v = 1; v <= m; v++) {
    res.push(r0[v] < 0 ? null : [{ start: r0[v], stop: r1[v] + 1 }, { start: c0[v], stop: c1[v] + 1 }]);
  }
  return res;
}

/** An index list: a plain array or a typed array (np.arange), as Python passes a list, a range or an array. */
type IndexList = readonly number[] | ArrayLike<number>;
type Index = number | IndexList | null | undefined;

/** The index as a plain list when it is a list (an array or typed array), else null (one label or none). */
function indexList(index: Index): readonly number[] | null {
  if (Array.isArray(index)) return index as readonly number[];
  if (ArrayBuffer.isView(index)) return Array.from(index as ArrayLike<number>);
  return null;
}

function sameShape(a: Num2D, b: Num2D): void {
  if (a.h !== b.h || a.w !== b.w) throw new Error('input and labels must have the same shape');
}

/** The values numpy picks out as input[labels > 0] or input[labels == index], in reading order. */
function picked(input: Num2D, lab: Num2D | null | undefined, index: number | null | undefined): Float64Array {
  if (!lab) return toF64(input.d);
  sameShape(input, lab);
  const vals: number[] = [];
  for (let k = 0; k < input.d.length; k++) {
    const l = lab.d[k];
    if (index === null || index === undefined ? l > 0 : l === index) vals.push(input.d[k]);
  }
  return Float64Array.from(vals);
}

/** Per-label count and sum in reading order (numpy.bincount), for each requested index. */
function bincountStats(input: Num2D, lab: Num2D, index: readonly number[]): { counts: number[]; sums: number[] } {
  sameShape(input, lab);
  const slot = new Map<number, number>();
  for (const v of index) if (!slot.has(v)) slot.set(v, slot.size);
  const cnt = new Float64Array(slot.size);
  const sm = new Float64Array(slot.size);
  for (let k = 0; k < input.d.length; k++) {
    const s = slot.get(lab.d[k]);
    if (s === undefined) continue;
    cnt[s] += 1;
    sm[s] += input.d[k];
  }
  return { counts: index.map((v) => cnt[slot.get(v) as number]), sums: index.map((v) => sm[slot.get(v) as number]) };
}

/**
 * scipy.ndimage.sum (sum_labels)(input, labels=None, index=None). With no labels, the sum of
 * everything; with labels but no index, the sum where labels > 0; with one index, where labels
 * equal it; with a list, one sum per entry (0 for a label not present). Single sums add in numpy's
 * pairwise order, lists in reading order as numpy.bincount does, so they agree to the last bit.
 */
export function sum(input: Num2D, labels?: Num2D | null, index?: number | null): number;
export function sum(input: Num2D, labels: Num2D, index: IndexList): number[];
export function sum(input: Num2D, labels?: Num2D | null, index?: Index): number | number[] {
  const list = indexList(index);
  if (labels && list) return bincountStats(input, labels, list).sums;
  return pairwiseSum(picked(input, labels, index as number | null | undefined));
}

/** scipy.ndimage.sum_labels: the same as sum. */
export const sumLabels = sum;

/** scipy.ndimage.mean(input, labels=None, index=None): sum / count, NaN for an empty group. */
export function mean(input: Num2D, labels?: Num2D | null, index?: number | null): number;
export function mean(input: Num2D, labels: Num2D, index: IndexList): number[];
export function mean(input: Num2D, labels?: Num2D | null, index?: Index): number | number[] {
  const list = indexList(index);
  if (labels && list) {
    const { counts, sums } = bincountStats(input, labels, list);
    return sums.map((s, k) => s / counts[k]);
  }
  const v = picked(input, labels, index as number | null | undefined);
  return pairwiseSum(v) / v.length;
}

/** numpy's min or max of one group: NaN if any value is NaN; an empty group is an error. */
function groupExtreme(v: Float64Array, findMin: boolean): number {
  if (v.length === 0) throw new Error('zero-size array to reduction operation which has no identity');
  let r = v[0];
  for (let k = 1; k < v.length; k++) {
    const x = v[k];
    if (Number.isNaN(x)) return NaN;
    if (findMin ? x < r : x > r) r = x;
  }
  return r;
}

/** Ascending with NaN last, as numpy sorts. */
const nanLast = (a: number, b: number): number => {
  const an = Number.isNaN(a);
  const bn = Number.isNaN(b);
  if (an || bn) return an === bn ? 0 : an ? 1 : -1;
  return a - b;
};

/**
 * numpy.median of one group: NaN if any NaN or if empty; even counts take the mean of the middle two.
 * numpy takes even the single middle value through its mean, which adds onto +0.0, so a median of
 * -0.0 comes out as +0.0 (the `+ 0` below).
 */
function groupMedian(v: Float64Array): number {
  const n = v.length;
  if (n === 0) return NaN;
  for (let k = 0; k < n; k++) if (Number.isNaN(v[k])) return NaN;
  const s = Float64Array.from(v).sort();
  const m = n >> 1;
  return (n & 1 ? s[m] : (s[m - 1] + s[m]) / 2) + 0;
}

/** Labels' values sorted, grouped by label, for the list form of minimum/maximum/median. */
function groupsByLabel(input: Num2D, lab: Num2D): Map<number, number[]> {
  sameShape(input, lab);
  const g = new Map<number, number[]>();
  for (let k = 0; k < input.d.length; k++) {
    const l = lab.d[k];
    let a = g.get(l);
    if (!a) {
      a = [];
      g.set(l, a);
    }
    a.push(input.d[k]);
  }
  for (const a of g.values()) a.sort(nanLast);
  return g;
}

function selectList(input: Num2D, lab: Num2D, index: readonly number[], what: 'min' | 'max' | 'median'): number[] {
  const g = groupsByLabel(input, lab);
  if (what === 'median') {
    // scipy reads a label that is not there at position 0 of the values sorted by (label, value).
    let low = Infinity;
    for (const l of g.keys()) if (l < low) low = l;
    const first = g.size ? (g.get(low) as number[])[0] : 0;
    return index.map((v) => {
      const a = g.get(v);
      if (!a) return (first + first) / 2;
      let lo = 0;
      let hi = a.length - 1;
      const step = (hi - lo) >> 1;
      lo += step;
      hi -= step;
      return (a[lo] + a[hi]) / 2;
    });
  }
  // Values sorted with NaN last: the minimum is the first (NaN only if all are NaN), the maximum the last.
  return index.map((v) => {
    const a = g.get(v);
    if (!a) return 0;
    return what === 'min' ? a[0] : a[a.length - 1];
  });
}

/**
 * scipy.ndimage.minimum(input, labels=None, index=None). One group (no labels, no index, or one
 * index) gives numpy's min: NaN if any value is NaN. A list of indexes gives scipy's sorted
 * reading: NaN only for a label whose values are all NaN, and 0 for a label not present.
 */
export function minimum(input: Num2D, labels?: Num2D | null, index?: number | null): number;
export function minimum(input: Num2D, labels: Num2D, index: IndexList): number[];
export function minimum(input: Num2D, labels?: Num2D | null, index?: Index): number | number[] {
  const list = indexList(index);
  if (labels && list) return selectList(input, labels, list, 'min');
  return groupExtreme(picked(input, labels, index as number | null | undefined), true);
}

/** scipy.ndimage.maximum(input, labels=None, index=None). With a list of indexes, NaN for any label holding a NaN and 0 for a label not present. */
export function maximum(input: Num2D, labels?: Num2D | null, index?: number | null): number;
export function maximum(input: Num2D, labels: Num2D, index: IndexList): number[];
export function maximum(input: Num2D, labels?: Num2D | null, index?: Index): number | number[] {
  const list = indexList(index);
  if (labels && list) return selectList(input, labels, list, 'max');
  return groupExtreme(picked(input, labels, index as number | null | undefined), false);
}

/**
 * scipy.ndimage.median(input, labels=None, index=None): the mean of the two middle values for an
 * even count. With a list of indexes NaN sorts last within a label (so it may or may not reach the
 * middle), and a label not present gives the smallest value of the smallest label, as scipy does.
 */
export function median(input: Num2D, labels?: Num2D | null, index?: number | null): number;
export function median(input: Num2D, labels: Num2D, index: IndexList): number[];
export function median(input: Num2D, labels?: Num2D | null, index?: Index): number | number[] {
  const list = indexList(index);
  if (labels && list) return selectList(input, labels, list, 'median');
  return groupMedian(picked(input, labels, index as number | null | undefined));
}

/**
 * scipy.ndimage.center_of_mass(input, labels=None, index=None): [row, column] weighted by the
 * input, or one pair per index in a list.
 */
export function centerOfMass(input: Num2D, labels?: Num2D | null, index?: number | null): [number, number];
export function centerOfMass(input: Num2D, labels: Num2D, index: IndexList): Array<[number, number]>;
export function centerOfMass(input: Num2D, labels?: Num2D | null, index?: Index): [number, number] | Array<[number, number]> {
  const { h, w } = input;
  const byRow = new Float64Array(h * w);
  const byCol = new Float64Array(h * w);
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      const v = input.d[j * w + i];
      byRow[j * w + i] = v * j;
      byCol[j * w + i] = v * i;
    }
  }
  const R: Num2D = { h, w, d: byRow };
  const C: Num2D = { h, w, d: byCol };
  const list = indexList(index);
  if (labels && list) {
    const idx = list;
    const n = sum(input, labels, idx);
    const r = sum(R, labels, idx);
    const c = sum(C, labels, idx);
    return idx.map((_, k): [number, number] => [r[k] / n[k], c[k] / n[k]]);
  }
  const one = index as number | null | undefined;
  const n = sum(input, labels, one);
  return [sum(R, labels, one) / n, sum(C, labels, one) / n];
}

// ---------------------------------------------------------------------------------------------
// Exact Euclidean distance transform
// ---------------------------------------------------------------------------------------------

/**
 * One pass of scipy's _VoronoiFT along a line of `len` cells: fr/fc hold each cell's nearest
 * feature (row, column), fr < 0 meaning none yet. d is the axis the line runs along, coor the
 * cell's position on the other axis.
 */
function voronoiFT(
  fr: Int32Array,
  fc: Int32Array,
  base: number,
  stride: number,
  len: number,
  d: 0 | 1,
  coor: number,
  s0: number,
  s1: number,
  f0: Float64Array,
  f1: Float64Array,
  g: Int32Array,
): void {
  // f0 is the coordinate along the line (axis d), f1 the other one.
  for (let ii = 0; ii < len; ii++) {
    const p = base + ii * stride;
    f0[ii] = d === 0 ? fr[p] : fc[p];
    f1[ii] = d === 0 ? fc[p] : fr[p];
  }
  const sd = d === 0 ? s0 : s1;
  const so = d === 0 ? s1 : s0;
  let l = -1;
  for (let ii = 0; ii < len; ii++) {
    if (fr[base + ii * stride] < 0) continue;
    const fd = f0[ii];
    const tw = (f1[ii] - coor) * so;
    const wR = 0.0 + tw * tw;
    while (l >= 1) {
      const idx1 = g[l];
      const fl = f0[idx1];
      const idx2 = g[l - 1];
      const a = (fl - f0[idx2]) * sd;
      const b = (fd - fl) * sd;
      const c = a + b;
      const tu = (f1[idx2] - coor) * so;
      const tv = (f1[idx1] - coor) * so;
      const uR = 0.0 + tu * tu;
      const vR = 0.0 + tv * tv;
      if (c * vR - b * uR - a * wR - a * b * c <= 0.0) break;
      --l;
    }
    ++l;
    g[l] = ii;
  }
  const maxl = l;
  if (maxl < 0) return;
  l = 0;
  for (let ii = 0; ii < len; ii++) {
    // scipy adds the squared terms in axis order (row first, then column).
    const along = (f0[g[l]] - ii) * sd;
    const across = (f1[g[l]] - coor) * so;
    let delta1 = d === 0 ? 0.0 + along * along + across * across : 0.0 + across * across + along * along;
    while (l < maxl) {
      const a2 = (f0[g[l + 1]] - ii) * sd;
      const c2 = (f1[g[l + 1]] - coor) * so;
      const delta2 = d === 0 ? 0.0 + a2 * a2 + c2 * c2 : 0.0 + c2 * c2 + a2 * a2;
      if (delta1 <= delta2) break;
      delta1 = delta2;
      ++l;
    }
    const idx1 = g[l];
    const p = base + ii * stride;
    if (d === 0) {
      fr[p] = f0[idx1];
      fc[p] = f1[idx1];
    } else {
      fc[p] = f0[idx1];
      fr[p] = f1[idx1];
    }
  }
}

type EdtOpts = { sampling?: PerAxis<number> | null; returnDistances?: boolean; returnIndices?: boolean };

/**
 * scipy.ndimage.distance_transform_edt(input, sampling=None, return_distances=True,
 * return_indices=False): for every nonzero cell, the exact Euclidean distance to the nearest zero
 * cell (sampling gives the cell size per axis), and with returnIndices the [row, column] index
 * arrays of that zero cell. The feature transform is scipy's own (the same Voronoi passes, rows
 * then columns), so ties between equally near zero cells go the same way. With no zero cell at
 * all scipy's indexes are row -1, column 0 everywhere and the distances follow from them; the kit
 * copies that.
 *
 * Returns the distances, or [distances, [rowIndex, colIndex]] with returnIndices, or
 * [rowIndex, colIndex] with returnDistances: false, as scipy returns them.
 */
export function distanceTransformEdt(input: Num2D, opts?: { sampling?: PerAxis<number> | null; returnDistances?: true; returnIndices?: false }): Grid;
export function distanceTransformEdt(input: Num2D, opts: { sampling?: PerAxis<number> | null; returnDistances?: true; returnIndices: true }): [Grid, [Labels, Labels]];
export function distanceTransformEdt(input: Num2D, opts: { sampling?: PerAxis<number> | null; returnDistances: false; returnIndices: true }): [Labels, Labels];
export function distanceTransformEdt(input: Num2D, opts: EdtOpts = {}): Grid | [Grid, [Labels, Labels]] | [Labels, Labels] {
  const returnDistances = opts.returnDistances ?? true;
  const returnIndices = opts.returnIndices ?? false;
  if (!returnDistances && !returnIndices) throw new Error('at least one of return_distances/return_indices must be True');
  const { h, w } = input;
  const [s0, s1] = opts.sampling === null || opts.sampling === undefined ? [1, 1] : perAxis(opts.sampling, 'sampling');
  const fr = new Int32Array(h * w);
  const fc = new Int32Array(h * w);
  const n = Math.max(h, w, 1);
  const f0 = new Float64Array(n);
  const f1 = new Float64Array(n);
  const g = new Int32Array(n);
  // First pass: down each column.
  for (let i = 0; i < w; i++) {
    for (let j = 0; j < h; j++) {
      const p = j * w + i;
      if (input.d[p] !== 0) {
        fr[p] = -1;
      } else {
        fr[p] = j;
        fc[p] = i;
      }
    }
    voronoiFT(fr, fc, i, w, h, 0, i, s0, s1, f0, f1, g);
  }
  // Second pass: along each row.
  for (let j = 0; j < h; j++) voronoiFT(fr, fc, j * w, 1, w, 1, j, s0, s1, f0, f1, g);
  const rows: Labels = { h, w, d: fr };
  const cols: Labels = { h, w, d: fc };
  if (!returnDistances) return [rows, cols];
  const dist = new Float64Array(h * w);
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      const p = j * w + i;
      const a = (fr[p] - j) * s0;
      const b = (fc[p] - i) * s1;
      dist[p] = Math.sqrt(a * a + b * b);
    }
  }
  const dt: Grid = { h, w, d: dist };
  return returnIndices ? [dt, [rows, cols]] : dt;
}
