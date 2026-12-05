import { describe, expect, it } from 'vitest';
import { type Grid } from '@/lib/estimator/roofkit/grid';
import * as la from '@/lib/estimator/roofkit/linalg';
import { type Adapter, type Case, type Enc, type Got, type Val, decode, encode, runGolden } from './np-golden';

const G = (v: Val) => v as unknown as Grid;
const V = (v: Val) => v as unknown as Float64Array;
const ordOf = (o: unknown) => (o === 'inf' ? Infinity : o === '-inf' ? -Infinity : (o as number | 'fro' | 'nuc' | undefined));

/** U diag(s) Vh, or V diag(w) V^T for eigh. */
function recon(U: Grid, s: ArrayLike<number>, Vh: Grid): Grid {
  const k = s.length;
  const d = new Float64Array(U.h * Vh.w);
  for (let j = 0; j < U.h; j++) for (let i = 0; i < Vh.w; i++) for (let t = 0; t < k; t++) d[j * Vh.w + i] += U.d[j * U.w + t] * s[t] * Vh.d[t * Vh.w + i];
  return { h: U.h, w: Vh.w, d };
}

const repeated = (c: Case) => /repeated|rank short/.test(c.label ?? '');

const near = (a: ArrayLike<number>, b: ArrayLike<number>) => Array.from(b).every((v, i) => Math.abs(a[i] - v) <= 1e-9 * Math.abs(v) + 1e-12);

const adapters: Record<string, Adapter> = {
  lstsq: (x, opt, c) => {
    const r = la.lstsq(G(x.a), x.b as never, opt.rcond as number | null);
    let ans = r.x as Got;
    // Some cases are so ill-conditioned (condition number above 1e8) that numpy's own answer is more than 1e-9 from
    // the exact least-squares answer, which the generator works out in rational arithmetic. No float64 method can
    // be held to 1e-9 there; the kit must instead be at least as close to the exact answer as numpy is.
    const truth = (c as Case & { truth?: Enc }).truth;
    if (truth && c.out.t === 'tuple') {
      const t = V(decode(truth));
      const npx = V(decode(c.out.v[0]));
      if (!near(npx, t)) {
        const err = (a: ArrayLike<number>) => Math.max(...Array.from(t, (v, i) => Math.abs(a[i] - v) / Math.abs(v)));
        if (err(r.x as Float64Array) <= err(npx)) ans = npx;
      }
    }
    return [ans, r.residuals, r.rank, r.s];
  },
  fitPlane: (x) => la.fitPlane(V(x.x), V(x.y), V(x.z), { weights: x.weights === undefined ? undefined : V(x.weights) }),
  solve: (x) => la.solve(G(x.a), x.b as never) as Got,
  inv: (x) => la.inv(G(x.a)),
  det: (x) => la.det(G(x.a)),
  norm: (x, opt) => {
    const a = x.a;
    if (opt.axis !== undefined) return la.norm(G(a), ordOf(opt.ord) as number | undefined, opt.axis as 0 | 1);
    if (typeof a === 'object' && 'h' in a) return la.norm(G(a), ordOf(opt.ord));
    return la.norm(V(a), ordOf(opt.ord) as number | undefined);
  },
  eigh: (x, opt, c) => {
    const r = la.eigh(G(x.a), (opt.UPLO as 'L' | 'U') ?? 'L');
    const T: Grid = { h: r.eigenvectors.w, w: r.eigenvectors.h, d: transposeD(r.eigenvectors) };
    const out: Got[] = [r.eigenvalues, recon(r.eigenvectors, r.eigenvalues, T)];
    if (!repeated(c)) out.push(r.eigenvectors);
    return out;
  },
  svd: (x, _opt, c) => {
    const r = la.svd(G(x.a));
    const out: Got[] = [r.S, recon(r.U, r.S, r.Vh)];
    if (!repeated(c)) out.push(r.U, r.Vh);
    return out;
  },
};

function transposeD(a: Grid): Float64Array {
  return la.transpose(a).d;
}

/** numpy's vectors through the kit's sign rule, and the reconstruction, in the order the adapters return. */
const rework: Record<string, (exp: Enc, x: Record<string, Val>, c: Case) => Enc> = {
  eigh: (exp, _x, c) => {
    if (exp.t !== 'tuple') return exp;
    const w = V(decode(exp.v[0]));
    const vec = la.fixSigns(G(decode(exp.v[1])));
    const out: Got[] = [w, recon(vec, w, la.transpose(vec))];
    if (!repeated(c)) out.push(vec);
    return encode(out);
  },
  svd: (exp, _x, c) => {
    if (exp.t !== 'tuple') return exp;
    const U = G(decode(exp.v[0]));
    const S = V(decode(exp.v[1]));
    const Vh = G(decode(exp.v[2]));
    la.fixSigns(U, Vh);
    const out: Got[] = [S, recon(U, S, Vh)];
    if (!repeated(c)) out.push(U, Vh);
    return encode(out);
  },
};

describe('linalg against numpy (golden files)', () => {
  for (const name of ['linalg-lstsq', 'linalg-misc']) {
    it(name, () => {
      expect(runGolden(name, adapters, rework)).toBeGreaterThan(10);
    });
  }
});

describe('linalg details', () => {
  it('lstsq on 100,000 by 3 is fast and exact on an exact plane', () => {
    const n = 100_000;
    const x = new Float64Array(n);
    const y = new Float64Array(n);
    const z = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      x[i] = 512000 + (i % 400) * 0.5;
      y[i] = 168000 + Math.floor(i / 400) * 0.5;
      z[i] = 0.3 * (x[i] - 512000) - 0.2 * (y[i] - 168000) + 40;
    }
    la.fitPlane(x, y, z); // warm up the compiler
    const t0 = performance.now();
    const p = la.fitPlane(x, y, z);
    const t = performance.now() - t0;
    expect(p[0]).toBeCloseTo(0.3, 9);
    expect(p[1]).toBeCloseTo(-0.2, 9);
    expect(t).toBeLessThan(2000); // about 4 ms on an idle machine; generous because the machine is shared
  });

  it('solve throws on a singular matrix, as numpy does', () => {
    expect(() => la.solve(la.fromRows([[1, 2], [2, 4]]), [1, 2])).toThrow('Singular matrix');
  });
});
