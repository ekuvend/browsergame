"""Bare-ground height grid. A provider returns heights for a regular grid.

`landboard_ground` reads the national 1 m lidar terrain model (Estonia only).

`copernicus_ground` works anywhere, but GLO-30 is a 30 m *surface* model: roofs
and tree tops are in it. We estimate how much buildings and woods lift it
(regression on the region itself) and take that away.
"""
from concurrent.futures import ProcessPoolExecutor
from functools import partial

import numpy as np
import rasterio
import shapely
from rasterio.features import rasterize
from rasterio.transform import from_origin
from scipy.ndimage import binary_dilation, find_objects, gaussian_filter, label, map_coordinates, maximum_filter, minimum_filter

from .config import E0, N0
from .sources import dtm_sheets, fetch_copernicus, fetch_dtm, to_lonlat

STEP = 8.0
PIT_WIDE, PIT_DEEP, PIT_AREA = 21, 1.2, 700  # m, m, m2
CLEAR = 9.0     # from the middle of a street, m


class HeightGrid:
    """Heights at (x0 + i*step, y1 - j*step), bilinear sampling."""

    def __init__(self, x0, y1, step, data, exact=False):
        self.exact = exact  # real ground: ramps and banks are in it
        self.x0, self.y1, self.step, self.data = x0, y1, step, data

    def sample(self, x, y):
        cols = (np.asarray(x, float) - self.x0) / self.step
        rows = (self.y1 - np.asarray(y, float)) / self.step
        return map_coordinates(self.data, [rows, cols], order=1, mode="nearest")


def ground_sheet(sheet, keep=None):
    """West edge, north edge (game metres) and heights of one 1 m sheet, without its pits.

    Cellar stairs, light wells and building pits are holes a few metres wide. On the game's 4 m grid they become
    odd funnels, so they get a lid. Holes by a street or with water in them (`keep`) stay open.
    """
    with rasterio.open(fetch_dtm(sheet)) as r:
        assert r.res == (1.0, 1.0)
        left, top, a = round(r.bounds.left - E0), round(r.bounds.top - N0), r.read(1).astype("f4")
    a = np.where(a < -100, 0, a)
    lid = minimum_filter(maximum_filter(a, PIT_WIDE), PIT_WIDE)
    marks, _ = label(lid - a > PIT_DEEP)
    tree, n = shapely.STRtree(keep if keep is not None else []), 0
    for k, (rows, cols) in enumerate(find_objects(marks), 1):
        # A little margin, to see the rim.
        rows, cols = slice(max(rows.start - 3, 0), rows.stop + 3), slice(max(cols.start - 3, 0), cols.stop + 3)
        pit = marks[rows, cols] == k
        if not 12 <= pit.sum() <= PIT_AREA:
            continue
        rim = binary_dilation(pit, iterations=3) & ~binary_dilation(pit)
        # Closed all round, or it is a slope or the foot of a wall.
        if np.percentile(a[rows, cols][rim], 8) < np.median(a[rows, cols][pit]) + PIT_DEEP:
            continue
        box = shapely.box(left + cols.start, top - rows.stop, left + cols.stop, top - rows.start)
        near = tree.query(box, predicate="dwithin", distance=CLEAR)
        if len(near):
            j, i = np.nonzero(pit)
            if shapely.dwithin(shapely.union_all(tree.geometries[near]), shapely.points(left + cols.start + i + 0.5, top - rows.start - j - 0.5), CLEAR).any():
                continue
        edge = binary_dilation(pit, iterations=2)
        a[rows, cols][edge] = lid[rows, cols][edge]
        n += 1
    return left, top, a, n


def landboard_ground(bounds, near=None, log=print, keep=None):
    """1 m model averaged to 2 m. No data (open sea) becomes 0."""
    step = 2
    x0, y0, x1, y1 = (int(np.floor(bounds[0] / step) * step), int(np.floor(bounds[1] / step) * step),
                      int(np.ceil(bounds[2] / step) * step), int(np.ceil(bounds[3] / step) * step))
    out = np.zeros(((y1 - y0) // step, (x1 - x0) // step), "f4")
    sheets = list(dtm_sheets(bounds, near))
    with ProcessPoolExecutor(3) as ex:
        found = list(ex.map(partial(ground_sheet, keep=keep), sheets))
    for left, top, a, _ in found:
        assert left % step == x0 % step and top % step == y1 % step
        a = a.reshape(a.shape[0] // 2, 2, a.shape[1] // 2, 2).mean((1, 3))
        j, i = (y1 - top) // step, (left - x0) // step
        j0, j1 = max(j, 0), min(j + a.shape[0], out.shape[0])
        i0, i1 = max(i, 0), min(i + a.shape[1], out.shape[1])
        out[j0:j1, i0:i1] = a[j0 - j:j1 - j, i0 - i:i1 - i]
    log(f"  dem: Land Board 1 m model, sheets {', '.join(sheets)}; {sum(f[3] for f in found)} pits covered")
    return HeightGrid(x0 + step / 2, y1 - step / 2, step, out, exact=True)


def _grid(bounds):
    xs = np.arange(bounds[0], bounds[2] + STEP, STEP)
    ys = np.arange(bounds[3], bounds[1] - STEP, -STEP)
    return xs, ys


def _raster(pairs, xs, ys):
    pairs = [(g, v) for g, v in pairs if not g.is_empty]
    if not pairs:
        return np.zeros((len(ys), len(xs)))
    tf = from_origin(xs[0] - STEP / 2, ys[0] + STEP / 2, STEP, STEP)
    return rasterize(pairs, (len(ys), len(xs)), transform=tf, all_touched=False).astype(float)


def copernicus_ground(bounds, buildings, woods, water, log=print):
    xs, ys = _grid(bounds)
    gx, gy = np.meshgrid(xs, ys)
    lon, lat = to_lonlat(gx.ravel(), gy.ravel())
    with rasterio.open(fetch_copernicus()) as r:
        a = r.read(1).astype(float)
        cols, rows = ~r.transform * (np.asarray(lon), np.asarray(lat))
    dsm = map_coordinates(a, [rows - 0.5, cols - 0.5], order=1).reshape(gx.shape)

    # Sensor blur is about one 30 m cell, so blur the obstacles the same way.
    s = 15 / STEP
    bld = gaussian_filter(_raster([(g, h) for g, h in buildings], xs, ys), s)
    wood = gaussian_filter(_raster([(g, 1.0) for g in woods], xs, ys), s)
    land = 1 - _raster([(g, 1.0) for g, _ in water], xs, ys)

    # Fit local bumps in the DSM against local bumps in the obstacles.
    hp = lambda f: f - gaussian_filter(f, 100 / STEP)
    m = (gaussian_filter(land, 60 / STEP) > 0.99).ravel()
    A = np.column_stack([hp(bld).ravel()[m], hp(wood).ravel()[m]])
    k, *_ = np.linalg.lstsq(A, hp(dsm).ravel()[m], rcond=None)
    k = np.clip(k, [0, 0], [1, 18])
    log(f"  dem: roof lift x{k[0]:.2f}, wood lift {k[1]:.1f} m")

    ground = dsm - k[0] * bld - k[1] * wood
    # Water has a flat, known level. Blend land toward it only at the shore.
    ground = np.maximum(ground, 0.8)
    ground = gaussian_filter(ground, 22 / STEP)
    return HeightGrid(xs[0], ys[0], STEP, ground)


def water_level(poly, dem):
    """Inland water level: low percentile of the ground along the shore."""
    ring = shapely.get_exterior_ring(shapely.get_geometry(poly, 0))
    pts = shapely.get_coordinates(shapely.segmentize(ring, 20.0))
    return float(np.percentile(dem.sample(pts[:, 0], pts[:, 1]), 15))
