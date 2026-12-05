"""Writes the golden files for the roof kit: np-*.json and linalg-*.json here, ndimage-*.json through ndimage_golden.py.

Run from anywhere:  python3 tests/roofkit/golden/make_golden.py
(It also writes the image operations' files, ndimage-*.json, whose cases are in ndimage_golden.py beside it.
 Set ONLY=np, ONLY=linalg or ONLY=ndimage to write one family.)

Every input is synthetic: seeded random fields, ramps, ties, small hand-made arrays and matrices. Inputs are
rounded to 12 significant figures before numpy sees them, so the stored inputs are exactly what numpy used.

File layout (read by tests/roofkit/np-golden.ts):
  {"numpy": version, "data": {id: array}, "cases": [case, ...]}
  array: {"t": "x" | "f" | "i", "s": shape, "v": values row by row}
    "x"  floats compared exactly (stored in full, so every bit is kept)
    "f"  floats compared within 1e-9 relative plus 1e-12 absolute (stored to 12 significant figures)
    "i"  whole numbers (and bools as 0 and 1), compared exactly
    NaN and the infinities are the strings "nan", "inf" and "-inf".
  {"t": "tuple", "v": [array, ...]} for a function that answers with several arrays;
  {"t": "err", "msg": text} where numpy raised: the kit must throw too.
  case: {"fn": kit adapter name, "in": {argument: data id}, "opt": options, "out": numpy's answer,
         "label": what the case is about, and for lstsq "cond" and "truth" (see linalg_lstsq)}.

Whether an answer is compared exactly or within the tolerance is decided per case below: exactly where the kit
copies numpy's arithmetic step for step (sums in numpy's pairwise order, quantiles, rounding, LU solves of small
matrices), within the tolerance where the order of adding is the BLAS's or a library's (lstsq, svd, eigh,
hypot, the trigonometric functions).
"""
import json
import math
import os
import warnings
from fractions import Fraction

import numpy as np

warnings.simplefilter('ignore')
np.seterr(all='ignore')
HERE = os.path.dirname(os.path.abspath(__file__))


def r12(a):
    """Round to 12 significant figures (inputs), keeping NaN, the infinities and the sign of zero."""
    a = np.asarray(a, dtype=float)
    out = np.array([float('%.12g' % v) if np.isfinite(v) else v for v in a.ravel()], dtype=float)
    out[np.signbit(a.ravel()) & (out == 0)] = -0.0
    return out.reshape(a.shape)


def num(v, exact):
    v = float(v)
    if math.isnan(v):
        return 'nan'
    if math.isinf(v):
        return 'inf' if v > 0 else '-inf'
    return v if exact else float('%.12g' % v)


def enc(a, exact=True):
    a = np.asarray(a)
    if a.dtype == bool or a.dtype.kind in 'iu':
        return {'t': 'i', 's': list(a.shape), 'v': [int(v) for v in a.ravel()]}
    return {'t': 'x' if exact else 'f', 's': list(a.shape), 'v': [num(v, exact) for v in a.ravel()]}


def enc_out(x, exact):
    if isinstance(x, tuple):
        return {'t': 'tuple', 'v': [enc_out(e, exact) for e in x]}
    if isinstance(x, (bool, np.bool_, int, np.integer)):
        return {'t': 'i', 's': [], 'v': [int(x)]}
    return enc(np.asarray(x), exact)


class Golden:
    def __init__(self, name):
        self.name = name
        self.data = {}
        self.keys = {}
        self.cases = []

    def put(self, a):
        a = np.asarray(a)
        e = enc(a if a.dtype == bool or a.dtype.kind in 'iu' else r12(a), True)
        key = json.dumps(e, sort_keys=True)
        if key not in self.keys:
            self.keys[key] = str(len(self.data))
            self.data[self.keys[key]] = e
        return self.keys[key]

    def case(self, fn, ins, opt, compute, label='', exact=True, **extra):
        """ins: argument name -> array (already rounded or whole); compute(**arrays) gives numpy's answer."""
        ids = {k: self.put(v) for k, v in ins.items()}
        # numpy sees the stored (decoded) values, not the unrounded ones
        arrs = {k: decode(self.data[i]) for k, i in ids.items()}
        try:
            out = enc_out(compute(**arrs), exact)
        except Exception as err:  # noqa: BLE001 - numpy's refusal is the answer
            out = {'t': 'err', 'msg': f'{type(err).__name__}: {err}'[:160]}
        c = {'fn': fn, 'in': ids, 'opt': opt, 'out': out}
        if label:
            c['label'] = label
        c.update(extra)
        self.cases.append(c)

    def write(self):
        path = os.path.join(HERE, self.name + '.json')
        with open(path, 'w') as f:
            json.dump({'numpy': np.__version__, 'data': self.data, 'cases': self.cases}, f, separators=(',', ':'))
        print(f'{self.name}: {len(self.cases)} cases, {os.path.getsize(path) // 1024} kB')


def decode(e):
    vals = [float(v) if not isinstance(v, str) else float(v.replace('inf', 'inf')) for v in e['v']]
    if e['t'] == 'i':
        return np.array([int(v) for v in vals], dtype=np.int64).reshape(e['s'])
    return np.array(vals, dtype=float).reshape(e['s'])


rng = np.random.default_rng(20261205)


def normal(shape, scale=1.0, loc=0.0):
    return r12(rng.normal(loc, scale, shape))


def with_nan(a, frac=0.2):
    a = np.array(a, dtype=float)
    a.ravel()[rng.random(a.size) < frac] = np.nan
    return a


# ---------------------------------------------------------------------------------------------------------------
# Inputs shared by the reductions and quantiles.

def stat_inputs():
    v = {}
    v['ordinary'] = normal(37, 2.0, 2.5)
    v['ties'] = rng.integers(-3, 4, 30) * 0.5
    v['nan'] = with_nan(normal(20, 3.0))
    v['allnan'] = np.full(4, np.nan)
    v['empty'] = np.zeros(0)
    v['one'] = np.array([2.5])
    v['two'] = np.array([1.5, -0.25])
    v['inf'] = np.array([1.0, np.inf, -2.0, 3.0])
    v['neginf'] = np.array([-np.inf, 1.0, 2.0])
    v['negzero'] = np.array([-0.0, 0.0, -0.0])
    v['long1000'] = r12(rng.normal(0, 1, 1000) * 10.0 ** rng.integers(-6, 7, 1000))
    v['ramp'] = r12(np.arange(25) * 0.1 - 1.2)
    v['g9x13'] = normal((9, 13), 5.0, 40.0)
    v['g9x13nan'] = with_nan(normal((9, 13), 5.0, 40.0), 0.15)
    v['g4x5ties'] = (rng.integers(0, 3, (4, 5)) * 1.0)
    g = normal((5, 4))
    g[1, 2] = np.inf
    g[3, 0] = -np.inf
    v['g5x4inf'] = g
    g = normal((6, 4))
    g[:, 2] = np.nan
    v['g6x4allnancol'] = g
    v['g1x1'] = np.array([[7.25]])
    v['g3x130wide'] = r12(rng.normal(0, 1, (3, 130)) * 10.0 ** rng.integers(-4, 5, (3, 130)))
    v['g40x7wide'] = r12(rng.normal(0, 1, (40, 7)) * 10.0 ** rng.integers(-4, 5, (40, 7)))
    v['g40x2'] = normal((40, 2), 1e3)
    v['g40x3'] = normal((40, 3), 1e3)
    v['mask'] = (rng.random((6, 7)) < 0.4).astype(float)
    # One column: numpy reduces it down axis 0 as one contiguous run, with its pairwise sum.
    v['col8 cancel'] = np.array([1e16, 1, -1e16, 1, 1, 1, 1, 1.0]).reshape(8, 1)
    v['col40 mixed'] = r12(rng.normal(0, 1, (40, 1)) * 10.0 ** rng.integers(-8, 9, (40, 1)))
    v['col140 mixed'] = r12(rng.normal(0, 1, (140, 1)) * 10.0 ** rng.integers(-8, 9, (140, 1)))
    v['col9 nan'] = with_nan(np.array([1e8, 1, -1e8, 3, 1, 1, 1, 7, 2.0]).reshape(9, 1), 0.2)
    v['col9 var'] = np.array([1e8, 1, -1e8, 3, 1, 1, 1, 7, 2.0]).reshape(9, 1)
    v['row1x40'] = r12(rng.normal(0, 1, (1, 40)) * 10.0 ** rng.integers(-8, 9, (1, 40)))
    # Near the float limit: numpy's nanmedian along an axis adds the middle value to itself.
    v['huge odd col'] = np.array([1.7e308, 1.7e308, 1.7e308]).reshape(3, 1)
    v['huge odd'] = np.array([[1.7e308, -1.0, 1e308], [1.7e308, 2.0, 1e308], [1.7e308, 3.0, np.nan]])
    v['negzero grid'] = np.array([[-0.0, -0.0, 1.0], [-0.0, 0.0, 0.0], [-0.0, np.nan, -0.0]])
    return v


REDUCTIONS = {
    'sum': np.sum, 'nansum': np.nansum, 'mean': np.mean, 'nanmean': np.nanmean, 'median': np.median,
    'nanmedian': np.nanmedian, 'min': np.min, 'max': np.max, 'nanmin': np.nanmin, 'nanmax': np.nanmax,
    'ptp': np.ptp, 'argmin': np.argmin, 'argmax': np.argmax, 'nanargmin': np.nanargmin, 'nanargmax': np.nanargmax,
}


# Big inputs (for the pairwise sums) take only the functions whose order of adding they test.
BIG = {'long1000', 'g3x130wide', 'g40x7wide', 'col140 mixed', 'row1x40', 'col40 mixed', 'g40x2', 'g40x3'}
BIG_FNS = {'sum', 'nansum', 'mean', 'nanmean', 'median', 'nanmax'}


def axes_of(a):
    return [None] if a.ndim == 1 else [None, 0, 1]


def np_stats():
    G = Golden('np-stats')
    for label, a in stat_inputs().items():
        for axis in axes_of(a):
            opt = {} if axis is None else {'axis': axis}
            if label == 'g3x130wide' and axis == 0:
                continue  # 130 answers per case; along rows and overall test the long pairwise sums
            for fn, f in REDUCTIONS.items():
                if label in BIG and fn not in BIG_FNS:
                    continue
                G.case(fn, {'a': a}, opt, lambda a, f=f, axis=axis: f(a, axis=axis), label)
            for ddof in ([0, 1, 3] if label in ('ordinary', 'g9x13', 'col9 var') else [0, 1]):
                o = dict(opt, ddof=ddof)
                G.case('var', {'a': a}, o, lambda a, axis=axis, ddof=ddof: np.var(a, axis=axis, ddof=ddof), label)
                if label in ('ordinary', 'g9x13', 'col9 var', 'empty', 'one', 'nan'):  # std is sqrt(var): a few suffice
                    G.case('std', {'a': a}, o, lambda a, axis=axis, ddof=ddof: np.std(a, axis=axis, ddof=ddof), label)
            if label not in ('huge odd', 'huge odd col') and label not in BIG:
                G.case('cumsum', {'a': a}, opt, lambda a, axis=axis: np.cumsum(a, axis=axis), label)
    G.write()


def np_quantile():
    G = Golden('np-quantile')
    v = stat_inputs()
    names = ['ordinary', 'ties', 'nan', 'allnan', 'empty', 'one', 'two', 'inf', 'neginf', 'negzero', 'ramp',
             'g9x13', 'g9x13nan', 'g4x5ties', 'g5x4inf', 'g6x4allnancol', 'g1x1', 'g3x130wide', 'g40x7wide']
    qs = [50.0, 0.0, 100.0, 37.5, 2.0, 98.0, np.array([0.0, 2.5, 50.0, 97.5, 100.0]), np.array([10.0, 90.0])]
    for label in names:
        a = v[label]
        for axis in axes_of(a):
            if label in BIG and axis == 0:
                continue
            opt = {} if axis is None else {'axis': axis}
            for q in (qs if label not in BIG else qs[-2:]):
                for fn, f, sc in (('percentile', np.percentile, 1), ('nanpercentile', np.nanpercentile, 1),
                                  ('quantile', np.quantile, 100), ('nanquantile', np.nanquantile, 100)):
                    if fn.startswith('nan') and label == 'empty' and np.ndim(q) == 1:
                        continue
                    if fn.endswith('quantile') and np.ndim(q) == 0 and q not in (50.0, 37.5):
                        continue  # quantile is percentile with q / 100: a few q suffice  # numpy gives one NaN whatever q is; the kit gives one per q (see the README)
                    qq = np.asarray(q) / sc
                    G.case(fn, {'a': a, 'q': qq}, opt, lambda a, q, f=f, axis=axis: f(a, q, axis=axis), label)
    # a q outside the range is refused
    G.case('percentile', {'a': v['ordinary'], 'q': np.array(101.0)}, {}, lambda a, q: np.percentile(a, q), 'q out of range')
    G.write()


# ---------------------------------------------------------------------------------------------------------------

def np_sort():
    G = Golden('np-sort')
    v = {
        'ordinary': normal(23), 'ties': rng.integers(-2, 3, 25) * 1.0, 'nan': with_nan(normal(15)),
        'nanties': with_nan(rng.integers(0, 3, 20) * 1.0, 0.3), 'inf': np.array([2.0, -np.inf, np.inf, 0.0, -1.0]),
        'negzero': np.array([0.0, -0.0, 1.0, -1.0]), 'one': np.array([4.0]), 'empty': np.zeros(0),
        'g4x5ties': rng.integers(0, 3, (4, 5)) * 1.0,
    }
    for label, a in v.items():
        if a.ndim == 1:
            G.case('sort', {'a': a}, {}, lambda a: np.sort(a), label)
            G.case('argsort', {'a': a}, {}, lambda a: np.argsort(a, kind='stable'), label)
        else:
            G.case('sort', {'a': a}, {}, lambda a: np.sort(a), 'default axis is rows')
            G.case('argsort', {'a': a}, {}, lambda a: np.argsort(a, kind='stable'), label)
            for axis in (0, 1, None):
                G.case('sort', {'a': a}, {'axis': axis}, lambda a, axis=axis: np.sort(a, axis=axis), label)
                G.case('argsort', {'a': a}, {'axis': axis}, lambda a, axis=axis: np.argsort(a, axis=axis, kind='stable'), label)
    for label, a in list(v.items()) + [('labels', rng.integers(0, 6, (5, 6)))]:
        G.case('unique', {'a': a}, {}, lambda a: np.unique(a, return_index=True, return_inverse=True, return_counts=True), label)
    srt = np.sort(rng.integers(0, 6, 20) * 0.5)
    G.case('searchsorted', {'a': srt, 'v': np.array([0.0, 1.0, 1.25, 3.0, np.nan, -1.0, 9.0])}, {'side': 'left'},
           lambda a, v: np.searchsorted(a, v, side='left'), 'ties and nan')
    G.case('searchsorted', {'a': srt, 'v': np.array([0.0, 1.0, 1.25, 3.0, np.nan, -1.0, 9.0])}, {'side': 'right'},
           lambda a, v: np.searchsorted(a, v, side='right'), 'ties and nan')
    G.case('searchsorted', {'a': np.zeros(0), 'v': np.array([1.0])}, {'side': 'left'}, lambda a, v: np.searchsorted(a, v), 'empty')
    G.case('searchsorted', {'a': np.array([1.0, 2.0, 2.0, 2.0, np.nan]), 'v': np.array([2.0, np.nan])}, {'side': 'right'},
           lambda a, v: np.searchsorted(a, v, side='right'), 'nan in a')
    labels = rng.integers(0, 9, 40)
    G.case('bincount', {'x': labels}, {}, lambda x: np.bincount(x), 'plain')
    G.case('bincount', {'x': labels}, {'minlength': 12}, lambda x: np.bincount(x, minlength=12), 'minlength')
    G.case('bincount', {'x': labels, 'weights': normal(40)}, {}, lambda x, weights: np.bincount(x, weights=weights), 'weights', exact=False)
    G.case('bincount', {'x': np.zeros(0, dtype=np.int64)}, {}, lambda x: np.bincount(x), 'empty')
    G.case('bincount', {'x': np.array([1, -1, 2])}, {}, lambda x: np.bincount(x), 'negative')
    G.case('bincount', {'x': rng.integers(0, 5, (4, 6))}, {}, lambda x: np.bincount(x.ravel()), 'labels 2D')
    data = normal(60, 1.0)
    edges = np.array([-2.0, -0.5, 0.0, 0.25, 1.0, 3.0])
    for label, ins, opt, kw in [
        ('default bins', {'a': data}, {}, {}),
        ('7 bins', {'a': data}, {'bins': 7}, {'bins': 7}),
        ('range, values on edges, nan', {'a': np.array([-1.0, -0.5, 0.0, 0.5, np.nan, 0.25, 2.0])}, {'bins': 4, 'range': [-1.0, 0.5]}, {'bins': 4, 'range': (-1.0, 0.5)}),
        ('edges', {'a': data, 'bins': edges}, {}, {}),
        ('edges weights', {'a': data, 'bins': edges, 'weights': normal(60)}, {}, {}),
        ('weights', {'a': data, 'weights': normal(60)}, {'bins': 5}, {'bins': 5}),
        ('density', {'a': data}, {'bins': 6, 'density': True}, {'bins': 6, 'density': True}),
        ('one value', {'a': np.array([3.0, 3.0])}, {'bins': 3}, {'bins': 3}),
        ('empty', {'a': np.zeros(0)}, {'bins': 3}, {'bins': 3}),
        ('values on every edge', {'a': np.linspace(0, 1, 11)}, {'bins': 10}, {'bins': 10}),
        ('nan in data, no range', {'a': np.array([1.0, np.nan, 2.0])}, {'bins': 2}, {'bins': 2}),
    ]:
        def h(a, bins=None, weights=None, kw=kw):
            k = dict(kw)
            if bins is not None:
                k['bins'] = bins
            if weights is not None:
                k['weights'] = weights
            r = np.histogram(a, **k)
            return (r[0].astype(float), r[1])
        G.case('histogram', ins, opt, h, label, exact=not ('weights' in ins or opt.get('density')))
    G.case('isin', {'a': rng.integers(0, 6, 15), 'test': np.array([1, 3, 4])}, {}, lambda a, test: np.isin(a, test), 'labels')
    G.case('isin', {'a': np.array([[0.0, np.nan, 1.0], [-0.0, 2.0, 3.0]]), 'test': np.array([0.0, np.nan, 3.0])}, {},
           lambda a, test: np.isin(a, test), '2D with nan and zero')
    G.case('isin', {'a': np.array([1.0, 2.0]), 'test': np.zeros(0)}, {}, lambda a, test: np.isin(a, test), 'empty test')
    G.write()


# ---------------------------------------------------------------------------------------------------------------

def np_elem():
    G = Golden('np-elem')
    halves = np.array([0.5, 1.5, 2.5, 3.5, -0.5, -1.5, -2.5, -3.5, 0.49999999999999994, 2.675, 1.005, 0.285, 1.015,
                       -0.0, -0.4, 1234.5, 1250.0, 1350.0, -1250.0, 0.125, 0.375, -0.125, 1e300, np.nan, np.inf,
                       -np.inf, 4503599627370495.5])
    for d in (0, 1, 2, 3, -1, -2):
        G.case('round', {'a': halves}, {'decimals': d}, lambda a, d=d: np.round(a, d), f'decimals {d}')
    G.case('round', {'a': normal((4, 5), 10.0)}, {'decimals': 2}, lambda a: np.round(a, 2), 'grid')
    G.case('sign', {'a': np.array([-2.0, -0.0, 0.0, 3.0, np.nan, np.inf, -np.inf])}, {}, lambda a: np.sign(a), 'signs')
    a, b = normal(12, 3.0), normal(12, 3.0)
    G.case('hypot', {'a': a, 'b': b}, {}, lambda a, b: np.hypot(a, b), 'vectors', exact=False)
    G.case('hypot', {'a': normal((3, 4)), 'b': np.array(2.5)}, {}, lambda a, b: np.hypot(a, b), 'grid and number', exact=False)
    G.case('hypot', {'a': np.array([np.inf, np.nan, 0.0, 1e300, 1e-300]), 'b': np.array([np.nan, np.inf, -0.0, 1e300, 1e-300])}, {},
           lambda a, b: np.hypot(a, b), 'edges', exact=False)
    G.case('clip', {'a': with_nan(normal(15, 2.0))}, {'lo': -1.0, 'hi': 1.0}, lambda a: np.clip(a, -1.0, 1.0), 'plain')
    G.case('clip', {'a': normal(6)}, {'lo': 1.0, 'hi': -1.0}, lambda a: np.clip(a, 1.0, -1.0), 'lo above hi')
    G.case('clip', {'a': normal(6)}, {'lo': None, 'hi': 0.5}, lambda a: np.clip(a, None, 0.5), 'no lower')
    G.case('clip', {'a': normal((3, 4))}, {'lo': -0.2, 'hi': 0.2}, lambda a: np.clip(a, -0.2, 0.2), 'grid')
    nf = np.array([np.nan, np.inf, -np.inf, 1.0, -0.0])
    G.case('nanToNum', {'a': nf}, {}, lambda a: np.nan_to_num(a), 'defaults')
    G.case('nanToNum', {'a': nf}, {'nan': -1.0, 'posinf': 9.0, 'neginf': -9.0}, lambda a: np.nan_to_num(a, nan=-1.0, posinf=9.0, neginf=-9.0), 'given')
    xp = np.sort(normal(9, 3.0))
    fp = normal(9, 2.0)
    G.case('interp', {'x': normal(20, 4.0), 'xp': xp, 'fp': fp}, {}, lambda x, xp, fp: np.interp(x, xp, fp), 'random', exact=False)
    G.case('interp', {'x': normal(10, 4.0), 'xp': xp, 'fp': fp}, {'left': -5.0, 'right': 99.0},
           lambda x, xp, fp: np.interp(x, xp, fp, left=-5.0, right=99.0), 'left right', exact=False)
    G.case('interp', {'x': np.array([0.0, 1.0, 1.0, 1.5, 2.0, np.nan, 3.0]), 'xp': np.array([0.0, 1.0, 1.0, 2.0, 2.0, 3.0]),
                      'fp': np.array([0.0, 5.0, 6.0, np.inf, 7.0, 8.0])}, {}, lambda x, xp, fp: np.interp(x, xp, fp), 'repeats, inf, nan', exact=False)
    G.case('interp', {'x': np.array([0.5, 1.5]), 'xp': np.array([0.0, 1.0, 2.0]), 'fp': np.array([np.inf, np.inf, -np.inf])}, {},
           lambda x, xp, fp: np.interp(x, xp, fp), 'inf runs', exact=False)
    G.case('interp', {'x': np.array([-1.0, 0.0, 1.0]), 'xp': np.array([0.0]), 'fp': np.array([5.0])}, {},
           lambda x, xp, fp: np.interp(x, xp, fp), 'one point', exact=False)
    # regression: one sample point and x NaN gives fp[0] in numpy's C code
    G.case('interp', {'x': np.array([np.nan, 0.0, 1.0]), 'xp': np.array([0.0]), 'fp': np.array([5.0])}, {},
           lambda x, xp, fp: np.interp(x, xp, fp), 'one point, x nan')
    G.case('interp', {'x': np.array([np.nan, -1.0]), 'xp': np.array([0.0]), 'fp': np.array([5.0])}, {'left': -3.0, 'right': 4.0},
           lambda x, xp, fp: np.interp(x, xp, fp, left=-3.0, right=4.0), 'one point, x nan, left right')
    G.case('interp', {'x': np.array([np.nan, 0.5]), 'xp': np.linspace(0, 1, 9), 'fp': normal(9)}, {},
           lambda x, xp, fp: np.interp(x, xp, fp), 'nine points, x nan', exact=False)
    c = (rng.random((4, 5)) < 0.5).astype(float)
    G.case('where', {'cond': c, 'x': normal((4, 5)), 'y': np.array(-1.0)}, {}, lambda cond, x, y: np.where(cond, x, y), 'grid and number')
    # regression: a NaN condition counts as true
    G.case('where', {'cond': np.array([np.nan, 0.0, 1.0, -0.0, -2.0]), 'x': np.ones(5), 'y': np.full(5, 2.0)}, {},
           lambda cond, x, y: np.where(cond, x, y), 'nan condition')
    G.case('where', {'cond': np.array([[np.nan, 0.0], [0.0, np.inf]]), 'x': np.array(1.0), 'y': np.array([[2.0, 3.0], [4.0, 5.0]])}, {},
           lambda cond, x, y: np.where(cond, x, y), 'nan condition, grid')
    # element-by-element functions (ufuncs)
    xs = np.array([-2.5, -1.0, -0.5, -0.0, 0.0, 0.3, 1.0, 2.5, 7.75, 1e-300, 1e300, np.nan, np.inf, -np.inf])
    unit = np.array([-1.0, -0.9, -0.5, -0.0, 0.0, 0.25, 0.5, 0.99, 1.0, 1.5, np.nan])
    for fn, f, inp, exact in [
        ('abs', np.abs, xs, True), ('sqrt', np.sqrt, xs, True), ('floor', np.floor, xs, True), ('ceil', np.ceil, xs, True),
        ('isfinite', np.isfinite, xs, True), ('isnan', np.isnan, xs, True), ('isinf', np.isinf, xs, True),
        ('exp', np.exp, np.array([-745.0, -2.0, -0.0, 0.5, 1.0, 3.25, 709.0, 710.0, np.nan, np.inf, -np.inf]), False),
        ('log', np.log, xs, False), ('degrees', np.degrees, xs, True), ('radians', np.radians, xs, True),
        ('sin', np.sin, xs[:-3], False), ('cos', np.cos, xs[:-3], False), ('tan', np.tan, xs[:-3], False),
        ('arctan', np.arctan, xs, False), ('arcsin', np.arcsin, unit, False), ('arccos', np.arccos, unit, False),
    ]:
        G.case(fn, {'a': inp}, {}, lambda a, f=f: f(a), 'edges', exact=exact)
        G.case(fn, {'a': normal((3, 4), 2.0)}, {}, lambda a, f=f: f(a), 'grid', exact=exact)
    ys = np.array([1.0, -1.0, 0.0, -0.0, 2.0, -3.0, np.inf, -np.inf, np.nan, 0.5])
    xs2 = np.array([1.0, 1.0, -1.0, -1.0, -0.0, 0.0, np.inf, 1.0, 1.0, np.nan])
    G.case('arctan2', {'a': ys, 'b': xs2}, {}, lambda a, b: np.arctan2(a, b), 'edges', exact=False)
    G.case('arctan2', {'a': normal((3, 4)), 'b': normal((3, 4))}, {}, lambda a, b: np.arctan2(a, b), 'grid', exact=False)
    p = np.array([1.0, np.nan, -2.0, np.nan, 3.0, -0.0, 5.0])
    q = np.array([2.0, 1.0, np.nan, np.nan, 3.0, 0.0, -np.inf])
    for fn, f in (('maximum', np.maximum), ('minimum', np.minimum), ('fmax', np.fmax), ('fmin', np.fmin)):
        G.case(fn, {'a': p, 'b': q}, {}, lambda a, b, f=f: f(a, b), 'nan')
        G.case(fn, {'a': normal((3, 4)), 'b': np.array(0.1)}, {}, lambda a, b, f=f: f(a, b), 'grid and number')
    m1 = rng.random((3, 4)) < 0.5
    m2 = rng.random((3, 4)) < 0.5
    G.case('logicalAnd', {'a': m1, 'b': m2}, {}, lambda a, b: np.logical_and(a, b), 'masks')
    G.case('logicalOr', {'a': m1, 'b': m2}, {}, lambda a, b: np.logical_or(a, b), 'masks')
    G.case('logicalNot', {'a': np.array([0.0, np.nan, 2.0, -0.0])}, {}, lambda a: np.logical_not(a), 'floats')
    G.write()


# ---------------------------------------------------------------------------------------------------------------

def np_make():
    G = Golden('np-make')
    for start, stop, num, ep in [(0.0, 1.0, 11, True), (0.0, 1.0, 10, False), (-3.3, 7.7, 7, True), (5.0, 5.0, 4, True),
                                 (1.0, 2.0, 1, True), (1.0, 2.0, 0, True), (0.0, 1e-300, 5, True), (2.0, -1.0, 50, True),
                                 (0.1, 0.7, 3, False), (0.0, 1.0, 1, False)]:
        G.case('linspace', {}, {'start': start, 'stop': stop, 'num': num, 'endpoint': ep},
               lambda start=start, stop=stop, num=num, ep=ep: np.linspace(start, stop, num, endpoint=ep))
    for args in [[10.0], [0.1, 1.0, 0.1], [1.0, 2.3, 0.13], [0.0, 1.0, 0.3], [5.0, 1.0, -0.7], [0.0, 0.3, 0.1],
                 [3.0, 3.0, 1.0], [-1.5, 2.5, 0.5]]:
        G.case('arange', {}, {'args': args}, lambda args=args: np.arange(*args).astype(float))
    G.case('meshgrid', {'x': normal(4), 'y': normal(3)}, {}, lambda x, y: tuple(np.meshgrid(x, y)))
    G.case('indices', {}, {'h': 3, 'w': 4}, lambda: tuple(np.indices((3, 4))))
    G.case('nonzero', {'a': np.array([[0.0, np.nan, 1.0], [-0.0, 2.0, 0.0]])}, {}, lambda a: tuple(np.nonzero(a)), 'floats with nan')
    G.case('nonzero', {'a': rng.random((4, 5)) < 0.4}, {}, lambda a: tuple(np.nonzero(a)), 'mask')
    G.case('nonzero', {'a': np.array([0.0, 3.0, 0.0, -1.0])}, {}, lambda a: tuple(np.nonzero(a)), 'vector')
    G.case('flatnonzero', {'a': np.array([[0.0, 1.0], [2.0, 0.0]])}, {}, lambda a: np.flatnonzero(a), 'grid')
    v, g = normal(9), normal((4, 6))
    for n in (1, 2, 5):
        G.case('diff', {'a': v}, {'n': n}, lambda a, n=n: np.diff(a, n=n))
    for axis in (0, 1):
        for n in (1, 2):
            G.case('diff', {'a': g}, {'n': n, 'axis': axis}, lambda a, n=n, axis=axis: np.diff(a, n=n, axis=axis))
    G.case('diff', {'a': g}, {'n': 1}, lambda a: np.diff(a), 'default axis is rows')
    for shift in (0, 1, -2, 7, 23):
        G.case('roll', {'a': v}, {'shift': shift}, lambda a, shift=shift: np.roll(a, shift))
        for axis in (None, 0, 1):
            G.case('roll', {'a': g}, {'shift': shift, 'axis': axis}, lambda a, shift=shift, axis=axis: np.roll(a, shift, axis=axis))
    small = normal(4)
    for mode in ('constant', 'edge', 'reflect', 'symmetric', 'wrap'):
        kw = {'mode': mode}
        if mode == 'constant':
            kw['constant_values'] = -7.5
        opt = {'mode': mode}
        if mode == 'constant':
            opt['constantValues'] = -7.5
        for pw in (2, [0, 3], [5, 9]):
            G.case('pad', {'a': small}, dict(opt, padWidth=pw), lambda a, pw=pw, kw=kw: np.pad(a, pw, **kw))
        for pw in (1, [2, 3], [[1, 0], [6, 2]]):
            G.case('pad', {'a': g}, dict(opt, padWidth=pw), lambda a, pw=pw, kw=kw: np.pad(a, pw, **kw), 'grid')
        G.case('pad', {'a': np.array([7.0])}, dict(opt, padWidth=3), lambda a, kw=kw: np.pad(a, 3, **kw), 'one value')
        G.case('pad', {'a': np.array([7.0, 8.0])}, dict(opt, padWidth=[5, 4]), lambda a, kw=kw: np.pad(a, [5, 4], **kw), 'two values, wide')
        G.case('pad', {'a': np.zeros(0)}, dict(opt, padWidth=1), lambda a, kw=kw: np.pad(a, 1, **kw), 'empty edge')
    long = normal(20)
    for k in (1, 2, 3, 4, 13):
        ker = normal(k)
        for mode in ('full', 'same', 'valid'):
            G.case('convolve', {'a': long, 'v': ker}, {'mode': mode}, lambda a, v, mode=mode: np.convolve(a, v, mode), f'kernel {k}', exact=False)
    G.case('convolve', {'a': np.zeros(0), 'v': np.ones(2)}, {'mode': 'full'}, lambda a, v: np.convolve(a, v), 'empty')
    G.case('gradient', {'f': normal(9)}, {}, lambda f: np.gradient(f), '1D', exact=False)
    G.case('gradient', {'f': normal(9), 'spacing': np.array(0.5)}, {}, lambda f, spacing: np.gradient(f, spacing), '1D spacing', exact=False)
    G.case('gradient', {'f': normal(9), 'spacing': np.arange(9) * 0.5}, {}, lambda f, spacing: np.gradient(f, spacing), '1D even coordinates', exact=False)
    G.case('gradient', {'f': normal(9), 'spacing': r12(np.cumsum(rng.random(9) + 0.1))}, {}, lambda f, spacing: np.gradient(f, spacing), '1D uneven coordinates', exact=False)
    G.case('gradient', {'f': normal((5, 6))}, {}, lambda f: np.gradient(f), '2D', exact=False)
    G.case('gradient', {'f': normal((5, 6)), 'spacing': np.array(0.25)}, {}, lambda f, spacing: np.gradient(f, spacing), '2D one spacing', exact=False)
    G.case('gradient', {'f': np.array([1.0, 4.0])}, {}, lambda f: np.gradient(f), 'two points', exact=False)
    G.case('gradient', {'f': np.array([1.0])}, {}, lambda f: np.gradient(f), 'one point')
    G.case('gradient2', {'f': normal((5, 6)), 's0': np.array(0.5), 's1': r12(np.cumsum(rng.random(6) + 0.1))}, {},
           lambda f, s0, s1: np.gradient(f, s0, s1), '2D per axis', exact=False)
    x = r12(rng.random(30) * 10)
    y = r12(0.3 * x ** 2 - x + rng.normal(0, 0.1, 30))
    for deg in (0, 1, 2, 3):
        G.case('polyfit', {'x': x, 'y': y}, {'deg': deg}, lambda x, y, deg=deg: np.polyfit(x, y, deg), f'deg {deg}', exact=False)
    G.case('polyfit', {'x': x, 'y': y, 'w': r12(rng.random(30) + 0.1)}, {'deg': 2}, lambda x, y, w: np.polyfit(x, y, 2, w=w), 'weights', exact=False)
    G.case('polyfit', {'x': np.array([1.0, 1.0, 2.0, 2.0]), 'y': np.array([1.0, 2.0, 3.0, 4.0])}, {'deg': 2},
           lambda x, y: np.polyfit(x, y, 2), 'rank short', exact=False)
    G.case('polyfit', {'x': np.array([2.0, 2.0, 2.0]), 'y': np.array([1.0, 2.0, 3.0])}, {'deg': 1},
           lambda x, y: np.polyfit(x, y, 1), 'rank short, x all equal', exact=False)
    xb = r12(530000 + rng.random(20) * 20)
    G.case('polyfit', {'x': xb, 'y': r12(0.01 * (xb - 530000) + 3 + rng.normal(0, 0.01, 20))}, {'deg': 1},
           lambda x, y: np.polyfit(x, y, 1), 'grid-reference x, ill-conditioned', exact=False)
    # regression: x all zero with deg >= 1 makes a column 0 / 0; numpy's lstsq refuses it
    G.case('polyfit', {'x': np.array([0.0, 0.0]), 'y': np.array([1.0, 2.0])}, {'deg': 1}, lambda x, y: np.polyfit(x, y, 1), 'x all zero')
    G.case('polyfit', {'x': np.array([0.0]), 'y': np.array([3.18])}, {'deg': 1}, lambda x, y: np.polyfit(x, y, 1), 'one point at zero')
    G.case('polyfit', {'x': np.array([0.0, 0.0]), 'y': np.array([1.0, 2.0])}, {'deg': 0}, lambda x, y: np.polyfit(x, y, 0), 'x all zero, deg 0', exact=False)
    G.case('polyfit', {'x': np.array([1.0, 2.0]), 'y': np.array([1.0, np.nan])}, {'deg': 1}, lambda x, y: np.polyfit(x, y, 1), 'nan in y', exact=False)
    G.case('polyval', {'p': normal(4), 'x': normal(6)}, {}, lambda p, x: np.polyval(p, x))
    m = normal((3, 25))
    G.case('cov', {'m': m}, {}, lambda m: np.cov(m), exact=False)
    G.case('cov', {'m': m}, {'ddof': 0}, lambda m: np.cov(m, ddof=0), exact=False)
    G.write()


# ---------------------------------------------------------------------------------------------------------------
# Arrays of three dimensions, blocks, stacks, repeats and the ufunc methods the candidates use.

def np_nd():
    G = Golden('np-nd')
    a3 = normal((3, 4, 5), 2.0)
    a3n = with_nan(normal((2, 3, 9), 2.0), 0.25)
    a3n[1, 2, :] = np.nan
    a3t = rng.integers(0, 3, (2, 3, 4)) * 1.0
    col3 = r12(np.array([1e16, 1, -1e16, 1, 1, 1, 1, 1.0]).reshape(1, 8, 1) * np.ones((2, 1, 1)))
    for label, a in (('3x4x5', a3), ('nan 2x3x9', a3n), ('ties 2x3x4', a3t), ('one column 2x8x1', col3)):
        for axis in (None, 0, 1, 2):
            opt = {} if axis is None else {'axis': axis}
            for fn, f in REDUCTIONS.items():
                if fn.startswith('arg') and axis is None:
                    continue
                G.case(fn, {'a': a}, opt, lambda a, f=f, axis=axis: f(a, axis=axis), label)
            G.case('var', {'a': a}, dict(opt, ddof=1), lambda a, axis=axis: np.var(a, axis=axis, ddof=1), label)
            for fn, f, q in (('percentile', np.percentile, 30.0), ('nanpercentile', np.nanpercentile, 30.0),
                             ('quantile', np.quantile, 0.75), ('nanquantile', np.nanquantile, 0.75)):
                G.case(fn, {'a': a, 'q': np.array(q)}, opt, lambda a, q, f=f, axis=axis: f(a, q, axis=axis), label)
            G.case('nanpercentile', {'a': a, 'q': np.array([5.0, 50.0])}, opt, lambda a, q, axis=axis: np.nanpercentile(a, q, axis=axis), label)
    # The candidates' block views: pad.reshape(m, b, m, b).transpose(0, 2, 1, 3).reshape(m, m, b * b)
    g = normal((6, 9), 3.0)
    gn = with_nan(normal((8, 8), 3.0), 0.2)
    G.case('blocks', {'a': g}, {'b': 3}, lambda a: a.reshape(2, 3, 3, 3).transpose(0, 2, 1, 3).reshape(2, 3, 9), '6x9 by 3')
    G.case('blocks', {'a': g}, {'b': 4}, lambda a: a.reshape(1, 4, 2, 4), 'not a multiple')
    G.case('blocksMedian', {'a': g}, {'b': 3}, lambda a: np.median(a.reshape(2, 3, 3, 3).transpose(0, 2, 1, 3).reshape(2, 3, 9), axis=2), 'median of blocks')
    G.case('blocksNanpercentile', {'a': gn}, {'b': 2, 'q': 20.0},
           lambda a: np.nanpercentile(a.reshape(4, 2, 4, 2).transpose(0, 2, 1, 3).reshape(4, 4, 4), 20.0, axis=2), 'nanpercentile of blocks')
    for op in ('min', 'max', 'mean', 'sum', 'any', 'all'):
        src = g if op not in ('any', 'all') else (rng.random((6, 9)) < 0.3)
        G.case('blockReduce', {'a': src}, {'k': 3, 'op': op}, lambda a, op=op: getattr(a.reshape(2, 3, 3, 3), op)(axis=(1, 3)), op)
    G.case('blockReduce', {'a': gn}, {'k': 2, 'op': 'min'}, lambda a: a.reshape(4, 2, 4, 2).min(axis=(1, 3)), 'min with nan')
    G.case('blockReduce', {'a': gn}, {'k': [2, 4], 'op': 'mean'}, lambda a: a.reshape(4, 2, 2, 4).mean(axis=(1, 3)), 'mean, 2 by 4 blocks')
    big = r12(rng.normal(0, 1, (20, 30)) * 10.0 ** rng.integers(-6, 7, (20, 30)))
    G.case('blockReduce', {'a': big}, {'k': 10, 'op': 'sum'}, lambda a: a.reshape(2, 10, 3, 10).sum(axis=(1, 3)), 'sum, mixed sizes')
    G.case('blockReduce', {'a': big[:, :10]}, {'k': 10, 'op': 'mean'}, lambda a: a.reshape(2, 10, 1, 10).mean(axis=(1, 3)), 'mean, one block across')
    G.case('blockReduce', {'a': g}, {'k': 4, 'op': 'min'}, lambda a: a.reshape(1, 4, 2, 4).min(axis=(1, 3)), 'not a multiple')
    # np.min([grid, grid, grid], axis=0) and np.maximum.reduce([...])
    s1, s2, s3 = normal((3, 4)), with_nan(normal((3, 4)), 0.2), normal((3, 4))
    G.case('stack', {'a': s1, 'b': s2, 'c': s3}, {}, lambda a, b, c: np.stack([a, b, c]), 'three grids')
    G.case('stack', {'a': normal(5), 'b': normal(5)}, {}, lambda a, b: np.stack([a, b]), 'two vectors')
    G.case('stackMin', {'a': s1, 'b': s2, 'c': s3}, {}, lambda a, b, c: np.min([a, b, c], axis=0), 'min of three grids')
    G.case('maximumReduce', {'a': s1, 'b': s2, 'c': s3}, {}, lambda a, b, c: np.maximum.reduce([a, b, c]), 'with nan')
    G.case('minimumReduce', {'a': s1, 'b': s2, 'c': s3}, {}, lambda a, b, c: np.minimum.reduce([a, b, c]), 'with nan')
    G.case('fmaxReduce', {'a': s1, 'b': s2, 'c': s3}, {}, lambda a, b, c: np.fmax.reduce([a, b, c]), 'with nan')
    # np.repeat(np.repeat(G, f, 0), f, 1)
    r = normal((2, 3))
    for reps, axis in ((3, 0), (2, 1), (2, None)):
        G.case('repeat', {'a': r}, {'repeats': reps, 'axis': axis}, lambda a, reps=reps, axis=axis: np.repeat(a, reps, axis=axis))
    G.case('repeat2', {'a': r}, {'f': 3}, lambda a: np.repeat(np.repeat(a, 3, 0), 3, 1), 'block upsampling')
    G.case('repeat', {'a': normal(4)}, {'repeats': [0, 1, 2, 3], 'axis': None}, lambda a: np.repeat(a, [0, 1, 2, 3]), 'per value')
    G.case('concatenate', {'a': normal(3), 'b': normal(0), 'c': normal(2)}, {}, lambda a, b, c: np.concatenate([a, b, c]), 'vectors')
    for axis in (0, 1):
        G.case('concatenate', {'a': normal((2, 3)), 'b': normal((2, 3))}, {'axis': axis}, lambda a, b, axis=axis: np.concatenate([a, b], axis=axis), 'grids')
    d = normal((4, 3))
    G.case('delete', {'a': d}, {'index': 1, 'axis': 0}, lambda a: np.delete(a, 1, axis=0), 'row')
    G.case('delete', {'a': d}, {'index': 2, 'axis': 1}, lambda a: np.delete(a, 2, axis=1), 'column')
    G.case('delete', {'a': normal(5)}, {'index': [0, 3], 'axis': None}, lambda a: np.delete(a, [0, 3]), 'vector')
    G.case('ix', {'a': normal((5, 6)), 'rows': np.array([4, 0, 2]), 'cols': np.array([1, 5])}, {}, lambda a, rows, cols: a[np.ix_(rows, cols)])
    acc = with_nan(normal(10), 0.15)
    for fn, f in (('maximumAccumulate', np.maximum.accumulate), ('minimumAccumulate', np.minimum.accumulate)):
        G.case(fn, {'a': normal(10)}, {}, lambda a, f=f: f(a), 'vector')
        G.case(fn, {'a': acc}, {}, lambda a, f=f: f(a), 'nan')
        G.case(fn, {'a': normal((3, 4))}, {}, lambda a, f=f: f(a), 'grid, default axis 0')
        G.case(fn, {'a': normal((3, 4))}, {'axis': 1}, lambda a, f=f: f(a, axis=1), 'grid, axis 1')
    idx = rng.integers(0, 6, 15)
    vals = normal(15)

    def at(f, base, i, v):
        b = base.copy()
        f(b, i, v)
        return b
    for fn, f in (('addAt', np.add.at), ('minimumAt', np.minimum.at), ('maximumAt', np.maximum.at)):
        G.case(fn, {'a': normal(7), 'idx': idx, 'v': vals}, {}, lambda a, idx, v, f=f: at(f, a, idx, v), 'vector', exact=fn != 'addAt')
    G.case('addAt2', {'a': np.zeros((3, 4)), 'rows': rng.integers(0, 3, 12), 'cols': rng.integers(0, 4, 12)}, {'v': 1.0},
           lambda a, rows, cols: at(np.add.at, a, (rows, cols), 1.0), 'counts')
    G.write()


# ---------------------------------------------------------------------------------------------------------------
# Linear algebra.

def exact_lstsq(a, b):
    """The least-squares answer in rational arithmetic (normal equations solved exactly), for full column rank."""
    A = [[Fraction(float(v)) for v in row] for row in a]
    B = [Fraction(float(v)) for v in b]
    n = len(A[0])
    M = [[sum(r[p] * r[q] for r in A) for q in range(n)] for p in range(n)]
    y = [sum(r[p] * bb for r, bb in zip(A, B)) for p in range(n)]
    for k in range(n):
        piv = next(j for j in range(k, n) if M[j][k] != 0)
        M[k], M[piv] = M[piv], M[k]
        y[k], y[piv] = y[piv], y[k]
        for j in range(k + 1, n):
            f = M[j][k] / M[k][k]
            for q in range(k, n):
                M[j][q] -= f * M[k][q]
            y[j] -= f * y[k]
    x = [Fraction(0)] * n
    for k in reversed(range(n)):
        x[k] = (y[k] - sum(M[k][q] * x[q] for q in range(k + 1, n))) / M[k][k]
    return np.array([float(v) for v in x])


def linalg_lstsq():
    G = Golden('linalg-lstsq')

    def ls(a, b, rcond):
        x, res, rank, s = np.linalg.lstsq(a, b, rcond=rcond)
        return (x, res, np.int64(rank), s)

    def add(label, a, b, rcond=None, truth=False):
        extra = {}
        a = r12(a)
        b = r12(b)
        if truth:
            extra['cond'] = str(float(np.linalg.cond(a)))
            extra['truth'] = enc(exact_lstsq(a, b), False)
        G.case('lstsq', {'a': a, 'b': b}, {'rcond': rcond}, lambda a, b: ls(a, b, rcond), label, exact=False, **extra)

    def plane(n, x0=0.0, y0=0.0, span=10.0, noise=0.05):
        x = x0 + rng.random(n) * span
        y = y0 + rng.random(n) * span
        z = 0.3 * (x - x0) - 0.2 * (y - y0) + 40 + rng.normal(0, noise, n)
        return np.stack([x, y, np.ones(n)], 1), z

    a, z = plane(60)
    add('plane', a, z, truth=True)
    a, z = plane(80, noise=0.0)
    add('exact plane', a, z, truth=True)
    a, z = plane(50)
    add('plane', a, z, 1e-3)
    add('rcond -1', a, z, -1.0)
    a, z = plane(120, 530000.0, 180000.0, 20.0)
    add('plane at grid reference (ill-conditioned)', a, z, truth=True)
    a, z = plane(40, 530000.0, 180000.0, 0.5)
    add('tiny patch at grid reference (very ill-conditioned)', a, z, truth=True)
    c = rng.random(30)
    add('nearly collinear columns', np.stack([c, c + 1e-7 * rng.random(30), np.ones(30)], 1), rng.normal(0, 1, 30), truth=True)
    c = r12(rng.random(25))
    add('rank short: x column twice', np.stack([c, c, np.ones(25)], 1), rng.normal(0, 1, 25))
    t = r12(rng.random(20))
    # Columns t and 2t: dependent in exact arithmetic, but rounding leaves a singular value near 1e-16 of the
    # largest, so at the default rcond numpy itself calls it full rank and answers with huge numbers that rounding
    # decides. With rcond 1e-10 the rank (2) and the minimum-norm answer are well defined.
    add('rank short: all on a line', np.stack([t, 2 * t, np.ones(20)], 1), rng.normal(0, 1, 20), 1e-10)
    add('rank short, three columns of b', np.stack([t, 2 * t, np.ones(20)], 1), rng.normal(0, 1, (20, 3)), 1e-10)
    a, z = plane(30)
    add('three columns of b', a, np.stack([z, -z, rng.normal(0, 1, 30)], 1))
    add('square', rng.normal(0, 1, (3, 3)), rng.normal(0, 1, 3), truth=True)
    add('one row', rng.normal(0, 1, (1, 3)), rng.normal(0, 1, 1))
    add('wide', rng.normal(0, 1, (2, 5)), rng.normal(0, 1, 2))
    add('zeros', np.zeros((4, 2)), np.ones(4))
    G.case('lstsq', {'a': np.zeros((0, 3)), 'b': np.zeros(0)}, {'rcond': None}, lambda a, b: ls(a, b, None), 'no rows', exact=False)
    # regressions: numpy refuses NaN or infinity in a; in b it answers NaN
    for label, a in (('nan in a', np.array([[np.nan, 1.0], [1.0, 2.0], [0.0, 1.0]])), ('inf in a', np.array([[np.inf, 1.0], [1.0, 2.0], [0.0, 1.0]]))):
        G.case('lstsq', {'a': a, 'b': np.ones(3)}, {'rcond': None}, lambda a, b: ls(a, b, None), label, exact=False)
    G.case('lstsq', {'a': np.array([[1.0, 2.0], [3.0, 4.0], [5.0, 7.0]]), 'b': np.array([1.0, np.nan, 2.0])}, {'rcond': None},
           lambda a, b: ls(a, b, None), 'nan in b', exact=False)
    for w in (False, True):
        a, z = plane(70)
        ins = {'x': r12(a[:, 0]), 'y': r12(a[:, 1]), 'z': r12(z)}
        if w:
            ins['weights'] = r12(rng.random(70) + 0.05)

        def fp(x, y, z, weights=None):
            A = np.stack([x, y, np.ones(len(x))], 1)
            if weights is None:
                return np.linalg.lstsq(A, z, rcond=None)[0]
            return np.linalg.lstsq(A * weights[:, None], z * weights, rcond=None)[0]
        G.case('fitPlane', ins, {}, fp, 'plane helper' + (', weights' if w else ''), exact=False)
    G.write()


def linalg_misc():
    G = Golden('linalg-misc')
    mats = {
        '1x1': np.array([[2.5]]),
        '3x3': normal((3, 3)),
        '4x4': normal((4, 4)),
        '5x5': normal((5, 5)),
        'needs pivoting': np.array([[0.0, 2.0, 1.0], [1.0, 1.0, 0.0], [3.0, 0.0, 1.0]]),
        'ill-conditioned': np.array([[1.0, 1.0], [1.0, 1.0 + 1e-10]]),
        'singular': np.array([[1.0, 2.0], [2.0, 4.0]]),
        # rows that add up: LU leaves a rounding-sized pivot, so numpy answers with huge numbers instead of refusing
        'singular int, rounding pivot': np.array([[-3.0, 1, -1], [-2, 0, -1], [-5, 1, -2]]),
        'singular int, rounding pivot 2': np.array([[1.0, 1, 1], [1, 2, 3], [2, 3, 4]]),
        'zeros': np.zeros((2, 2)),
    }
    k = 0
    while k < 6:
        a = rng.integers(-3, 4, (3, 3)).astype(float)
        a[2] = a[0] + a[1]
        try:
            np.linalg.solve(a, np.ones(3))
        except np.linalg.LinAlgError:
            continue
        mats[f'singular int {k}'] = a
        k += 1
    d5 = normal((5, 5), 0.1)
    d5[1] = d5[0]
    mats['5x5 row twice'] = d5
    for label, a in mats.items():
        n = len(a)
        G.case('solve', {'a': a, 'b': normal(n)}, {}, lambda a, b: np.linalg.solve(a, b), label, exact=False)
        G.case('solve', {'a': a, 'b': normal((n, 2))}, {}, lambda a, b: np.linalg.solve(a, b), label + ', two columns', exact=False)
        G.case('solve', {'a': a, 'b': normal((n, 3))}, {}, lambda a, b: np.linalg.solve(a, b), label + ', three columns', exact=False)
        G.case('inv', {'a': a}, {}, lambda a: np.linalg.inv(a), label, exact=False)
        G.case('det', {'a': a}, {}, lambda a: np.linalg.det(a), label, exact=False)
        for ord_ in (None, 'fro', 'nuc', 1, -1, 2, -2, 'inf', '-inf'):
            o = {'inf': np.inf, '-inf': -np.inf}.get(ord_, ord_) if isinstance(ord_, str) else ord_
            G.case('norm', {'a': a}, {} if ord_ is None else {'ord': ord_}, lambda a, o=o: np.linalg.norm(a, o), label, exact=False)
    G.case('det', {'a': np.zeros((0, 0))}, {}, lambda a: np.linalg.det(a), 'empty', exact=False)
    G.case('det', {'a': np.array([[1e200, 0], [0, 1e200]])}, {}, lambda a: np.linalg.det(a), 'overflow', exact=False)
    G.case('solve', {'a': np.array([[np.nan, 1.0], [1.0, 2.0]]), 'b': np.ones(2)}, {}, lambda a, b: np.linalg.solve(a, b), 'nan', exact=False)
    G.case('inv', {'a': np.array([[np.inf, 1.0], [1.0, 2.0]])}, {}, lambda a: np.linalg.inv(a), 'inf', exact=False)
    v = np.array([3.0, -4.0, 0.0, 1.5, -0.5])
    for ord_ in (None, 1, 0, 3, 0.5, 'inf', '-inf', -1):
        o = {'inf': np.inf, '-inf': -np.inf}.get(ord_, ord_) if isinstance(ord_, str) else ord_
        G.case('norm', {'a': v}, {} if ord_ is None else {'ord': ord_}, lambda a, o=o: np.linalg.norm(a, o), 'vector', exact=False)
    g = normal((3, 4))
    for axis in (0, 1):
        for ord_ in (None, 1, 'inf'):
            o = np.inf if ord_ == 'inf' else ord_
            G.case('norm', {'a': g}, {'axis': axis} if ord_ is None else {'axis': axis, 'ord': ord_},
                   lambda a, o=o, axis=axis: np.linalg.norm(a, o, axis=axis), 'axis', exact=False)
    sym = {'1x1': np.array([[3.0]])}
    b = normal((3, 3))
    sym['3x3'] = r12(b + b.T)
    b = normal((5, 5))
    sym['5x5'] = r12(b + b.T)
    pts = normal((40, 2))
    sym['2x2 covariance'] = r12(np.cov(pts.T))
    sym['diagonal'] = np.diag([3.0, -1.0, 2.0])
    sym['repeated value'] = np.diag([2.0, 2.0, 5.0])
    q, _ = np.linalg.qr(normal((3, 3)))
    sym['repeated, rotated'] = r12(q @ np.diag([1.0, 1.0, 4.0]) @ q.T)
    sym['ill-conditioned'] = np.array([[1.0, 1.0], [1.0, 1.0 + 1e-9]])
    sym['lower triangle only'] = np.tril(normal((3, 3)))
    for label, a in sym.items():
        uplo = 'L'
        G.case('eigh', {'a': a}, {}, lambda a: tuple(np.linalg.eigh(a)), label, exact=False)
    G.case('eigh', {'a': np.triu(normal((3, 3)))}, {'UPLO': 'U'}, lambda a: tuple(np.linalg.eigh(a, UPLO='U')), 'upper triangle', exact=False)
    for label, a in (('tall 7x3', normal((7, 3))), ('wide 3x6', normal((3, 6))), ('square 4x4', normal((4, 4))), ('column', normal((5, 1))),
                     ('rank short 6x3', np.stack([c := normal(6), 2 * c, normal(6)], 1)),
                     ('design matrix at grid reference', np.stack([530000 + rng.random(8) * 20, 180000 + rng.random(8) * 20, np.ones(8)], 1))):
        G.case('svd', {'a': r12(a)}, {}, lambda a: tuple(np.linalg.svd(a, full_matrices=False)), label, exact=False)
    G.case('svd', {'a': np.array([[np.nan, 1.0], [1.0, 2.0]])}, {}, lambda a: tuple(np.linalg.svd(a, full_matrices=False)), 'nan', exact=False)
    G.write()


if __name__ == '__main__':
    ONLY = os.environ.get('ONLY')
    if ONLY in (None, 'np'):
        np_stats()
        np_quantile()
        np_sort()
        np_elem()
        np_make()
        np_nd()
    if ONLY in (None, 'linalg'):
        linalg_lstsq()
        linalg_misc()
    if ONLY in (None, 'ndimage'):
        import sys
        sys.dont_write_bytecode = True  # leave no __pycache__ beside the golden files
        import ndimage_golden  # the image operations' cases, in the module beside this file
        ndimage_golden.main()
