import { describe, expect, it } from 'vitest';
import { outlineOf, ringArea, simplifyRing, traceRings } from '@/lib/estimator/outline';

const N = 40;
const CELL = 0.2;
const cellsWhere = (f: (i: number, j: number) => boolean) => {
  const out: number[] = [];
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) if (f(i, j)) out.push(j * N + i);
  return out;
};

describe('roof outlines from cells', () => {
  it('a square of cells gives one ring with the right area', () => {
    const cells = cellsWhere((i, j) => i >= 10 && i < 20 && j >= 5 && j < 15);
    const on = new Uint8Array(N * N);
    cells.forEach((k) => (on[k] = 1));
    const rings = traceRings(on, N);
    expect(rings).toHaveLength(1);
    const o = outlineOf(cells, N, CELL)!;
    expect(o.holes).toHaveLength(0);
    expect(ringArea(o.outer)).toBeCloseTo(10 * 10 * CELL * CELL, 5);
    expect(o.outer).toHaveLength(4);
  });
  it('keeps a hole (a chimney) as its own ring, and drops a tiny one', () => {
    const chimney = (i: number, j: number) => i >= 14 && i < 19 && j >= 8 && j < 13; // 1 m × 1 m
    const speck = (i: number, j: number) => i === 25 && j === 20; // 0.04 m²
    const cells = cellsWhere((i, j) => i >= 5 && i < 35 && j >= 5 && j < 30 && !chimney(i, j) && !speck(i, j));
    const o = outlineOf(cells, N, CELL)!;
    expect(o.holes).toHaveLength(1);
    expect(-ringArea(o.holes[0])).toBeCloseTo(1, 5);
    expect(ringArea(o.outer)).toBeCloseTo(30 * 25 * CELL * CELL, 5);
  });
  it('an L-shaped plane stays L-shaped (six corners), not a convex hull', () => {
    const cells = cellsWhere((i, j) => (i >= 5 && i < 30 && j >= 5 && j < 12) || (i >= 5 && i < 12 && j >= 5 && j < 30));
    const o = outlineOf(cells, N, CELL)!;
    expect(o.outer).toHaveLength(6);
    const expected = (25 * 7 + 7 * 18) * CELL * CELL;
    expect(ringArea(o.outer)).toBeCloseTo(expected, 5);
  });
  it('straightens a ragged sloping edge to a few points', () => {
    // A triangle (hip end) drawn in cells: its sloping sides are staircases.
    const cells = cellsWhere((i, j) => j >= 5 && j < 30 && i >= 5 + (j - 5) / 2 && i < 35 - (j - 5) / 2);
    const o = outlineOf(cells, N, CELL, { tol: 0.25 })!;
    expect(o.outer.length).toBeLessThanOrEqual(6);
  });
  it('simplify keeps a plain square as it is', () => {
    const sq = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }];
    expect(simplifyRing(sq, 0.1)).toEqual(sq);
  });
});
