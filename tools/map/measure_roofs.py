"""Measures roof colours in the national orthophoto.

    python tools/map/measure_roofs.py kesklinn

Needs the photo sheets in the cache (see README.md). Writes one colour per
measured building to tools/map/data, so a normal build needs no photos.
"""
import sys
from concurrent.futures import ProcessPoolExecutor

import numpy as np
import rasterio
import shapely
from rasterio.enums import Resampling

from twb import lod2
from twb.config import CACHE, E0, N0, Region
from twb.looks import roof_file

PX = 2  # pixels per metre are enough for one colour


def sheet(job):
    """[index, r, g, b] for the buildings whose centre lies on one sheet."""
    name, left, bottom, rows = job
    path = CACHE / "ortho" / f"{name}.tif"
    if not path.exists():
        return []
    with rasterio.open(path) as src:
        img = src.read((1, 2, 3), out_shape=(3, 1000 * PX, 1000 * PX), resampling=Resampling.average)
    out = []
    for i, wkb in rows:
        g = shapely.from_wkb(wkb)
        inner = shapely.buffer(g, -1.0)
        g = inner if inner.area > 6 else g
        x0, y0, x1, y1 = g.bounds
        c = np.arange(max(0, int((x0 - left) * PX)), min(1000 * PX, int((x1 - left) * PX) + 1))
        r = np.arange(max(0, int((bottom + 1000 - y1) * PX)), min(1000 * PX, int((bottom + 1000 - y0) * PX) + 1))
        if not len(c) or not len(r):
            continue
        X, Y = np.meshgrid(left + (c + 0.5) / PX, bottom + 1000 - (r + 0.5) / PX)
        px = img[:, r[0]:r[-1] + 1, c[0]:c[-1] + 1][:, shapely.contains_xy(g, X, Y)]
        if px.shape[1] < 8:
            continue
        # The sunny half: the other side of the ridge lies in shade.
        light = px.sum(0)
        px = px[:, light >= np.median(light)]
        out.append((i, *np.median(px, axis=1).astype(int).tolist()))
    return out


def main(name):
    region = Region.load(name)
    blds = [b for town in region.lod2 for b in lod2.load_cached(town, region.bounds(margin=50))]
    near = region.near(50)
    blds = [b for b in blds if near.intersects(b["geom"])]
    at = np.array([[p.x, p.y] for p in (b["geom"].centroid for b in blds)])
    jobs = {}
    for i, (x, y) in enumerate(at):
        e, n = int((x + E0) // 1000), int((y + N0) // 1000)
        jobs.setdefault((f"{n - 6000}{e}", e * 1000 - E0, n * 1000 - N0), []).append((i, blds[i]["geom"].wkb))
    with ProcessPoolExecutor(4) as ex:
        rows = [r for part in ex.map(sheet, [(*k, v) for k, v in jobs.items()]) for r in part]
    rows = np.array(rows)
    out = np.zeros(len(rows), dtype=[("x", "f4"), ("y", "f4"), ("rgb", "u1", 3)])
    out["x"], out["y"], out["rgb"] = at[rows[:, 0], 0], at[rows[:, 0], 1], rows[:, 1:]
    np.savez_compressed(roof_file(region.id), roofs=out)
    print(f"{len(out)} of {len(blds)} roofs measured")


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "kesklinn")
