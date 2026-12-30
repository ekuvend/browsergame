"""Bare-ground height grid.

A provider returns heights for a regular grid. Copernicus GLO-30 is a *surface*
model: roofs and tree tops are in it. We estimate how much buildings and woods
lift it (regression on the region itself) and take that away.
"""
import numpy as np
import rasterio
import shapely
from rasterio.features import rasterize
from rasterio.transform import from_origin
from scipy.ndimage import gaussian_filter, map_coordinates

from .sources import fetch_copernicus, to_lonlat

STEP = 8.0


class HeightGrid:
    """Heights at (x0 + i*step, y1 - j*step), bilinear sampling."""

    def __init__(self, x0, y1, step, data):
        self.x0, self.y1, self.step, self.data = x0, y1, step, data

    def sample(self, x, y):
        cols = (np.asarray(x, float) - self.x0) / self.step
        rows = (self.y1 - np.asarray(y, float)) / self.step
        return map_coordinates(self.data, [rows, cols], order=1, mode="nearest")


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
