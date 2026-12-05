/**
 * Small dense linear algebra that answers as numpy.linalg does: lstsq, solve, inv, det, eigh, svd and norm,
 * with a few plain helpers (matmul, transpose, eye, columnStack, fromRows) and a plane fit built on lstsq.
 *
 * Matrices are Grids (row by row, see grid.ts). A right-hand side or a vector is a plain number array or typed
 * array. Everything is computed in float64.
 *
 * How the answers compare with numpy (which calls LAPACK):
 * - lstsq uses a Householder QR of the tall matrix, then a one-sided Jacobi SVD of the small triangle. LAPACK's
 *   dgelsd takes the same route (QR, then an SVD of R), so the rank decision and the minimum-norm answer are the
 *   same; the last few bits of each number are not, because the rounding differs.
 * - solve, inv and det use LU with partial pivoting in OpenBLAS's order (getf2 and getrs, with fused
 *   multiply-adds), which gives numpy's bits up to 5 by 5. det goes through the log of each pivot and exp, as
 *   numpy does; Math.log and Math.exp can differ from C's in the last bit.
 * - eigh and svd return vectors whose sign is not fixed by the maths. LAPACK's signs cannot be copied, so this kit
 *   fixes them by a rule of its own: in each eigenvector (and each left singular vector) the entry largest in size
 *   is positive (the first such entry on a tie). Compare vectors only after putting numpy's through the same rule
 *   (see fixSigns), and compare whole subspaces where values repeat.
 */
import { type Grid } from './grid';

const EPS = 2.220446049250313e-16;

type Vec = ArrayLike<number>;

/** numpy.eye(n): the identity matrix. */
export function eye(n: number): Grid {
  const d = new Float64Array(n * n);
  for (let i = 0; i < n; i++) d[i * n + i] = 1;
  return { h: n, w: n, d };
}

/** np.array(rows) for a list of equal-length rows. */
export function fromRows(rows: ArrayLike<number>[]): Grid {
  const h = rows.length;
  const w = h ? rows[0].length : 0;
  const d = new Float64Array(h * w);
  for (let j = 0; j < h; j++) {
    const r = rows[j];
    if (r.length !== w) throw new RangeError('fromRows: rows differ in length');
    for (let i = 0; i < w; i++) d[j * w + i] = r[i];
  }
  return { h, w, d };
}

/** np.stack(cols, axis=1), np.column_stack(cols) or np.vstack(cols).T: each array becomes one column. */
export function columnStack(cols: Vec[]): Grid {
  const w = cols.length;
  const h = w ? cols[0].length : 0;
  const d = new Float64Array(h * w);
  for (let i = 0; i < w; i++) {
    const c = cols[i];
    if (c.length !== h) throw new RangeError('columnStack: columns differ in length');
    for (let j = 0; j < h; j++) d[j * w + i] = c[j];
  }
  return { h, w, d };
}

/** a.T */
export function transpose(a: Grid): Grid {
  const { h, w } = a;
  const d = new Float64Array(h * w);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) d[i * h + j] = a.d[j * w + i];
  return { h: w, w: h, d };
}

/**
 * a @ b. With b a vector the answer is a vector (a Float64Array); with b a Grid it is a Grid.
 * Each entry is a plain running sum; numpy hands this to BLAS, whose order of adding is not known, so the last bits
 * can differ.
 */
export function matmul(a: Grid, b: Vec): Float64Array;
export function matmul(a: Grid, b: Grid): Grid;
export function matmul(a: Grid, b: Vec | Grid): Float64Array | Grid {
  if (isGrid(b)) {
    if (b.h !== a.w) throw new RangeError('matmul: shapes do not match');
    const out = new Float64Array(a.h * b.w);
    for (let j = 0; j < a.h; j++) {
      for (let k = 0; k < a.w; k++) {
        const v = a.d[j * a.w + k];
        const row = k * b.w;
        const o = j * b.w;
        for (let i = 0; i < b.w; i++) out[o + i] += v * b.d[row + i];
      }
    }
    return { h: a.h, w: b.w, d: out };
  }
  if (b.length !== a.w) throw new RangeError('matmul: shapes do not match');
  const out = new Float64Array(a.h);
  for (let j = 0; j < a.h; j++) {
    let s = 0;
    for (let k = 0; k < a.w; k++) s += a.d[j * a.w + k] * b[k];
    out[j] = s;
  }
  return out;
}

function allFinite(d: ArrayLike<number>): boolean {
  for (let i = 0; i < d.length; i++) if (!Number.isFinite(d[i])) return false;
  return true;
}

function isGrid(x: unknown): x is Grid {
  return typeof x === 'object' && x !== null && !ArrayBuffer.isView(x) && 'h' in x && 'w' in x && 'd' in x;
}

// ---------------------------------------------------------------------------------------------------------------
// Householder QR of a column-major m by n matrix (m >= n), in place.

type QR = { m: number; n: number; a: Float64Array; tau: Float64Array; rdiag: Float64Array };

/** Factorise a column-major m by n matrix (m >= n) in place. Below the diagonal of column k sits the reflector. */
function householder(a: Float64Array, m: number, n: number): QR {
  const tau = new Float64Array(n);
  const rdiag = new Float64Array(n);
  for (let k = 0; k < n; k++) {
    const ck = k * m;
    // Scale by the largest entry so that the sum of squares can neither overflow nor underflow.
    let big = 0;
    for (let i = k; i < m; i++) {
      const v = Math.abs(a[ck + i]);
      if (v > big) big = v;
    }
    if (big === 0 || !Number.isFinite(big)) {
      tau[k] = 0;
      rdiag[k] = big === 0 ? 0 : NaN;
      continue;
    }
    let ss = 0;
    for (let i = k; i < m; i++) {
      const v = a[ck + i] / big;
      ss += v * v;
    }
    const norm = big * Math.sqrt(ss);
    const x0 = a[ck + k];
    const alpha = x0 >= 0 ? -norm : norm;
    const v0 = x0 - alpha;
    a[ck + k] = v0;
    // v . v = (norm^2 - x0^2) + v0^2 = 2 norm (norm + |x0|) = -2 alpha v0
    const vv = -2 * alpha * v0;
    const t = 2 / vv;
    tau[k] = t;
    rdiag[k] = alpha;
    for (let j = k + 1; j < n; j++) {
      const cj = j * m;
      let s = 0;
      for (let i = k; i < m; i++) s += a[ck + i] * a[cj + i];
      s *= t;
      if (s !== 0) for (let i = k; i < m; i++) a[cj + i] -= s * a[ck + i];
    }
  }
  return { m, n, a, tau, rdiag };
}

/** Apply Q^T to the column-major vector b (length m) in place. */
function applyQt(qr: QR, b: Float64Array, off: number): void {
  const { m, n, a, tau } = qr;
  for (let k = 0; k < n; k++) {
    const t = tau[k];
    if (t === 0) continue;
    const ck = k * m;
    let s = 0;
    for (let i = k; i < m; i++) s += a[ck + i] * b[off + i];
    s *= t;
    for (let i = k; i < m; i++) b[off + i] -= s * a[ck + i];
  }
}

/** The n by n upper triangle R, column-major. */
function rOf(qr: QR): Float64Array {
  const { m, n, a, rdiag } = qr;
  const r = new Float64Array(n * n);
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < j; i++) r[j * n + i] = a[j * m + i];
    r[j * n + j] = rdiag[j];
  }
  return r;
}

/** Q's first n columns (m by n, column-major). */
function qOf(qr: QR): Float64Array {
  const { m, n } = qr;
  const q = new Float64Array(m * n);
  for (let j = 0; j < n; j++) q[j * m + j] = 1;
  const { a, tau } = qr;
  for (let k = n - 1; k >= 0; k--) {
    const t = tau[k];
    if (t === 0) continue;
    const ck = k * m;
    for (let j = 0; j < n; j++) {
      const cj = j * m;
      let s = 0;
      for (let i = k; i < m; i++) s += a[ck + i] * q[cj + i];
      s *= t;
      if (s !== 0) for (let i = k; i < m; i++) q[cj + i] -= s * a[ck + i];
    }
  }
  return q;
}

// ---------------------------------------------------------------------------------------------------------------
// One-sided Jacobi SVD of a small column-major m by n matrix (m >= n): B = U S V^T.

type SmallSvd = { u: Float64Array; s: Float64Array; v: Float64Array }; // u: m by n, v: n by n, column-major

function jacobiSvd(b: Float64Array, m: number, n: number): SmallSvd {
  const v = new Float64Array(n * n);
  for (let i = 0; i < n; i++) v[i * n + i] = 1;
  for (let sweep = 0; sweep < 80; sweep++) {
    let rotated = false;
    for (let p = 0; p < n - 1; p++) {
      for (let q = p + 1; q < n; q++) {
        const cp = p * m;
        const cq = q * m;
        let alpha = 0;
        let beta = 0;
        let gamma = 0;
        for (let i = 0; i < m; i++) {
          const x = b[cp + i];
          const y = b[cq + i];
          alpha += x * x;
          beta += y * y;
          gamma += x * y;
        }
        if (gamma === 0 || alpha === 0 || beta === 0) continue;
        if (Math.abs(gamma) <= EPS * Math.sqrt(alpha) * Math.sqrt(beta)) continue;
        rotated = true;
        const zeta = (beta - alpha) / (2 * gamma);
        const t = (zeta >= 0 ? 1 : -1) / (Math.abs(zeta) + Math.hypot(1, zeta));
        const c = 1 / Math.sqrt(1 + t * t);
        const s = c * t;
        for (let i = 0; i < m; i++) {
          const x = b[cp + i];
          const y = b[cq + i];
          b[cp + i] = c * x - s * y;
          b[cq + i] = s * x + c * y;
        }
        const vp = p * n;
        const vq = q * n;
        for (let i = 0; i < n; i++) {
          const x = v[vp + i];
          const y = v[vq + i];
          v[vp + i] = c * x - s * y;
          v[vq + i] = s * x + c * y;
        }
      }
    }
    if (!rotated) break;
  }
  const s0 = new Float64Array(n);
  for (let k = 0; k < n; k++) {
    let big = 0;
    for (let i = 0; i < m; i++) big = Math.max(big, Math.abs(b[k * m + i]));
    let ss = 0;
    if (big > 0) for (let i = 0; i < m; i++) ss += (b[k * m + i] / big) ** 2;
    s0[k] = big * Math.sqrt(ss);
  }
  // Largest first, as LAPACK returns them.
  const order = Array.from({ length: n }, (_, k) => k).sort((x, y) => s0[y] - s0[x] || x - y);
  const u = new Float64Array(m * n);
  const vs = new Float64Array(n * n);
  const s = new Float64Array(n);
  for (let k = 0; k < n; k++) {
    const o = order[k];
    s[k] = s0[o];
    for (let i = 0; i < n; i++) vs[k * n + i] = v[o * n + i];
    if (s0[o] > 0) for (let i = 0; i < m; i++) u[k * m + i] = b[o * m + i] / s0[o];
  }
  completeColumns(u, m, n, s);
  return { u, s, v: vs };
}

/** Where a singular value is zero its column of u is empty: fill it with a unit vector orthogonal to the others. */
function completeColumns(u: Float64Array, m: number, n: number, s: Float64Array): void {
  for (let k = 0; k < n; k++) {
    if (s[k] > 0) continue;
    for (let e = 0; e < m; e++) {
      const col = new Float64Array(m);
      col[e] = 1;
      for (let pass = 0; pass < 2; pass++) {
        for (let o = 0; o < n; o++) {
          if (o === k || (s[o] <= 0 && o > k)) continue;
          let dot = 0;
          for (let i = 0; i < m; i++) dot += u[o * m + i] * col[i];
          for (let i = 0; i < m; i++) col[i] -= dot * u[o * m + i];
        }
      }
      let nn = 0;
      for (let i = 0; i < m; i++) nn += col[i] * col[i];
      nn = Math.sqrt(nn);
      if (nn > 0.5) {
        for (let i = 0; i < m; i++) u[k * m + i] = col[i] / nn;
        break;
      }
    }
  }
}

/** Column-major copy of a row-major Grid. */
function colMajor(a: Grid): Float64Array {
  const { h, w } = a;
  const c = new Float64Array(h * w);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) c[i * h + j] = a.d[j * w + i];
  return c;
}

/**
 * The thin SVD as parts: A (m by n) = U diag(s) V^T with k = min(m, n) columns in U and V. Column-major.
 */
function thinSvdParts(a: Grid): { m: number; n: number; k: number; u: Float64Array; s: Float64Array; v: Float64Array } {
  const m = a.h;
  const n = a.w;
  if (m >= n) {
    const qr = householder(colMajor(a), m, n);
    const r = jacobiSvd(rOf(qr), n, n);
    const q = qOf(qr);
    const u = new Float64Array(m * n);
    // U = Q Ur
    for (let k = 0; k < n; k++) {
      for (let l = 0; l < n; l++) {
        const f = r.u[k * n + l];
        if (f === 0) continue;
        for (let i = 0; i < m; i++) u[k * m + i] += q[l * m + i] * f;
      }
    }
    return { m, n, k: n, u, s: r.s, v: r.v };
  }
  // A^T (n by m, column-major) has the same storage as A row by row.
  const t = svdOfTall(Float64Array.from(a.d), n, m);
  return { m, n, k: m, u: t.v, s: t.s, v: t.u };
}

function svdOfTall(c: Float64Array, m: number, n: number): SmallSvd {
  const qr = householder(c, m, n);
  const r = jacobiSvd(rOf(qr), n, n);
  const q = qOf(qr);
  const u = new Float64Array(m * n);
  for (let k = 0; k < n; k++) {
    for (let l = 0; l < n; l++) {
      const f = r.u[k * n + l];
      if (f === 0) continue;
      for (let i = 0; i < m; i++) u[k * m + i] += q[l * m + i] * f;
    }
  }
  return { u, s: r.s, v: r.v };
}

// ---------------------------------------------------------------------------------------------------------------

export type LstsqResult<X> = {
  /** The least-squares answer: minimum norm when the rank is short. */
  x: X;
  /** Sums of squared residuals, one per column of b; empty unless the rank is full and there are more rows than columns. */
  residuals: Float64Array;
  rank: number;
  /** Singular values of a, largest first. */
  s: Float64Array;
};

/**
 * numpy.linalg.lstsq(a, b, rcond=None). b is one column (a vector) or several (a Grid with a.h rows).
 * rcond null or undefined is numpy's default: machine epsilon times max(rows, columns). A negative rcond means
 * machine epsilon, as in LAPACK. Singular values at or below rcond times the largest count as zero.
 *
 * Built as Householder QR of a (no normal equations), then a one-sided Jacobi SVD of the triangle; for N by 3 with
 * N = 100,000 this takes a few milliseconds. Differs from numpy only in the last bits of each number (see the top).
 */
export function lstsq(a: Grid, b: Vec, rcond?: number | null): LstsqResult<Float64Array>;
export function lstsq(a: Grid, b: Grid, rcond?: number | null): LstsqResult<Grid>;
export function lstsq(a: Grid, b: Vec | Grid, rcond?: number | null): LstsqResult<Float64Array | Grid> {
  const m = a.h;
  const n = a.w;
  const multi = isGrid(b);
  const nb = multi ? b.w : 1;
  const bh = multi ? b.h : b.length;
  if (bh !== m) throw new RangeError('lstsq: a and b have different numbers of rows');
  // LAPACK's dgelsd fails on NaN or infinity in a, and numpy raises; NaN in b only makes the answer NaN.
  if (!allFinite(a.d)) throw new Error('SVD did not converge in Linear Least Squares');
  const rc = rcond == null ? EPS * Math.max(m, n) : rcond < 0 ? EPS : rcond;
  // b column-major
  const bc = new Float64Array(m * nb);
  if (multi) {
    for (let j = 0; j < m; j++) for (let c = 0; c < nb; c++) bc[c * m + j] = b.d[j * nb + c];
  } else {
    for (let j = 0; j < m; j++) bc[j] = b[j];
  }
  const x = new Float64Array(n * nb); // column-major n by nb
  let s: Float64Array;
  let rank = 0;
  let residuals: Float64Array = new Float64Array(0);
  if (m === 0 || n === 0) {
    s = new Float64Array(0);
    if (n === 0 && m > 0) {
      // numpy: full rank (0 == n) with more rows than columns, so the residuals are the whole of b.
      residuals = new Float64Array(nb);
      for (let c = 0; c < nb; c++) {
        let ss = 0;
        for (let j = 0; j < m; j++) ss += bc[c * m + j] ** 2;
        residuals[c] = ss;
      }
    }
  } else if (m >= n) {
    const qr = householder(colMajor(a), m, n);
    for (let c = 0; c < nb; c++) applyQt(qr, bc, c * m);
    const sv = jacobiSvd(rOf(qr), n, n);
    s = sv.s;
    const cut = rc * s[0];
    for (let k = 0; k < n; k++) if (s[k] > cut) rank++;
    for (let c = 0; c < nb; c++) {
      // x = V diag(1/s) Ur^T (Q^T b)[:n]
      for (let k = 0; k < rank; k++) {
        let dot = 0;
        for (let i = 0; i < n; i++) dot += sv.u[k * n + i] * bc[c * m + i];
        const f = dot / s[k];
        for (let i = 0; i < n; i++) x[c * n + i] += f * sv.v[k * n + i];
      }
    }
    if (rank === n && m > n) {
      residuals = new Float64Array(nb);
      for (let c = 0; c < nb; c++) {
        let ss = 0;
        for (let j = n; j < m; j++) ss += bc[c * m + j] ** 2;
        residuals[c] = ss;
      }
    }
  } else {
    const p = thinSvdParts(a);
    s = p.s;
    const cut = rc * s[0];
    for (let k = 0; k < p.k; k++) if (s[k] > cut) rank++;
    for (let c = 0; c < nb; c++) {
      for (let k = 0; k < rank; k++) {
        let dot = 0;
        for (let i = 0; i < m; i++) dot += p.u[k * m + i] * bc[c * m + i];
        const f = dot / s[k];
        for (let i = 0; i < n; i++) x[c * n + i] += f * p.v[k * n + i];
      }
    }
  }
  if (!multi) return { x, residuals, rank, s };
  const xg = new Float64Array(n * nb);
  for (let i = 0; i < n; i++) for (let c = 0; c < nb; c++) xg[i * nb + c] = x[c * n + i];
  return { x: { h: n, w: nb, d: xg }, residuals, rank, s };
}

/**
 * Least-squares plane z = a x + b y + c: lstsq(stack([x, y, ones], 1), z) as the candidates write it, or with
 * weights w, lstsq(A * w[:, None], z * w). Returns [a, b, c] (numpy's sol). A plain composition of lstsq.
 */
export function fitPlane(x: Vec, y: Vec, z: Vec, opts: { weights?: Vec; rcond?: number | null } = {}): Float64Array {
  const n = x.length;
  const w = opts.weights;
  const A = new Float64Array(n * 3);
  const rhs = new Float64Array(n);
  for (let j = 0; j < n; j++) {
    const wj = w ? w[j] : 1;
    A[j * 3] = w ? x[j] * wj : x[j];
    A[j * 3 + 1] = w ? y[j] * wj : y[j];
    A[j * 3 + 2] = w ? 1 * wj : 1;
    rhs[j] = w ? z[j] * wj : z[j];
  }
  return lstsq({ h: n, w: 3, d: A }, rhs, opts.rcond).x;
}

// ---------------------------------------------------------------------------------------------------------------
// A fused multiply-add, a * b + c with one rounding, as the FMA instruction that OpenBLAS's kernels use.

const SPLIT = 134217729; // 2^27 + 1, for Veltkamp's splitting
const fmaF64 = new Float64Array(1);
const fmaU32 = new Uint32Array(fmaF64.buffer);
const LITTLE = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;

/**
 * a * b + c rounded once (Math has no fma). The product is made exact by Dekker's method, the sum by Boldo and
 * Melquiond's rounding to odd, which is proved to give the correctly rounded answer. Outside the range where the
 * splitting is exact (a product above about 1e300 or below about 1e-290, or an infinity or NaN anywhere) it falls
 * back to a * b + c with two roundings; this kit never meets such values in its LU.
 */
export function fma(a: number, b: number, c: number): number {
  const p = a * b;
  const ap = Math.abs(p);
  if (!(ap < 1e300 && ap > 1e-290) || !(Math.abs(a) < 1e300 && Math.abs(b) < 1e300) || !Number.isFinite(c)) return p + c;
  const ac = a * SPLIT;
  const ah = ac - (ac - a);
  const al = a - ah;
  const bc = b * SPLIT;
  const bh = bc - (bc - b);
  const bl = b - bh;
  const e = ah * bh - p + ah * bl + al * bh + al * bl; // p + e = a * b exactly
  const th = c + p; // th + tl = c + p exactly
  const bv = th - c;
  const tl = c - (th - bv) + (p - bv);
  let v = tl + e;
  const bv2 = v - tl;
  const err = tl - (v - bv2) + (e - bv2);
  if (err !== 0) {
    // Round to odd: if tl + e was not exact and v is even, step one unit towards the true sum.
    fmaF64[0] = v;
    const lo = LITTLE ? 0 : 1;
    const hi = 1 - lo;
    if ((fmaU32[lo] & 1) === 0) {
      if (err > 0 === v > 0) fmaU32[lo] += 1; // away from zero (an even low word cannot carry)
      else if (fmaU32[lo] === 0) {
        fmaU32[lo] = 0xffffffff;
        fmaU32[hi] -= 1;
      } else fmaU32[lo] -= 1;
      v = fmaF64[0];
    }
  }
  return th + v;
}

// ---------------------------------------------------------------------------------------------------------------
// LU with partial pivoting, done in the order of OpenBLAS's getf2 (which numpy's dgetrf and dgesv call for small
// matrices), so that the pivots and therefore the singular-or-not decision come out the same bit for bit.

const DBL_MIN = 2.2250738585072014e-308;

type LU = { a: Float64Array; n: number; ipiv: Int32Array; info: number }; // a column-major

/**
 * OpenBLAS's getf2: left-looking (each column brought up to date from the columns before it, then the largest
 * entry in size taken as the pivot, the first on a tie), multipliers formed by multiplying by 1 / pivot. As in
 * OpenBLAS a pivot smaller than DBL_MIN in size (or NaN) is used unscaled and its rows are not swapped; an exactly
 * zero pivot sets info (the matrix is singular) and the factorisation carries on.
 * Checked bit for bit against numpy's OpenBLAS (SkylakeX kernels) for every size up to 5 by 5. From 6 by 6 the
 * library's vector kernels add in an order not copied here, so the last bits can differ, and a matrix that is
 * singular in exact arithmetic can then be refused by one and solved (with huge numbers) by the other.
 */
function getf2(src: Grid): LU {
  const n = src.h;
  if (src.w !== n) throw new RangeError('Last 2 dimensions of the array must be square');
  const a = colMajor(src);
  const ipiv = new Int32Array(n);
  let info = 0;
  for (let j = 0; j < n; j++) {
    const cj = j * n;
    for (let i = 0; i < j; i++) {
      const ip = ipiv[i];
      if (ip !== i) {
        const t = a[cj + i];
        a[cj + i] = a[cj + ip];
        a[cj + ip] = t;
      }
    }
    // The unit lower triangle solved into column j (OpenBLAS's strided ddot for each entry).
    for (let i = 1; i < j; i++) a[cj + i] -= stridedDot(a, i, n, cj, i);
    // The rest of column j less the earlier columns times their solved parts (gemv).
    if (j > 0) {
      for (let r = j; r < n; r++) {
        let t = 0;
        for (let k = 0; k < j; k++) t = fma(a[k * n + r], a[cj + k], t);
        a[cj + r] = a[cj + r] - t;
      }
    }
    let jp = j;
    let big = Math.abs(a[cj + j]);
    for (let r = j + 1; r < n; r++) {
      const v = Math.abs(a[cj + r]);
      if (v > big) {
        big = v;
        jp = r;
      }
    }
    ipiv[j] = jp;
    const t = a[cj + jp];
    if (t !== 0) {
      if (Math.abs(t) >= DBL_MIN) {
        const rcp = 1 / t;
        if (jp !== j) {
          for (let k = 0; k <= j; k++) {
            const s = a[k * n + j];
            a[k * n + j] = a[k * n + jp];
            a[k * n + jp] = s;
          }
        }
        for (let r = j + 1; r < n; r++) a[cj + r] *= rcp;
      }
    } else if (!info) info = j + 1;
  }
  return { a, n, ipiv, info };
}

/** OpenBLAS's ddot for a strided x: products in fours into two sums, the rest by fused multiply-add. */
function stridedDot(a: Float64Array, row: number, n: number, col: number, len: number): number {
  let t1 = 0;
  let t2 = 0;
  const n1 = len & -4;
  let k = 0;
  for (; k < n1; k += 4) {
    const m1 = a[col + k] * a[k * n + row];
    const m2 = a[col + k + 1] * a[(k + 1) * n + row];
    const m3 = a[col + k + 2] * a[(k + 2) * n + row];
    const m4 = a[col + k + 3] * a[(k + 3) * n + row];
    t1 += m1 + m3;
    t2 += m2 + m4;
  }
  for (; k < len; k++) t1 = fma(a[col + k], a[k * n + row], t1);
  return t1 + t2;
}

/** The row blocks of OpenBLAS's trsm kernels (unroll 16): forward for the lower triangle, backward for the upper. */
function blocksForward(m: number): [number, number][] {
  const out: [number, number][] = [];
  let pos = 0;
  for (let t = 0; t < m >> 4; t++, pos += 16) out.push([pos, 16]);
  for (let i = 8; i > 0; i >>= 1) {
    if (m & i) {
      out.push([pos, i]);
      pos += i;
    }
  }
  return out;
}

function blocksBackward(m: number): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 1; i < 16; i *= 2) if (m & i) out.push([(m & ~(i - 1)) - i, i]);
  for (let t = (m >> 4) - 1; t >= 0; t--) out.push([t * 16, 16]);
  return out;
}

/**
 * OpenBLAS's getrs after getf2: the row interchanges, then for one right-hand side trsv (axpy updates, division by
 * the pivot), for several trsm (blocks of rows; between blocks a dot product subtracted, within a block axpy
 * updates and multiplication by 1 / pivot). x is column-major, n by nb, and is solved in place.
 */
function getrs(f: LU, x: Float64Array, nb: number): void {
  const { a, n, ipiv } = f;
  for (let c = 0; c < nb; c++) {
    const o = c * n;
    for (let k = 0; k < n; k++) {
      const p = ipiv[k];
      if (p !== k) {
        const t = x[o + k];
        x[o + k] = x[o + p];
        x[o + p] = t;
      }
    }
    if (nb === 1) {
      for (let k = 0; k < n; k++) {
        const bk = -x[o + k];
        for (let i = k + 1; i < n; i++) x[o + i] = fma(bk, a[k * n + i], x[o + i]);
      }
      for (let k = n - 1; k >= 0; k--) {
        x[o + k] = x[o + k] / a[k * n + k];
        const bk = -x[o + k];
        for (let i = 0; i < k; i++) x[o + i] = fma(bk, a[k * n + i], x[o + i]);
      }
      continue;
    }
    for (const [s, sz] of blocksForward(n)) {
      if (s > 0) {
        for (let i = s; i < s + sz; i++) {
          let acc = 0;
          for (let k = 0; k < s; k++) acc = fma(a[k * n + i], x[o + k], acc);
          x[o + i] = x[o + i] - acc;
        }
      }
      for (let i = s; i < s + sz; i++) {
        const bb = -x[o + i];
        for (let k = i + 1; k < s + sz; k++) x[o + k] = fma(bb, a[i * n + k], x[o + k]);
      }
    }
    for (const [s, sz] of blocksBackward(n)) {
      const e = s + sz;
      if (e < n) {
        for (let i = s; i < e; i++) {
          let acc = 0;
          for (let k = e; k < n; k++) acc = fma(a[k * n + i], x[o + k], acc);
          x[o + i] = x[o + i] - acc;
        }
      }
      for (let i = e - 1; i >= s; i--) {
        const bb = x[o + i] * (1 / a[i * n + i]);
        x[o + i] = bb;
        for (let k = s; k < i; k++) x[o + k] = fma(-bb, a[i * n + k], x[o + k]);
      }
    }
  }
}

/**
 * numpy.linalg.solve(a, b). b is a vector or a Grid of columns. Done as numpy's dgesv does it in OpenBLAS (see
 * getf2 and getrs above): the same answer to the last bit for matrices up to 5 by 5, to rounding beyond.
 * Throws 'Singular matrix' exactly where numpy does: where the factorisation meets an exactly zero pivot. A matrix
 * that is singular in exact arithmetic but whose pivot comes out as a rounding error (for example 3 by 3 whole
 * numbers with one row the sum of the other two) is solved, giving huge numbers, as numpy gives.
 */
export function solve(a: Grid, b: Vec): Float64Array;
export function solve(a: Grid, b: Grid): Grid;
export function solve(a: Grid, b: Vec | Grid): Float64Array | Grid {
  const n = a.h;
  const multi = isGrid(b);
  const nb = multi ? b.w : 1;
  if ((multi ? b.h : b.length) !== n) throw new RangeError('solve: shapes do not match');
  const f = getf2(a);
  if (f.info > 0) throw new Error('Singular matrix');
  const x = new Float64Array(n * nb);
  if (multi) {
    for (let j = 0; j < n; j++) for (let c = 0; c < nb; c++) x[c * n + j] = b.d[j * nb + c];
  } else {
    for (let j = 0; j < n; j++) x[j] = b[j];
  }
  getrs(f, x, nb);
  if (!multi) return x;
  const out = new Float64Array(n * nb);
  for (let j = 0; j < n; j++) for (let c = 0; c < nb; c++) out[j * nb + c] = x[c * n + j];
  return { h: n, w: nb, d: out };
}

/** numpy.linalg.inv(a): dgesv with the identity as b, as numpy does. Throws 'Singular matrix' where numpy does. */
export function inv(a: Grid): Grid {
  return solve(a, eye(a.h));
}

/**
 * numpy.linalg.det(a), made as numpy makes it: the LU above, then sign times exp(sum of log |pivot|), and 0 where
 * the LU meets a zero pivot. The empty matrix has determinant 1. Math.log and Math.exp may differ from the C
 * library's in the last bit.
 */
export function det(a: Grid): number {
  const n = a.h;
  if (n === 0) return 1;
  const f = getf2(a);
  if (f.info > 0) return 0;
  let sign = 1;
  let logdet = 0;
  for (let k = 0; k < n; k++) {
    if (f.ipiv[k] !== k) sign = -sign;
    let p = f.a[k * n + k];
    if (p < 0) {
      sign = -sign;
      p = -p;
    }
    logdet += Math.log(p);
  }
  return sign * Math.exp(logdet);
}

// ---------------------------------------------------------------------------------------------------------------

/**
 * Put eigenvectors or singular vectors (the columns of v, a Grid) into this kit's sign convention: the entry
 * largest in size in each column is positive (the first such entry on a tie). With paired, the rows of the
 * paired Grid (Vh in an SVD) are flipped with them. Entries within a relative 1e-9 of the largest count as tied.
 * Works in place and returns v.
 */
export function fixSigns(v: Grid, paired?: Grid): Grid {
  for (let k = 0; k < v.w; k++) {
    // Entries within a relative 1e-9 of the largest count as tied, so that rounding cannot change the choice.
    let best = 0;
    for (let j = 0; j < v.h; j++) best = Math.max(best, Math.abs(v.d[j * v.w + k]));
    let at = -1;
    for (let j = 0; j < v.h && at < 0; j++) if (Math.abs(v.d[j * v.w + k]) >= best * (1 - 1e-9)) at = j;
    if (at >= 0 && v.d[at * v.w + k] < 0) {
      for (let j = 0; j < v.h; j++) v.d[j * v.w + k] = -v.d[j * v.w + k];
      if (paired) for (let i = 0; i < paired.w; i++) paired.d[k * paired.w + i] = -paired.d[k * paired.w + i];
    }
  }
  return v;
}

/**
 * numpy.linalg.eigh(a, UPLO='L'): eigenvalues in ascending order and eigenvectors as the columns of a Grid.
 * Reads only the lower triangle (or the upper with UPLO 'U'), as numpy does. Cyclic Jacobi rotations.
 * The sign of each vector follows this kit's rule (see fixSigns), not LAPACK's; where values repeat the vectors
 * are one valid basis of their subspace, not necessarily numpy's.
 */
export function eigh(a: Grid, UPLO: 'L' | 'U' = 'L'): { eigenvalues: Float64Array; eigenvectors: Grid } {
  const n = a.h;
  if (a.w !== n) throw new RangeError('Last 2 dimensions of the array must be square');
  const m = new Float64Array(n * n);
  for (let j = 0; j < n; j++) {
    for (let i = 0; i <= j; i++) {
      const v = UPLO === 'L' ? a.d[j * n + i] : a.d[i * n + j];
      m[j * n + i] = v;
      m[i * n + j] = v;
    }
  }
  const v = new Float64Array(n * n);
  for (let i = 0; i < n; i++) v[i * n + i] = 1;
  for (let sweep = 0; sweep < 100; sweep++) {
    let off = 0;
    let diag = 0;
    for (let j = 0; j < n; j++) {
      diag += m[j * n + j] * m[j * n + j];
      for (let i = j + 1; i < n; i++) off += m[j * n + i] * m[j * n + i];
    }
    if (off === 0 || off <= EPS * EPS * 1e-4 * diag) break;
    for (let p = 0; p < n - 1; p++) {
      for (let q = p + 1; q < n; q++) {
        const apq = m[p * n + q];
        if (apq === 0) continue;
        const app = m[p * n + p];
        const aqq = m[q * n + q];
        const theta = (aqq - app) / (2 * apq);
        const t = (theta >= 0 ? 1 : -1) / (Math.abs(theta) + Math.hypot(1, theta));
        const c = 1 / Math.sqrt(1 + t * t);
        const s = t * c;
        // Rotate rows and columns p, q.
        for (let k = 0; k < n; k++) {
          const mkp = m[k * n + p];
          const mkq = m[k * n + q];
          m[k * n + p] = c * mkp - s * mkq;
          m[k * n + q] = s * mkp + c * mkq;
        }
        for (let k = 0; k < n; k++) {
          const mpk = m[p * n + k];
          const mqk = m[q * n + k];
          m[p * n + k] = c * mpk - s * mqk;
          m[q * n + k] = s * mpk + c * mqk;
        }
        m[p * n + q] = 0;
        m[q * n + p] = 0;
        for (let k = 0; k < n; k++) {
          const vkp = v[k * n + p];
          const vkq = v[k * n + q];
          v[k * n + p] = c * vkp - s * vkq;
          v[k * n + q] = s * vkp + c * vkq;
        }
      }
    }
  }
  const order = Array.from({ length: n }, (_, k) => k).sort((x, y) => m[x * n + x] - m[y * n + y] || x - y);
  const eigenvalues = new Float64Array(n);
  const vec = new Float64Array(n * n);
  for (let k = 0; k < n; k++) {
    const o = order[k];
    eigenvalues[k] = m[o * n + o];
    for (let j = 0; j < n; j++) vec[j * n + k] = v[j * n + o];
  }
  const eigenvectors = fixSigns({ h: n, w: n, d: vec });
  return { eigenvalues, eigenvectors };
}

/**
 * numpy.linalg.svd(a, full_matrices=False): U (m by k), S (k, largest first) and Vh (k by n), k = min(m, n).
 * Householder QR then one-sided Jacobi, which keeps small singular values accurate. Signs follow this kit's rule
 * (each column of U has its largest entry positive, Vh's row flipped with it), not LAPACK's.
 */
export function svd(a: Grid): { U: Grid; S: Float64Array; Vh: Grid } {
  const m = a.h;
  const n = a.w;
  const k = Math.min(m, n);
  if (k === 0) return { U: { h: m, w: 0, d: new Float64Array(0) }, S: new Float64Array(0), Vh: { h: 0, w: n, d: new Float64Array(0) } };
  // LAPACK's dgesdd fails on NaN or infinity, and numpy raises (norm with ord 2, -2 or 'nuc' too).
  if (!allFinite(a.d)) throw new Error('SVD did not converge');
  const p = thinSvdParts(a);
  const U = new Float64Array(m * k);
  const Vh = new Float64Array(k * n);
  for (let c = 0; c < k; c++) {
    for (let j = 0; j < m; j++) U[j * k + c] = p.u[c * m + j];
    for (let i = 0; i < n; i++) Vh[c * n + i] = p.v[c * n + i];
  }
  const Ug: Grid = { h: m, w: k, d: U };
  const Vg: Grid = { h: k, w: n, d: Vh };
  fixSigns(Ug, Vg);
  return { U: Ug, S: p.s, Vh: Vg };
}

/**
 * numpy.linalg.norm(x, ord, axis).
 * Vectors: ord undefined or 2 (Euclidean), Infinity, -Infinity, 0 (count of non-zeros), 1, or any other p.
 * Matrices (a Grid with no axis): ord undefined or 'fro' (Frobenius), 'nuc', 1, -1, 2, -2, Infinity, -Infinity.
 * A Grid with axis 0 or 1: the vector norm of each column (axis 0) or each row (axis 1).
 * The Euclidean norm is sqrt of a plain running sum of squares; numpy uses BLAS dot or a pairwise sum, so the last
 * bits can differ.
 */
export function norm(x: Vec, ord?: number): number;
export function norm(x: Grid, ord?: number | 'fro' | 'nuc'): number;
export function norm(x: Grid, ord: number | undefined, axis: 0 | 1): Float64Array;
export function norm(x: Vec | Grid, ord?: number | 'fro' | 'nuc', axis?: 0 | 1): number | Float64Array {
  if (isGrid(x)) {
    if (axis !== undefined) {
      if (typeof ord === 'string') throw new RangeError('Invalid norm order for vectors.');
      const len = axis === 0 ? x.w : x.h;
      const cnt = axis === 0 ? x.h : x.w;
      const out = new Float64Array(len);
      const buf = new Float64Array(cnt);
      for (let k = 0; k < len; k++) {
        for (let t = 0; t < cnt; t++) buf[t] = axis === 0 ? x.d[t * x.w + k] : x.d[k * x.w + t];
        out[k] = vecNorm(buf, ord);
      }
      return out;
    }
    if (ord === undefined || ord === 'fro') return vecNorm(x.d, 2);
    if (ord === 'nuc' || ord === 2 || ord === -2) {
      const s = svd(x).S;
      if (ord === 'nuc') return s.reduce((p, q) => p + q, 0);
      return ord === 2 ? s[0] : s[s.length - 1];
    }
    const sums = (rows: boolean) => {
      const len = rows ? x.h : x.w;
      const out = new Float64Array(len);
      for (let j = 0; j < x.h; j++) for (let i = 0; i < x.w; i++) out[rows ? j : i] += Math.abs(x.d[j * x.w + i]);
      return out;
    };
    if (ord === 1) return Math.max(...sums(false));
    if (ord === -1) return Math.min(...sums(false));
    if (ord === Infinity) return Math.max(...sums(true));
    if (ord === -Infinity) return Math.min(...sums(true));
    throw new RangeError('Invalid norm order for matrices.');
  }
  if (typeof ord === 'string') throw new RangeError('Invalid norm order for vectors.');
  return vecNorm(x, ord);
}

function vecNorm(x: Vec, ord: number | undefined): number {
  const n = x.length;
  if (ord === undefined || ord === 2) {
    let s = 0;
    for (let i = 0; i < n; i++) s += x[i] * x[i];
    return Math.sqrt(s);
  }
  if (ord === Infinity || ord === -Infinity) {
    if (n === 0) throw new RangeError('zero-size array to reduction operation which has no identity');
    let r = Math.abs(x[0]);
    for (let i = 1; i < n; i++) {
      const v = Math.abs(x[i]);
      if (v !== v) return NaN;
      r = ord > 0 ? Math.max(r, v) : Math.min(r, v);
    }
    return r;
  }
  if (ord === 0) {
    let c = 0;
    for (let i = 0; i < n; i++) if (x[i] !== 0) c++;
    return c;
  }
  let s = 0;
  if (ord === 1) {
    for (let i = 0; i < n; i++) s += Math.abs(x[i]);
    return s;
  }
  for (let i = 0; i < n; i++) s += Math.abs(x[i]) ** ord;
  return s ** (1 / ord);
}
