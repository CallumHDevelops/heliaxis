"""The cases of the golden files for the roof kit's image operations (ndimage-*.json).

Not run on its own: make_golden.py beside it writes these files (all golden files, or only these with
ONLY=ndimage):  ONLY=ndimage python3 tests/roofkit/golden/make_golden.py

Every input is synthetic (seeded random fields, blobs, ramps and small hand-made shapes). Inputs are
rounded to 6 significant figures before scipy sees them, so the stored inputs are exactly what scipy
used; outputs are stored to 12 significant figures. NaN and infinities are stored as the strings
"NaN", "Inf" and "-Inf", and a negative zero as "-0". Arrays are {"s": shape, "f": floats} or
{"s": shape, "i": whole numbers} or {"s": shape, "b": "0101..."} for bool, row by row, or
{"s": shape, "f32": floats} for a float32 array (each value written as the shortest decimal that reads
back as the same float32, so Math.fround of it is exactly numpy's value).

Each file holds named inputs and a list of cases: {"fn": scipy name, "in": input name,
"a": further positional arguments, "k": keyword arguments, "out": scipy's answer}. An argument
{"$": name} refers to a named input. A case whose scipy call raised has "err" instead of "out".
A case with "sz": 1 is compared with the sign of zero too (elsewhere 0 and -0 count as equal).
A case whose input is float32 is run by the tests with { output: 'float32' }, as scipy works in float32
for it. "f2_roughness" is not a scipy function: it is the F2 candidate's float32 roughness (uniform
filters and float32 numpy arithmetic, then a minimum filter), worked out here as F2 writes it.
"""
import json
import math
import os

import numpy as np
import scipy
from scipy import ndimage as ndi

HERE = os.path.dirname(os.path.abspath(__file__))
MODES = ['reflect', 'constant', 'nearest', 'mirror', 'wrap']


def r6(a):
    a = np.asarray(a, dtype=float)
    out = np.array([float('%.6g' % v) if np.isfinite(v) else v for v in a.ravel()])
    return out.reshape(a.shape)


def num(v):
    v = float(v)
    if math.isnan(v):
        return 'NaN'
    if math.isinf(v):
        return 'Inf' if v > 0 else '-Inf'
    if v == 0:
        return '-0' if math.copysign(1.0, v) < 0 else 0
    r = float('%.12g' % v)
    if r.is_integer() and abs(r) < 1e15:
        return int(r)
    return r


def num32(v):
    """A float32 value as the shortest decimal that reads back as the same float32."""
    v = np.float32(v)
    if not np.isfinite(v) or v == 0:
        return num(v)
    r = float(str(v))
    return int(r) if r.is_integer() and abs(r) < 1e15 else r


def enc(a):
    a = np.asarray(a)
    shape = list(a.shape)
    if a.dtype == bool:
        return {'s': shape, 'b': ''.join('1' if v else '0' for v in a.ravel())}
    if a.dtype.kind in 'iu':
        return {'s': shape, 'i': [int(v) for v in a.ravel()]}
    if a.dtype == np.float32:
        return {'s': shape, 'f32': [num32(v) for v in a.ravel()]}
    return {'s': shape, 'f': [num(v) for v in a.ravel()]}


def enc_out(x):
    if isinstance(x, np.ndarray):
        return enc(x)
    if isinstance(x, slice):
        return {'sl': [x.start, x.stop]}
    if isinstance(x, (tuple, list)):
        return {'t': [enc_out(v) for v in x]}
    if x is None:
        return None
    if isinstance(x, (bool, np.bool_)):
        return bool(x)
    return num(x)


class Book:
    def __init__(self):
        self.inputs = {}
        self.cases = []

    def add(self, name, arr):
        self.inputs[name] = np.asarray(arr)
        return name

    def resolve(self, v):
        if isinstance(v, dict) and '$' in v:
            return self.inputs[v['$']]
        if isinstance(v, list):
            return [self.resolve(x) for x in v]
        return v

    def case(self, fn, inp, *args, **kw):
        a = [self.resolve(x) for x in args]
        k = {key: self.resolve(val) for key, val in kw.items()}
        rec = {'fn': fn, 'in': inp}
        if args:
            rec['a'] = list(args)
        if kw:
            rec['k'] = kw
        try:
            out = getattr(ndi, fn)(self.inputs[inp], *a, **k)
            rec['out'] = enc_out(out)
        except Exception as e:  # scipy refused: the kit must refuse too
            rec['err'] = type(e).__name__
        self.cases.append(rec)

    def flag(self, **extra):
        """Marks the last case (for example sz=1: compare the sign of zero too)."""
        self.cases[-1].update(extra)

    def write(self, name):
        doc = {
            'made_by': 'make_golden.py (cases in ndimage_golden.py)',
            'numpy': np.__version__,
            'scipy': scipy.__version__,
            'inputs': {k: enc(v) for k, v in self.inputs.items()},
            'cases': self.cases,
        }
        path = os.path.join(HERE, name)
        with open(path, 'w') as f:
            json.dump(doc, f, separators=(',', ':'), allow_nan=False)
        print(name, len(self.cases), 'cases', os.path.getsize(path), 'bytes')


def ref(name):
    return {'$': name}


def blobs(rng, h, w, sigma, thr):
    return ndi.gaussian_filter(rng.standard_normal((h, w)), sigma) > thr


def disc(r):
    k = int(math.ceil(r))
    yy, xx = np.mgrid[-k:k + 1, -k:k + 1]
    return xx * xx + yy * yy <= r * r


# ------------------------------------------------------------------------------------------------
def filters():
    rng = np.random.default_rng(20261205)
    b = Book()
    b.add('F', r6(rng.standard_normal((7, 9)) * 10))
    jj, ii = np.mgrid[0:10, 0:13]
    b.add('G', r6(0.3 * jj - 0.2 * ii + np.sin(ii / 2.0) + rng.standard_normal((10, 13))))
    n = r6(rng.standard_normal((7, 9)))
    n[2, 3] = np.nan
    n[5, 0] = np.nan
    n[0, 8] = np.nan
    b.add('N', n)
    inf = r6(rng.standard_normal((6, 7)))
    inf[3, 2] = np.inf
    inf[1, 5] = -np.inf
    b.add('I', inf)
    b.add('R', r6(rng.standard_normal((1, 11))))
    b.add('C', r6(rng.standard_normal((11, 1))))
    b.add('T', r6(rng.standard_normal((2, 3)) * 5))
    b.add('O', r6(np.ones((1, 1)) * 3.5))
    b.add('Z', np.zeros((5, 6)))
    # weights and footprints
    b.add('w33', r6(rng.standard_normal((3, 3))))
    b.add('w22', np.array([[1.0, 2.0], [3.0, 4.0]]))
    b.add('w13', np.array([[1.0, -2.0, 0.5]]))
    b.add('w31', np.array([[0.25], [0.5], [1.5]]))
    b.add('w45', r6(np.where(rng.random((4, 5)) < 0.3, 0.0, rng.standard_normal((4, 5)))))
    b.add('cross', ndi.generate_binary_structure(2, 1))
    b.add('square', np.ones((3, 3), bool))
    b.add('fp22', np.ones((2, 2), bool))
    b.add('fp13', np.ones((1, 3), bool))
    b.add('fp31', np.ones((3, 1), bool))
    b.add('disc2', disc(2))
    b.add('fp_odd', np.array([[1, 0, 0, 1], [0, 1, 1, 0], [1, 1, 0, 0]], bool))
    b.add('st33', r6(rng.random((3, 3))))
    b.add('st23', r6(rng.random((2, 3))))

    W1 = {'nonsym': [1.0, 2.0, 3.0], 'sym': [1.0, 2.0, 1.0], 'anti': [-1.0, 0.0, 1.0],
          'even': [1.0, 2.0, 3.0, 4.0], 'one': [0.5], 'long': [0.1, -0.2, 0.3, 0.4, 0.3, -0.2, 0.1]}
    for mode in MODES:
        for axis in (0, 1):
            # every kind of weights along axis 1; along axis 0 the two the line buffers treat differently
            for wname in (('nonsym', 'sym', 'anti', 'even') if axis == 1 else ('nonsym', 'even')):
                kw = {'mode': mode}
                if mode == 'constant':
                    kw['cval'] = 1.5
                b.case('correlate1d', 'F', W1[wname], axis, **kw)
        # beyond the length of the line
        for axis in (0, 1):
            b.case('correlate1d', 'T', W1['long'], axis, mode=mode)
            b.case('correlate1d', 'O', W1['long'], axis, mode=mode)
    b.case('correlate1d', 'F', W1['one'], 1)
    for o in (-2, -1, 1):
        b.case('correlate1d', 'F', W1['even'], 1, origin=o)
    b.case('correlate1d', 'F', W1['nonsym'], 0, origin=-1)
    b.case('correlate1d', 'F', W1['nonsym'], 0, origin=2)  # invalid origin
    for wname in ('nonsym', 'even', 'anti'):
        for o in (-1, 0, 1):
            b.case('convolve1d', 'F', W1[wname], 0, origin=o, mode='wrap')
    for inp in ('N', 'I'):
        for wname in ('sym', 'anti', 'nonsym'):
            b.case('correlate1d', inp, W1[wname], 1)

    for wname in ('w33', 'w22', 'w13', 'w31', 'w45'):
        for mode in ('reflect', 'constant', 'mirror'):
            b.case('correlate', 'F', ref(wname), mode=mode, cval=-1.0)
        b.case('convolve', 'F', ref(wname), mode='nearest')
    b.case('correlate', 'G', ref('w45'), origin=(1, -2), mode='wrap')
    b.case('convolve', 'G', ref('w45'), origin=(-1, 1), mode='reflect')
    b.case('convolve', 'G', ref('w22'), origin=(0, -1))
    b.case('correlate', 'N', ref('w45'))
    b.case('correlate', 'T', ref('w45'), mode='mirror')

    for s in (0.3, 0.5, 1.0, 1.5, 2.5, 4.0):
        b.case('gaussian_filter', 'G', s)
    for mode in MODES:
        b.case('gaussian_filter', 'F', 1.5, mode=mode, cval=0.75)
    b.case('gaussian_filter', 'G', (0.7, 2.0))
    b.case('gaussian_filter', 'G', (0.0, 1.2))
    b.case('gaussian_filter', 'G', 0.0)
    b.case('gaussian_filter', 'G', 1.8, truncate=2.0)
    b.case('gaussian_filter', 'G', 1.0, radius=(1, 3))
    b.case('gaussian_filter', 'G', 1.2, mode=['nearest', 'wrap'])
    b.case('gaussian_filter', 'R', 2.0)
    b.case('gaussian_filter', 'C', 2.0, mode='nearest')
    b.case('gaussian_filter', 'T', 3.0)
    b.case('gaussian_filter', 'N', 1.0)
    b.case('gaussian_filter', 'I', 0.8)
    b.case('gaussian_filter1d', 'G', 1.3, 0)
    b.case('gaussian_filter1d', 'G', 1.3, 1, mode='mirror')
    b.case('gaussian_filter1d', 'F', 0.6, -1, truncate=6.0)

    for size in range(1, 10):
        b.case('uniform_filter', 'G', size)
    for mode in MODES:
        b.case('uniform_filter', 'F', 4, mode=mode, cval=2.0)
        b.case('uniform_filter', 'F', 5, mode=mode, cval=2.0)
    b.case('uniform_filter', 'G', (3, 5))
    b.case('uniform_filter', 'G', 4, origin=(-2, 1))
    b.case('uniform_filter', 'G', (6, 2), origin=(2, -1), mode='nearest')
    b.case('uniform_filter', 'G', 3, mode=['wrap', 'constant'])
    b.case('uniform_filter', 'N', 3)
    b.case('uniform_filter', 'I', 3)
    b.case('uniform_filter', 'R', 4, mode='nearest')
    b.case('uniform_filter', 'C', 5)
    b.case('uniform_filter', 'T', 9, mode='mirror')
    b.case('uniform_filter', 'O', 3, mode='wrap')
    b.case('uniform_filter1d', 'G', 4, 0, origin=1)
    b.case('uniform_filter1d', 'G', 6, 1, mode='wrap')
    b.case('uniform_filter1d', 'G', 3, 1, origin=2)  # invalid origin

    for fn in ('maximum_filter', 'minimum_filter'):
        for size in (range(1, 10) if fn == 'maximum_filter' else (1, 2, 3, 6, 9)):
            b.case(fn, 'G', size)
        for mode in MODES:
            b.case(fn, 'F', 3, mode=mode, cval=0.5)
        b.case(fn, 'G', (5, 1))
        b.case(fn, 'G', (2, 4), origin=(-1, 1), mode='nearest')
        b.case(fn, 'G', 3, mode=['nearest', 'wrap'])
        for fp in ('cross', 'disc2', 'fp22', 'fp13', 'fp31', 'fp_odd', 'square'):
            b.case(fn, 'G', footprint=ref(fp))
        b.case(fn, 'G', footprint=ref('fp_odd'), origin=(1, -1), mode='wrap')
        b.case(fn, 'N', 3)
        b.case(fn, 'N', footprint=ref('cross'))
        b.case(fn, 'N', 4, mode='nearest')
        b.case(fn, 'I', 3)
        b.case(fn, 'R', 4)
        b.case(fn, 'C', 3, mode='mirror')
        b.case(fn, 'T', 9)
    b.case('maximum_filter1d', 'G', 5, 1, mode='nearest')
    b.case('maximum_filter1d', 'G', 2, 0)
    b.case('maximum_filter1d', 'G', 1, 0)
    b.case('minimum_filter1d', 'G', 4, 1, origin=-2)
    b.case('minimum_filter1d', 'N', 3, 0)

    for size in range(1, 10):
        b.case('median_filter', 'G', size)
    for mode in MODES:
        b.case('median_filter', 'F', 3, mode=mode, cval=-0.5)
    b.case('median_filter', 'G', (2, 3))
    b.case('median_filter', 'G', footprint=ref('cross'))
    b.case('median_filter', 'G', footprint=ref('disc2'), mode='nearest')
    b.case('median_filter', 'G', footprint=ref('fp_odd'), origin=(0, 1))
    b.case('median_filter', 'G', 4, origin=(1, -2))
    b.case('median_filter', 'N', 3)
    b.case('median_filter', 'I', 3)
    b.case('median_filter', 'R', 5)
    b.case('median_filter', 'C', 4)
    b.case('median_filter', 'T', 7)
    for rank in (0, 1, 4, -1, -2, 8):
        b.case('rank_filter', 'G', rank, 3)
    b.case('rank_filter', 'G', 9, 3)  # out of range
    # many equal values: the sliding window must take out the right copies
    b.add('Q', rng.integers(0, 4, (9, 11)).astype(float))
    for size in (2, 3, 4, 5):
        b.case('median_filter', 'Q', size)
    b.case('rank_filter', 'Q', 3, (2, 4), mode='wrap')
    b.case('percentile_filter', 'Q', 60, 3, mode='constant', cval=2.0)
    q = b.inputs['Q'].copy()
    q[4, 5] = np.nan
    b.add('QN', q)
    b.case('median_filter', 'QN', 3)
    b.case('median_filter', 'QN', 4, mode='nearest')
    b.case('rank_filter', 'G', 2, footprint=ref('cross'), mode='wrap')
    for p in (0, 10, 25, 50, 75, 90, 100, -10):
        b.case('percentile_filter', 'G', p, 4)
    b.case('percentile_filter', 'G', 30, footprint=ref('disc2'))

    for axis in (0, 1, -1):
        b.case('sobel', 'G', axis)
        b.case('prewitt', 'G', axis)
    for mode in MODES:
        b.case('sobel', 'F', 0, mode=mode, cval=1.0)
        b.case('laplace', 'F', mode=mode, cval=1.0)
    b.case('sobel', 'G', 1, mode=['nearest', 'wrap'])
    b.case('laplace', 'G')
    b.case('sobel', 'N', 0)
    b.case('sobel', 'N', 1)
    b.case('laplace', 'N')
    b.case('prewitt', 'I', 1)
    b.case('sobel', 'R', 0)
    b.case('sobel', 'C', 1)

    for fn in ('grey_dilation', 'grey_erosion'):
        b.case(fn, 'G', 3)
        b.case(fn, 'G', (2, 3))
        b.case(fn, 'G', (4, 1), origin=(1, 0))
        b.case(fn, 'G', footprint=ref('cross'))
        b.case(fn, 'G', footprint=ref('fp_odd'), mode='nearest')
        b.case(fn, 'G', structure=ref('st33'))
        b.case(fn, 'G', structure=ref('st23'), mode='constant', cval=0.25)
        b.case(fn, 'G', footprint=ref('fp22'), origin=(-1, 0))

    # nearest-neighbour shift, on a 0/1 uint8 array as the candidates use it, and on floats
    rng2 = np.random.default_rng(7)
    b.add('U', (rng2.random((8, 11)) < 0.4).astype(np.uint8))
    for sh in ((1.6, -2.3), (0.5, -0.5), (-1.5, 2.5), (3, 0), (0.0, 0.0), (2.49, -0.51)):
        b.case('shift', 'U', sh, order=0)
    for mode in MODES:
        b.case('shift', 'F', (1.4, -2.6), order=0, mode=mode, cval=9.0)
        b.case('shift', 'F', (-8.6, 11.2), order=0, mode=mode)
    b.case('shift', 'R', (0, 3.5), order=0, mode='reflect')

    # scipy's order-0 shift adds the value into a zero total, so -0.0 comes out as +0.0 (cval is used as given)
    nzr = np.array([[-0.0, 1.5, -0.0, 0.0], [2.0, -0.0, -3.0, -0.0], [-0.0, 0.0, 4.0, -0.0]])
    b.add('NZ', nzr)
    for sh, kw in (((0, 0), {}), ((1, -1), {'cval': -0.0}), ((0.4, 1.6), {'mode': 'nearest'}), ((-1, 2), {'mode': 'wrap'})):
        b.case('shift', 'NZ', sh, order=0, **kw)
        b.flag(sz=1)

    float32_cases(b)
    b.write('ndimage-filters.json')


def f2_roughness(z, win):
    """The F2 candidate's roughness(), as F2 writes it (all in float32): the residual of a plane fitted over
    each win x win square, then the smallest over the squares covering each cell."""
    n0, n1 = z.shape
    jj, ii = np.mgrid[0:n0, 0:n1].astype(np.float32)
    U = lambda a: ndi.uniform_filter(a, win, mode='nearest')
    z = z.astype(np.float32)
    mz, mx, my = U(z), U(ii), U(jj)
    vxx = U(ii * ii) - mx * mx; vyy = U(jj * jj) - my * my
    czx = U(z * ii) - mz * mx; czy = U(z * jj) - mz * my; vzz = U(z * z) - mz * mz
    r = vzz - czx ** 2 / np.maximum(vxx, 1e-6) - czy ** 2 / np.maximum(vyy, 1e-6)
    out = ndi.minimum_filter(np.sqrt(np.maximum(r, 0)), win)
    assert out.dtype == np.float32
    return out


def float32_cases(b):
    """float32 inputs, as the F2 candidate gives them: scipy works out each pass in float64 and stores it
    in float32, so every pass is rounded to float32."""
    rng = np.random.default_rng(3232)
    b.add('F32', r6(rng.standard_normal((7, 9)) * 3).astype(np.float32))
    b.add('M32', blobs(rng, 10, 13, 1.2, 0.1).astype(np.float32))
    jj, ii = np.mgrid[0:12, 0:15]
    z = 52.0 + 0.04 * ii - 0.03 * jj + 0.01 * rng.standard_normal((12, 15))
    z[3:8, 8:13] += 0.6 * rng.random((5, 5))   # a lumpy patch (a shrub)
    b.add('Z32', r6(z).astype(np.float32))
    b.case('gaussian_filter', 'M32', 5.0)                 # VEG_AREA / STEP on a mask made float32
    b.case('gaussian_filter', 'F32', 2.5)                 # GREEN_SMOOTH / STEP
    b.case('gaussian_filter', 'F32', 4.0, mode='nearest')  # GROUND_SMOOTH / GROUND_CELL
    b.case('gaussian_filter', 'F32', (0.7, 0.0))
    b.case('gaussian_filter', 'F32', 1.0, mode='constant', cval=0.1)
    b.case('uniform_filter', 'F32', 5, mode='nearest')
    b.case('uniform_filter', 'F32', (3, 4))
    b.case('uniform_filter1d', 'F32', 4, 1, mode='constant', cval=0.1)
    b.case('minimum_filter', 'F32', 5, mode='nearest')
    b.case('maximum_filter', 'F32', 3, mode='constant', cval=0.1)
    b.case('maximum_filter', 'F32', footprint=ref('cross'))
    b.case('median_filter', 'F32', 3)
    b.case('percentile_filter', 'F32', 30, footprint=ref('disc2'))
    b.case('correlate', 'F32', ref('w33'), mode='constant', cval=0.1)
    b.case('correlate1d', 'F32', [0.1, -0.2, 0.3, 0.4], 0)
    b.case('sobel', 'F32', 0)
    b.case('laplace', 'F32')
    for win in (5, 11):
        b.cases.append({'fn': 'f2_roughness', 'in': 'Z32', 'a': [win], 'out': enc_out(f2_roughness(b.inputs['Z32'], win))})


# ------------------------------------------------------------------------------------------------
def morphology():
    rng = np.random.default_rng(31415)
    b = Book()
    # A hand-made scene: a block with a hole, a ring, a thin line, single cells, shapes on the border.
    m = np.zeros((12, 17), bool)
    m[1:6, 1:7] = True
    m[3, 3] = False                # hole
    m[2:9, 9:14] = True
    m[4:7, 10:13] = False          # ring
    m[5, 11] = True                # island in the ring
    m[10, 0:12] = True             # thin line touching the left border
    m[0, 16] = True                # single cell in a corner
    m[7, 4] = True                 # single cell
    m[6:12, 15:17] = True          # touching right and bottom
    m[8:11, 2] = True              # short vertical line
    b.add('M', m)
    b.add('B', blobs(rng, 14, 19, 1.2, 0.05))
    b.add('E', np.zeros((6, 7), bool))
    b.add('A', np.ones((6, 7), bool))
    row = np.zeros((1, 15), bool)
    row[0, 2:6] = True
    row[0, 8] = True
    row[0, 11:15] = True
    b.add('Row', row)
    b.add('Col', row.T.copy())
    b.add('Msk', blobs(rng, 12, 17, 2.0, -0.3))
    b.add('cross', ndi.generate_binary_structure(2, 1))
    b.add('square', np.ones((3, 3), bool))
    b.add('s22', np.ones((2, 2), bool))
    b.add('s31', np.ones((3, 1), bool))
    b.add('s13', np.ones((1, 3), bool))
    b.add('s32', np.array([[1, 0], [1, 1], [0, 1]], bool))
    b.add('ring', np.array([[1, 1, 1], [1, 0, 1], [1, 1, 1]], bool))
    b.add('cross2', ndi.iterate_structure(ndi.generate_binary_structure(2, 1), 2))
    b.add('disc2', disc(2))
    b.add('ones33f', np.ones((3, 3)))

    structs = ['cross', 'square', 's22', 's31', 's13', 's32', 'cross2', 'disc2']
    for fn in ('binary_erosion', 'binary_dilation', 'binary_opening', 'binary_closing'):
        for st in structs:
            b.case(fn, 'M', ref(st))
        for it in (2, 3, 0, -1):
            b.case(fn, 'M', iterations=it)
        b.case(fn, 'M', ref('square'), iterations=2)
        b.case(fn, 'M', ref('s22'), iterations=3)
        b.case(fn, 'M', border_value=1)
        b.case(fn, 'M', ref('square'), border_value=1, iterations=2)
        b.case(fn, 'M', mask=ref('Msk'))
        b.case(fn, 'M', mask=ref('Msk'), iterations=0)
        b.case(fn, 'M', ref('square'), mask=ref('Msk'), iterations=2, border_value=1)
        b.case(fn, 'M', ref('square'), origin=(1, -1))
        b.case(fn, 'M', ref('s22'), origin=(-1, 0))
        b.case(fn, 'M', ref('ring'))
        b.case(fn, 'M', ref('ring'), iterations=2)
        b.case(fn, 'M', ref('ring'), iterations=2, brute_force=True)
        b.case(fn, 'M', ref('ones33f'))
        b.case(fn, 'B', iterations=2)
        b.case(fn, 'B', ref('disc2'))
        for inp in ('E', 'A', 'Row', 'Col'):
            b.case(fn, inp)
            b.case(fn, inp, ref('square'), border_value=1)
        b.case(fn, 'M', ref('square'), iterations=3, brute_force=True)
    b.case('binary_dilation', 'Row', ref('s13'), iterations=0)
    b.case('binary_erosion', 'Row', ref('s13'), iterations=0, border_value=1)

    for st in (None, 'cross', 'square', 'cross2'):
        if st is None:
            b.case('binary_fill_holes', 'M')
            b.case('binary_fill_holes', 'B')
        else:
            b.case('binary_fill_holes', 'M', ref(st))
            b.case('binary_fill_holes', 'B', ref(st))
    for inp in ('E', 'A', 'Row', 'Col'):
        b.case('binary_fill_holes', inp)
    b.case('binary_propagation', 'M', mask=ref('Msk'))
    b.case('binary_propagation', 'M', ref('square'), mask=ref('Msk'))
    b.case('binary_propagation', 'Row', mask=ref('Row'))
    b.case('binary_propagation', 'M', mask=ref('Msk'), border_value=1)

    for rank, conn in ((2, 1), (2, 2), (2, 0), (2, 3)):
        rec = {'fn': 'generate_binary_structure', 'in': None, 'a': [rank, conn],
               'out': enc_out(ndi.generate_binary_structure(rank, conn))}
        b.cases.append(rec)
    for st, it in (('cross', 1), ('cross', 2), ('cross', 3), ('square', 2), ('s22', 3), ('s32', 2), ('ring', 2)):
        b.case('iterate_structure', st, it)
    b.case('iterate_structure', 's32', 3, origin=(1, -1))
    b.add('stf', np.array([[0.0, 2.5, 0.0], [1.0, -1.0, 0.5]]))
    b.add('sti', np.array([[0, 3], [2, 0]], np.int32))
    for st in ('stf', 'sti'):
        for it in (1, 0, -2, 2):
            b.case('iterate_structure', st, it)
    b.case('iterate_structure', 'stf', 1, origin=(1, 0))

    # labelling
    b.add('L1', blobs(rng, 20, 30, 1.0, 0.2))
    b.add('L2', rng.random((16, 22)) < 0.45)
    u = np.zeros((9, 13), bool)
    u[1:8, 1] = True
    u[1:8, 5] = True
    u[7, 1:6] = True        # a U whose arms meet late
    u[0, 9] = True
    u[1, 8] = True          # diagonal pair: one region with the square, two with the cross
    u[3:6, 10:13] = True
    u[8, 12] = True
    b.add('U', u)
    lf = r6(rng.standard_normal((9, 13)))
    lf[lf < -0.3] = 0.0
    lf[2, 2] = np.nan
    b.add('LF', lf)
    b.add('L3', blobs(rng, 40, 56, 1.5, 0.3))
    for inp in ('L1', 'L2', 'L3', 'U', 'M', 'E', 'A', 'Row', 'Col', 'LF'):
        b.case('label', inp)
        b.case('label', inp, ref('square'))
    b.case('label', 'U', ref('s32'))  # not 3 by 3
    for inp in ('L1', 'L2', 'U'):
        lab, _ = ndi.label(b.inputs[inp], np.ones((3, 3)))
        name = b.add('lab' + inp, lab.astype(np.int32))
        b.case('find_objects', name)
    lab = np.zeros((6, 8), np.int32)
    lab[1:3, 1:4] = 2
    lab[4, 6] = 5
    lab[0, 7] = 2
    b.add('labGap', lab)
    b.case('find_objects', 'labGap')
    b.case('find_objects', 'labGap', 3)
    b.case('find_objects', 'labGap', 7)
    b.write('ndimage-morphology.json')


# ------------------------------------------------------------------------------------------------
def edt():
    rng = np.random.default_rng(2718)
    b = Book()
    b.add('D1', blobs(rng, 18, 25, 1.5, -0.4))
    b.add('D2', rng.random((16, 21)) < 0.85)
    one = np.ones((9, 13), bool)
    one[4, 6] = False
    b.add('D3', one)
    two = np.ones((10, 12), bool)
    two[0, 0] = False
    two[9, 11] = False
    two[0, 11] = False
    two[9, 0] = False
    b.add('D4', two)  # many ties
    b.add('E', np.zeros((5, 6), bool))
    b.add('A', np.ones((5, 6), bool))
    r = np.ones((1, 14), bool)
    r[0, 3] = False
    r[0, 10] = False
    b.add('Row', r)
    b.add('Col', r.T.copy())
    b.add('RowA', np.ones((1, 6), bool))
    f = r6(rng.standard_normal((8, 10)))
    f[f < -0.5] = 0.0
    f[3, 3] = np.nan
    b.add('F', f)
    b.add('D5', blobs(rng, 24, 34, 2.0, -0.6))
    b.case('distance_transform_edt', 'D5')
    for inp in ('D1', 'D2', 'D3', 'D4', 'E', 'A', 'Row', 'Col', 'RowA', 'F'):
        b.case('distance_transform_edt', inp, return_indices=True)
    for inp in ('D1', 'D4'):
        b.case('distance_transform_edt', inp, sampling=(1.5, 0.7), return_indices=True)
        b.case('distance_transform_edt', inp, sampling=0.4)
        b.case('distance_transform_edt', inp, return_distances=False, return_indices=True)
    b.case('distance_transform_edt', 'D2', sampling=(0.3, 2.0))
    b.case('distance_transform_edt', 'A', sampling=(2.0, 3.0), return_indices=True)
    b.write('ndimage-edt.json')


# ------------------------------------------------------------------------------------------------
def measure():
    rng = np.random.default_rng(16180)
    b = Book()
    b.add('X', r6(rng.standard_normal((10, 13)) * 3 + 1))
    lab, n = ndi.label(blobs(rng, 10, 13, 1.0, 0.0))
    b.add('Lab', lab.astype(np.int32))
    xn = b.inputs['X'].copy()
    xn[lab == 2] = np.nan
    first3 = np.argwhere(lab == 3)[0]
    xn[tuple(first3)] = np.nan
    b.add('XN', xn)
    b.add('Mb', b.inputs['X'] > 1.0)
    b.add('Ones', np.ones((10, 13), np.int32))
    neg = lab.copy().astype(np.int32)
    neg[0, :] = -1
    b.add('LabNeg', neg)
    big = (lab * 1000).astype(np.int32)
    b.add('LabBig', big)
    idx = list(range(1, n + 1))
    lists = [idx, [0] + idx, [n + 2, 1, -1, 2, 2]]
    for fn in ('sum', 'mean', 'maximum', 'minimum', 'median', 'center_of_mass', 'sum_labels'):
        for inp in ('X', 'XN', 'Mb', 'Ones'):
            b.case(fn, inp)
            b.case(fn, inp, ref('Lab'))
            b.case(fn, inp, ref('Lab'), 1)
            b.case(fn, inp, ref('Lab'), 3)
            for li in lists:
                b.case(fn, inp, ref('Lab'), li)
        b.case(fn, 'X', ref('LabNeg'), [-1, 0, 1, 2, 7])
        b.case(fn, 'X', ref('LabBig'), [0, 1000, 2000, 1500])
        b.case(fn, 'X', ref('Lab'), n + 5)
    b.add('NZ1', np.array([[-0.0]]))
    b.add('NZ', np.array([[-0.0, -0.0, 5.0], [-0.0, 2.0, -0.0]]))
    b.add('LabNZ', np.array([[1, 1, 2], [1, 2, 2]], np.int32))
    for fn in ('median', 'minimum', 'maximum'):
        b.case(fn, 'NZ1')
        b.flag(sz=1)
        for args in ((ref('LabNZ'),), (ref('LabNZ'), 1), (ref('LabNZ'), [1, 2])):
            b.case(fn, 'NZ', *args)
            b.flag(sz=1)
    b.write('ndimage-measure.json')


def main():
    filters()
    morphology()
    edt()
    measure()
