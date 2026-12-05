/**
 * Reading the golden files made by golden/make_golden.py (np-* and linalg-*) and comparing the kit's answers with
 * numpy's: exact for whole numbers and for answers marked exact, within 1e-9 relative plus 1e-12 absolute otherwise.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { expect } from 'vitest';

export type Enc =
  | { t: 'f' | 'x' | 'i'; s: number[]; v: (number | string)[] }
  | { t: 'tuple'; v: Enc[] }
  | { t: 'err'; msg: string };

export type Case = { fn: string; in: Record<string, string>; opt: Record<string, unknown>; out: Enc; label?: string };
export type GoldenFile = { numpy: string; data: Record<string, Enc>; cases: Case[] };

export function loadGolden(name: string): GoldenFile {
  return JSON.parse(readFileSync(path.join(__dirname, 'golden', `${name}.json`), 'utf8')) as GoldenFile;
}

const toNum = (v: number | string): number => (v === 'nan' ? NaN : v === 'inf' ? Infinity : v === '-inf' ? -Infinity : (v as number));

/** A decoded input: a number for shape [], a Float64Array (or Int32Array) for a vector, a 2D or 3D array otherwise. */
export type Val =
  | number
  | Float64Array
  | Int32Array
  | { h: number; w: number; d: Float64Array | Int32Array }
  | { shape: [number, number, number]; d: Float64Array | Int32Array };

export function decode(e: Enc): Val {
  if (e.t === 'tuple' || e.t === 'err') throw new Error('decode: not an array');
  const nums = e.v.map(toNum);
  if (e.s.length === 0) return nums[0];
  const isInt = e.t === 'i';
  const d = isInt ? Int32Array.from(nums) : Float64Array.from(nums);
  if (e.s.length === 1) return d;
  if (e.s.length === 2) return { h: e.s[0], w: e.s[1], d };
  if (e.s.length === 3) return { shape: [e.s[0], e.s[1], e.s[2]], d };
  throw new Error(`decode: shape ${e.s.join('x')} not handled`);
}

/** Inputs of a case, decoded. */
export function inputs(file: GoldenFile, c: Case): Record<string, Val> {
  const out: Record<string, Val> = {};
  for (const [k, id] of Object.entries(c.in)) out[k] = decode(file.data[id]);
  return out;
}

export type Got =
  | number
  | boolean
  | ArrayLike<number>
  | { h: number; w: number; d: ArrayLike<number> }
  | { shape: number[]; d: ArrayLike<number> }
  | Got[];

function flatten(g: Got): { s: number[]; v: number[] } {
  if (typeof g === 'number') return { s: [], v: [g] };
  if (typeof g === 'boolean') return { s: [], v: [g ? 1 : 0] };
  if (typeof g === 'object' && g !== null && 'shape' in g && 'd' in g) {
    const x = g as { shape: number[]; d: ArrayLike<number> };
    return { s: [...x.shape], v: Array.from(x.d) };
  }
  if (typeof g === 'object' && g !== null && 'h' in g && 'w' in g && 'd' in g) {
    const x = g as { h: number; w: number; d: ArrayLike<number> };
    return { s: [x.h, x.w], v: Array.from(x.d) };
  }
  return { s: [(g as ArrayLike<number>).length], v: Array.from(g as ArrayLike<number>) };
}

/** Compare the kit's answer with numpy's; where says which case failed. */
export function compare(got: Got, exp: Enc, where: string): void {
  if (exp.t === 'err') throw new Error(`${where}: numpy raised ${exp.msg} but the kit answered`);
  if (exp.t === 'tuple') {
    expect(Array.isArray(got), `${where}: expected a tuple`).toBe(true);
    const g = got as Got[];
    expect(g.length, `${where}: tuple length`).toBe(exp.v.length);
    exp.v.forEach((e, k) => compare(g[k], e, `${where}[${k}]`));
    return;
  }
  const { s, v } = flatten(got);
  // numpy may give shape [n] where the kit gives one number for a 0-d answer, and the reverse; compare sizes.
  const es = exp.s;
  if (es.length === 0 && s.length === 1 && s[0] === 1) {
    /* one value either way */
  } else {
    expect(s, `${where}: shape`).toEqual(es);
  }
  const ev = exp.v.map(toNum);
  expect(v.length, `${where}: size`).toBe(ev.length);
  for (let i = 0; i < ev.length; i++) {
    const a = v[i];
    const b = ev[i];
    if (Number.isNaN(b)) {
      if (!Number.isNaN(a)) throw new Error(`${where}: at ${i} got ${a}, numpy NaN`);
      continue;
    }
    if (exp.t === 'i' || exp.t === 'x' || !Number.isFinite(b)) {
      if (a !== b) throw new Error(`${where}: at ${i} got ${a}, numpy ${b} (exact)`);
      continue;
    }
    if (!(Math.abs(a - b) <= 1e-9 * Math.abs(b) + 1e-12)) throw new Error(`${where}: at ${i} got ${a}, numpy ${b}`);
  }
}

/** Run a golden file: each case through its adapter; numpy errors must be kit errors. Returns the number of cases. */
export type Adapter = (x: Record<string, Val>, opt: Record<string, unknown>, c: Case) => Got;

/** Turn a kit-style answer into the encoded form (used to rework numpy's answer, e.g. to fix vector signs). */
export function encode(g: Got, exact = false): Enc {
  if (Array.isArray(g) && g.length > 0 && typeof g[0] !== 'number') return { t: 'tuple', v: (g as Got[]).map((e) => encode(e, exact)) };
  const { s, v } = flatten(g);
  return { t: exact ? 'x' : 'f', s, v };
}

/**
 * Run a golden file: each case through its adapter; numpy errors must be kit errors. rework, where given for a
 * function, turns numpy's answer into the form the adapter returns. Returns the number of cases.
 */
export function runGolden(
  name: string,
  adapters: Record<string, Adapter>,
  rework: Record<string, (exp: Enc, x: Record<string, Val>, c: Case) => Enc> = {},
): number {
  const file = loadGolden(name);
  const failures: string[] = [];
  for (const [n, c] of file.cases.entries()) {
    const where = `${name} #${n} ${c.fn}${c.label ? ` (${c.label})` : ''} ${JSON.stringify(c.opt)}`;
    const ad = adapters[c.fn];
    if (!ad) {
      failures.push(`${where}: no adapter`);
      continue;
    }
    try {
      const x = inputs(file, c);
      if (c.out.t === 'err') {
        let threw = false;
        try {
          ad(x, c.opt, c);
        } catch {
          threw = true;
        }
        if (!threw) failures.push(`${where}: numpy raised ${c.out.msg}, the kit did not throw`);
        continue;
      }
      const exp = rework[c.fn] ? rework[c.fn](c.out, x, c) : c.out;
      compare(ad(x, c.opt, c), exp, where);
    } catch (e) {
      failures.push((e as Error).message.split('\n')[0]);
    }
  }
  expect(failures, failures.slice(0, 40).join('\n')).toEqual([]);
  return file.cases.length;
}
