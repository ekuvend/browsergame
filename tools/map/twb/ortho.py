"""Road paint measured in the national 10 cm orthophoto.

The photo itself is not shipped. Only the measured lines are, as a small file
in tools/map/data, so a normal map build does not need the 1.3 GB of photos.
"""
from concurrent.futures import ProcessPoolExecutor

import numpy as np
import rasterio
import shapely
from rasterio.windows import Window
from scipy.ndimage import gaussian_filter1d, map_coordinates, median_filter, uniform_filter1d

from .config import CACHE, E0, N0

PX = 10          # pixels per metre
DS, DT = 0.2, 0.1
WINDOW = 24.0    # metres of road averaged for one look
HOP = 6.0
_open = {}


def check_sheets(bounds):
    """Names of the 1 x 1 km sheets that are not in the cache.

    The geoportal turns Python's own downloader away, so the photos are fetched
    by hand, as its guide for bulk downloads describes. See tools/map/README.md.
    """
    xs = range(int((bounds[0] + E0) // 1000), int((bounds[2] + E0) // 1000) + 1)
    ys = range(int((bounds[1] + N0) // 1000), int((bounds[3] + N0) // 1000) + 1)
    return [n for y in ys for x in xs if not (CACHE / "ortho" / f"{(n := f'{y - 6000}{x}')}.tif").exists()]


def _sheet(name):
    if name not in _open:
        p = CACHE / "ortho" / f"{name}.tif"
        _open[name] = rasterio.open(p) if p.exists() else None
    return _open[name]


def photo(x0, y0, x1, y1):
    """RGB pixels of a box in the pipeline frame, with its left and top edge."""
    c0, r0 = int(np.floor((x0 + E0) * PX)), int(np.floor((y0 + N0) * PX))
    c1, r1 = int(np.ceil((x1 + E0) * PX)), int(np.ceil((y1 + N0) * PX))
    out = np.zeros((r1 - r0, c1 - c0, 3), "u1")
    side = 1000 * PX
    for a in range(c0 // side, (c1 - 1) // side + 1):
        for b in range(r0 // side, (r1 - 1) // side + 1):
            src = _sheet(f"{b - 6000}{a}")
            if src is None:
                continue
            u0, u1 = max(c0, a * side), min(c1, (a + 1) * side)
            v0, v1 = max(r0, b * side), min(r1, (b + 1) * side)
            d = src.read((1, 2, 3), window=Window(u0 - a * side, (b + 1) * side - v1, u1 - u0, v1 - v0))
            out[r1 - v1:r1 - v0, u0 - c0:u1 - c0] = np.moveaxis(d, 0, 2)
    return out, c0 / PX - E0, r1 / PX - N0


def frame(line, s):
    """Points and right-hand normals along a line."""
    p = shapely.get_coordinates(shapely.line_interpolate_point(line, s))
    a = shapely.get_coordinates(shapely.line_interpolate_point(line, np.clip(s - 1.5, 0, line.length)))
    b = shapely.get_coordinates(shapely.line_interpolate_point(line, np.clip(s + 1.5, 0, line.length)))
    q = b - a
    q /= np.maximum(np.hypot(*q.T), 1e-6)[:, None]
    return p, np.column_stack([q[:, 1], -q[:, 0]])


def strip(line, half, s0=0.0, s1=None):
    """Straightened photo of a road, rows along it. Darkest channel, since paint is white."""
    s = np.arange(s0, line.length if s1 is None else s1, DS)
    t = np.arange(-half, half + DT / 2, DT)
    p, n = frame(line, s)
    X, Y = p[:, None, 0] + t * n[:, None, 0], p[:, None, 1] + t * n[:, None, 1]
    rgb, left, top = photo(X.min() - 1, Y.min() - 1, X.max() + 1, Y.max() + 1)
    at = np.stack([(top - Y) * PX - 0.5, (X - left) * PX - 0.5])
    return map_coordinates(rgb.min(-1).astype("f4"), at, order=1, mode="nearest"), s, t


def ridge(L, axis=1, size=13):
    """How much a thin line stands out from the asphalt next to it, 0..1."""
    m = median_filter(L, (1, size) if axis else (size, 1))
    return np.clip((L - m) / (0.35 * m + 18), 0, 1)


def _look(G, t, half):
    """Peaks of one window as {t: strength}. Paint has to show in two thirds of it."""
    k = max(1, len(G) // 3)
    parts = np.sort([G[i * k:(i + 1) * k].mean(0) for i in range(3)], axis=0)
    p = gaussian_filter1d(parts[1] * 0.6 + G.mean(0) * 0.4, 0.8)
    floor = median_filter(p, 31)
    out = []
    for i in range(2, len(p) - 2):
        if p[i] >= p[i - 1] and p[i] > p[i + 1] and p[i] > 0.07 and p[i] > 2.2 * floor[i] and abs(t[i]) < half:
            d = p[i - 1] - 2 * p[i] + p[i + 1]
            out.append((t[i] + (0.5 * (p[i - 1] - p[i + 1]) / d if d else 0) * DT, p[i]))
    return out


def _rhythm(on):
    """(dash, gap) in metres from a paint signal along the line. (0, 0) = solid."""
    x = uniform_filter1d(on, 3)
    hi, lo = np.percentile(x, 90), np.percentile(x, 10)
    duty = float((x > (hi + lo) / 2).mean())
    if duty > 0.78 or lo > 0.55 * hi:
        return 0.0, 0.0
    y = x - x.mean()
    n = len(y)
    lags = np.arange(int(1.5 / DS), min(int(13 / DS), n // 2))
    if len(lags) < 5:
        return 1.0, 3.0
    c = np.array([(y[:n - k] * y[k:]).mean() for k in lags]) / (y.var() + 1e-9)
    # The first strong peak; multiples of the period score about the same.
    best = c.max()
    period = 4.0
    for i in range(1, len(c) - 1):
        if c[i] >= c[i - 1] and c[i] > c[i + 1] and c[i] > 0.7 * best and best > 0.15:
            period = lags[i] * DS
            break
    dash = float(np.clip(duty * period, 0.5, period * 0.75))
    return dash, period - dash


def lines_of(job):
    """[(knots s, knots t, dash, gap, strength)] for one road."""
    wkb, half = job
    line = shapely.from_wkb(wkb)
    try:
        L, s, t = strip(line, half + 1.2)
    except Exception:
        return []
    if L.max() < 5:
        return []
    G = ridge(L)
    size, hop = int(WINDOW / DS), int(HOP / DS)
    starts = range(0, max(1, len(G) - size + 1), hop)
    tracks = []
    for a in starts:
        mid = s[min(a + size // 2, len(s) - 1)]
        for pos, power in _look(G[a:a + size], t, half):
            best = None
            for tr in tracks:
                if mid - tr[-1][0] <= 2.5 * HOP and tr[-1][0] < mid and abs(tr[-1][1] - pos) < 0.4:
                    if best is None or abs(tr[-1][1] - pos) < abs(best[-1][1] - pos):
                        best = tr
            (best.append if best is not None else lambda v: tracks.append([v]))((mid, pos, power))
    out = []
    for tr in tracks:
        if len(tr) < min(3, len(starts)):
            continue
        ks, kt, kp = np.array(tr).T
        a, b = max(0.0, ks[0] - WINDOW / 2 + 3), min(line.length, ks[-1] + WINDOW / 2 - 3)
        if len(starts) == 1:
            a, b = 0.0, line.length
        rows = np.nonzero((s >= a) & (s <= b))[0]
        cols = np.interp(s[rows], ks, kt)
        j = np.rint((cols - t[0]) / DT).astype(int)
        on = np.max([G[rows, np.clip(j + d, 0, len(t) - 1)] for d in (-1, 0, 1)], axis=0)
        # Wear and shade break lines up; look at short pieces for the pattern.
        dash, gap = _rhythm(on)
        out.append((ks.round(1).tolist(), kt.round(2).tolist(), round(dash, 1), round(gap, 1),
                    round(float(kp.mean()), 3), round(a, 1), round(b, 1)))
    return out


# Arrow shapes: metres forward, metres right. The same table draws them.
def _stem(*pts, w=0.11):
    return shapely.buffer(shapely.linestrings(pts), w, cap_style="flat", join_style="mitre")


def arrow_shapes():
    ahead = [_stem((0, 0), (1.85, 0)), shapely.polygons([(1.8, -0.36), (1.8, 0.36), (3.0, 0)])]
    turn = [_stem((0, 0), (1.35, 0), (2.15, 0.55)), shapely.polygons([(1.55, 0.48), (2.95, 0.48), (2.35, 1.02)])]
    side = [_stem((0, 0), (1.85, 0)), _stem((0.45, 0), (1.05, 0.5)), shapely.polygons([(0.35, 0.45), (1.7, 0.45), (1.05, 1.0)])]
    flip = lambda parts: [shapely.transform(p, lambda c: c * [1, -1]) for p in parts]
    u = shapely.union_all
    return {"ahead": u(ahead), "right": u(turn), "left": u(flip(turn)),
            "ahead_right": u(ahead + side), "ahead_left": u(ahead + flip(side))}


ARROWS = list(arrow_shapes())
_A0, _A1, _B = -0.5, 3.5, 1.4


def _templates(size):
    """Painted share of each 10 cm cell. Fast roads use arrows of twice the size."""
    f = 0.05
    a, b = np.meshgrid(np.arange(_A0 * size, _A1 * size - 1e-6, f) + f / 2,
                       np.arange(-_B * size, _B * size - 1e-6, f) + f / 2, indexing="ij")
    out = []
    for g in arrow_shapes().values():
        m = shapely.contains_xy(g, a / size, b / size).astype("f4")
        out.append(m.reshape(m.shape[0] // 2, 2, m.shape[1] // 2, 2).mean((1, 3)))
    return out


def _tell(k, size):
    """Cells that tell an arrow from a dash: head wings (painted) and stem sides (bare)."""
    a = (np.arange(_A0 * size, _A1 * size - 1e-6, 0.1)[:, None] + 0.05) / size
    b = (np.arange(-_B * size, _B * size - 1e-6, 0.1)[None] + 0.05) / size
    name = ARROWS[k]
    side = {"right": 1, "left": -1}.get(name.split("_")[-1], 0)
    b = b * (side or 1)
    head = (a > 1.85) & (a < 2.15) & (np.abs(b) > 0.12) & (np.abs(b) < 0.3)
    turn = (a > 0.7 if "_" in name else a > 1.9) & (a < 1.4 if "_" in name else a < 2.6) & (b > 0.5) & (b < 0.72)
    wings = head if name == "ahead" else turn if "_" not in name else head | turn
    bare = (a > 0) & (a < 1.5) & (b < -0.25) & (b > -0.7) | (a < -0.15) | (a > 3.15)
    if name == "ahead":
        bare |= (a > 0) & (a < 1.5) & (b > 0.25) & (b < 0.7)
    return np.broadcast_to(wings, (a.size, b.size)), np.broadcast_to(bare, (a.size, b.size))


def arrows_of(job):
    """[(s, t, direction, shape index, score, size)] of turn arrows. s, t is the foot of the arrow."""
    from scipy.signal import fftconvolve
    wkb, half, oneway = job
    line = shapely.from_wkb(wkb)
    try:
        G = _fine(line, half, size=25)
    except Exception:
        return []
    if G is None:
        return []
    t0 = -half
    found = []
    ones = None
    for sign in (1,) if oneway else (1, -1):
        g = G if sign > 0 else G[::-1, ::-1]
        for size, k, m in ((z, k, m) for z in (1, 2) for k, m in enumerate(_templates(z))):
            if g.shape[0] <= m.shape[0] or g.shape[1] <= m.shape[1]:
                continue
            ones = np.ones_like(m) / m.size
            z = m - m.mean()
            top = fftconvolve(g, z[::-1, ::-1], mode="valid")
            mean = fftconvolve(g, ones, mode="valid")
            var = np.maximum(fftconvolve(g * g, ones, mode="valid") - mean ** 2, 1e-3)
            c = top / np.sqrt(var * m.size * (z * z).sum())
            wings, bare = _tell(k, size)
            for i, j in zip(*np.nonzero(c > (0.78 if k == 0 else 0.5))):
                q = g[i:i + m.shape[0], j:j + m.shape[1]]
                inside = q[m > 0.9].mean()
                # A lane dash is a stem without a head.
                if inside < 0.2 or q[wings].mean() < 0.55 * inside or q[bare].mean() > 0.3 * inside:
                    continue
                s = i * 0.1 - _A0 * size
                t = t0 + j * 0.1 + _B * size
                if not oneway and t < 0.6:
                    continue
                found.append((s, t, sign, k, float(c[i, j]), size))
    found.sort(key=lambda f: -f[4])
    # Arrows come in rows. A turn arrow on its own must be very clear: cars look alike.
    rows = [(f[0], f[1], f[2]) for f in found if f[3] == 0]
    found = [f for f in found if f[3] == 0 or f[4] > 0.75
             or any(r[2] == f[2] and abs(r[0] - f[0]) < 1.2 * f[5] and 2.3 < abs(r[1] - f[1]) < 11 for r in rows)]
    keep = []
    for f in found:
        s = f[0] if f[2] > 0 else line.length - f[0]
        t = f[1] * f[2]
        if all(abs(s - q[0]) > 6 or abs(t - q[1]) > 1.6 for q in keep):
            keep.append((round(s, 1), round(t, 2), f[2], f[3], round(f[4], 2), f[5]))
    return keep


def _fine(line, half, s0=0.0, s1=None, axis=1, size=13):
    s = np.arange(s0, line.length if s1 is None else s1, 0.1)
    if len(s) < 45:
        return None
    t = np.arange(-half, half + 0.05, 0.1)
    p, n = frame(line, s)
    X, Y = p[:, None, 0] + t * n[:, None, 0], p[:, None, 1] + t * n[:, None, 1]
    rgb, left, top = photo(X.min() - 1, Y.min() - 1, X.max() + 1, Y.max() + 1)
    L = map_coordinates(rgb.min(-1).astype("f4"), np.stack([(top - Y) * PX - 0.5, (X - left) * PX - 0.5]),
                        order=1, mode="nearest")
    if L.max() < 5:
        return None
    return ridge(L, axis, size)


def zebra_of(job):
    """Zebra near a mapped crossing: (s centre, length, score) or None, plus stop lines
    [(s, direction, score)] on its approaches."""
    wkb, half, at, oneway = job
    line = shapely.from_wkb(wkb)
    a, b = max(0.0, at - 14), min(line.length, at + 14)
    try:
        G = _fine(line, half, a, b, size=9)
        H = _fine(line, half, a, b, axis=0, size=15)
    except Exception:
        return None, []
    if G is None:
        return None, []
    s = a + np.arange(len(G)) * 0.1
    t = np.arange(G.shape[1]) * 0.1 - half
    inner = np.abs(t) < half - 0.4
    g = uniform_filter1d(G, 9, axis=0)[:, inner]
    g = g - g.mean(1, keepdims=True)
    # Bars repeat every metre or so across the road.
    best = np.zeros(len(g))
    for pitch in (0.9, 1.0, 1.1, 1.2):
        w = np.exp(2j * np.pi * t[inner] / pitch)
        best = np.maximum(best, np.abs(g @ w) / len(w))
    near = np.abs(s - at) < 7
    e = np.where(near, best, 0)
    k = int(e.argmax())
    z = None
    if e[k] > 0.075:
        lo = hi = k
        while lo > 0 and best[lo - 1] > 0.5 * e[k]:
            lo -= 1
        while hi < len(best) - 1 and best[hi + 1] > 0.5 * e[k]:
            hi += 1
        size = float(s[hi] - s[lo])
        if 1.8 < size < 9:
            z = (round(float(s[lo] + s[hi]) / 2, 1), round(size, 1), round(float(e[k]), 3))
    c, reach = (z[0], z[1] / 2) if z else (at, 1.5)
    stops = []
    for sign in (1,) if oneway else (1, -1):
        side = np.abs(t) < half - 0.5 if oneway else (t * sign > 0.4) & (np.abs(t) < half - 0.5)
        if side.sum() < 15:
            continue
        # A stop line is unbroken; the median across the lane ignores stray paint.
        p = np.percentile(H[:, side], 35, axis=1) * 0.5 + H[:, side].mean(1) * 0.5
        d = (c - s) * sign - reach
        p = np.where((d > 0.5) & (d < 9), p, 0)
        k = int(p.argmax())
        if p[k] > 0.2:
            stops.append((round(float(s[k]), 1), sign, round(float(p[k]), 2)))
    return z, stops


def run(fn, jobs):
    with ProcessPoolExecutor(4) as ex:
        return list(ex.map(fn, jobs, chunksize=8))
