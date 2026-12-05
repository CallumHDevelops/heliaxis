/** A 2D array stored row by row: the value at (row j, column i) is d[j * w + i]. Rows are numpy's axis 0, columns axis 1. */
export type Grid = { h: number; w: number; d: Float64Array };
/** A 2D array of 0 and 1 (numpy bool). */
export type Mask = { h: number; w: number; d: Uint8Array };
/** A 2D array of whole numbers (numpy int32): labels, counts, indexes. 0 is background for labels. */
export type Labels = { h: number; w: number; d: Int32Array };
export const grid = (h: number, w: number, fill = 0): Grid => ({ h, w, d: new Float64Array(h * w).fill(fill) });
export const mask = (h: number, w: number, fill = 0): Mask => ({ h, w, d: new Uint8Array(h * w).fill(fill) });
export const labels = (h: number, w: number): Labels => ({ h, w, d: new Int32Array(h * w) });
/** numpy's a.astype(np.float32), kept in a Grid: every value rounded to the nearest float32 (Math.fround). */
export const asFloat32 = (g: { h: number; w: number; d: ArrayLike<number> }): Grid => {
  const d = new Float64Array(g.d.length);
  for (let k = 0; k < d.length; k++) d[k] = Math.fround(g.d[k]);
  return { h: g.h, w: g.w, d };
};
