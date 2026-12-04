import { usableAspect } from './roof';

/**
 * Finding the faces of a roof from a height map, and laying panels on them. Pure maths on a small grid centred on the house
 * (x east, y north, in metres), so it can be tested with made-up roofs.
 *
 * The method: fit a tilted plane to every small patch of the height map; patches that are flat enough and lean the same way
 * are grown into one face; each face's plane gives its pitch and compass direction. Panels are then packed face by face in
 * rows lined up with the eaves, kept clear of the edges, and kept off shaded spots.
 */
export type Grid = {
  /** Cells per side. */
  n: number;
  /** Cell size in metres. */
  cell: number;
  /** Height above sea level in metres (NaN where unknown). */
  z: Float32Array;
  /** 1 for cells that belong to this house's roof. */
  ok: Uint8Array;
  /** Yearly sun per kW for each cell, shade included (NaN where unknown). */
  flux: Float32Array;
};

export const cellXY = (g: Grid, i: number, j: number) => ({ x: (i - g.n / 2 + 0.5) * g.cell, y: (g.n / 2 - j - 0.5) * g.cell });
export const xyCell = (g: Grid, x: number, y: number) => ({ i: Math.floor(x / g.cell + g.n / 2), j: Math.floor(g.n / 2 - y / g.cell) });

export type Face = {
  id: number;
  cells: number[];
  /** z = a*x + b*y + c, with x east and y north from the grid centre. */
  plane: { a: number; b: number; c: number };
  pitch: number;
  /** Compass bearing the face looks (the direction water runs off), 0 to 360, 180 = south. */
  bearing: number;
  /** Roof surface area in square metres (on the slope). */
  areaM2: number;
};

const WINDOW = 2;
const PLANAR_RMS = 0.07;
const GRADIENT_TOL = 0.12;
const MIN_CELLS_M2 = 2.4;

/** Least-squares plane through points (x, y, z). */
export function fitPlane(xs: number[], ys: number[], zs: number[]) {
  const n = xs.length;
  const mx = xs.reduce((a, b) => a + b, 0) / n;
  const my = ys.reduce((a, b) => a + b, 0) / n;
  const mz = zs.reduce((a, b) => a + b, 0) / n;
  let sxx = 0, sxy = 0, syy = 0, sxz = 0, syz = 0;
  for (let k = 0; k < n; k++) {
    const dx = xs[k] - mx;
    const dy = ys[k] - my;
    const dz = zs[k] - mz;
    sxx += dx * dx; sxy += dx * dy; syy += dy * dy; sxz += dx * dz; syz += dy * dz;
  }
  const det = sxx * syy - sxy * sxy;
  if (Math.abs(det) < 1e-9) return null;
  const a = (sxz * syy - syz * sxy) / det;
  const b = (syz * sxx - sxz * sxy) / det;
  return { a, b, c: mz - a * mx - b * my };
}

export function detectFaces(g: Grid): Face[] {
  const { n, cell } = g;
  const N = n * n;
  const gx = new Float32Array(N);
  const gy = new Float32Array(N);
  const planar = new Uint8Array(N);
  const ok = (i: number, j: number) => i >= 0 && j >= 0 && i < n && j < n && g.ok[j * n + i] === 1 && Number.isFinite(g.z[j * n + i]);
  // 1. A small plane at every cell whose whole neighbourhood is roof: its lean, and whether it is flat enough to trust.
  for (let j = WINDOW; j < n - WINDOW; j++) {
    for (let i = WINDOW; i < n - WINDOW; i++) {
      if (!ok(i, j)) continue;
      let all = true;
      let mz = 0;
      let c = 0;
      for (let dj = -WINDOW; dj <= WINDOW && all; dj++) for (let di = -WINDOW; di <= WINDOW; di++) if (!ok(i + di, j + dj)) { all = false; break; } else { mz += g.z[(j + dj) * n + i + di]; c++; }
      if (!all) continue;
      mz /= c;
      let sx = 0, sy = 0, sxx = 0, syy = 0;
      for (let dj = -WINDOW; dj <= WINDOW; dj++) for (let di = -WINDOW; di <= WINDOW; di++) {
        const z = g.z[(j + dj) * n + i + di] - mz;
        const dx = di * cell;
        const dy = -dj * cell;
        sx += dx * z; sy += dy * z; sxx += dx * dx; syy += dy * dy;
      }
      const ax = sx / sxx;
      const ay = sy / syy;
      let rss = 0;
      for (let dj = -WINDOW; dj <= WINDOW; dj++) for (let di = -WINDOW; di <= WINDOW; di++) {
        const r = g.z[(j + dj) * n + i + di] - mz - ax * di * cell + ay * dj * cell;
        rss += r * r;
      }
      gx[j * n + i] = ax;
      gy[j * n + i] = ay;
      if (Math.sqrt(rss / c) <= PLANAR_RMS) planar[j * n + i] = 1;
    }
  }
  // 2. Grow regions of planar cells that lean the same way.
  const label = new Int32Array(N).fill(-1);
  const regions: number[][] = [];
  for (let s = 0; s < N; s++) {
    if (!planar[s] || label[s] >= 0) continue;
    const id = regions.length;
    const cells = [s];
    label[s] = id;
    let mgx = gx[s];
    let mgy = gy[s];
    for (let q = 0; q < cells.length; q++) {
      const k = cells[q];
      const ki = k % n;
      const kj = (k - ki) / n;
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
        const ni = ki + di;
        const nj = kj + dj;
        if (ni < 0 || nj < 0 || ni >= n || nj >= n) continue;
        const m = nj * n + ni;
        if (!planar[m] || label[m] >= 0) continue;
        if (Math.hypot(gx[m] - mgx, gy[m] - mgy) > GRADIENT_TOL) continue;
        label[m] = id;
        cells.push(m);
        const cnt = cells.length;
        mgx += (gx[m] - mgx) / cnt;
        mgy += (gy[m] - mgy) / cnt;
      }
    }
    regions.push(cells);
  }
  const minCells = Math.round(MIN_CELLS_M2 / (cell * cell));
  const keep = regions.map((r, id) => (r.length >= minCells ? id : -1));
  const faces: Face[] = [];
  const planes: ({ a: number; b: number; c: number } | null)[] = [];
  for (let id = 0; id < regions.length; id++) {
    if (keep[id] < 0) {
      planes.push(null);
      for (const k of regions[id]) label[k] = -1;
      continue;
    }
    const xs: number[] = [], ys: number[] = [], zs: number[] = [];
    for (const k of regions[id]) {
      const { x, y } = cellXY(g, k % n, (k - (k % n)) / n);
      xs.push(x); ys.push(y); zs.push(g.z[k]);
    }
    planes.push(fitPlane(xs, ys, zs));
  }
  // 2b. One long slope can come out as two regions (a patch of roughness, a vent, a join in the surveyed heights splits it). Regions
  // that lean the same way and lie on one common plane are one face.
  const sample = (cells: number[], want: number) => {
    const step = Math.max(1, Math.floor(cells.length / want));
    const out: number[] = [];
    for (let q = 0; q < cells.length; q += step) out.push(cells[q]);
    return out;
  };
  const offPlane = (cells: number[], pl: { a: number; b: number; c: number }) => {
    let sum = 0;
    for (const k of cells) {
      const { x, y } = cellXY(g, k % n, (k - (k % n)) / n);
      sum += Math.abs(g.z[k] - (pl.a * x + pl.b * y + pl.c));
    }
    return sum / Math.max(1, cells.length);
  };
  const root = regions.map((_, i) => i);
  const find = (i: number): number => (root[i] === i ? i : (root[i] = find(root[i])));
  for (let i = 0; i < regions.length; i++) {
    const pi = planes[i];
    if (!pi) continue;
    for (let j = i + 1; j < regions.length; j++) {
      const pj = planes[j];
      if (!pj || find(i) === find(j)) continue;
      const ni = Math.hypot(pi.a, pi.b, 1);
      const nj = Math.hypot(pj.a, pj.b, 1);
      const cosA = (pi.a * pj.a + pi.b * pj.b + 1) / (ni * nj);
      if (cosA < Math.cos((6 * Math.PI) / 180)) continue;
      if (offPlane(sample(regions[i], 80), pj) > 0.15 || offPlane(sample(regions[j], 80), pi) > 0.15) continue;
      root[find(j)] = find(i);
    }
  }
  for (let i = 0; i < regions.length; i++) {
    const r = find(i);
    if (r === i || !planes[i]) continue;
    for (const k of regions[i]) label[k] = r;
    regions[r] = regions[r].concat(regions[i]);
    regions[i] = [];
    planes[i] = null;
  }
  for (let i = 0; i < regions.length; i++) {
    if (!planes[i] || find(i) !== i || regions[i].length === 0) continue;
    const xs: number[] = [], ys: number[] = [], zs: number[] = [];
    for (const k of regions[i]) {
      const { x, y } = cellXY(g, k % n, (k - (k % n)) / n);
      xs.push(x); ys.push(y); zs.push(g.z[k]);
    }
    planes[i] = fitPlane(xs, ys, zs) ?? planes[i];
  }
  // 2c. A narrow strip along the edge of a bigger face, leaning the same way only a little more or less steeply and lying close to
  // its plane, is part of that face: ridge tiles, and the rounding of the heights over a ridge, make the last metre or so below a
  // ridge read steeper. Its cells join the bigger face, which keeps its own plane.
  {
    const ids = planes.map((p, i) => (p && regions[i].length ? i : -1)).filter((i) => i >= 0);
    const width = (cells: number[]) => {
      let mx = 0, my = 0;
      for (const k of cells) { const p = cellXY(g, k % n, (k - (k % n)) / n); mx += p.x; my += p.y; }
      mx /= cells.length; my /= cells.length;
      let sxx = 0, syy = 0, sxy = 0;
      for (const k of cells) { const p = cellXY(g, k % n, (k - (k % n)) / n); sxx += (p.x - mx) ** 2; syy += (p.y - my) ** 2; sxy += (p.x - mx) * (p.y - my); }
      sxx /= cells.length; syy /= cells.length; sxy /= cells.length;
      const minor = (sxx + syy) / 2 - Math.sqrt(((sxx - syy) / 2) ** 2 + sxy * sxy);
      return Math.sqrt(12 * Math.max(0, minor));
    };
    const pitchOf = (p: { a: number; b: number }) => (Math.atan(Math.hypot(p.a, p.b)) * 180) / Math.PI;
    const bearingOf = (p: { a: number; b: number }) => (Math.atan2(-p.a, -p.b) * 180) / Math.PI;
    for (const i of [...ids].sort((p, q) => regions[p].length - regions[q].length)) {
      const pi = planes[i];
      if (!pi || !regions[i].length || regions[i].length * cell * cell > 15 || width(regions[i]) > 1.5) continue;
      let best = -1;
      for (const j of ids) {
        const pj = planes[j];
        if (j === i || !pj || regions[j].length < 2 * regions[i].length || (best >= 0 && regions[j].length <= regions[best].length)) continue;
        const turn = Math.abs(((bearingOf(pi) - bearingOf(pj) + 540) % 360) - 180);
        if (turn > 15 || Math.abs(pitchOf(pi) - pitchOf(pj)) > 15 || pitchOf(pj) < 8) continue;
        let touch = false;
        for (const k of regions[i]) {
          const ki = k % n;
          const kj = (k - ki) / n;
          for (let dj = -2; dj <= 2 && !touch; dj++) for (let di = -2; di <= 2; di++) {
            const ni = ki + di;
            const nj = kj + dj;
            if (ni >= 0 && nj >= 0 && ni < n && nj < n && label[nj * n + ni] === j) { touch = true; break; }
          }
          if (touch) break;
        }
        if (!touch) continue;
        const offs = regions[i].map((k) => { const p = cellXY(g, k % n, (k - (k % n)) / n); return Math.abs(g.z[k] - (pj.a * p.x + pj.b * p.y + pj.c)); }).sort((p, q) => p - q);
        const mean = offs.reduce((s, v) => s + v, 0) / offs.length;
        if (mean <= 0.2 && offs[Math.floor(offs.length * 0.9)] <= 0.35) best = j;
      }
      if (best < 0) continue;
      for (const k of regions[i]) label[k] = best;
      regions[best] = regions[best].concat(regions[i]);
      regions[i] = [];
      planes[i] = null;
    }
  }
  // The cells each face was found from (before it grows into its edges): the second pass below may take back only the others.
  const core = new Uint8Array(N);
  for (let k = 0; k < N; k++) if (label[k] >= 0) core[k] = 1;
  // 3. Let each face grow into the edge cells next to it (ridges, hips, eaves), as long as they sit on its plane.
  let frontier: number[] = [];
  for (let k = 0; k < N; k++) if (label[k] >= 0) frontier.push(k);
  for (let step = 0; step < 16; step++) {
    const next: number[] = [];
    const claims = new Map<number, number>();
    for (const k of frontier) {
      const ki = k % n;
      const kj = (k - ki) / n;
      const pl = planes[label[k]];
      if (!pl) continue;
      for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const ni = ki + di;
        const nj = kj + dj;
        if (!ok(ni, nj)) continue;
        const m = nj * n + ni;
        if (label[m] >= 0 || claims.has(m)) continue;
        const { x, y } = cellXY(g, ni, nj);
        if (Math.abs(g.z[m] - (pl.a * x + pl.b * y + pl.c)) <= 0.3) claims.set(m, label[k]);
      }
    }
    for (const [m, id] of claims) { label[m] = id; next.push(m); }
    frontier = next;
  }
  // 3b. Small holes inside a face (a patch of rough heights, a vent's shadow in the height map) are still roof: a cell with most of its
  // neighbours on one face, and heights near that face's plane, joins it. A chimney or a skylight frame stands too far off the plane.
  for (let pass = 0; pass < 6; pass++) {
    const joins = new Map<number, number>();
    for (let j = 1; j < n - 1; j++) {
      for (let i = 1; i < n - 1; i++) {
        const m = j * n + i;
        if (label[m] >= 0 || !ok(i, j)) continue;
        const votes = new Map<number, number>();
        for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const l = label[(j + dj) * n + i + di];
          if (l >= 0) votes.set(l, (votes.get(l) ?? 0) + 1);
        }
        let top = -1, topN = 0;
        for (const [l, v] of votes) if (v > topN) { top = l; topN = v; }
        const pl = top >= 0 ? planes[top] : null;
        if (!pl || topN < 3) continue;
        const { x, y } = cellXY(g, i, j);
        if (Math.abs(g.z[m] - (pl.a * x + pl.b * y + pl.c)) <= 0.4) joins.set(m, top);
      }
    }
    if (!joins.size) break;
    for (const [m, id] of joins) label[m] = id;
  }
  // 4. Narrow slopes: the two sides of a front gable, a cross-gable, a wing or a gabled dormer are often under 2 m across, and Google's
  // heights are noisy enough at that size that the patch-by-patch search above breaks them into scraps too small to keep. So each
  // patch of roof still unaccounted for (2 m² or more) is fitted as a whole: one plane, or two that meet at a ridge (a "tent"), found
  // by trying many planes through three of its points and keeping the one most of it lies on. Each must be pitched (15° to 60°) and
  // not just more of a face already found; a flat box dormer or a chimney stack is neither, and stays something on the roof.
  const second = new Set<number>();
  {
    let seed = 12345;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const P = (k: number) => { const { x, y } = cellXY(g, k % n, (k - (k % n)) / n); return { x, y, z: g.z[k] }; };
    const through = (p: { x: number; y: number; z: number }, q: typeof p, r: typeof p) => {
      const ux = q.x - p.x, uy = q.y - p.y, uz = q.z - p.z, vx = r.x - p.x, vy = r.y - p.y, vz = r.z - p.z;
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      if (Math.abs(nz) < 1e-6) return null;
      const a = -nx / nz, b = -ny / nz;
      return { a, b, c: p.z - a * p.x - b * p.y };
    };
    const pitchOf = (pl: { a: number; b: number }) => (Math.atan(Math.hypot(pl.a, pl.b)) * 180) / Math.PI;
    const res = (pl: { a: number; b: number; c: number }, k: number) => { const p = P(k); return Math.abs(p.z - (pl.a * p.x + pl.b * p.y + pl.c)); };
    // Like a face already found: nearly the same tilt and on its plane.
    const known = planes.filter((x): x is { a: number; b: number; c: number } => !!x);
    const isKnown = (pl: { a: number; b: number; c: number }, cells: number[]) => known.some((o) => {
      const cosA = (pl.a * o.a + pl.b * o.b + 1) / (Math.hypot(pl.a, pl.b, 1) * Math.hypot(o.a, o.b, 1));
      if (cosA < Math.cos((8 * Math.PI) / 180)) return false;
      let off = 0;
      for (const k of cells) off += res(o, k);
      return off / Math.max(1, cells.length) < 0.15;
    });
    const fitBest = (pool: number[], tol: number) => {
      let best: { pl: { a: number; b: number; c: number }; inl: number[] } | null = null;
      for (let t = 0; t < 300 && pool.length >= 3; t++) {
        const pl = through(P(pool[Math.floor(rnd() * pool.length)]), P(pool[Math.floor(rnd() * pool.length)]), P(pool[Math.floor(rnd() * pool.length)]));
        if (!pl) continue;
        const pt = pitchOf(pl);
        if (pt < 15 || pt > 60) continue;
        const inl = pool.filter((k) => res(pl, k) <= tol);
        if (!best || inl.length > best.inl.length) best = { pl, inl };
      }
      if (!best || best.inl.length < 3) return null;
      // Refined by least squares on its own points.
      const xs: number[] = [], ys: number[] = [], zs: number[] = [];
      for (const k of best.inl) { const p = P(k); xs.push(p.x); ys.push(p.y); zs.push(p.z); }
      const pl = fitPlane(xs, ys, zs) ?? best.pl;
      return { pl, inl: pool.filter((k) => res(pl, k) <= tol) };
    };
    const free = new Uint8Array(N);
    // Unaccounted for: not a face's own cell, and not an edge cell a face grew into that sits on its plane.
    // The outermost cell of the building is left out: its heights are part roof, part ground.
    const rim = (k: number) => { const i = k % n; const j = (k - i) / n; for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) if (!ok(i + di, j + dj)) return true; return false; };
    for (let k = 0; k < N; k++) if (!core[k] && g.ok[k] && Number.isFinite(g.z[k]) && !rim(k) && !(label[k] >= 0 && planes[label[k]] && res(planes[label[k]]!, k) <= 0.1)) free[k] = 1;
    const seen = new Uint8Array(N);
    for (let s0 = 0; s0 < N; s0++) {
      if (!free[s0] || seen[s0]) continue;
      const comp = [s0];
      seen[s0] = 1;
      for (let q = 0; q < comp.length; q++) {
        const k = comp[q];
        const ki = k % n;
        const kj = (k - ki) / n;
        for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const ni = ki + di, nj = kj + dj;
          if (ni < 0 || nj < 0 || ni >= n || nj >= n) continue;
          const m = nj * n + ni;
          if (free[m] && !seen[m]) { seen[m] = 1; comp.push(m); }
        }
      }
      if (comp.length * cell * cell < 2) continue;
      // Cells of this patch already on a face's plane are that face's (its edges grew into the patch): leave them out of the fit.
      const pool = comp.filter((k) => !(label[k] >= 0 && planes[label[k]] && res(planes[label[k]]!, k) <= 0.1));
      if (pool.length * cell * cell < 1.6) continue;
      const tol = 0.1;
      // Planes one after another, each from what the ones before did not explain; one that is only more of a known face is set
      // aside. A plane is kept when its points make one solid patch of 0.8 m² or more (scattered points are noise, not a roof).
      const fits: { pl: { a: number; b: number; c: number }; cells: number[] }[] = [];
      let rest = pool;
      for (let round = 0; round < 4 && rest.length * cell * cell >= 0.8; round++) {
        const fit = fitBest(rest, tol);
        if (!fit) break;
        rest = rest.filter((k) => res(fit.pl, k) > tol);
        if (isKnown(fit.pl, fit.inl)) continue;
        // Its biggest connected piece.
        const inSet = new Set(fit.inl);
        const done = new Set<number>();
        let big: number[] = [];
        for (const s1 of fit.inl) {
          if (done.has(s1)) continue;
          const piece = [s1];
          done.add(s1);
          for (let q = 0; q < piece.length; q++) {
            const k = piece[q];
            const ki = k % n;
            const kj = (k - ki) / n;
            for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]]) {
              const m = (kj + dj) * n + ki + di;
              if (inSet.has(m) && !done.has(m)) { done.add(m); piece.push(m); }
            }
          }
          if (piece.length > big.length) big = piece;
        }
        // A roof face: still pitched after the fit, its points close to the plane, and not a sliver (70 cm across at its narrowest).
        const pt = pitchOf(fit.pl);
        let ss = 0;
        for (const k of big) ss += res(fit.pl, k) ** 2;
        const rms = Math.sqrt(ss / Math.max(1, big.length));
        let mx = 0, my = 0;
        const pts = big.map((k) => P(k));
        for (const q of pts) { mx += q.x / pts.length; my += q.y / pts.length; }
        let sxx = 0, syy = 0, sxy = 0;
        for (const q of pts) { sxx += (q.x - mx) ** 2 / pts.length; syy += (q.y - my) ** 2 / pts.length; sxy += ((q.x - mx) * (q.y - my)) / pts.length; }
        const minor = Math.sqrt(Math.max(0, (sxx + syy) / 2 - Math.sqrt(((sxx - syy) / 2) ** 2 + sxy * sxy)));
        // A uniform patch w across has a standard deviation of w / √12 across it.
        const across = minor * Math.sqrt(12);
        if (big.length * cell * cell >= 0.8 && pt >= 15 && pt <= 55 && rms <= 0.06 && across >= 0.7) fits.push({ pl: fit.pl, cells: big });
      }
      for (const fit of fits) {
        const id = regions.length;
        // Its points, and the patch's other points nearer its plane than any other found here, that lie on it.
        const others = fits.filter((f) => f !== fit);
        const mine = comp.filter((k) => res(fit.pl, k) <= 0.15 && others.every((f) => res(fit.pl, k) <= res(f.pl, k)) && !(label[k] >= 0 && planes[label[k]] && res(planes[label[k]]!, k) < res(fit.pl, k)));
        if (mine.length * cell * cell < 0.6) continue;
        regions.push(mine);
        planes.push(fit.pl);
        root.push(id);
        second.add(id);
        for (const k of mine) label[k] = id;
      }
    }
  }
  for (let id = 0; id < regions.length; id++) {
    const pl = planes[id];
    if (!pl) continue;
    const cells: number[] = [];
    for (let k = 0; k < N; k++) if (label[k] === id) cells.push(k);
    const slope = Math.hypot(pl.a, pl.b);
    const pitch = (Math.atan(slope) * 180) / Math.PI;
    if (pitch > 70 || cells.length < (second.has(id) ? Math.round(0.6 / (cell * cell)) : minCells)) continue;
    const bearing = (((Math.atan2(-pl.a, -pl.b) * 180) / Math.PI) + 360) % 360;
    faces.push({ id: faces.length, cells, plane: pl, pitch, bearing, areaM2: (cells.length * cell * cell) / Math.cos((pitch * Math.PI) / 180) });
  }
  return faces;
}

/** A wall line in plan (metres): panels keep `gap` from it, measured from the panel's nearest point. Used for party walls. */
export type WallLine = { a: { x: number; y: number }; b: { x: number; y: number }; gap: number };
export type PackOptions = { panelW: number; panelH: number; clearance: number; gap: number; walls?: WallLine[] };

type P2 = { x: number; y: number };
function ptSeg(p: P2, a: P2, b: P2): number {
  const vx = b.x - a.x;
  const vy = b.y - a.y;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * vx + (p.y - a.y) * vy) / (vx * vx + vy * vy || 1)));
  return Math.hypot(p.x - a.x - t * vx, p.y - a.y - t * vy);
}
const cross = (o: P2, a: P2, b: P2) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
function segSeg(p: P2, q: P2, a: P2, b: P2): number {
  const d1 = cross(a, b, p), d2 = cross(a, b, q), d3 = cross(p, q, a), d4 = cross(p, q, b);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return 0;
  return Math.min(ptSeg(p, a, b), ptSeg(q, a, b), ptSeg(a, p, q), ptSeg(b, p, q));
}
/** The shortest distance in plan from a panel (its four corners, in order) to a wall line; 0 when the wall crosses it. */
export function panelToWall(corners: P2[], w: { a: P2; b: P2 }): number {
  let d = Infinity;
  for (let k = 0; k < 4; k++) d = Math.min(d, segSeg(corners[k], corners[(k + 1) % 4], w.a, w.b));
  return d;
}
export type Placed = { x: number; y: number; o: 'p' | 'l'; az: number; pt: number; flux: number; face: number; /** Across the face (along the eaves) and down it, in metres, for ordering. */ u: number; v: number };

const SAMPLE = 6;
/** Starting positions tried for the grid of panels on each face, in each direction. */
const OFFSETS = 8;

/**
 * The most panels in rows that need not line up: each row is placed at its own height up the slope, upright or on its side, and
 * along it every panel goes where it first fits, so a row breaks round a rooflight or a chimney and the panels beside it sit as a
 * block of their own, apart from the row below, rather than lining up with the rest of the face and losing a column. The rows are
 * then chosen (weighted interval scheduling up the slope) so the face holds the most panels.
 */
function freeRows(
  tryPanel: (u0: number, v0: number, o: 'p' | 'l') => Placed | null,
  dims: (o: 'p' | 'l') => { across: number; along: number },
  r: { umin: number; umax: number; vmin: number; vmax: number; cv: number; gap: number; step: number; orients: ('p' | 'l')[] }
): Placed[] {
  type Row = { v0: number; end: number; panels: Placed[]; sun: number };
  const rows: Row[] = [];
  for (const o of r.orients) {
    const { across, along } = dims(o);
    for (let v0 = r.vmin; v0 + along + r.cv <= r.vmax + 1e-9; v0 += r.step) {
      const panels: Placed[] = [];
      for (let u0 = r.umin; u0 + across <= r.umax + 1e-9; ) {
        const p = tryPanel(u0, v0, o);
        if (p) { panels.push(p); u0 += across + r.gap; } else u0 += r.step;
      }
      if (panels.length) rows.push({ v0, end: v0 + along + r.gap, panels, sun: panels.reduce((s, p) => s + p.flux, 0) });
    }
  }
  if (!rows.length) return [];
  rows.sort((p, q) => p.end - q.end);
  // best[k]: the most panels (then sun) from the first k rows; each row may follow only rows that end at or before it starts.
  const best: { n: number; sun: number; take: number; prev: number }[] = [{ n: 0, sun: 0, take: -1, prev: -1 }];
  for (let k = 0; k < rows.length; k++) {
    const row = rows[k];
    let lo = 0, hi = k; // rows[0..lo) end at or before row.v0
    while (lo < hi) { const m = (lo + hi) >> 1; if (rows[m].end <= row.v0 + 1e-9) lo = m + 1; else hi = m; }
    const withIt = { n: best[lo].n + row.panels.length, sun: best[lo].sun + row.sun, take: k, prev: lo };
    const without = best[k];
    best.push(withIt.n > without.n || (withIt.n === without.n && withIt.sun > without.sun) ? withIt : { ...without, take: -1, prev: k });
  }
  const out: Placed[] = [];
  for (let k = rows.length; k > 0; ) {
    const b = best[k];
    if (b.take >= 0) out.push(...rows[b.take].panels);
    k = b.prev;
  }
  return out;
}

/**
 * Panels on every face that looks towards the sun, in rows lined up with the eaves. Each face is tried with panels upright and
 * on their side and at a few starting offsets; then with rows that need not line up (freeRows), which wins when it fits more. Returned face by face, the sunniest
 * faces and panels first.
 */
export function packFaces(g: Grid, faces: Face[], opt: PackOptions): Placed[] {
  const { n, cell } = g;
  const usable = faces.filter((f) => usableAspect(f.bearing, f.pitch) && f.pitch >= 3 && f.pitch <= 65);
  const label = new Int32Array(n * n).fill(-1);
  for (const f of faces) for (const k of f.cells) label[k] = f.id;
  const fluxes: number[] = [];
  for (const f of usable) for (const k of f.cells) if (Number.isFinite(g.flux[k]) && g.flux[k] > 0) fluxes.push(g.flux[k]);
  fluxes.sort((a, b) => a - b);
  const p90 = fluxes.length ? fluxes[Math.floor(fluxes.length * 0.9)] : 0;
  const minFlux = p90 * 0.7;
  const perFace: { placed: Placed[]; sun: number }[] = [];
  for (const f of usable) {
    const b = (f.bearing * Math.PI) / 180;
    const d = { x: Math.sin(b), y: Math.cos(b) };
    const a = { x: Math.cos(b), y: -Math.sin(b) };
    const cosP = Math.cos((f.pitch * Math.PI) / 180);
    let umin = Infinity, umax = -Infinity, vmin = Infinity, vmax = -Infinity;
    for (const c of f.cells) {
      const { x, y } = cellXY(g, c % n, (c - (c % n)) / n);
      const u = x * a.x + y * a.y;
      const v = x * d.x + y * d.y;
      umin = Math.min(umin, u); umax = Math.max(umax, u); vmin = Math.min(vmin, v); vmax = Math.max(vmax, v);
    }
    // One panel with its top-left corner (across, down the slope) at (u0, v0): it and its clearance all round (measured on the roof,
    // so less in plan up the slope) must lie on this face, clear of party walls, and in enough sun. Null when it does not fit.
    const cu = opt.clearance;
    const cv = opt.clearance * cosP;
    const dims = (o: 'p' | 'l') => ({ across: o === 'p' ? opt.panelW : opt.panelH, along: (o === 'p' ? opt.panelH : opt.panelW) * cosP });
    const tryPanel = (u0: number, v0: number, o: 'p' | 'l'): Placed | null => {
      const { across, along } = dims(o);
      const nu = Math.ceil((across + 2 * cu) / (cell / 2)) + 1;
      const nv = Math.ceil((along + 2 * cv) / (cell / 2)) + 1;
      for (let p = 0; p < nu; p++) for (let q = 0; q < nv; q++) {
        const u = u0 - cu + ((across + 2 * cu) * p) / (nu - 1);
        const v = v0 - cv + ((along + 2 * cv) * q) / (nv - 1);
        const { i, j } = xyCell(g, u * a.x + v * d.x, u * a.y + v * d.y);
        if (i < 0 || j < 0 || i >= n || j >= n || label[j * n + i] !== f.id) return null;
      }
      if (opt.walls?.length) {
        const at = (u: number, v: number) => ({ x: u * a.x + v * d.x, y: u * a.y + v * d.y });
        const corners = [at(u0, v0), at(u0 + across, v0), at(u0 + across, v0 + along), at(u0, v0 + along)];
        if (opt.walls.some((w) => panelToWall(corners, w) < w.gap)) return null;
      }
      let fs = 0;
      let fc = 0;
      for (let p = 0; p < SAMPLE; p++) for (let q = 0; q < SAMPLE; q++) {
        const u = u0 + ((p + 0.5) / SAMPLE) * across;
        const v = v0 + ((q + 0.5) / SAMPLE) * along;
        const { i, j } = xyCell(g, u * a.x + v * d.x, u * a.y + v * d.y);
        const fl = g.flux[j * n + i];
        if (Number.isFinite(fl)) { fs += fl; fc++; }
      }
      const flux = fc ? fs / fc : 0;
      if (flux < minFlux) return null;
      const uc = u0 + across / 2;
      const vc = v0 + along / 2;
      return { x: uc * a.x + vc * d.x, y: uc * a.y + vc * d.y, o, az: f.bearing, pt: f.pitch, flux, face: f.id, u: uc, v: vc };
    };
    const sunOf = (ps: Placed[]) => ps.reduce((s2, p) => s2 + p.flux, 0);

    // 1. One grid over the whole face: panels upright or on their side, at a few starting offsets. The tidiest layout.
    let best: Placed[] = [];
    let bestSun = 0;
    for (const o of ['p', 'l'] as const) {
      const { across, along } = dims(o);
      const stepU = across + opt.gap;
      const stepV = along + opt.gap;
      for (let su = 0; su < OFFSETS; su++) for (let sv = 0; sv < OFFSETS; sv++) {
        const placed: Placed[] = [];
        for (let u0 = umin - cell / 2 + cu + (su * stepU) / OFFSETS; u0 + across + cu <= umax + cell / 2; u0 += stepU) {
          for (let v0 = vmin - cell / 2 + cv + (sv * stepV) / OFFSETS; v0 + along + cv <= vmax + cell / 2; v0 += stepV) {
            const pl = tryPanel(u0, v0, o);
            if (pl) placed.push(pl);
          }
        }
        const sun = sunOf(placed);
        if (placed.length > best.length || (placed.length === best.length && sun > bestSun)) { best = placed; bestSun = sun; }
      }
    }

    // 2. Rows that need not line up (see freeRows): used when it fits more panels than the grid.
    // Uniform first: the grid is kept unless broken rows gain at least two panels and a tenth more, and they keep the grid's one
    // way round for the panels, so a face never mixes upright and sideways panels.
    const orient = best[0]?.o;
    const free = freeRows(tryPanel, dims, { umin: umin - cell / 2 + cu, umax: umax + cell / 2, vmin: vmin - cell / 2 + cv, vmax: vmax + cell / 2, cv, gap: opt.gap, step: cell / 4, orients: orient ? [orient] : ['p', 'l'] });
    if (free.length >= best.length + Math.max(2, Math.ceil(best.length * 0.1))) { best = free; bestSun = sunOf(free); }
    if (best.length) {
      // Fewer panels than the face holds should still look tidy: the sunniest first (in 10% steps), then whole rows from the eaves up.
      const top = Math.max(...best.map((p) => p.flux)) || 1;
      const band = (p: Placed) => Math.round((p.flux / top) * 10);
      perFace.push({ placed: best.sort((p, q) => band(q) - band(p) || q.v - p.v || p.u - q.u), sun: bestSun });
    }
  }
  // The sunniest face first, in full. A smaller system that spills onto the next face starts at the end of it nearest the panels
  // already laid, so the extra ones sit beside the block and not at the far end of the roof.
  const ordered = perFace.sort((p, q) => q.sun - p.sun);
  const out: Placed[] = [];
  for (const f of ordered) {
    if (!out.length) {
      out.push(...f.placed);
      continue;
    }
    const cx = out.reduce((a, p) => a + p.x, 0) / out.length;
    const cy = out.reduce((a, p) => a + p.y, 0) / out.length;
    out.push(...[...f.placed].sort((p, q) => Math.hypot(p.x - cx, p.y - cy) - Math.hypot(q.x - cx, q.y - cy)));
  }
  return out;
}

/** The corners of the smallest convex shape round some cells, for drawing a face. */
export function hull(g: Grid, cells: number[]): { x: number; y: number }[] {
  const pts: { x: number; y: number }[] = [];
  for (const c of cells) {
    const { x, y } = cellXY(g, c % g.n, (c - (c % g.n)) / g.n);
    const h = g.cell / 2;
    pts.push({ x: x - h, y: y - h }, { x: x + h, y: y - h }, { x: x + h, y: y + h }, { x: x - h, y: y + h });
  }
  pts.sort((p, q) => p.x - q.x || p.y - q.y);
  const cross = (o: { x: number; y: number }, a: { x: number; y: number }, b: { x: number; y: number }) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lower: { x: number; y: number }[] = [];
  for (const p of pts) { while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop(); lower.push(p); }
  const upper: { x: number; y: number }[] = [];
  for (const p of [...pts].reverse()) { while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop(); upper.push(p); }
  return [...lower.slice(0, -1), ...upper.slice(0, -1)];
}
