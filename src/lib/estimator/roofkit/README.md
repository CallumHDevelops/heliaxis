# roofkit: numpy and scipy.ndimage in TypeScript

The roof method behind the solar estimator is worked out in Python (numpy and `scipy.ndimage`), and the
website has no Python. This kit holds TypeScript functions that give the same answers as the numpy and scipy
functions the roof candidates call, so that turning a line of Python into TypeScript is mechanical: find the
kit function with the same name, pass the same arguments, get the same numbers.

Every function is checked against the real numpy 2.5.3 and scipy 1.18.1 by golden files made on this machine
(`tests/roofkit/golden/`), read by the tests in `tests/roofkit/`.

| File | What is in it |
| --- | --- |
| `grid.ts` | The shared array types: `Grid` (float64), `Mask` (0/1), `Labels` (int32), all stored row by row; `grid(h, w, fill)`, `mask(h, w, fill)`, `labels(h, w)` to make them (`np.full`, `np.zeros`); and `asFloat32` (numpy's `.astype(np.float32)`) |
| `np.ts` | numpy statistics, sorting, counting, element-by-element and array-making functions |
| `linalg.ts` | `numpy.linalg`: lstsq, solve, inv, det, eigh, svd, norm, and a plane fit built on lstsq |
| `ndimage.ts` | `scipy.ndimage`: filters, morphology, labelling, measurements, distance transform |

## Arrays

A 2D array is `{ h, w, d }` with the value at row `j`, column `i` in `d[j * w + i]`. Rows are numpy's axis 0
and columns axis 1. A 1D array is a plain `number[]` or any typed array. A 3D array (numpy's stack of grids,
`np.array([g1, g2, ...])`) is `{ shape: [n0, n1, n2], d }` in C order, or simply a list of `Grid`s; the statistics,
`argmin`/`argmax`, quantiles and the reductions below take it with `axis` 0, 1, 2 or a tuple.

- A 2D input with no axis is read flattened in row order, as numpy does with `axis=None`.
- Answers that are arrays come back as `Float64Array` (or `Int32Array` for indexes and counts); 2D answers as a
  `Grid`, `Mask` or `Labels`.

## Naming rule

- numpy and scipy names in camel case: `binary_dilation` → `binaryDilation`, `nan_to_num` → `nanToNum`,
  `distance_transform_edt` → `distanceTransformEdt`. The few exceptions are in the table (`var` is a reserved word,
  so it is `variance`).
- Arguments numpy or scipy take by position come by position, in the same order. Everything else goes in an
  options object with the Python keyword's name in camel case: `{ axis, ddof, structure, iterations, mode, cval,
  size, footprint, origin, truncate, sampling, returnIndex, returnCounts, constantValues, ... }`.
  So `np.median(z, axis=0)` is `median(z, { axis: 0 })` and `np.percentile(r, [1, 99])` is
  `percentile(r, [1, 99])`.
- Where numpy returns a tuple the kit returns an array in the same order (`meshgrid`, `nonzero`, `gradient`,
  `ndimage.label`), except where named fields read better: `unique` returns `{ values, index, inverse, counts }`,
  `histogram` `{ hist, binEdges }`, `lstsq` `{ x, residuals, rank, s }`, `eigh` `{ eigenvalues, eigenvectors }`
  and `svd` `{ U, S, Vh }` (numpy's own result field names).

## numpy and scipy names against kit names

### numpy (`np.ts`)

| numpy | kit | Notes |
| --- | --- | --- |
| `np.sum`, `np.nansum` | `sum`, `nansum` | numpy's pairwise order: the same bits |
| `np.mean`, `np.nanmean` | `mean`, `nanmean` | |
| `np.var`, `np.std` | `variance`, `std` | `{ axis, ddof }` |
| `np.median`, `np.nanmedian` | `median`, `nanmedian` | |
| `np.percentile`, `np.nanpercentile` | `percentile`, `nanpercentile` | q a number or a list; method linear |
| `np.quantile`, `np.nanquantile` | `quantile`, `nanquantile` | |
| `np.min`/`amin`, `np.max`/`amax` | `min`, `max` | |
| `np.nanmin`, `np.nanmax`, `np.ptp` | `nanmin`, `nanmax`, `ptp` | |
| `np.argmin`, `np.argmax` | `argmin`, `argmax` | first on ties; the first NaN wins |
| `np.nanargmin`, `np.nanargmax` | `nanargmin`, `nanargmax` | |
| `np.cumsum`, `np.diff` | `cumsum`, `diff` | |
| `np.sort`, `np.argsort` | `sort`, `argsort` | always stable; 2D sorts each row unless `{ axis: 0 }` or `{ axis: null }` |
| `np.unique` | `unique` | `{ returnIndex, returnInverse, returnCounts }` |
| `np.searchsorted` | `searchsorted` | side `'left'` or `'right'` |
| `np.bincount` | `bincount` | `{ weights, minlength }` |
| `np.histogram` | `histogram` | `{ bins, range, weights, density }` |
| `np.interp` | `interp` | `{ left, right }` |
| `np.clip` | `clip` | either bound may be `null` |
| `np.round` / `np.around` | `round` (and `rint` for one number) | half to even, with decimals |
| `np.sign`, `np.hypot` | `sign`, `hypot` | |
| `np.isin` | `isin` | |
| `np.nan_to_num` | `nanToNum` | `{ nan, posinf, neginf }` |
| `np.where(c, x, y)` | `where` | three-argument form |
| `np.nonzero`, `np.where(c)` | `nonzero` | `[rows, cols]` in row order |
| `np.flatnonzero` | `flatnonzero` | |
| `np.linspace`, `np.arange` | `linspace`, `arange` | numpy's own arithmetic, so the same bits |
| `np.meshgrid`, `np.indices` | `meshgrid`, `indices` | `meshgrid` with numpy's default `indexing='xy'` |
| `np.roll` | `roll` | `{ axis }`; no axis rolls the flattened array |
| `np.pad` | `pad` | modes constant, edge, reflect, symmetric, wrap |
| `np.convolve` | `convolve` | full, same, valid |
| `np.gradient` | `gradient` | spacing a number or coordinates; edge_order 1 |
| `np.polyfit`, `np.polyval` | `polyfit`, `polyval` | `{ w }` |
| `np.cov` | `cov` | `{ ddof }` |
| `np.abs`, `np.sqrt`, `np.floor`, `np.ceil`, `np.exp`, `np.log` | `abs`, `sqrt`, `floor`, `ceil`, `exp`, `log` | a number, a list or a `Grid` |
| `np.sin`, `np.cos`, `np.tan`, `np.arcsin`, `np.arccos`, `np.arctan`, `np.arctan2` | same names | |
| `np.degrees`, `np.radians` | `degrees`, `radians` | |
| `np.maximum`, `np.minimum`, `np.fmax`, `np.fmin` | same names | NaN spreads in maximum/minimum, is skipped by fmax/fmin |
| `np.isfinite`, `np.isnan`, `np.isinf` | same names | give a mask |
| `np.logical_not`, `np.logical_and`, `np.logical_or` | `logicalNot`, `logicalAnd`, `logicalOr` | |
| `np.maximum.reduce`, `np.minimum.reduce`, `np.fmax.reduce`, `np.fmin.reduce` | `maximumReduce`, `minimumReduce`, `fmaxReduce`, `fminReduce` | also `np.min([g1, g2], axis=0)` on a list of grids |
| `np.maximum.accumulate`, `np.minimum.accumulate` | `maximumAccumulate`, `minimumAccumulate` | `{ axis }` |
| `np.add.at`, `np.minimum.at`, `np.maximum.at` | `addAt`, `minimumAt`, `maximumAt` | change the array in place, as numpy does |
| `np.stack`, `np.concatenate` | `stack`, `concatenate` | `{ axis }` |
| `np.repeat`, `np.delete`, `np.ix_` | `repeat`, `deleteIndex`, `ix` | `delete` is a reserved word |
| `a.reshape(h//k, k, w//k, k)` then a reduction over `axis=(1, 3)` | `blocks`, `blockReduce` | `blockReduce(a, k, 'mean')` etc.; numpy's adding order, so the same bits |
| (numpy's internal pairwise sum) | `pairwiseSum` | |
| (none) | `is2D`, `is3D` | tell a 2D `{ h, w, d }` or a 3D `{ shape, d }` input from a 1D one |

### numpy.linalg (`linalg.ts`)

| numpy | kit | Notes |
| --- | --- | --- |
| `np.linalg.lstsq(a, b, rcond=None)` | `lstsq(a, b, rcond?)` | b one column or a Grid of several |
| `np.linalg.solve`, `np.linalg.inv`, `np.linalg.det` | `solve`, `inv`, `det` | |
| `np.linalg.eigh` | `eigh(a, UPLO?)` | ascending values; vectors' signs by the kit's rule |
| `np.linalg.svd(a, full_matrices=False)` | `svd` | thin only |
| `np.linalg.norm` | `norm(x, ord?, axis?)` | |
| `np.eye`, `a.T`, `a @ b` | `eye`, `transpose`, `matmul` | |
| `np.array(rows)`, `np.stack(cols, 1)` | `fromRows`, `columnStack` | `columnStack` also stands for `np.c_[...]` and `np.vstack(...).T` |
| `lstsq(stack([x, y, ones], 1) * w[:, None], z * w)[0]` | `fitPlane(x, y, z, { weights })` | a plain composition of lstsq |
| (none) | `fixSigns` | the kit's sign rule for eigenvectors and singular vectors |
| (C's `fma`) | `fma(a, b, c)` | a fused multiply-add rounded once, as OpenBLAS's LU uses; falls back to two roundings outside about 1e-290 to 1e300 |

### scipy.ndimage (`ndimage.ts`)

| scipy.ndimage | kit |
| --- | --- |
| `generate_binary_structure`, `iterate_structure` | `generateBinaryStructure`, `iterateStructure` |
| `correlate1d`, `convolve1d`, `correlate`, `convolve` | `correlate1d`, `convolve1d`, `correlate`, `convolve` |
| `uniform_filter1d`, `uniform_filter` | `uniformFilter1d`, `uniformFilter` |
| `minimum_filter1d`, `maximum_filter1d` | `minimumFilter1d`, `maximumFilter1d` |
| `minimum_filter`, `maximum_filter` | `minimumFilter`, `maximumFilter` |
| `gaussian_filter1d`, `gaussian_filter` (and the kernel) | `gaussianFilter1d`, `gaussianFilter`, `gaussianKernel1d` |
| `rank_filter`, `median_filter`, `percentile_filter` | `rankFilter`, `medianFilter`, `percentileFilter` |
| `grey_erosion`, `grey_dilation` | `greyErosion`, `greyDilation` |
| `sobel`, `prewitt`, `laplace` | `sobel`, `prewitt`, `laplace` |
| `shift` | `shift` (order 0 only) |
| `binary_erosion`, `binary_dilation` | `binaryErosion`, `binaryDilation` |
| `binary_opening`, `binary_closing` | `binaryOpening`, `binaryClosing` |
| `binary_propagation`, `binary_fill_holes` | `binaryPropagation`, `binaryFillHoles` |
| `label`, `find_objects` | `label`, `findObjects` |
| `sum` / `sum_labels`, `mean`, `minimum`, `maximum`, `median` | `sum` / `sumLabels`, `mean`, `minimum`, `maximum`, `median` |
| `center_of_mass` | `centerOfMass` |
| `distance_transform_edt` | `distanceTransformEdt` |
| (numpy's internal pairwise sum, used by the measurements) | `pairwiseSum` (the same as `np.ts`'s) |

Exported types: `Grid`, `Mask`, `Labels` (`grid.ts`); `NumArr`, `Arr2D`, `Arr3D`, `Grid3`, `Axis`, `Axis3`, `Reduction`,
`VarFn`, `IndexReduction`, `QuantileFn`, `UniqueResult`, `ElementFn`, `PadMode`, `PredicateFn`, `BinaryFn`,
`BinaryPredicateFn`, `ListFold`, `BlockOp` (`np.ts`); `LstsqResult` (`linalg.ts`); `Mode`, `PerAxis`, `Num2D`, `Slice`,
`OutputType`, `BinaryOpts` (`ndimage.ts`).

`np.ts` and `ndimage.ts` both export `sum`, `mean`, `median`, `minimum`, `maximum` and `convolve`, as numpy and scipy
both have them (and both export the same `pairwiseSum`):
import the modules under their Python names (`import * as np from './np'`, `import * as ndi from './ndimage'`)
and the Python line reads the same.

## Known differences

Things the kit does not copy, on purpose or because it cannot. Everything else is checked against numpy or scipy
in the golden files, exactly for masks, labels, counts and indexes, and within 1e-9 relative plus 1e-12 absolute
for floats (most numpy statistics are checked to the last bit).

Common to both parts:

- **Float64 throughout.** numpy and scipy keep float32 inputs in float32 and give float32 results; the kit
  computes and returns float64, so float32 rounding is not copied. A candidate that uses float32 will differ in the
  digits float32 drops. The exception is the image filters, which copy scipy's float32 results with
  `{ output: 'float32' }` (see scipy.ndimage below), because the F2 candidate's roughness and vegetation masks
  depend on float32 rounding.
- **3D only where listed.** Inputs are 1D or 2D, except the 3D stacks taken by the statistics, quantiles,
  reductions and block helpers in `np.ts`. Nothing takes 4D or more.
- **Errors and warnings.** Where numpy or scipy raise, the kit throws (the test files check that it does). Where
  they only warn (the mean of an empty array, the median of an all-NaN slice) the kit is silent and returns the
  same NaN.

numpy (`np.ts`):

- **Sorting.** `argsort` is always stable. numpy's default (`kind='quicksort'`) does not promise any order for equal
  values, so Python that leans on the default may order ties differently. `sort` cannot differ (equal values look
  the same). NaN goes last, as in numpy.
- **Order of adding.** `sum`, `nansum`, `mean`, `nanmean`, `var`, `std` follow numpy's pairwise summation (and the
  row-after-row order of `axis=0`) and match to the last bit. `convolve`, `cov`, weighted `histogram`, `matmul` and
  `norm` use plain running sums where numpy uses BLAS or another order: they agree to rounding, not bit for bit.
- **`hypot` and the transcendental ufuncs** (`exp`, `log`, `sin`, `cos`, `tan`, the arc functions, `arctan2`)
  use JavaScript's `Math`, which can differ from numpy's C library in the last bit.
- **Signed zero.** Where a minimum, maximum, sort, `unique` or percentile meets both 0 and -0, the zero returned
  can carry the other sign. They compare equal.
- **`unique`** returns an object, not a tuple, and `inverse` is flat (numpy 2 gives it the input's shape).
- **`histogram`** counts come back as a `Float64Array` (numpy gives int64 without weights); `bincount` counts as
  an `Int32Array` (numpy int64).
- **`nanpercentile`, `nanquantile` of an empty input**: numpy gives a single NaN whatever q is; the kit gives one
  NaN per q.
- **Not covered**: `percentile` methods other than linear and weighted quantiles; `pad` modes other than constant,
  edge, reflect, symmetric and wrap (and `reflect_type='odd'`); `gradient` with `edge_order=2` or an `axis`
  argument; `interp` with `period`; `round` on complex numbers.
- **`round`** is numpy's, not Python's: `np.round(2.675, 2)` is 2.68 (2.675 × 100 rounds to 267.5), while Python's
  `round(2.675, 2)` is 2.67. Translate Python's `round()` on a single number with care.

numpy.linalg (`linalg.ts`):

- **Last bits.** numpy calls LAPACK; the kit uses Householder QR and one-sided Jacobi SVD (lstsq, svd) and cyclic
  Jacobi (eigh). The answers agree within 1e-9 relative on ordinary input, but not to the last bit. A plane fitted
  to raw British National Grid coordinates (condition number about 1e11) can be 1 to 2e-9 relative from numpy,
  which is less than numpy's own distance from the exact answer: subtract a local origin first, as the roof
  candidates do.
- **LU (`solve`, `inv`, `det`)** copies OpenBLAS's `getrf`/`getrs` order of operations (left-looking LU, fused
  multiply-adds, multiplying by 1/pivot), and gives the same bits up to 5 by 5. From 6 by 6 the blocking may
  differ, so a matrix that is singular in exact arithmetic can be refused by one side and solved by the other.
- **Very ill-conditioned least squares.** Where the condition number is above about 1e8, numpy's own answer can
  be more than 1e-9 from the exact least-squares answer. There the test works out the exact answer in rational
  arithmetic and requires the kit to be at least as close to it as numpy is (on the nearly collinear test case the
  kit is about five times closer). The rank decision (rcond) and the minimum-norm answer for short rank are the
  same as numpy's.
- **Signs of eigenvectors and singular vectors** are not fixed by the maths, and LAPACK's choice cannot be copied.
  The kit makes the entry largest in size positive in each eigenvector and each column of U (flipping the row of
  Vh with it); `fixSigns` applies the same rule to numpy's output for comparison. Where eigenvalues or singular
  values repeat, the vectors are one valid basis, not necessarily numpy's: compare the reconstruction.
- **`det`** follows numpy (sign times `exp` of the sum of `log` of the pivots, 0 for an exactly singular matrix);
  `Math.log` and `Math.exp` can differ in the last bit.
- **Non-finite input.** `lstsq` and `svd` throw on NaN or infinity in `a`, as numpy does ("SVD did not converge").
- **`solve` and `inv`** throw "Singular matrix" only on an exact zero pivot, as numpy does; a nearly singular
  matrix is solved in both.

scipy.ndimage (`ndimage.ts`): the algorithms are ports of scipy 1.18's C code (the same edge extension, running
sums, sliding minimum, selection, feature transform and labelling order), so nearly every answer agrees to the
last bit and NaN travels as it does in scipy. Each function's comment says more. The differences:

- **Output type.** Filters always return a `Grid` (float64 storage); scipy returns the input's dtype (a bool or
  integer input gives a bool or truncated integer result). Convert masks and labels to a `Grid` first, as the
  Python does with `.astype(float)`. `minimum`/`maximum` by label of a bool input give 1/0 where numpy gives
  True/False.
- **float32.** For a float32 input scipy works out each pass in float64 and stores it in float32, so a separable
  filter (Gaussian, uniform, minimum/maximum by size, sobel, prewitt, laplace) is rounded to float32 after every
  axis. Every filter takes `{ output: 'float32' }` (scipy's `output=np.float32`, which a float32 input implies)
  and then gives scipy's float32 values (exactly, except that a Gaussian value could in rare cases land one
  float32 step away, see the Gaussian weights below). The kit does not see dtypes, so the translator must make
  the input float32 with `asFloat32` (from `grid.ts`), pass `{ output: 'float32' }` to each filter, and round
  every numpy step between filters with `Math.fround`, as `f2Roughness` in `tests/roofkit/ndimage.test.ts` does
  for F2's `roughness()`. numpy 2 turns a Python float mixed with a float32 array into float32
  (`np.maximum(v, 1e-6)` uses `Math.fround(1e-6)`). Without this F2's float32 roughness cannot be reproduced: on
  1 cm noise over 50 m heights it is mostly cancellation error (it reads 0 in places where float64 reads about
  0.01 m), and its vegetation masks follow it.
- **Gaussian weights** come from `Math.exp`, which can differ from numpy's `exp` in the last bit: Gaussian results
  agree to about 1e-15 relative, not bit for bit. Only `order=0` (no derivative filters).
- **Rank filters** (median, rank, percentile) on a full rectangle keep a sorted window; where a window holds both
  0 and -0 the zero returned can have the other sign. Windows holding NaN use scipy's own selection.
- **Return shapes.** `label` returns `[labels, count]`; `findObjects` returns `[rows, cols]` pairs of
  `{ start, stop }` (or null) where scipy gives slices, so `z[sl]` becomes a loop from `start` to `stop - 1`;
  `distanceTransformEdt` with `returnIndices` returns `[rowIndex, colIndex]` where scipy returns one (2, h, w)
  array, so `_, (jj, ii) = ndi.distance_transform_edt(m, return_indices=True)` reads
  `const [, [jj, ii]] = ndi.distanceTransformEdt(m, { returnIndices: true })`; `centerOfMass` returns `[row, col]`.
- **Index lists.** The measurement functions take an index list as an array or a typed array: Python's
  `ndi.sum(m, lab, range(1, k + 1))` is `ndi.sum(m, lab, np.arange(1, k + 1))`. A single number is one label.
- **`iterateStructure`** below 2 iterations returns a copy of the structure as it is (a float structure keeps
  its values, as in scipy); from 2 iterations it returns a `Mask`, as scipy returns bool.
- **`shift`** supports `order: 0` only and requires it (scipy's default is order 3). A `Mask` input is treated as
  bool (any nonzero result is 1), where scipy rounds a uint8 array (a cval of 0.4 gives 0 there, 1 here).
- **Where scipy breaks.** scipy 1.18 crashes the interpreter on `binary_dilation` with an origin outside the
  structure, and loops for ever on repeated (`iterations < 1`) morphology with a structure whose centre is off and
  that never settles; the kit throws in both cases.
- **Options** use camel case: `borderValue`, `bruteForce`, `returnIndices`, `returnDistances`, `maxLabel`. As in
  scipy, a mode per axis is accepted only by the separable filters (uniform, Gaussian, sobel, prewitt, laplace, and
  minimum/maximum by size).
- **Speed.** Most filters on 400 by 400 take a few to about 40 ms; the Gaussian with a large sigma (about 100 ms
  at sigma 20) and `medianFilter` (about 100 ms at size 5, 220 ms at size 9, close to scipy's own times) are the
  slow ones, measured on a shared, loaded machine.
- **Not covered**: `output=` as an array or a dtype other than float64 and float32, the `axes=` argument,
  derivative orders of the Gaussian, `shift` above order 0, `zoom`, `map_coordinates`, `affine_transform`, `generic_filter`, `grey_opening`/`grey_closing` and the other
  grey morphology, `binary_hit_or_miss`, `distance_transform_cdt`/`bf`, `watershed_ift`, `variance`/`extrema`/
  positions by label, the Fourier and spline filters, and the `grid-*` modes.

## Remaking the golden files

The golden files hold synthetic inputs only (seeded random fields, blobs, ramps, small hand-made shapes), the
options and the real numpy or scipy output. To remake them with the numpy and scipy installed on the machine:

```sh
python3 tests/roofkit/golden/make_golden.py   # every golden file
npx vitest run tests/roofkit
```

`make_golden.py` takes `ONLY=np`, `ONLY=linalg` or `ONLY=ndimage` to write one family. The image operations'
cases are in `ndimage_golden.py` beside it, which `make_golden.py` runs (it is not run on its own); there inputs
are rounded to 6 significant figures, float32 values are stored as the shortest decimal that reads back as the
same float32, and a negative zero is stored as `"-0"` (its sign is compared in the cases marked `sz`). A fault found later is first added there
as a case that fails, then fixed in the kit. Inputs are rounded to 12 significant
figures before numpy sees them and stored in full, so the tests read back exactly the numbers numpy used; answers
are stored to 12 significant figures, except those marked exact, which are stored in full because the kit
promises the same bits there. Keep all golden files together under 1.2 MB.
