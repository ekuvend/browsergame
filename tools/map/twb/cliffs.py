"""Walls and rock faces that the ground grid of the game is too coarse for.

The 1 m ground model shows a wall as a step: nearly all of the height difference lies within two or three cells.
A soil bank spreads it. A wall runs where the ground passes the middle of its step.
"""
from collections import defaultdict
from concurrent.futures import ProcessPoolExecutor

import numpy as np
import rasterio
import shapely
from scipy.ndimage import binary_closing, binary_propagation, gaussian_filter, maximum_filter, minimum_filter

from .config import CHUNK, E0, N0, TERRAIN_CELL
from .sources import dtm_sheets, fetch_dtm

TALL = 2.4      # lowest step that counts, m
SHARP = 0.62    # share of the step that lies within 2 m: this much begins a wall, LOOSE carries it on
LOOSE = 0.42
MEAN = 0.56     # of a whole wall
RISE, AREA = 2.1, 45  # what is lower or smaller is a heap or a ditch, m and m2
STEEP = 7.5     # a step of so much within 2 m is rock, however high it is, m
JOIN = 9.0      # m
SPAN = 7        # window that holds the whole step, cells
LENGTH = 9.0    # shortest wall, m


def _segments(f, ok):
    """Zero line of `f` as pieces of x, y in cells (marching squares), only in cells where `ok`. The high side is on the left."""
    a, b, c, d = f[:-1, :-1], f[:-1, 1:], f[1:, 1:], f[1:, :-1]
    use = ok[:-1, :-1] & ok[:-1, 1:] & ok[1:, 1:] & ok[1:, :-1]
    j, i = np.nonzero(use & ~((a > 0) == (b > 0)) | use & ~((c > 0) == (d > 0)) | use & ~((a > 0) == (d > 0)))
    a, b, c, d = a[j, i], b[j, i], c[j, i], d[j, i]
    cut = lambda p, q: p / np.where(p == q, 1, p - q)
    # Crossing on each side of the cell, going round: top, right, bottom, left.
    sides = [(a, b, lambda t: (i + t, j + 0 * t)), (b, c, lambda t: (i + 1 + 0 * t, j + t)),
             (c, d, lambda t: (i + 1 - t, j + 1 + 0 * t)), (d, a, lambda t: (i + 0 * t, j + 1 - t))]
    enter, leave = np.full((len(i), 2), np.nan), np.full((len(i), 2), np.nan)
    for p, q, at in sides:
        x, y = at(cut(p, q))
        down, up = (p > 0) & (q <= 0), (p <= 0) & (q > 0)
        enter[down] = np.column_stack([x, y])[down]
        leave[up] = np.column_stack([x, y])[up]
    good = ~np.isnan(enter[:, 0]) & ~np.isnan(leave[:, 0])
    return np.stack([enter[good], leave[good]], 1)


def _at(a, q):
    """Bilinear height at cells x, y. SciPy copies the whole sheet for this."""
    x, y = np.clip(q[:, 0], 0, a.shape[1] - 1.001), np.clip(q[:, 1], 0, a.shape[0] - 1.001)
    i, j = x.astype(int), y.astype(int)
    u, v = x - i, y - j
    return (a[j, i] * (1 - u) + a[j, i + 1] * u) * (1 - v) + (a[j + 1, i] * (1 - u) + a[j + 1, i + 1] * u) * v


def _sheet(sheet):
    with rasterio.open(fetch_dtm(sheet)) as r:
        left, top, a = r.bounds.left - E0, r.bounds.top - N0, r.read(1).astype("f4")
    a = np.where(a < -100, 0, a)
    hi, lo = maximum_filter(a, SPAN), minimum_filter(a, SPAN)
    step = maximum_filter(a, 3) - minimum_filter(a, 3)
    high = hi - lo
    tall = np.minimum(high, STEEP)
    weak = binary_closing((high > 0.6 * TALL) & (step > LOOSE * tall), np.ones((3, 3)))
    sharp = binary_propagation((high > TALL) & (step > SHARP * tall) & weak, np.ones((3, 3)), weak)
    mid = gaussian_filter((hi + lo) / 2, 0.8)
    seg = _segments(a - mid, sharp)
    if not len(seg):
        return []
    out = []
    lines = shapely.line_merge(shapely.multilinestrings(shapely.linestrings(np.round(seg, 3))), directed=True)
    for g in shapely.get_parts(lines):
        if g.length < LENGTH:
            continue
        c = shapely.get_coordinates(shapely.segmentize(shapely.simplify(g, 0.3), 3.0))
        if len(c) < 2:
            continue
        col, row = np.round(c).astype(int).T
        row, col = np.clip(row, 0, len(a) - 1), np.clip(col, 0, a.shape[1] - 1)
        if np.median(high[row, col]) < TALL or (step[row, col] / tall[row, col]).mean() < MEAN:
            continue
        # Heights two metres to either side: the left is high. Rows run south.
        d = np.gradient(c, axis=0)
        d /= np.maximum(np.hypot(*d.T), 1e-9)[:, None]
        side = np.column_stack([d[:, 1], -d[:, 0]]) * 2
        one, two = _at(a, c + side), _at(a, c - side)
        if np.median(one - two) < 0:
            one, two, c = two[::-1], one[::-1], c[::-1]
            side = -side[::-1]
        # A wall holds ground up. What falls off again behind it is a wall on its own or a heap.
        back = np.minimum(_at(a, c + 2 * side), _at(a, c + 3 * side))
        held = back - two > 0.6 * (one - two)
        cuts = np.flatnonzero(np.diff(held.astype(int))) + 1
        for k in np.split(np.arange(len(c)), cuts):
            if len(k) < 2 or not held[k[0]]:
                continue
            p, size = c[k], np.hypot(*np.diff(c[k], axis=0).T).sum()
            rise = np.median(one[k] - two[k])
            if rise < RISE or size < LENGTH or rise * size < AREA:
                continue
            out.append((np.column_stack([left + p[:, 0] + 0.5, top - p[:, 1] - 0.5]), np.minimum(one, two)[k], one[k]))
    return out


def _joined(walls):
    """Closes short gaps: a wall that goes on within JOIN metres is one wall, or a heap of snow would fill the gap."""
    if not walls:
        return walls
    first, last = np.array([w[0][0] for w in walls]), np.array([w[0][-1] for w in walls])
    ahead = np.array([(w[0][-1] - w[0][-2]) / max(np.hypot(*(w[0][-1] - w[0][-2])), 1e-9) for w in walls])
    tree, pairs = shapely.STRtree(shapely.points(first)), []
    for i, j in tree.query(shapely.points(last), predicate="dwithin", distance=JOIN).T:
        gap = first[j] - last[i]
        size = np.hypot(*gap)
        # Goes on, not back, and about as high.
        if i != j and (size < 1.5 or gap @ ahead[i] > 0.2 * size) and abs(walls[i][2][-1] - walls[j][2][0]) < 3 and abs(walls[i][1][-1] - walls[j][1][0]) < 3:
            pairs.append((size, i, j))
    after, before = {}, {}
    for _, i, j in sorted(pairs):
        if i not in after and j not in before:
            after[i], before[j] = j, i
    out, done = [], set()
    for start in [i for i in range(len(walls)) if i not in before] + list(range(len(walls))):
        chain = []
        while start is not None and start not in done:
            done.add(start)
            chain.append(walls[start])
            start = after.get(start)
        if chain:
            out.append(tuple(np.concatenate(v) for v in zip(*chain)))
    return out


def faces(bounds, near, log=print):
    """[(k, 2) points, (k,) foot heights, (k,) top heights]; x east, y north, the high side is on the left."""
    with ProcessPoolExecutor(3) as ex:
        out = [w for part in ex.map(_sheet, dtm_sheets(bounds, near)) for w in part]
    log(f"  cliffs: {len(out)} faces")
    out = _joined(out)
    log(f"  cliffs: {len(out)} after joining")
    return out


class Ledges:
    """Cuts the walls into the ground grid.

    A grid cell of 4 m turns a wall into a slope. So the grid goes on at foot level until it is past the wall, and a
    cap closes the top: the old surface of every cell that was lowered, cut along the wall. Cells where a wall
    ends keep their slope, and two triangles close the gap to the cut cell beside them.
    """

    def __init__(self, terrain, walls, blocked, log=print):
        self.t, self.low, cell = terrain, terrain.h.copy(), TERRAIN_CELL
        tree = shapely.STRtree(blocked)
        self.lines, self.foot, self.top = [], [], []
        for c, foot, top in walls:
            whole = shapely.linestrings(c)
            hit = blocked[tree.query(whole, predicate="intersects")]
            s = np.concatenate([[0], np.cumsum(np.hypot(*np.diff(c, axis=0).T))])
            for g in shapely.get_parts(shapely.difference(whole, shapely.union_all(hit)) if len(hit) else whole):
                if g.geom_type != "LineString" or g.length < 5:
                    continue
                p = shapely.get_coordinates(g)
                d = shapely.line_locate_point(whole, shapely.points(p))
                if d[-1] < d[0]:
                    p, d = p[::-1], d[::-1]
                self.lines.append(shapely.linestrings(p))
                self.foot.append(np.interp(d, s, foot))
                self.top.append(np.interp(d, s, top))
        self.lines = np.array(self.lines)
        self.at = [shapely.line_locate_point(g, shapely.points(shapely.get_coordinates(g))) for g in self.lines]

        seen = defaultdict(set)
        for k, g in enumerate(self.lines):
            p = shapely.get_coordinates(shapely.segmentize(g, 0.4))
            for rc in set(zip(*self._cell(p))):
                seen[rc].add(k)
        cut, crowded = {}, 0
        for rc, ks in seen.items():
            if len(ks) == 1 and 0 <= rc[0] < terrain.h.shape[0] - 1 and 0 <= rc[1] < terrain.h.shape[1] - 1:
                pieces = self._split(rc, next(iter(ks)))
                if pieces:
                    cut[rc] = pieces
            crowded += len(ks) > 1
        # A corner that is above one wall and below another cannot be both.
        whole = len(cut)
        while True:
            side = defaultdict(dict)
            for rc, (k, _, corners) in cut.items():
                for n, high in corners.items():
                    side[n][rc] = high
            bad = {rc for v in side.values() if len(set(v.values())) > 1 for rc in v}
            if not bad:
                break
            for rc in bad:
                del cut[rc]
        self.cut, self.cap, self.side = cut, {}, {n: next(iter(v.values())) for n, v in side.items()}
        for n, v in side.items():
            h, near = terrain.h[n], [self._heights(cut[rc][0], self._xy(n)) for rc in v]
            away, foot, top = min(near)
            if self.side[n]:
                self.cap[n] = max(h, top) if away < 2.5 else h
                self.low[n] = min(h, foot - 0.05)
            elif away < 3:
                self.low[n] = min(h, foot)
        # From here on the grid is the upper surface. `low` is what lies at the foot of the walls.
        terrain.h = self.low.copy()
        for n, z in self.cap.items():
            terrain.h[n] = z
        self.mask = np.zeros(terrain.h.shape, bool)
        for rc in cut:
            self.mask[rc] = True
        self.flagged = {(n[0] + i, n[1] + j) for n in self.cap for i in (-1, 0) for j in (-1, 0)}
        self.by_chunk = defaultdict(list)
        per = int(CHUNK / cell)
        for rc in self.flagged:
            # Row and column 1 of the grid are the edge of the first chunk.
            self.by_chunk[((rc[1] - 1) // per, (rc[0] - 1) // per)].append(rc)
        log(f"  ledges: {len(self.lines)} walls, {sum(g.length for g in self.lines) / 1000:.1f} km, {len(cut)} cells cut, {whole - len(cut)} given up, {crowded} with two walls, {len(self.by_chunk)} chunks")

    def _cell(self, p):
        return (np.floor((self.t.y1 - p[:, 1]) / TERRAIN_CELL).astype(int).tolist(),
                np.floor((p[:, 0] - self.t.x0) / TERRAIN_CELL).astype(int).tolist())

    def _xy(self, n):
        return self.t.x0 + n[1] * TERRAIN_CELL, self.t.y1 - n[0] * TERRAIN_CELL

    def _heights(self, k, xy):
        """Distance to wall k and its foot and top there."""
        p = shapely.points(*xy)
        d = shapely.line_locate_point(self.lines[k], p)
        return float(shapely.distance(self.lines[k], p)), float(np.interp(d, self.at[k], self.foot[k])), float(np.interp(d, self.at[k], self.top[k]))

    def _is_high(self, k, x, y):
        """Left of the wall?"""
        g, p = self.lines[k], shapely.points(x, y)
        d = shapely.line_locate_point(g, p)
        a, b = (shapely.get_coordinates(shapely.line_interpolate_point(g, max(0, min(g.length, d + e))))[0] for e in (-0.3, 0.3))
        return (b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0]) > 0

    def _split(self, rc, k):
        x, y = self._xy(rc)
        box = shapely.box(x, y - TERRAIN_CELL, x + TERRAIN_CELL, y)
        parts = shapely.get_parts(shapely.polygonize([shapely.union_all([box.exterior, self.lines[k].intersection(box)])]))
        parts = [q for q in parts if q.area > 0.02]
        if len(parts) < 2:
            return None
        high = [self._is_high(k, *shapely.get_coordinates(shapely.point_on_surface(q))[0]) for q in parts]
        if all(high) or not any(high):
            return None
        corners = {}
        for n in ((rc[0], rc[1]), (rc[0], rc[1] + 1), (rc[0] + 1, rc[1]), (rc[0] + 1, rc[1] + 1)):
            p = shapely.points(*self._xy(n))
            corners[n] = high[int(np.argmin([shapely.distance(q, p) for q in parts]))]
        return k, [q for q, h in zip(parts, high) if h], corners

    def _surface(self, n):
        return float(self.cap.get(n, self.low[n]))

    def sample(self, x, y, z):
        """Corrects heights `z` taken from the plain grid in cells with a wall."""
        x, y = np.broadcast_arrays(np.asarray(x, float), np.asarray(y, float))
        out, x, y = np.array(z, float), x.ravel(), y.ravel()
        flat = out.reshape(-1)
        r, c = (np.array(v, int) for v in self._cell(np.column_stack([x, y])))
        inside = np.nonzero((r >= 0) & (c >= 0) & (r < self.mask.shape[0]) & (c < self.mask.shape[1]))[0]
        for i in inside[self.mask[r[inside], c[inside]]]:
            k, _, corners = self.cut[r[i], c[i]]
            if not self._is_high(k, x[i], y[i]):
                flat[i] = self._grid(self.low, x[i], y[i])
                continue
            # On top: between the edge of the wall and the corners of the cell.
            away, _, top = self._heights(k, (x[i], y[i]))
            up = [self.cap[n] for n, high in corners.items() if high]
            flat[i] = top + (np.mean(up) - top) * min(1, away / 2.8) if up else top
        return out

    def _grid(self, h, x, y):
        u, v = (x - self.t.x0) / TERRAIN_CELL, (self.t.y1 - y) / TERRAIN_CELL
        j, i = int(u), int(v)
        a, b = u - j, v - i
        return (h[i, j] * (1 - a) + h[i, j + 1] * a) * (1 - b) + (h[i + 1, j] * (1 - a) + h[i + 1, j + 1] * a) * b

    def chunk(self, i, j):
        """For chunk column i, row j of the region: cap triangles and wall quads as x, y, z points, three and four in a row."""
        cap, face, shut = [], [], []
        for rc in sorted(self.by_chunk.get((i, j), [])):
            a, b, d, e = rc, (rc[0], rc[1] + 1), (rc[0] + 1, rc[1]), (rc[0] + 1, rc[1] + 1)
            at = {self._xy(n): self._surface(n) for n in (a, b, d, e)}
            if rc not in self.cut:
                P = {n: (*self._xy(n), self._surface(n)) for n in (a, b, d, e)}
                cap += [P[a], P[d], P[b], P[b], P[d], P[e]]
                continue
            k, pieces, corners = self.cut[rc]
            for q in pieces:
                for tri in shapely.get_parts(shapely.constrained_delaunay_triangles(q)):
                    c = shapely.get_coordinates(tri)[:3]
                    if (c[1, 0] - c[0, 0]) * (c[2, 1] - c[0, 1]) - (c[1, 1] - c[0, 1]) * (c[2, 0] - c[0, 0]) < 0:
                        c = c[::-1]
                    for x, y in c.tolist():
                        z = next((v for (px, py), v in at.items() if abs(px - x) + abs(py - y) < 1e-6), None)
                        cap.append((x, y, self._heights(k, (x, y))[2] if z is None else z))
            x, y = self._xy(rc)
            inside = self.lines[k].intersection(shapely.box(x, y - TERRAIN_CELL, x + TERRAIN_CELL, y))
            for g in shapely.get_parts(inside):
                if g.geom_type != "LineString" or g.length < 0.01:
                    continue
                c = shapely.get_coordinates(g)
                d0, d1 = shapely.line_locate_point(self.lines[k], shapely.points(c[[0, -1]]))
                c = c if d1 > d0 else c[::-1]
                h = [self._heights(k, p) for p in c]
                for (p, (_, f0, t0)), (q, (_, f1, t1)) in zip(zip(c, h), zip(c[1:], h[1:])):
                    face += [(*p, f0 - 0.5), (*q, f1 - 0.5), (*q, t1), (*p, t0)]
            for n, m, other in ((a, b, (rc[0] - 1, rc[1])), (d, e, (rc[0] + 1, rc[1])), (a, d, (rc[0], rc[1] - 1)), (b, e, (rc[0], rc[1] + 1))):
                if other in self.cut or corners[n] == corners[m]:
                    continue
                up, dn = (n, m) if corners[n] else (m, n)
                edge = shapely.linestrings([self._xy(up), self._xy(dn)])
                pts = shapely.get_coordinates(self.lines[k].intersection(edge))
                if not len(pts):
                    continue
                x, y = pts[0]
                _, foot, top = self._heights(k, (x, y))
                U, D = (*self._xy(up), self._surface(up)), (*self._xy(dn), self._surface(dn))
                u = np.hypot(x - U[0], y - U[1]) / TERRAIN_CELL
                mid = U[2] + (D[2] - U[2]) * u
                shut += [U, (x, y, top), (x, y, mid), (x, y, mid), (x, y, foot - 0.5), D]
        return (np.array(v, float).reshape(-1, 3) for v in (cap, face, shut))
